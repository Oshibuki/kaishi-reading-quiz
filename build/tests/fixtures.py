"""测试共用的输入夹具：伪造 .apkg、伪造旧版单文件页面。

只构造输入，不调用构建；断言留给各个 test_*.py。
"""
import json
import sqlite3
import subprocess
import tempfile
import zipfile
from pathlib import Path

# Kaishi 英文牌的 14 个字段，顺序与牌组定义一致（测试里会打乱写入顺序）
EN_FIELDS = ['Word', 'Word Reading', 'Word Meaning', 'Word Furigana',
             'Word Audio', 'Sentence', 'Sentence Meaning', 'Sentence Furigana',
             'Sentence Audio', 'Notes', 'Pitch Accent', 'Pitch Accent Notes',
             'Frequency', 'Picture']

# 打乱的字段顺序：如果实现依赖固定下标，测试就会失败
SHUFFLED_ORDER = ['Sentence Meaning', 'Word', 'Frequency', 'Word Reading',
                  'Word Meaning', 'Sentence', 'Notes', 'Word Furigana',
                  'Word Audio', 'Sentence Furigana', 'Sentence Audio',
                  'Pitch Accent', 'Pitch Accent Notes', 'Picture']


def note(**fields):
    base = {name: '' for name in EN_FIELDS}
    base.update(fields)
    return base


def _flds(fields, order):
    return '\x1f'.join(fields.get(name, '') for name in order)


def _write_new_format_collection(db_path, notes, order):
    con = sqlite3.connect(db_path)
    try:
        con.execute('create table notes (id integer primary key, mid integer, flds text)')
        con.execute('create table fields (ntid integer, ord integer, name text, config blob)')
        for ord_, name in enumerate(order):
            con.execute('insert into fields values (1, ?, ?, x\'00\')', (ord_, name))
        for i, fields in enumerate(notes):
            con.execute('insert into notes values (?, 1, ?)', (i + 1, _flds(fields, order)))
        con.commit()
    finally:
        con.close()


def _write_old_format_collection(db_path, notes, order):
    con = sqlite3.connect(db_path)
    try:
        con.execute('create table col (id integer primary key, models text)')
        con.execute('create table notes (id integer primary key, mid integer, flds text)')
        models = {1: {'id': 1, 'name': 'Kaishi 1.5k',
                      'flds': [{'name': name, 'ord': ord_} for ord_, name in enumerate(order)]}}
        con.execute('insert into col values (1, ?)', (json.dumps(models),))
        for i, fields in enumerate(notes):
            con.execute('insert into notes values (?, 1, ?)', (i + 1, _flds(fields, order)))
        con.commit()
    finally:
        con.close()


def make_new_apkg(path, notes, order):
    """新版卡包：collection.anki21b 为 zstd 压缩的 SQLite，collection.anki2 是占位。"""
    with tempfile.TemporaryDirectory() as td:
        td = Path(td)
        db = td / 'collection.sqlite'
        _write_new_format_collection(db, notes, order)
        packed = td / 'collection.anki21b'
        subprocess.run(['zstd', '-q', '-f', str(db), '-o', str(packed)], check=True, timeout=60)
        placeholder = td / 'collection.anki2'
        sqlite3.connect(placeholder).close()
        with zipfile.ZipFile(path, 'w') as z:
            z.write(packed, 'collection.anki21b')
            z.write(placeholder, 'collection.anki2')
            z.writestr('media', '{}')


def make_old_apkg(path, notes, order, media=None):
    """旧版卡包：collection.anki2 为普通 SQLite，字段名在 col.models 里。

    media 是 {包内文件名: 音频字节}；给了就按 Anki 的约定把序号当文件名写进包内，
    并写一份 media 映射表（序号 → 文件名），让 [sound:<名字>] 能解析成对应的包内序号。
    """
    with tempfile.TemporaryDirectory() as td:
        td = Path(td)
        db = td / 'collection.anki2'
        _write_old_format_collection(db, notes, order)
        with zipfile.ZipFile(path, 'w') as z:
            z.write(db, 'collection.anki2')
            if not media:
                z.writestr('media', '{}')
                return
            mapping = {}
            for idx, (name, blob) in enumerate(media.items()):
                z.writestr(str(idx), blob)
                mapping[str(idx)] = name
            z.writestr('media', json.dumps(mapping))


def zh_entry(word, reading, meaning, sense_reading=None, freq=19):
    """一个中文字段的词条，形状与 data/deck.json 一致。"""
    return {'w': word, 'a': [sense_reading or reading], 'f': freq,
            'r': [[reading, meaning, '名词', '', '<b>%s</b>はアンです。' % word,
                   '我是安。', None, freq]]}


def write_legacy_page(path, deck, audio=None):
    """写一个只含 DECK/AUDIO 的旧版单文件页面，作为 `data --from-html` 的输入。

    只经过页面公开的数据契约（DECK/AUDIO），与页面模板长什么样无关。
    """
    data = 'const DECK=%s;\nconst AUDIO=%s;\n' % (
        json.dumps(deck, ensure_ascii=False, separators=(',', ':')),
        json.dumps(audio or {}, ensure_ascii=False, separators=(',', ':')),
    )
    Path(path).write_text('<html><script>\n' + data + '</script></html>', encoding='utf-8')
