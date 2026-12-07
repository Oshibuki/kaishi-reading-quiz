#!/usr/bin/env python3
"""构建 Kaishi 读音练习的源数据与页面。

用法：
    # 从已生成的页面抽取可提交的源数据（data/deck.json + data/audio/<key>.mp3）
    python3 build/build.py data --from-html index.html

    # 从 data/ 与 build/ 组装站点：dist/index.html + 外置样式/脚本/数据模块 + 逐段录音
    python3 build/build.py site

    # 从已生成的页面出发，附加英文义项（单文件构建）
    python3 build/build.py --zh-html index.html --en-apkg "Kaishi.1.5k.v2.4.3.apkg" -o index.html

    # 只从中文卡包重新生成（旧用法）
    python3 build/build.py "Kaishi 1.5k zh-CN.apkg" -o index.html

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
    # 单声道、22.05kHz，把体积压到能放进单个 HTML 文件里
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', str(src),
                    '-ac', '1', '-ar', '22050', '-b:a', bitrate, str(dst)], check=True)


def load_zh_apkg(apkg_path, bitrate):
    """从中文 .apkg 生成 (deck, audio)，保持原有行为。"""
    if not shutil.which('ffmpeg'):
        raise apkg.ApkgError('需要先安装 ffmpeg（https://ffmpeg.org/）')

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
            key = n['aud'] if n['aud'] is not None and str(n['aud']) in audio else None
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


def write_page(deck, audio, output):
    """把数据注入页面源文件，内联回单个自包含页面。

    页面源文件分三份：index.html 是外壳，app.css 是样式，app.js 是脚本（含数据占位符）。
    DECK/AUDIO 是牌组数据，ALIASES 是唯一的别名表来源。
    """
    shell = (HERE / 'index.html').read_text(encoding='utf-8')
    css = (HERE / 'app.css').read_text(encoding='utf-8')
    app = (HERE / 'app.js').read_text(encoding='utf-8')
    assert shell.count('/*__CSS__*/') == 1, '页面外壳中缺少 /*__CSS__*/ 占位符'
    assert shell.count('/*__APP__*/') == 1, '页面外壳中缺少 /*__APP__*/ 占位符'
    assert app.count('/*__DATA__*/') == 1, '脚本中缺少 /*__DATA__*/ 占位符'
    data_js = (f'const DECK={js_json(deck)};\n'
               f'const AUDIO={js_json(audio)};\n'
               f'const ALIASES={js_json(ALIASES)};')
    # 占位符按整行替换（连同其后的换行）：源文件本身以换行结尾，这样拼回去不会多出空行
    page = (shell
            .replace('/*__CSS__*/\n', css)
            .replace('/*__APP__*/\n', app.replace('/*__DATA__*/', data_js)))
    Path(output).write_text(page, encoding='utf-8')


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


def write_site(data_dir, out_dir):
    """把源数据与页面源文件组装成站点：dist/index.html + dist/assets/*。

    先把所有输入读齐再动输出目录，任何一步失败都不会留下半成品。
    """
    data, out = Path(data_dir), Path(out_dir)
    shell = (HERE / 'index.html').read_text(encoding='utf-8')
    css = (HERE / 'app.css').read_text(encoding='utf-8')
    app = (HERE / 'app.js').read_text(encoding='utf-8')
    if app.count('/*__DATA__*/') != 1:
        raise ValueError('脚本中缺少 /*__DATA__*/ 占位符')
    page = site_page(shell)
    deck = json.loads((data / 'deck.json').read_text(encoding='utf-8'))
    audio = sorted(p.name for p in (data / 'audio').glob('*.mp3'))

    # 产物不提交，每次整目录重建：旧的资源不会残留
    if out.exists():
        shutil.rmtree(out)
    assets = out / 'assets'
    (assets / 'audio').mkdir(parents=True)

    (out / 'index.html').write_text(page, encoding='utf-8')
    (assets / 'app.css').write_text(css, encoding='utf-8')
    (assets / 'app.js').write_text(app.replace('/*__DATA__*/', DATA_IMPORT), encoding='utf-8')
    (assets / 'deck.js').write_text(deck_js(deck), encoding='utf-8')
    for name in audio:
        shutil.copyfile(data / 'audio' / name, assets / 'audio' / name)
    return len(deck), len(audio)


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
        prog='build.py data', description='从已生成的页面抽取可提交的源数据')
    ap.add_argument('--from-html', required=True, help='已生成的单文件页面')
    ap.add_argument('--out', default='data', help='输出目录，默认 data')
    args = ap.parse_args(argv)

    try:
        deck, audio = read_page_data(Path(args.from_html).read_text(encoding='utf-8'))
        audio = {key: decode_audio(key, url) for key, url in audio.items()}
    except (ValueError, OSError) as e:
        sys.exit(str(e))

    write_data(deck, audio, args.out)
    print(f'完成：{args.out}，{len(deck)} 个词条，{len(audio)} 段录音')


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    if argv and argv[0] == 'data':
        return run_data(argv[1:])
    if argv and argv[0] == 'site':
        return run_site(argv[1:])

    ap = argparse.ArgumentParser(description='生成 Kaishi 读音练习页面')
    ap.add_argument('apkg', nargs='?', help='中文牌组文件路径（.apkg），旧用法')
    ap.add_argument('--zh-html', help='从已生成的页面读取中文 DECK/AUDIO')
    ap.add_argument('--en-apkg', help='英文牌组文件路径（.apkg），用于附加英文义项')
    ap.add_argument('-o', '--output', default='index.html', help='输出文件，默认 index.html')
    ap.add_argument('--bitrate', default='24k', help='录音码率，默认 24k')
    args = ap.parse_args()

    if args.apkg and args.zh_html:
        ap.error('不能同时指定中文卡包和 --zh-html')
    if not args.apkg and not args.zh_html:
        ap.error('需要中文输入：中文卡包或 --zh-html')

    try:
        if args.zh_html:
            deck, audio = read_page_data(Path(args.zh_html).read_text(encoding='utf-8'))
        else:
            deck, audio = load_zh_apkg(args.apkg, args.bitrate)

        if args.en_apkg:
            notes = apkg.read_notes(args.en_apkg)
            merged, unmatched = attach_english(deck, group_english(notes))
            deck = merged
            for word in unmatched:
                print(f'警告：英文词条「{word}」在中文数据中没有对应词头，已跳过')
    except (apkg.ApkgError, ValueError, OSError) as e:
        sys.exit(str(e))

    write_page(deck, audio, args.output)
    print(f'完成：{args.output}，{len(deck)} 个词条，{len(audio)} 段录音')


if __name__ == '__main__':
    main()
