#!/usr/bin/env python3
"""构建 Kaishi 读音练习的源数据与站点。

用法：
    # 从已生成的页面抽取可提交的源数据（data/deck.json + data/audio/<key>.mp3）
    python3 build/build.py data --from-html <已生成的页面>

    # 从卡包重新生成源数据，可附加英文义项
    python3 build/build.py data --zh-apkg "Kaishi 1.5k zh-CN.apkg" --en-apkg "Kaishi.1.5k.v2.4.3.apkg"

    # 从 data/ 与 build/ 组装站点：dist/index.html + 外置样式/脚本/数据模块 + 逐段录音
    python3 build/build.py site

依赖：Python 3.8+（仅标准库）、从卡包提取录音时需要的 ffmpeg，
以及读取新版 zstd 卡包时需要的命令行 zstd。
"""
import argparse
import base64
import collections
import gzip
import hashlib
import json
import posixpath
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import apkg
import manifest as deck_manifest
from apkg import find_collection, read_notes_from_db
from merge import ALIASES, attach_english, group_english
from text import clean, js_json, read_page_data

HERE = Path(__file__).resolve().parent


def encode_audio(src, dst, bitrate):
    # 单声道、22.05kHz：一段录音一个文件，压小些让按需加载更轻
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', str(src),
                    '-ac', '1', '-ar', '22050', '-b:a', bitrate, str(dst)], check=True)


def transcode_audio_bytes(blob, bitrate):
    """把卡包里的一段录音字节转码成单声道 22.05kHz mp3，返回字节。

    ffmpeg 按内容探测格式，不需要扩展名；临时目录随调用销毁，不落任何中间产物
    到源数据目录。转码失败抛 CalledProcessError，由调用方决定跳过还是失败。
    """
    with tempfile.TemporaryDirectory() as tmp_str:
        tmp = Path(tmp_str)
        src, dst = tmp / 'in', tmp / 'out.mp3'
        src.write_bytes(blob)
        encode_audio(src, dst, bitrate)
        return dst.read_bytes()


def require_ffmpeg():
    """转码录音需要 ffmpeg；只读卡包、不转码时不该要求它。"""
    if not shutil.which('ffmpeg'):
        raise apkg.ApkgError('需要先安装 ffmpeg（https://ffmpeg.org/）')


def load_zh_apkg(apkg_path, bitrate):
    """从中文 .apkg 生成 (deck, audio)；audio 的每个值是 base64 data URL。"""
    with tempfile.TemporaryDirectory() as tmp_str:
        tmp = Path(tmp_str)
        with zipfile.ZipFile(apkg_path) as z:
            z.extractall(tmp)

        notes = read_notes_from_db(find_collection(tmp))
        media = json.loads((tmp / 'media').read_text(encoding='utf-8'))
        name_to_idx = {name: int(idx) for idx, name in media.items()}
        for n in notes:
            m = re.match(r'\[sound:(.+?)\]', n.get('Word Audio', ''))
            n['aud'] = name_to_idx.get(m.group(1)) if m else None

        used = sorted({n['aud'] for n in notes
                       if n['aud'] is not None and (tmp / str(n['aud'])).exists()})
        # 没有录音就没有转码这一步，也就没有 ffmpeg 这个前置依赖
        if used:
            require_ffmpeg()
        audio_dir = tmp / 'audio'
        audio_dir.mkdir()

        def enc(i):
            try:
                encode_audio(tmp / str(i), audio_dir / f'{i}.mp3', bitrate)
            except subprocess.CalledProcessError:
                print(f'警告：录音 {i} 转码失败，已跳过（该词会改用语音朗读）')

        with ThreadPoolExecutor(8) as ex:
            list(ex.map(enc, used))

        audio = {}
        for i in used:
            f = audio_dir / f'{i}.mp3'
            if f.exists():
                audio[str(i)] = 'data:audio/mpeg;base64,' + base64.b64encode(f.read_bytes()).decode()

    # 同一个汉字的多条笔记合并为一个词条，即多读音词
    groups = collections.OrderedDict()
    for n in notes:
        groups.setdefault(n['Word'], []).append(n)

    deck = []
    for word, ns in groups.items():
        senses = []
        for n in ns:
            # 录音键一律用字符串：与 data/ 里已有的键、与文件名保持一致
            key = (str(n['aud']) if n['aud'] is not None and str(n['aud']) in audio
                   else None)
            senses.append([clean(n.get('Word Reading', '')), clean(n.get('Word Meaning', '')),
                           clean(n.get('Pos', '')), clean(n.get('Notes', '')),
                           clean(n.get('Sentence', '')), clean(n.get('Sentence Meaning', '')),
                           key, int(n.get('Frequency') or 99999)])
        readings = []
        for s in senses:
            # 「なに・なん」这类用分隔符写出的多个读音，分别都算正确
            for alt in re.split(r'[・／/、，,]', re.sub(r'<[^>]*>', '', s[0])):
                alt = alt.strip()
                if alt and alt not in readings:
                    readings.append(alt)
        deck.append({'w': clean(word), 'a': readings,
                     'f': min(s[7] for s in senses), 'r': senses})
    return deck, audio


AUDIO_DATA_URL_PREFIX = 'data:audio/mpeg;base64,'


def drop_missing_audio(deck, audio):
    """清掉指向缺失录音的义项键：转码失败的词回退语音朗读，不留悬空引用。"""
    for entry in deck:
        for sense in entry['r']:
            if isinstance(sense, dict):
                if sense.get('audioKey') and sense['audioKey'] not in audio:
                    sense['audioKey'] = None
            elif len(sense) > 6 and sense[6] and sense[6] not in audio:
                sense[6] = None


