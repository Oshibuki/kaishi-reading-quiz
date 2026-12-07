#!/usr/bin/env python3
"""把 Anki 牌组（.apkg）转换为单个 HTML 读音练习页面。

用法：
    python3 build/build.py "Kaishi 1.5k zh-CN.apkg" -o index.html

依赖：Python 3.8+（仅标准库）和命令行可用的 ffmpeg。
支持的格式：Anki 2.1 旧格式的 .apkg（包含 collection.anki2 与 JSON 格式的 media 文件）。
"""
import argparse
import base64
import collections
import html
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

FIELDS = ['Word', 'Word Reading', 'Word Meaning', 'Word Audio', 'Notes',
          'Frequency', 'Pos', 'Sentence', 'Sentence Meaning']
HERE = Path(__file__).resolve().parent


def clean(s):
    """只保留 <b>、</b>、<br> 三种标签，其余内容转义为纯文本，避免注入。"""
    out = []
    for part in re.split(r'(<b>|</b>|<br>)', s):
        if part in ('<b>', '</b>', '<br>'):
            out.append(part)
        else:
            text = html.unescape(re.sub(r'<[^>]*>', '', part))
            out.append(html.escape(text, quote=False))
    return ''.join(out).strip()


def js_json(obj):
    """序列化为 JS 字面量，并避免 </script> 等字符提前结束脚本标签。"""
    return (json.dumps(obj, ensure_ascii=False, separators=(',', ':'))
            .replace('<', '\\u003c')
            .replace('\u2028', '\\u2028'))


def find_collection(root):
    for name in ('collection.anki2', 'collection.anki21'):
        if (root / name).exists():
            return root / name
    sys.exit('未找到 collection.anki2：目前只支持 Anki 2.1 旧格式的 .apkg')


def read_notes(db_path):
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


def main():
    ap = argparse.ArgumentParser(description='生成 Kaishi 读音练习页面')
    ap.add_argument('apkg', help='牌组文件路径（.apkg）')
    ap.add_argument('-o', '--output', default='index.html', help='输出文件，默认 index.html')
    ap.add_argument('--bitrate', default='24k', help='录音码率，默认 24k')
    args = ap.parse_args()

    if not shutil.which('ffmpeg'):
        sys.exit('需要先安装 ffmpeg（https://ffmpeg.org/）')

    with tempfile.TemporaryDirectory() as tmp_str:
        tmp = Path(tmp_str)
        with zipfile.ZipFile(args.apkg) as z:
            z.extractall(tmp)

        notes = read_notes(find_collection(tmp))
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
                encode_audio(tmp / str(i), audio_dir / f'{i}.mp3', args.bitrate)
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

    template = (HERE / 'template.html').read_text(encoding='utf-8')
    assert template.count('/*__DATA__*/') == 1, '模板中缺少 /*__DATA__*/ 占位符'
    data_js = f"const DECK={js_json(deck)};\nconst AUDIO={js_json(audio)};"
    Path(args.output).write_text(template.replace('/*__DATA__*/', data_js), encoding='utf-8')
    print(f'完成：{args.output}，{len(deck)} 个词条，{len(audio)} 段录音')


if __name__ == '__main__':
    main()
