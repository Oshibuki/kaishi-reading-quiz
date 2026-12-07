#!/usr/bin/env python3
"""把 Anki 牌组（.apkg）转换为单个 HTML 读音练习页面。

用法：
    # 从已生成的页面出发，附加英文义项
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
import sqlite3
import subprocess
import sys
import tempfile
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import apkg
from merge import attach_english, group_english
from text import clean, js_json, read_page_data

FIELDS = ['Word', 'Word Reading', 'Word Meaning', 'Word Audio', 'Notes',
          'Frequency', 'Pos', 'Sentence', 'Sentence Meaning']
HERE = Path(__file__).resolve().parent


def find_collection(root):
    for name in ('collection.anki2', 'collection.anki21'):
        if (root / name).exists():
            return root / name
    raise apkg.ApkgError('未找到 collection.anki2：目前只支持 Anki 2.1 旧格式的 .apkg')


def read_zh_apkg_notes(db_path):
    con = sqlite3.connect(db_path)
    try:
        return [dict(zip(FIELDS, flds.split('\x1f')))
                for (flds,) in con.execute('select flds from notes')]
    finally:
        con.close()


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

        notes = read_zh_apkg_notes(find_collection(tmp))
        media = json.loads((tmp / 'media').read_text(encoding='utf-8'))
        name_to_idx = {name: int(idx) for idx, name in media.items()}
        for n in notes:
            m = re.match(r'\[sound:(.+?)\]', n['Word Audio'])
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
            senses.append([clean(n['Word Reading']), clean(n['Word Meaning']), clean(n['Pos']),
                           clean(n['Notes']), clean(n['Sentence']), clean(n['Sentence Meaning']),
                           key, int(n['Frequency'] or 99999)])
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
    template = (HERE / 'template.html').read_text(encoding='utf-8')
    assert template.count('/*__DATA__*/') == 1, '模板中缺少 /*__DATA__*/ 占位符'
    data_js = f"const DECK={js_json(deck)};\nconst AUDIO={js_json(audio)};"
    Path(output).write_text(template.replace('/*__DATA__*/', data_js), encoding='utf-8')


def main():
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