def load_from_manifest(manifest_path, subdeck=None, set_id=None, apkg=None,
                       bitrate='24k'):
    """按练习集清单读取卡包，生成词条与录音字节。

    `apkg` 给出时覆盖清单声明的 source.apkg：清单只写文件名（可提交），真实卡包
    路径由命令行传入，构建时不必把大文件放进仓库。相对路径按当前工作目录解析。

    先按子卡组筛掉不属于本集的笔记，再把影射录音字段里的 [sound:文件名] 解析成
    媒体序号键；录音与中文卡包路径一样经 ffmpeg 转码成单声道 22.05kHz mp3（按
    `bitrate`），原始录音合计近百 MB，原样入库不可接受。命名空间练习集（--set-id）
    给键加上 <set-id>/ 前缀，默认 Kaishi 路径不带 set_id、键形状不变。最后只保留
    词条真正引用的录音，让练习集的音频目录与数据一一对应。
    """
    spec = deck_manifest.load_manifest(manifest_path)
    if apkg is not None:
        apkg_path = Path(apkg)
        if not apkg_path.is_absolute():
            apkg_path = Path.cwd() / apkg_path
    else:
        source = spec['source']['apkg']
        apkg_path = Path(source)
        if not apkg_path.is_absolute():
            apkg_path = spec['_dir'] / apkg_path
    notes = deck_manifest.read_notes_with_subdeck(
        apkg_path, spec['fields'], spec['subdeck']['rule'],
        spec['subdeck'].get('tagPrefix', ''))
    # 命令行 --subdeck 优先；没给时用清单里声明的子卡组。清单是「这一集取哪个子卡组」
    # 的唯一声明处，不读它就等于每次都得手传一遍，漏传会静默把整个卡包导入成一个集。
    if subdeck is None:
        subdeck = spec['subdeck'].get('subdeck')
    if subdeck is not None:
        notes = [n for n in notes if n.get('_subdeck') == subdeck]
    notes, audio = deck_manifest.resolve_audio(apkg_path, notes, spec['fields'])
    # 没有录音就没有转码这一步，也就没有 ffmpeg 这个前置依赖
    if audio:
        require_ffmpeg()
        transcoded = {}
        for key, blob in audio.items():
            try:
                transcoded[key] = transcode_audio_bytes(blob, bitrate)
            except subprocess.CalledProcessError:
                print(f'警告：录音 {key} 转码失败，已跳过（该词会改用语音朗读）')
        audio = transcoded
    deck = deck_manifest.build_deck(notes, spec)
    drop_missing_audio(deck, audio)
    if set_id is not None:
        for e in deck:
            for s in e['r']:
                key = s['audioKey'] if isinstance(s, dict) else (s[6] if len(s) > 6 else None)
                if key:
                    namespaced = f'{set_id}/{key}'
                    if isinstance(s, dict):
                        s['audioKey'] = namespaced
                    else:
                        s[6] = namespaced
        audio = {f'{set_id}/{key}': blob for key, blob in audio.items()}
    used = referenced_audio_keys(deck)
    return deck, {key: blob for key, blob in audio.items() if key in used}


def referenced_audio_keys(deck):
    """词条里实际引用的录音键；结构化义项与旧 8 元组都认。"""
    keys = set()
    for e in deck:
        for s in e['r']:
            key = s['audioKey'] if isinstance(s, dict) else (s[6] if len(s) > 6 else None)
            if key:
                keys.add(str(key))
    return keys


def audio_rel_path(key):
    """录音键 → 源数据/产物里的相对路径：带命名空间的分目录，旧键保持平铺。"""
    return f'audio/{key}.mp3'


def write_data(deck, audio, out_dir):
    """把词条与录音写成可提交的源数据：deck.json 与 audio/<key>.mp3（命名空间键分目录）。"""
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    (out / 'deck.json').write_text(dump_deck(deck), encoding='utf-8')
    for key, blob in audio.items():
        target = out / audio_rel_path(key)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(blob)
    # 清理不再出现在数据里的旧录音，让 audio/ 与数据一一对应
    audio_dir = out / 'audio'
    if audio_dir.exists():
        for stale in audio_dir.rglob('*.mp3'):
            if stale.relative_to(audio_dir).with_suffix('').as_posix() not in audio:
                stale.unlink()


def decode_audio(key, url):
    """把页面里的录音 data URL 还原成 mp3 字节；键同时是文件名，只接受数字。"""
    if not re.fullmatch(r'\d+', key):
        raise ValueError(f'录音键「{key}」不是数字，无法用作文件名')
    if not url.startswith(AUDIO_DATA_URL_PREFIX):
        raise ValueError(f'录音 {key} 不是 base64 编码的 mp3 data URL')
    return base64.b64decode(url[len(AUDIO_DATA_URL_PREFIX):])


def dump_deck(deck):
    """一条词条一行：源数据要进 git，逐行格式化让更新卡包时的 diff 可读。"""
    if not deck:
        return '[]\n'
    lines = [json.dumps(e, ensure_ascii=False, separators=(',', ':')) for e in deck]
    return '[\n' + ',\n'.join(lines) + '\n]\n'


# 站点构建：外壳里的样式与脚本改成外置引用，数据改成 ES Module，录音一段一个文件
CSS_PLACEHOLDER = re.compile(r'<style>\s*/\*__CSS__\*/\s*</style>')
APP_PLACEHOLDER = re.compile(r'<script>\s*/\*__APP__\*/\s*</script>')
CSS_LINK = '<link rel="stylesheet" href="assets/app.css">'
APP_SCRIPT = '<script type="module" src="assets/app.js"></script>'
# 调度器是提交进 build/vendor/ 的 ESM 产物：原样复制进 assets/vendor/，页面按相对路径取
FSRS_SOURCE = HERE / 'vendor' / 'fsrs.esm.js'
# 应用拆成原生 ES 模块：入口 app.js 之外，通用工具与假名/罗马字纯函数放在 modules/ 里。
# 构建整目录复制到 assets/modules/；入口直接 import，不再有数据/调度器占位符。
MODULES_SOURCE = HERE / 'modules'
MODULES_TARGET = 'assets/modules'


def site_page(shell):
    """页面外壳 → 站点外壳：结构与文案留在 HTML 里，样式和脚本改成外置引用。"""
    for pattern, placeholder in ((CSS_PLACEHOLDER, '/*__CSS__*/'),
                                 (APP_PLACEHOLDER, '/*__APP__*/')):
        if len(pattern.findall(shell)) != 1:
            raise ValueError(f'页面外壳中缺少 {placeholder} 占位符')
    return CSS_PLACEHOLDER.sub(CSS_LINK, APP_PLACEHOLDER.sub(APP_SCRIPT, shell))


def strip_css_comments(css):
    """剥掉 CSS 注释，注释之外的字节（含每个换行与空格）原样保留。

    只删 `/* ... */` 区间本身，不做折叠空白：产物仍与源码逐行对齐，diff 友好。
    源码里的注释保留给人读，只有产物瘦身。

    注释符出现在字符串或 url() 里时不是注释，必须原样留下，所以这里按 CSS 词法
    走一遍：引号字符串（含转义）与 url(...) 内部跳过，只在代码上下文里认 /*。
    当前 build/app.css 的 53 处 /* 全部位于代码上下文，没有 url()，这条路径是
    为样式表后续加入 url()/content 文案时准备的正确语义，不是猜测。
    """
    out = []
    i = 0
    n = len(css)
    while i < n:
        ch = css[i]
        if ch in '"\'':
            # 字符串字面量：连同引号原样复制，跳过转义字符
            quote = ch
            out.append(ch)
            i += 1
            while i < n:
                c = css[i]
                out.append(c)
                i += 1
                if c == '\\' and i < n:
                    out.append(css[i])
                    i += 1
                elif c == quote:
                    break
            continue
        if (css[i:i + 4].lower() == 'url('
                and (i == 0 or not (css[i - 1].isalnum() or css[i - 1] in '-_'))):
            # url(...) 里的 /* 是路径的一部分，不是注释；原样复制到配对的 )
            out.append(css[i:i + 4])
            i += 4
            depth = 1
            while i < n:
                c = css[i]
                out.append(c)
                i += 1
                if c == '\\' and i < n:
                    out.append(css[i])
                    i += 1
                elif c == '(':
                    depth += 1
                elif c == ')':
                    depth -= 1
                    if depth == 0:
                        break
            continue
        if ch == '/' and i + 1 < n and css[i + 1] == '*':
            end = css.find('*/', i + 2)
            if end < 0:
                raise ValueError('样式表注释未闭合：缺少 */')
            i = end + 2
            continue
        out.append(ch)
        i += 1
    return ''.join(out)


