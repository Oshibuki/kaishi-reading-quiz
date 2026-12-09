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


# eggrolls 风格字段：没有 `Word`，且有多出的原生字段要保留到 extra
EGGROLLS_FIELDS = [
    'NoteID', 'VocabKanji', 'VocabPitch', 'VocabPoS', 'VocabFurigana',
    'VocabDefSC', 'VocabDefTC', 'VocabPlus', 'VocabAudio',
    'SentType1', 'SentKanji1', 'SentFurigana1', 'SentDefSC1', 'SentDefTC1', 'SentAudio1',
    'SentType2', 'SentKanji2', 'SentFurigana2', 'SentDefSC2', 'SentDefTC2', 'SentAudio2',
    'Order', 'Alt1', 'Alt2',
]
EGGROLLS_ROOT = 'eggrolls-JLPT10k-v3.5'
EGGROLLS_DECKS = {
    1: 'Default',
    1756820802990: EGGROLLS_ROOT,
    1756820802991: EGGROLLS_ROOT + '::1-N5',
    1756820802994: EGGROLLS_ROOT + '::3-N3',
    1756820803000: EGGROLLS_ROOT + '::3-N3::1-高频',
    1756820803001: EGGROLLS_ROOT + '::3-N3::2-中频',
}


def make_eggrolls_apkg(path, notes):
    """造一份 eggrolls 风格的小样本卡包（无 Word 字段、有 tags/cards/col.decks）。

    notes 的每项为 dict：tags 字符串、did 整数、其余键是 EGGROLLS_FIELDS 的子集。
    用 col.models JSON 而非 fields 表，覆盖真实包走的那条字段读取路径。
    """
    with tempfile.TemporaryDirectory() as td:
        td = Path(td)
        db = td / 'collection.anki21'
        con = sqlite3.connect(db)
        try:
            con.execute('create table col (id integer primary key, models text, decks text)')
            con.execute('create table notes (id integer primary key, mid integer, flds text, tags text)')
            con.execute('create table cards (id integer primary key, nid integer, did integer, ord integer)')
            models = {1756866447451: {
                'id': 1756866447451, 'name': EGGROLLS_ROOT, 'type': 0,
                'flds': [{'name': name, 'ord': ord_}
                         for ord_, name in enumerate(EGGROLLS_FIELDS)],
            }}
            con.execute('insert into col values (1, ?, ?)',
                        (json.dumps(models), json.dumps({str(k): {'name': v}
                                                         for k, v in EGGROLLS_DECKS.items()})))
            for i, item in enumerate(notes):
                flds = '\x1f'.join(item.get(name, '') for name in EGGROLLS_FIELDS)
                con.execute('insert into notes values (?, ?, ?, ?)',
                            (i + 1, 1756866447451, flds, item['tags']))
                con.execute('insert into cards values (?, ?, ?, 0)', (i + 1, i + 1, item['did']))
            con.commit()
        finally:
            con.close()
        with zipfile.ZipFile(path, 'w') as z:
            z.write(db, 'collection.anki21')
            z.writestr('media', '{}')


def write_legacy_page(path, deck, audio=None):
    """写一个只含 DECK/AUDIO 的旧版单文件页面，作为 `data --from-html` 的输入。

    只经过页面公开的数据契约（DECK/AUDIO），与页面模板长什么样无关。
    """
    data = 'const DECK=%s;\nconst AUDIO=%s;\n' % (
        json.dumps(deck, ensure_ascii=False, separators=(',', ':')),
        json.dumps(audio or {}, ensure_ascii=False, separators=(',', ':')),
    )
    Path(path).write_text('<html><script>\n' + data + '</script></html>', encoding='utf-8')
