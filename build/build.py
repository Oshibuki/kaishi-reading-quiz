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


def load_from_manifest(manifest_path, subdeck=None):
    """按练习集清单读取卡包并生成词条；音频路径暂不改动（后续 ticket）。"""
    spec = deck_manifest.load_manifest(manifest_path)
    source = spec['source']['apkg']
    apkg_path = Path(source)
    if not apkg_path.is_absolute():
        apkg_path = spec['_dir'] / apkg_path
    notes = deck_manifest.read_notes_with_subdeck(
        apkg_path, spec['fields'], spec['subdeck']['rule'],
        spec['subdeck'].get('tagPrefix', ''))
    return deck_manifest.build_deck(notes, spec, subdeck)


def decode_audio(key, url):
    """把页面里的录音 data URL 还原成 mp3 字节；键同时是文件名，只接受数字。"""
    if not re.fullmatch(r'\d+', key):
        raise ValueError(f'录音键「{key}」不是数字，无法用作文件名')
    if not url.startswith(AUDIO_DATA_URL_PREFIX):
        raise ValueError(f'录音 {key} 不是 base64 编码的 mp3 data URL')
    return base64.b64decode(url[len(AUDIO_DATA_URL_PREFIX):])


def write_data(deck, audio, out_dir):
    """把词条与录音写成可提交的源数据：deck.json 与 audio/<key>.mp3。"""
    out = Path(out_dir)
    audio_dir = out / 'audio'
    audio_dir.mkdir(parents=True, exist_ok=True)
    (out / 'deck.json').write_text(dump_deck(deck), encoding='utf-8')
    for key, blob in audio.items():
        (audio_dir / f'{key}.mp3').write_bytes(blob)
    # 清理不再出现在数据里的旧录音，让 audio/ 与数据一一对应
    for stale in audio_dir.glob('*.mp3'):
        if stale.stem not in audio:
            stale.unlink()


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


def data_version(data_dir):
    """数据版本号：deck.json 内容哈希前 8 位。索引、全量词表与分片都带它，版本不一致即视为不可用。"""
    raw = (Path(data_dir) / 'deck.json').read_bytes()
    return hashlib.sha256(raw).hexdigest()[:8]


def deck_js(deck, version):
    """全量词表模块：DECK / ALIASES 与数据版本号。判定页与回退路径按需加载它。"""
    return (f'export const DECK_VERSION={js_json(version)};\n'
            f'export const DECK={js_json(deck)};\n'
            f'export const ALIASES={js_json(ALIASES)};\n')


def deck_index_rows(deck):
    """索引行：[词头, 受容读音, 词频, 英文词形或空, 首义项录音键]，不含义项与英文义项。

    英文词形与词头相同时留空（实测 1476 条里只有 1 条不同），进一步压缩体积。
    """
    rows = []
    for d in deck:
        ew = d.get('ew')
        key = d['r'][0][6] if d.get('r') else None
        rows.append([d['w'], d['a'], d['f'], ew if ew and ew != d['w'] else '', key])
    return rows


def deck_index_js(deck, version):
    """轻量词表索引模块：首页、统计、待复习清单与开始一轮只依赖它，首屏不再下载全量词表。

    ALIASES 一并放在索引里：规范词头归并只此一份，且只有一条别名，体积可忽略。
    """
    return (f'export const DECK_VERSION={js_json(version)};\n'
            f'export const ALIASES={js_json(ALIASES)};\n'
            f'export const DECK_INDEX={js_json(deck_index_rows(deck))};\n')


# 词条分片（ticket 08）：判定页按需加载，每片只存 {中文义项, 英文义项}，按位置与索引对齐
SLICE_SIZE = 250
SLICE_DIR = 'assets/deck-slices'


def slice_rows(deck, number):
    """第 number 片（0 起）：只存 [中文义项, 英文义项]，位置与索引一一对齐。"""
    start = number * SLICE_SIZE
    return [[deck[i]['r'], deck[i].get('e')] for i in range(start, min(start + SLICE_SIZE, len(deck)))]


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
        if rows[0][0] != first['r']:
            raise ValueError(f'第 {n} 片首词义项与索引不对齐')
        # 逐字比对首义项读音与索引受容读音；多读音用同样的分隔符拆开，
        # 只比首字符无法发现「なに」被写成「なん」这类漂移
        first_readings = re.split(r'[・／/、，,]', rows[0][0][0][0])
        if first_readings != index_rows[n * SLICE_SIZE][1]:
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