def data_version(data_dir):
    """数据版本号：deck.json 内容哈希前 8 位。索引、全量词表与分片都带它，版本不一致即视为不可用。"""
    raw = (Path(data_dir) / 'deck.json').read_bytes()
    return hashlib.sha256(raw).hexdigest()[:8]


DEFAULT_SET_ID = 'kaishi-1.5k'
# 默认集的内容语言声明：英文优先（英文义项来自构建附加的 e），中文为简体。
# 命名空间练习集按各自清单/登记表声明，没有声明时按中文包口径回退到简体。
DEFAULT_CONTENT_LANGUAGES = ['en', 'zh-CN']
# 每集产物前缀：默认集沿用 assets/（字节不变），命名空间练习集住 assets/decks/<id>/。
SET_OUTPUT_PREFIX = 'assets/decks'
SET_REGISTRY = 'decks/manifest.json'


def read_set_registry(data_dir):
    """读取构建期练习集登记表 data/decks/manifest.json。

    返回 {id: {'audioNamespace': ..., 'path': ...}}，并校验 ID 唯一、合法、路径安全。
    登记表不存在时返回 None，表示没有命名空间练习集（默认集仍由 data 根表示）。
    """
    path = Path(data_dir) / SET_REGISTRY
    if not path.is_file():
        return None
    try:
        spec = json.loads(path.read_text(encoding='utf-8'))
    except (ValueError, UnicodeDecodeError) as e:
        raise ValueError(f'练习集登记表不是合法 JSON：{path}：{e}')
    if not isinstance(spec, dict) or not isinstance(spec.get('sets'), list):
        raise ValueError(f'练习集登记表格式错误（需要 sets 数组）：{path}')
    sets = {}
    for entry in spec['sets']:
        if not isinstance(entry, dict) or not isinstance(entry.get('id'), str):
            raise ValueError(f'练习集登记表条目缺少 id：{path}')
        set_id = entry['id']
        err = deck_manifest.validate_set_id(set_id)
        if err:
            raise ValueError(err)
        if set_id in sets:
            raise ValueError(f'练习集 ID 重复：{set_id}')
        namespace = entry.get('audioNamespace', set_id)
        if namespace != set_id:
            raise ValueError(f'音频命名空间与练习集不匹配：{set_id} / {namespace}')
        langs = entry.get('contentLanguages')
        if langs is None:
            langs = ['zh-CN']   # 登记表没声明时按中文包口径：构建期声明仍是唯一入口
        elif not isinstance(langs, list) or not langs or not all(
                isinstance(x, str) and x in deck_manifest.CONTENT_LANGUAGES for x in langs):
            raise ValueError(f'练习集 {set_id} 的内容语言声明不受支持：{langs}：{path}')
        path_rel = entry.get('path', f'decks/{set_id}')
        if Path(path_rel).name != set_id or '..' in Path(path_rel).parts:
            raise ValueError(f'练习集数据路径与 ID 不匹配：{set_id} / {path_rel}')
        sets[set_id] = {'audioNamespace': namespace, 'path': path_rel,
                        'name': entry.get('name'), 'sample': bool(entry.get('sample')),
                        'contentLanguages': list(langs)}
    return sets


