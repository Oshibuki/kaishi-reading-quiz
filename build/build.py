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
import json
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import apkg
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
# app.js 里数据占位符的位置改放导入语句：DECK/ALIASES 来自 deck.js，录音按需从 assets/audio/ 取
DATA_IMPORT = "import {DECK, ALIASES} from './deck.js';"
# 调度器是提交进 build/vendor/ 的 ESM 产物：原样复制进 assets/vendor/，页面按相对路径取
FSRS_SOURCE = HERE / 'vendor' / 'fsrs.esm.js'
FSRS_PLACEHOLDER = '/*__FSRS__*/'
# 立绘背景图：透明 WebP，随站点复制到 assets/art/，由 CSS 作为视图背景引用
ART_SOURCE = HERE / 'art'
# app.js 里调度器占位符的位置改放导入语句：评分只用到建参数、建卡、两档评分与状态枚举
FSRS_IMPORT = ("import {fsrs, generatorParameters, createEmptyCard, Rating, State} "
               "from './vendor/fsrs.esm.js';")


def site_page(shell):
    """页面外壳 → 站点外壳：结构与文案留在 HTML 里，样式和脚本改成外置引用。"""
    for pattern, placeholder in ((CSS_PLACEHOLDER, '/*__CSS__*/'),
                                 (APP_PLACEHOLDER, '/*__APP__*/')):
        if len(pattern.findall(shell)) != 1:
            raise ValueError(f'页面外壳中缺少 {placeholder} 占位符')
    return CSS_PLACEHOLDER.sub(CSS_LINK, APP_PLACEHOLDER.sub(APP_SCRIPT, shell))


def deck_js(deck):
    """数据模块：DECK 与 ALIASES 用 export 暴露，不再有 AUDIO 映射。"""
    return (f'export const DECK={js_json(deck)};\n'
            f'export const ALIASES={js_json(ALIASES)};\n')


def site_outputs(data_dir):
    """把全部输入读齐，算出「产物相对路径 -> 字节」清单。

    读输入放在动输出目录之前：缺文件、占位符不对等错误不会留下半成品。
    """
    data = Path(data_dir)
    shell = (HERE / 'index.html').read_text(encoding='utf-8')
    css = (HERE / 'app.css').read_text(encoding='utf-8')
    app = (HERE / 'app.js').read_text(encoding='utf-8')
    if app.count('/*__DATA__*/') != 1:
        raise ValueError('脚本中缺少 /*__DATA__*/ 占位符')
    if app.count(FSRS_PLACEHOLDER) != 1:
        raise ValueError(f'脚本中缺少 {FSRS_PLACEHOLDER} 占位符')
    page = site_page(shell)
    deck = json.loads((data / 'deck.json').read_text(encoding='utf-8'))
    audio = sorted(p.name for p in (data / 'audio').glob('*.mp3'))
    fsrs = FSRS_SOURCE.read_bytes()
    art = {p.name: p.read_bytes() for p in sorted(ART_SOURCE.glob('*.webp'))}

    files = {
        'index.html': page.encode('utf-8'),
        'assets/app.css': css.encode('utf-8'),
        'assets/app.js': app.replace(FSRS_PLACEHOLDER, FSRS_IMPORT)
                            .replace('/*__DATA__*/', DATA_IMPORT).encode('utf-8'),
        'assets/deck.js': deck_js(deck).encode('utf-8'),
        f'assets/vendor/{FSRS_SOURCE.name}': fsrs,
    }
    for name, blob in art.items():
        files[f'assets/art/{name}'] = blob
    # 录音逐段读进清单：比对时以内容为准，源文件的 mtime 变了但内容没变也不写
    for name in audio:
        files[f'assets/audio/{name}'] = (data / 'audio' / name).read_bytes()
    return files, len(deck), len(audio)


def write_site(data_dir, out_dir):
    """把源数据与页面源文件组装成站点：dist/index.html + dist/assets/*。

    增量写产物：内容相同的文件原样保留，只有变化的文件才落盘；上次构建残留的
    多余文件（包括数据里已删除的录音）才删除。1490 段录音不会因为重跑构建被
    批量删除再复制一遍，输出目录本身也保持不变。
    """
    files, n_deck, n_audio = site_outputs(data_dir)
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
    return n_deck, n_audio


def run_site(argv):
    ap = argparse.ArgumentParser(
        prog='build.py site', description='从 data/ 与 build/ 生成站点（纯 Python，无外部依赖）')
    ap.add_argument('--data', default='data', help='源数据目录，默认 data')
    ap.add_argument('--out', default='dist', help='输出目录，默认 dist')
    args = ap.parse_args(argv)

    try:
        n_deck, n_audio = write_site(args.data, args.out)
    except (ValueError, OSError) as e:
        sys.exit(str(e))
    print(f'完成：{args.out}，{n_deck} 个词条，{n_audio} 段录音')


def run_data(argv):
    ap = argparse.ArgumentParser(
        prog='build.py data',
        description='从已生成的页面或卡包抽取可提交的源数据（deck.json + audio/<key>.mp3）')
    source = ap.add_mutually_exclusive_group()
    source.add_argument('--from-html', help='已生成的旧版单文件页面（一次性迁移用）')
    source.add_argument('--zh-apkg', help='中文牌组文件路径（.apkg）')
    ap.add_argument('--en-apkg', help='英文牌组文件路径（.apkg），用于附加英文义项')
    ap.add_argument('--bitrate', default='24k', help='从卡包转码录音时的码率，默认 24k')
    ap.add_argument('--out', default='data', help='输出目录，默认 data')
    args = ap.parse_args(argv)

    if not (args.from_html or args.zh_apkg):
        ap.error('需要中文数据来源：--from-html 或 --zh-apkg')

    try:
        if args.zh_apkg:
            deck, audio = load_zh_apkg(args.zh_apkg, args.bitrate)
        else:
            deck, audio = read_page_data(Path(args.from_html).read_text(encoding='utf-8'))
        # 两条来源都把录音以 data URL 交出，落盘前统一还原成 mp3 字节
        audio = {key: decode_audio(key, url) for key, url in audio.items()}

        if args.en_apkg:
            notes = apkg.read_notes(args.en_apkg)
            deck, unmatched = attach_english(deck, group_english(notes))
            for word in unmatched:
                print(f'警告：英文词条「{word}」在中文数据中没有对应词头，已跳过')
    except (apkg.ApkgError, ValueError, OSError) as e:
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