def site_outputs(data_dir):
    """把全部输入读齐，算出「产物相对路径 -> 字节」清单。

    读输入与模块图校验都放在动输出目录之前：缺文件、入口残留占位符、
    模块目录为空、依赖方向违规或存在环等错误都不会留下半成品。
    """
    data = Path(data_dir)
    shell = (HERE / 'index.html').read_text(encoding='utf-8')
    css = (HERE / 'app.css').read_text(encoding='utf-8')
    app = (HERE / 'app.js').read_text(encoding='utf-8')
    for placeholder in PLACEHOLDERS:
        if placeholder in app:
            raise ValueError(f'入口脚本中残留 {placeholder}：应直接 import 对应模块')
    modules = sorted(MODULES_SOURCE.glob('*.js'))
    if not modules:
        raise ValueError(f'缺少模块目录：{MODULES_SOURCE}')
    page = site_page(shell)
    deck = json.loads((data / 'deck.json').read_text(encoding='utf-8'))
    audio = sorted(p.name for p in (data / 'audio').glob('*.mp3'))
    fsrs = FSRS_SOURCE.read_bytes()
    version = data_version(data)

    files = {
        'index.html': page.encode('utf-8'),
        'assets/app.css': css.encode('utf-8'),
        'assets/app.js': app.encode('utf-8'),
        'assets/deck-index.js': deck_index_js(deck, version).encode('utf-8'),
        'assets/deck.js': deck_js(deck, version).encode('utf-8'),
        f'assets/vendor/{FSRS_SOURCE.name}': fsrs,
    }
    for module in modules:
        files[f'{MODULES_TARGET}/{module.name}'] = module.read_bytes()
    # 词条分片：判定页按需加载，每片只存义项与英文义项；显式加载表不拼接路径
    slice_count = (len(deck) + SLICE_SIZE - 1) // SLICE_SIZE
    slices = [slice_rows(deck, n) for n in range(slice_count)]
    for n, rows in enumerate(slices):
        files[f'{SLICE_DIR}/slice-{n:02d}.js'] = slice_js(rows, version, n).encode('utf-8')
    files[f'{SLICE_DIR}/loader.js'] = slice_loader_js(slice_count, version).encode('utf-8')
    # 录音逐段读进清单：比对时以内容为准，源文件的 mtime 变了但内容没变也不写
    for name in audio:
        files[f'assets/audio/{name}'] = (data / 'audio' / name).read_bytes()

    check_placeholders(files)
    check_ui_no_redundant_titles(files)
    check_module_layers(module_graph(files))
    check_data_consistency(deck, deck_index_rows(deck), slices)
    check_gzip_budget(files)
    return files, len(deck), len(audio), version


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
        if target.is_file() and not target.is_symlink() and target.read_bytes() == blob:
            continue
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
    print(f'完成：{args.out}，{n_deck} 个词条，{n_audio} 段录音，数据版本 {version}')


def run_data(argv):
    ap = argparse.ArgumentParser(
        prog='build.py data',
        description='从已生成的页面或卡包抽取可提交的源数据（deck.json + audio/<key>.mp3）')
    source = ap.add_mutually_exclusive_group()
    source.add_argument('--from-html', help='已生成的旧版单文件页面（一次性迁移用）')
    source.add_argument('--zh-apkg', help='中文牌组文件路径（.apkg）')
    source.add_argument('--manifest', help='练习集清单（manifest.json）；声明来源、字段影射、子卡组与能力')
    ap.add_argument('--subdeck', help='从卡包中只导入指定子卡组（配合 --manifest）')
    ap.add_argument('--en-apkg', help='英文牌组文件路径（.apkg），用于附加英文义项')
    ap.add_argument('--bitrate', default='24k', help='从卡包转码录音时的码率，默认 24k')
    ap.add_argument('--out', default='data', help='输出目录，默认 data')
    args = ap.parse_args(argv)

    if not (args.from_html or args.zh_apkg or args.manifest):
        ap.error('需要中文数据来源：--from-html、--zh-apkg 或 --manifest')
    if args.subdeck and not args.manifest:
        ap.error('--subdeck 需要配合 --manifest 使用')

    try:
        if args.manifest:
            # 清单路径是展开阶段的新入口：按影射读取字段、筛子卡组、产出结构化义项。
            # 这一步不转码音频（后续 ticket 处理命名空间），audio 为空。
            deck = load_from_manifest(args.manifest, args.subdeck)
            audio = {}
        elif args.zh_apkg:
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

    write_data(deck, audio, args.out)
    print(f'完成：{args.out}，{len(deck)} 个词条，{len(audio)} 段录音')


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