def register_set(data_dir, set_id, content_languages=None):
    """把本次 --set-id 导入登记到 data/decks/manifest.json（重复 ID 直接失败）。

    内容语言声明随本次导入的清单一并登记：site 构建据此把声明烘进该集产物。
    """
    data = Path(data_dir)
    path = data / SET_REGISTRY
    spec = {'version': 1, 'sets': []}
    if path.is_file():
        spec = json.loads(path.read_text(encoding='utf-8'))
    sets = read_set_registry(data) or {}
    if set_id in sets:
        sys.exit(f'练习集 ID 重复：{set_id}')
    entry = {'id': set_id, 'path': f'decks/{set_id}', 'audioNamespace': set_id}
    if content_languages:
        entry['contentLanguages'] = list(content_languages)
    spec.setdefault('sets', []).append(entry)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(spec, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def audio_keys(deck):
    """一套数据里实际引用的录音键（结构化义项与旧 8 元组都认）。"""
    keys = set()
    for e in deck:
        for s in e.get('r') or []:
            key = s['audioKey'] if isinstance(s, dict) else (s[6] if len(s) > 6 else None)
            if key:
                keys.add(str(key))
    return keys


def check_set_namespace(set_id, deck, audio_rels, registry):
    """校验练习集 ID 已知、录音键命名空间与集合目录一致；任一错配都让构建失败。"""
    if not set_id:
        return
    if set_id not in (registry or {}):
        raise ValueError(f'练习集 ID 不在清单中：{set_id}')
    prefix = set_id + '/'
    for key in audio_keys(deck):
        if not str(key).startswith(prefix):
            raise ValueError(f'音频命名空间与练习集不匹配：{key}（应为 {set_id}/… ）')
    for rel in audio_rels:
        name = rel.rsplit('audio/', 1)[-1]
        if not name.startswith(prefix):
            raise ValueError(f'音频命名空间与练习集不匹配：{rel}（应为 {set_id}/… ）')


def deck_js(deck, version, set_id=None, content_languages=None):
    """全量词表模块：DECK / ALIASES 与数据版本号。判定页与回退路径按需加载它。"""
    header = f'export const DECK_VERSION={js_json(version)};\n'
    if set_id:
        header += f'export const DECK_SET_ID={js_json(set_id)};\n'
    header += f'export const CONTENT_LANGUAGES={js_json(content_languages or DEFAULT_CONTENT_LANGUAGES)};\n'
    return (header + f'export const DECK={js_json(deck)};\n'
            f'export const ALIASES={js_json(ALIASES)};\n')


def sense_audio_key(sense):
    """旧 8 元组与结构化义项都认的首义项录音键。"""
    if isinstance(sense, dict):
        return sense.get('audioKey')
    return sense[6] if len(sense) > 6 else None


def all_sense_readings(senses):
    """义项数组里所有读音，按出现顺序去重——与索引受容读音的构造口径一致。

    索引的受容读音是「该词头所有义项读音的并集」（同词头的多个 note 合并成一个
    词条，各义项读音可能不同：間 かん / あいだ）。只拿首义项读音去比索引，会在
    这类多读音词条上误报「首词读音不对齐」：eggrolls 十一个集共 21 条这样的词。
    """
    readings = []
    for sense in senses if isinstance(senses, list) else [senses]:
        raw = sense.get('reading') or '' if isinstance(sense, dict) else (sense[0] if sense else '')
        for part in re.split(r'[・／/、，,]', raw):
            part = part.strip()
            if part and part not in readings:
                readings.append(part)
    return readings


def deck_index_rows(deck):
    """索引行：[词头, 受容读音, 词频, 英文词形或空, 首义项录音键]，不含义项与英文义项。

    英文词形与词头相同时留空（实测 1476 条里只有 1 条不同），进一步压缩体积。
    """
    rows = []
    for d in deck:
        ew = d.get('ew')
        key = sense_audio_key(d['r'][0]) if d.get('r') else None
        rows.append([d['w'], d['a'], d['f'], ew if ew and ew != d['w'] else '', key])
    return rows


def deck_index_js(deck, version, set_id=None, audio_namespace=None, content_languages=None):
    """轻量词表索引模块：首页、统计、待复习清单与开始一轮只依赖它，首屏不再下载全量词表。

    ALIASES 一并放在索引里：规范词头归并只此一份，且只有一条别名，体积可忽略。
    命名空间练习集额外导出 ID 与录音命名空间，供运行时按集解析音频 URL；
    每集都导出内容语言声明 CONTENT_LANGUAGES：运行时据此只显示该集支持的语种。
    """
    header = f'export const DECK_VERSION={js_json(version)};\n'
    if set_id:
        header += (f'export const DECK_SET_ID={js_json(set_id)};\n'
                   f'export const AUDIO_NAMESPACE={js_json(audio_namespace or set_id)};\n')
    header += f'export const CONTENT_LANGUAGES={js_json(content_languages or DEFAULT_CONTENT_LANGUAGES)};\n'
    return (header + f'export const ALIASES={js_json(ALIASES)};\n'
            f'export const DECK_INDEX={js_json(deck_index_rows(deck))};\n')


# 词条分片（ticket 08）：判定页按需加载，每片只存 {中文义项, 英文义项}，按位置与索引对齐
SLICE_SIZE = 250
SLICE_DIR = 'assets/deck-slices'

# 分片义项保留的字段：`deck.js` 的 asSense 读取的全部字段，加上判定页要用 relations。
# 其余（尤其 extra）留在全量词表里，不进首屏载荷。
SLICE_SENSE_KEYS = (
    'reading', 'meaning', 'pos', 'notes', 'example', 'exampleTranslation',
    'audioKey', 'frequency', 'meaningTC', 'exampleTranslationTC',
)

# 命名集索引预算：按词数折算的每词上限（实测 eggrolls 19.0 B/词，留约 30% 余量），
# 并以默认集的 25 KB 为下限（小集不被这条折算压低）。
SET_INDEX_BYTES_PER_WORD = 25
SET_INDEX_BUDGET_BYTES = 25 * 1024


def slice_sense(sense):
    """分片里的义项：只留运行时真正读取的字段，丢掉 extra 这类构建期证据。

    `extra` 收集未影射的原生字段（Sent*2/3/4、NoteID、VocabPitch 等），是给复核用的
    构建期证据，运行时不读（`deck.js` 的 asSense 只取 10 个字段 + relations）。清单
    导入的结构化义项把它一并带进分片，实测占 payload 的 65%：eggrolls-n5 三片各
    47 KB，超出单片 35 KB 的预算。分片是首屏按需加载的载荷，不是数据归档，这里按
    运行时字段白名单裁剪。旧 8 元组本来就没有这些字段，裁剪对默认集是无操作。
    """
    if not isinstance(sense, dict):
        return sense
    trimmed = {key: sense[key] for key in SLICE_SENSE_KEYS if key in sense}
    if sense.get('relations'):
        trimmed['relations'] = sense['relations']
    return trimmed


def slice_rows(deck, number):
    """第 number 片（0 起）：只存 [中文义项, 英文义项]，位置与索引一一对齐。"""
    start = number * SLICE_SIZE
    return [[[slice_sense(s) for s in deck[i]['r']], deck[i].get('e')]
            for i in range(start, min(start + SLICE_SIZE, len(deck)))]


def slice_js(rows, version, number):
    """单个分片模块：SLICE_VERSION 与 SLICE（只存义项与英文义项）。"""
    return (f'export const SLICE_VERSION={js_json(version)};\n'
            f'export const SLICE={js_json(rows)};\n')


def slice_loader_js(slice_count, version):
    """显式加载表：每片一个动态 import 函数，模块路径写死在表里，运行时不拼接路径。"""
    lines = [f'export const SLICE_COUNT={slice_count};',
             f'export const SLICE_SIZE={SLICE_SIZE};',
             f'export const SLICE_VERSION={js_json(version)};',
             '// 显式加载表：每片一个动态 import，路径写死在这里，运行时不拼接模块路径']
    for n in range(slice_count):
        lines.append(f"export const loadSlice{n} = () => import('./slice-{n:02d}.js');")
    lines.append('const loaders = [' + ', '.join(f'loadSlice{n}' for n in range(slice_count)) + '];')
    lines.append('export const loadSlice = i => loaders[i]();')
    return '\n'.join(lines) + '\n'


def check_data_consistency(deck, index_rows, slices):
    """构建期校验：索引 / 分片 / 全量词表条数一致、版本号一致、分片首词与索引对齐。

    三份数据由同一次构建从同一份 deck.json 生成，漂移应立刻失败。
    """
    if len(index_rows) != len(deck):
        raise ValueError(f'索引 {len(index_rows)} 条与全量词表 {len(deck)} 条不一致')
    if sum(len(rows) for rows in slices) != len(deck):
        raise ValueError(f'分片合计 {sum(len(r) for r in slices)} 条与全量词表 {len(deck)} 条不一致')
    expected_slices = (len(deck) + SLICE_SIZE - 1) // SLICE_SIZE
    if len(slices) != expected_slices:
        raise ValueError(f'分片数 {len(slices)} 与词表长度不符（每片 {SLICE_SIZE} 词）')
    for n, rows in enumerate(slices):
        if len(rows) != min(SLICE_SIZE, len(deck) - n * SLICE_SIZE):
            raise ValueError(f'第 {n} 片条数 {len(rows)} 与词表长度不符')
    if index_rows and (index_rows[0][0] != deck[0]['w'] or index_rows[0][1] != deck[0]['a']
                       or index_rows[0][2] != deck[0]['f']):
        raise ValueError('索引首词与全量词表不对齐')
    for n, rows in enumerate(slices):
        first = deck[n * SLICE_SIZE]
        # 分片义项是裁剪后的形状（见 slice_sense），比对基准要用同一个裁剪函数，
        # 否则结构化义项会因为多出 extra 而误报「首词义项不对齐」。
        if rows[0][0] != [slice_sense(s) for s in first['r']]:
            raise ValueError(f'第 {n} 片首词义项与索引不对齐')
        # 逐字比对读音与索引受容读音；索引是全部义项读音的并集，这里也要按同一口径
        # 取，只比首义项会在多读音词条（間 かん / あいだ）上误报
        if all_sense_readings(rows[0][0]) != index_rows[n * SLICE_SIZE][1]:
            raise ValueError(f'第 {n} 片首词读音与索引不对齐')


# 模块分层（spec #66）：工具 → 数据 → 状态 → 文案/主题/调度卡/音频 → 视图 → 渲染 → 流程 → 入口。
# 层号即依赖方向的约束：只能从高层 import 低层（或同层），反向即违规。
MODULE_LAYERS = {
    'util.js': 0, 'kana.js': 0,
    'deck.js': 1, 'deck-storage.js': 1,
    'state.js': 2,
    'i18n.js': 3, 'theme.js': 3, 'fsrs.js': 3, 'audio.js': 3,
    'practice.js': 4, 'stats.js': 4, 'challenge.js': 4,
    'render.js': 5,
    'flow.js': 6,
}
ENTRY = 'assets/app.js'
PLACEHOLDERS = ('/*__DATA__*/', '/*__FSRS__*/')
IMPORT_RE = re.compile(r"""(?:import|export)\s[^;'"]*?from\s*['"]([^'"]+)['"]""")


def module_graph(files):
    """产物模块依赖图：节点是 assets/app.js 与 assets/modules/*.js，边是相对导入。

    只收 JS 模块；vendor 产物是自带依赖的单文件 bundle，不参与分层校验。
    返回 {模块相对路径: [导入的相对路径]}，导入已归一化成产物内的相对路径。
    """
    graph = {}
    for rel in list(files):
        if rel == ENTRY or (rel.startswith(MODULES_TARGET + '/') and rel.endswith('.js')):
            text = files[rel].decode('utf-8')
            deps = []
            for spec in IMPORT_RE.findall(text):
                if not (spec.startswith('./') or spec.startswith('../')):
                    raise ValueError(f'{rel} 导入了非相对模块 {spec}：禁止外部包')
                base = Path(rel).parent
                target = posixpath.normpath((base / spec).as_posix())
                if target not in files:
                    raise ValueError(f'{rel} 的导入 {spec} 解析不到产物里的文件：{target}')
                deps.append(target)
            graph[rel] = deps
    return graph


def check_module_layers(graph):
    """按 MODULE_LAYERS 校验依赖方向：视图不得依赖渲染/流程，渲染不得依赖流程，且图不得有环。"""
    def layer(rel):
        if rel == ENTRY:
            return len(MODULE_LAYERS)
        return MODULE_LAYERS.get(Path(rel).name)

    for rel, deps in graph.items():
        mine = layer(rel)
        for dep in deps:
            theirs = layer(dep)
            if theirs is None:
                continue   # assets/deck.js 等数据模块不在分层表里，只校验可解析性
            if theirs > mine:
                raise ValueError(
                    f'{rel} 依赖 {dep}：模块分层要求依赖方向单向'
                    f'（工具→数据→状态→文案/主题/调度卡/音频→视图→渲染→流程→入口）')
    # 环检测：DFS 三色标记（0 未访问 / 1 在栈上 / 2 已完成）
    color = {}
    def visit(node, stack):
        color[node] = 1
        for dep in graph.get(node, []):
            if color.get(dep) == 1:
                raise ValueError(f'模块图存在环：{" -> ".join(stack + [dep])}')
            if color.get(dep, 0) == 0:
                visit(dep, stack + [dep])
        color[node] = 2
    for node in graph:
        if node not in color:
            visit(node, [node])


def check_placeholders(files):
    """模块不得残留数据/调度器占位符：占位符是旧单文件构建的接缝，拆分后不应存在。"""
    for rel in list(files):
        if rel == ENTRY or (rel.startswith(MODULES_TARGET + '/') and rel.endswith('.js')):
            text = files[rel].decode('utf-8')
            for placeholder in PLACEHOLDERS:
                if placeholder in text:
                    raise ValueError(f'{rel} 残留占位符 {placeholder}')


# UI 元素语义重复 lint：title 悬停提示不得与元素可见文本或 aria-label 说同一件事
TAG_RE = re.compile(r'<[a-zA-Z][^>]*>')
ATTR_RE = re.compile(r'([a-zA-Z-]+)="([^"]*)"')


def check_ui_no_redundant_titles(files):
    """UI 元素不得语义重复：title 悬停文本不得与元素可见文本或 aria-label 重复。

    title 是悬停提示，与 aria-label（读屏说明）或元素自身可见文本说同一件事时
    就是语义重复——判定页已有整页可见的说明，回顾页每个错词再弹一次只会刷屏。
    属性值在模板里是 ${...} 表达式，按原始字符串比较：同一表达式即同一语义。
    """
    for rel in ['index.html'] + sorted(k for k in files if k.startswith(MODULES_TARGET + '/')):
        text = files[rel].decode('utf-8')
        for tag in TAG_RE.finditer(text):
            attrs = dict(ATTR_RE.findall(tag.group(0)))
            title = attrs.get('title')
            if title is None:
                continue
            label = attrs.get('aria-label')
            if label is not None and label == title:
                raise ValueError(f'{rel} 的元素 title 与 aria-label 语义重复：{title}')
            if text[tag.end():tag.end() + len(title)] == title:
                raise ValueError(f'{rel} 的元素 title 与可见文本语义重复：{title}')


SKIP_HINT_RE = re.compile(r"\b(skip|drop):'([^']*)'")


def check_skip_hint_glyphs(files):
    """跳过 / 不再出现的快捷键提示必须写日文输入法输出的全角 ｓ / ｄ。

    用户用日文输入法（如 mozc）答题时，半角 s / d 需要切回英文输入法；按钮与提示
    统一写全角 ｓ / ｄ 后可直接用日文输入法输入。判定侧经 NFKC 归一化，半角仍兼容。
    """
    i18n = files[f'{MODULES_TARGET}/i18n.js'].decode('utf-8')
    hints = SKIP_HINT_RE.findall(i18n)
    if len(hints) < 4:
        raise ValueError(f'i18n.js 缺少跳过 / 不再出现的快捷键文案：只找到 {len(hints)} 条')
    want = {'skip': ('ｓ', 's'), 'drop': ('ｄ', 'd')}
    for key, text in hints:
        full, half = want[key]
        if full not in text:
            raise ValueError(f'快捷键提示应使用全角 {full}（日文输入法可直接输入）：{key}:{text!r}')
        if re.search(rf'(?<![A-Za-z]){half}(?![A-Za-z])', text):
            raise ValueError(f'快捷键提示不应再写半角 {half}：{key}:{text!r}')
    practice = files[f'{MODULES_TARGET}/practice.js'].decode('utf-8')
    m = re.search(r"howTip',\s*\{s:'<kbd>([^<]*)</kbd>',\s*d:'<kbd>([^<]*)</kbd>'\}", practice)
    if not m:
        raise ValueError('practice.js 的 howTip 缺少 s / d 的 kbd 快捷键提示')
    if m.groups() != ('ｓ', 'ｄ'):
        raise ValueError(f'怎么练的快捷键提示应使用全角 ｓ / ｄ，实际：{m.groups()}')


def check_css_no_comments(files):
    """产物样式表不得含 CSS 注释：注释只留给源码，产物是给浏览器下载的。

    这道校验读的是产物字节（files['assets/app.css']），不信任剥离器：
    剥离逻辑被删掉、被改坏、或注释从字符串/url() 里绕过词法判断混进产物，
    都在这里被拦住。源码 build/app.css 的注释保留给人读，不在校验范围内。
    """
    shipped = files['assets/app.css'].decode('utf-8')
    if '/*' in shipped:
        raise ValueError('assets/app.css 残留 CSS 注释：产物不得含 /*，'
                         '注释只应留在源码 build/app.css')


def site_outputs(data_dir):
    """把全部输入读齐，算出「产物相对路径 -> 字节」清单。

    读输入与模块图校验都放在动输出目录之前：缺文件、入口残留占位符、
    模块目录为空、依赖方向违规或存在环等错误都不会留下半成品。
    默认集产物路径逐字节不变；命名空间练习集另写 assets/decks/<id>/。
    """
    data = Path(data_dir)
    shell = (HERE / 'index.html').read_text(encoding='utf-8')
    # 源码的注释留给人读，只有产物剥掉：产物瘦身约 46%，页面呈现不变
    css = strip_css_comments((HERE / 'app.css').read_text(encoding='utf-8'))
    app = (HERE / 'app.js').read_text(encoding='utf-8')
    for placeholder in PLACEHOLDERS:
        if placeholder in app:
            raise ValueError(f'入口脚本中残留 {placeholder}：应直接 import 对应模块')
    modules = sorted(MODULES_SOURCE.glob('*.js'))
    if not modules:
        raise ValueError(f'缺少模块目录：{MODULES_SOURCE}')
    page = site_page(shell)
    fsrs = FSRS_SOURCE.read_bytes()
    registry = read_set_registry(data)
    registry_path = data / SET_REGISTRY
    registry_blob = registry_path.read_bytes() if registry_path.is_file() else None

    files = {
        'index.html': page.encode('utf-8'),
        'assets/app.css': css.encode('utf-8'),
        'assets/app.js': app.encode('utf-8'),
        f'assets/vendor/{FSRS_SOURCE.name}': fsrs,
    }
    for module in modules:
        files[f'{MODULES_TARGET}/{module.name}'] = module.read_bytes()
    if registry_blob is not None:
        files[f'{SET_OUTPUT_PREFIX}/manifest.json'] = registry_blob
    # 运行时登记表始终生成：无第二集时只列默认集，保持模块图稳定
    files[f'{SET_OUTPUT_PREFIX}/registry.js'] = deck_registry_js(registry).encode('utf-8')

    default_dir = data
    has_default = (default_dir / 'deck.json').is_file()
    sets = [(None, default_dir, '', DEFAULT_CONTENT_LANGUAGES)] if has_default else []
    if registry is not None:
        # 按登记顺序构建，与选择器展示顺序一致（registry.js 同样不排序）
        for set_id, spec in registry.items():
            sets.append((set_id, data / spec['path'], spec['audioNamespace'],
                        spec['contentLanguages']))
        # 存在登记文件却还有未登记的数据目录：漂移/漏登记必须失败，不能静默跳过
        decks_root = data / 'decks'
        if decks_root.is_dir():
            for path in decks_root.iterdir():
                if path.is_dir() and (path / 'deck.json').is_file() and path.name not in registry:
                    raise ValueError(f'练习集 ID 不在清单中：{path.name}')

    n_deck = n_audio = 0
    default_version = None
    for set_id, set_dir, namespace, content_languages in sets:
        deck = json.loads((set_dir / 'deck.json').read_text(encoding='utf-8'))
        version = data_version(set_dir)
        if set_id is None:
            default_version = version
            prefix = ''
            index_rel = 'assets/deck-index.js'
            full_rel = 'assets/deck.js'
            slice_dir = SLICE_DIR
        else:
            prefix = f'{SET_OUTPUT_PREFIX}/{set_id}'
            index_rel = f'{prefix}/deck-index.js'
            full_rel = f'{prefix}/deck.js'
            slice_dir = f'{prefix}/deck-slices'
            files[f'{prefix}/modules/audio.js'] = set_audio_module(set_id)
        # 每集三份数据同版本，并校验练习集 ID 与音频命名空间；内容语言声明随产物下发
        index_blob = deck_index_js(deck, version, set_id, namespace, content_languages).encode('utf-8')
        full_blob = deck_js(deck, version, set_id, content_languages).encode('utf-8')
        files[index_rel] = index_blob
        files[full_rel] = full_blob

        slice_count = (len(deck) + SLICE_SIZE - 1) // SLICE_SIZE
        slices = [slice_rows(deck, n) for n in range(slice_count)]
        for n, rows in enumerate(slices):
            files[f'{slice_dir}/slice-{n:02d}.js'] = slice_js(rows, version, n).encode('utf-8')
        files[f'{slice_dir}/loader.js'] = slice_loader_js(slice_count, version).encode('utf-8')
        # 构建期同版本校验：加载表导出的 SLICE_VERSION 必须与本集索引版本一致，
        # 任一侧漂移都立刻失败，不等运行时回退。
        loader_text = files[f'{slice_dir}/loader.js'].decode('utf-8')
        loader_version = json.loads(loader_text.split('export const SLICE_VERSION=', 1)[1]
                                    .split(';\n', 1)[0])
        if loader_version != version:
            raise ValueError(f'{set_id or "默认集"} 索引与分片版本不一致：{version} / {loader_version}')

        audio_rels = []
        for path in sorted((set_dir / 'audio').rglob('*.mp3')):
            rel = path.relative_to(set_dir).as_posix()
            audio_rels.append(rel)
            files[f'{prefix}/{rel}' if prefix else 'assets/' + rel] = path.read_bytes()
        if set_id:
            check_set_namespace(set_id, deck, audio_rels, registry)
            check_set_budget(files, index_rel, slice_dir, prefix, len(deck))

        check_data_consistency(deck, deck_index_rows(deck), slices)
        n_deck += len(deck)
        n_audio += len(audio_rels)

    check_placeholders(files)
    check_ui_no_redundant_titles(files)
    check_skip_hint_glyphs(files)
    check_css_no_comments(files)
    check_module_layers(module_graph(files))
    check_gzip_budget(files)
    return files, n_deck, n_audio, default_version


def deck_registry_js(registry):
    """运行时练习集登记表：只含 ID、显示名与模块路径，不含任何词表数据。

    默认集用静态导入路径，命名集用动态导入路径；首屏只加载选中集的索引，
    不会因为多一个练习集就多下载一份词表。registry 为 None 时不生成该文件，
    保持无第二集时的产物清单逐字节不变。
    """
    lines = ['// 构建期生成的练习集登记表：运行时只用它定位各集的索引 / 分片加载表。']
    lines.append(f'export const DEFAULT_DECK_ID={js_json(DEFAULT_SET_ID)};')
    entries = [{
        'id': DEFAULT_SET_ID,
        'name': {'zh': 'Kaishi 1.5k', 'en': 'Kaishi 1.5k'},
        'indexUrl': '../deck-index.js',
        'loaderUrl': '../deck-slices/loader.js',
        'fullUrl': '../deck.js',
        'audioNamespace': '',
        'sample': False,
        'contentLanguages': list(DEFAULT_CONTENT_LANGUAGES),
    }]
    # 按登记表声明顺序输出，不排序：顺序就是练习集选择器里的展示顺序，
    # eggrolls 按 N5→N1 难度曲线登记（ADR-0013）。sorted() 会把它变成字母序
    # n1-high…n5，等于把难度曲线倒过来。
    for set_id in (registry or {}):
        entry_spec = registry[set_id]
        entries.append({
            'id': set_id,
            'name': entry_spec.get('name') or {'zh': set_id, 'en': set_id},
            'indexUrl': f'../decks/{set_id}/deck-index.js',
            'loaderUrl': f'../decks/{set_id}/deck-slices/loader.js',
            'fullUrl': f'../decks/{set_id}/deck.js',
            'audioNamespace': entry_spec['audioNamespace'],
            'sample': bool(entry_spec.get('sample')),
            'contentLanguages': entry_spec.get('contentLanguages') or ['zh-CN'],
        })
    lines.append('export const DECKS=' + js_json(entries) + ';')
    return '\n'.join(lines) + '\n'


def set_audio_module(set_id):
    """命名空间练习集的 audio.js：从本集 index 导入 DECK_SET_ID，按集解析音频目录。

    默认集直接用 build/modules/audio.js 原文（逐字节不变）。命名集的副本只改录音
    地址解析，并把共享模块的相对导入改回 assets/modules/，避免重复复制整个模块图。
    """
    src = (MODULES_SOURCE / 'audio.js').read_text(encoding='utf-8')
    src = src.replace("import {LANG} from './state.js';",
                      "import {LANG} from '../../modules/state.js';")
    src = src.replace("import {plain} from './util.js';",
                      "import {plain} from '../../modules/util.js';")
    src = src.replace("import {senseSentence} from './i18n.js';",
                      "import {senseSentence} from '../../modules/i18n.js';")
    # 共享 audio.js 从 deck.js 取当前集 ID；本副本固定从本集 index 取，
    # 并显式写出命名空间的地址解析，便于构建期核对录音目录。
    old_import = "import {DECK_SET_ID} from './deck.js';"
    new_import = "import {DECK_SET_ID} from '../deck-index.js';"
    if old_import not in src:
        raise ValueError('audio.js 的练习集上下文接缝已变化，无法生成命名空间集副本')
    src = src.replace(old_import, new_import)
    old = "  ? 'assets/audio/' + key + '.mp3'\n  : 'assets/decks/' + DECK_SET_ID + '/audio/' + key + '.mp3';"
    new = "  ? 'assets/audio/' + key + '.mp3'\n  : 'assets/decks/' + DECK_SET_ID + '/audio/' + key + '.mp3';"
    if old not in src:
        raise ValueError('audio.js 的录音地址接缝已变化，无法生成命名空间集副本')
    return src.encode('utf-8')


def check_set_budget(files, index_rel, slice_dir, prefix, word_count):
    """命名空间练习集的 gzip 预算：分片沿用默认集阈值，索引按词数等比放宽。

    默认集的索引阈值（25 KB）是按 1476 词调的（实测 13.7 B/词）。清单导入的集索引
    成本更高：eggrolls 的读音数组另存完整假名，多数词读音与词头不同（19.0 B/词），
    2157 词的 n1-low 索引 41 KB 就顶穿了按 1476 词定的那条线。索引体积与词数基本
    线性相关，所以按实测的每词上限折算，而不是整体抬高默认集的阈值——后者会让默认
    集回归时悄悄变大而不报警。

    分片预算不放宽：分片体积取决于每片词数（SLICE_SIZE 固定 250），与总词数无关，
    实测各集单片 21–23 KB、总量最大 188 KB，都在原阈值内。
    """
    size = len(gzip.compress(files[index_rel]))
    index_budget = max(SET_INDEX_BUDGET_BYTES, word_count * SET_INDEX_BYTES_PER_WORD)
    if size >= index_budget:
        raise ValueError(f'{index_rel} gzip {size} 字节超出 {index_budget // 1024} KB 预算'
                         f'（{word_count} 词 × {SET_INDEX_BYTES_PER_WORD} B/词）')
    total = 0
    for rel in sorted(files):
        if rel.startswith(slice_dir + '/slice-') and rel.endswith('.js'):
            size = len(gzip.compress(files[rel]))
            total += size
            if size >= 35 * 1024:
                raise ValueError(f'{rel} gzip {size} 字节超出 35 KB 预算')
    if total >= 200 * 1024:
        raise ValueError(f'{prefix} 分片总量 gzip {total} 字节超出 200 KB 预算')


def check_gzip_budget(files):
    """体积预算：索引 < 25 KB gzip，单片 < 35 KB，分片总量 < 200 KB。

    首屏只下载索引；判定页按需加载分片，全量词表留作回退。
    """
    index = files['assets/deck-index.js']
    size = len(gzip.compress(index))
    if size >= 25 * 1024:
        raise ValueError(f'索引 gzip {size} 字节超出 25 KB 预算')

    total = 0
    for rel in sorted(files):
        if rel.startswith(SLICE_DIR + '/slice-') and rel.endswith('.js'):
            size = len(gzip.compress(files[rel]))
            total += size
            if size >= 35 * 1024:
                raise ValueError(f'{rel} gzip {size} 字节超出 35 KB 预算')
    if total >= 200 * 1024:
        raise ValueError(f'分片总量 gzip {total} 字节超出 200 KB 预算')


def write_site(data_dir, out_dir):
    """把源数据与页面源文件组装成站点：dist/index.html + dist/assets/*。

    增量写产物：内容相同的文件原样保留，只有变化的文件才落盘；上次构建残留的
    多余文件（包括数据里已删除的录音）才删除。1490 段录音不会因为重跑构建被
    批量删除再复制一遍，输出目录本身也保持不变。
    """
    files, n_deck, n_audio, version = site_outputs(data_dir)
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)

    for rel, blob in files.items():
        target = out / rel
        # 先比大小再读内容：未变的录音在这里就被排除，不把 43 MB 音频读进内存。
        # 大小相同才逐字节比对，确保内容真的没变（防止同长度但内容不同的漂移）。
        if target.is_file() and not target.is_symlink():
            try:
                if target.stat().st_size == len(blob) and target.read_bytes() == blob:
                    continue
            except OSError:
                pass
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(blob)

    # 自底向上清理：先删不再需要的旧文件，再收掉因此空掉的旧目录。
    # 正常构建没有可删文件，这段不会碰任何未变的录音。
    expected_dirs = {str(Path(rel).parent) for rel in files}
    for path in sorted(out.rglob('*'), key=lambda p: len(p.parts), reverse=True):
        rel = path.relative_to(out).as_posix()
        if path.is_symlink() or path.is_file():
            if rel not in files:
                path.unlink()
        elif path.is_dir() and rel not in expected_dirs and not any(path.iterdir()):
            path.rmdir()
    return n_deck, n_audio, version


def run_site(argv):
    ap = argparse.ArgumentParser(
        prog='build.py site', description='从 data/ 与 build/ 生成站点（纯 Python，无外部依赖）')
    ap.add_argument('--data', default='data', help='源数据目录，默认 data')
    ap.add_argument('--out', default='dist', help='输出目录，默认 dist')
    args = ap.parse_args(argv)

    try:
        n_deck, n_audio, version = write_site(args.data, args.out)
    except (ValueError, OSError) as e:
        sys.exit(str(e))
    write_build_stamp(Path(args.out), Path(args.data))
    print(f'完成：{args.out}，{n_deck} 个词条，{n_audio} 段录音，数据版本 {version}')


def build_stamp_path(out_dir):
    """构建指纹文件：本次构建读过的源文件里最新的 mtime。

    产物是变换过的（注释被剥掉、模块被复制），拿产物 mtime 与源文件比不可靠；
    增量构建更是只在内容变化时才写盘，没变的产物天然更旧。所以在构建成功时把
    「此刻最新的源文件 mtime」记下来，测试前置拿它和当前源文件比——源文件在那之后
    又改过，就是产物过期。

    落在产物目录之外：`dist/` 下的每个文件都被构建测试逐一点名断言，指纹是构建的
    元信息而不是站点产物，混进去会污染产物清单。
    """
    return Path(out_dir).parent / '.build-stamp'


def newest_source_mtime(build_dir=HERE, data_dir=None):
    """构建真正读过的源文件里最新的 mtime（不含 build/tests：测试源码不进产物）。"""
    roots = [Path(build_dir)]
    if data_dir is not None:
        roots.append(Path(data_dir))
    newest = 0.0
    for root in roots:
        for path in Path(root).rglob('*'):
            if '__pycache__' in path.parts or 'tests' in path.parts or not path.is_file():
                continue
            newest = max(newest, path.stat().st_mtime)
    return newest


def write_build_stamp(out_dir, data_dir):
    """构建成功后落盘指纹；失败时不留旧指纹误导测试前置。"""
    stamp = build_stamp_path(out_dir)
    try:
        stamp.write_text(f'{newest_source_mtime(HERE, data_dir):.6f}\n', encoding='utf-8')
    except OSError:
        pass


def run_data(argv):
    ap = argparse.ArgumentParser(
        prog='build.py data',
        description='从已生成的页面或卡包抽取可提交的源数据（deck.json + audio/<key>.mp3）')
    source = ap.add_mutually_exclusive_group()
    source.add_argument('--from-html', help='已生成的旧版单文件页面（一次性迁移用）')
    source.add_argument('--zh-apkg', help='中文牌组文件路径（.apkg）')
    source.add_argument('--manifest', help='练习集清单（manifest.json）；声明来源、字段影射、子卡组与能力')
    ap.add_argument('--subdeck', help='从卡包中只导入指定子卡组（配合 --manifest）')
    ap.add_argument('--set-id', help='写成命名空间练习集：<out>/decks/<id>/（配合 --manifest）')
    ap.add_argument('--apkg',
                    help='覆盖清单声明的 source.apkg（配合 --manifest）：清单只写文件名，'
                         '真实卡包路径由命令行传入，不入库')
    ap.add_argument('--en-apkg', help='英文牌组文件路径（.apkg），用于附加英文义项')
    ap.add_argument('--bitrate', default='24k', help='从卡包转码录音时的码率，默认 24k')
    ap.add_argument('--out', default='data', help='输出目录，默认 data')
    args = ap.parse_args(argv)

    if not (args.from_html or args.zh_apkg or args.manifest):
        ap.error('需要中文数据来源：--from-html、--zh-apkg 或 --manifest')
    if args.subdeck and not args.manifest:
        ap.error('--subdeck 需要配合 --manifest 使用')
    if args.set_id is not None and not args.manifest:
        ap.error('--set-id 需要配合 --manifest 使用')
    if args.apkg and not args.manifest:
        ap.error('--apkg 需要配合 --manifest 使用')
    if args.set_id is not None:
        err = deck_manifest.validate_set_id(args.set_id)
        if err:
            sys.exit(err)
    # 命名空间的清单里声明的 ID 必须与 --set-id 一致：防止把 A 集数据写成 B 集目录。
    if args.manifest and args.set_id is not None:
        spec = deck_manifest.load_manifest(args.manifest)
        if spec['id'] != args.set_id:
            sys.exit(f'练习集 ID 不一致：清单声明 {spec["id"]}，--set-id 为 {args.set_id}')
    try:
        if args.manifest:
            # 清单路径是展开阶段的新入口：按影射读取字段、筛子卡组、产出结构化义项。
            # 录音按 --bitrate 转码成单声道 22.05kHz（与中文卡包路径同一套 ffmpeg 逻辑），
            # 键已是媒体序号字符串。
            deck, audio = load_from_manifest(args.manifest, args.subdeck, args.set_id,
                                             args.apkg, args.bitrate)
        else:
            if args.zh_apkg:
                deck, audio = load_zh_apkg(args.zh_apkg, args.bitrate)
            else:
                deck, audio = read_page_data(Path(args.from_html).read_text(encoding='utf-8'))
            # 两条旧来源都把录音以 data URL 交出，落盘前统一还原成 mp3 字节
            audio = {key: decode_audio(key, url) for key, url in audio.items()}

        if args.en_apkg:
            notes = apkg.read_notes(args.en_apkg)
            deck, unmatched = attach_english(deck, group_english(notes))
            for word in unmatched:
                print(f'警告：英文词条「{word}」在中文数据中没有对应词头，已跳过')
    except (apkg.ApkgError, deck_manifest.ManifestError, ValueError, OSError) as e:
        sys.exit(str(e))

    # --set-id 把本次导入写成命名空间练习集：<out>/decks/<id>/；不带它时保持旧布局
    out_dir = args.out
    if args.set_id is not None:
        out_dir = str(Path(args.out) / 'decks' / args.set_id)
    write_data(deck, audio, out_dir)
    if args.set_id is not None:
        register_set(args.out, args.set_id,
                     content_languages=spec['capabilities']['contentLanguages'])
    print(f'完成：{out_dir}，{len(deck)} 个词条，{len(audio)} 段录音')


COMMANDS = {'data': run_data, 'site': run_site}


def main(argv=None):
    """按第一个参数分派子命令；缺失或未知子命令直接失败，不做任何构建。"""
    argv = sys.argv[1:] if argv is None else argv
    if not argv or argv[0] not in COMMANDS:
        sys.exit(f'用法：build.py {{{"|".join(COMMANDS)}}} ...\n'
                 '  data  从已生成的页面或卡包抽取可提交的源数据（data/）\n'
                 '  site  从 data/ 与 build/ 组装站点（dist/）')
    return COMMANDS[argv[0]](argv[1:])


if __name__ == '__main__':
    main()
