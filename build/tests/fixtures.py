"""测试共用的输入夹具：伪造 .apkg、伪造旧版单文件页面。

只构造输入，不调用构建；断言留给各个 test_*.py。
"""
import json
import sqlite3
import subprocess
import tempfile
import zipfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
# 一段已提交的真实录音：需要「ffmpeg 能解码的输入」时用它，不另造合成音频
REAL_MP3_PATH = REPO / 'data' / 'audio' / '0.mp3'


def real_mp3():
    """已提交录音的字节（data/audio/0.mp3），作为需要转码的卡包媒体夹具。"""
    return REAL_MP3_PATH.read_bytes()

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


def make_eggrolls_apkg(path, notes, media=None):
    """造一份 eggrolls 风格的小样本卡包（无 Word 字段、有 tags/cards/col.decks）。

    notes 的每项为 dict：tags 字符串、did 整数、其余键是 EGGROLLS_FIELDS 的子集。
    用 col.models JSON 而非 fields 表，覆盖真实包走的那条字段读取路径。
    media 是 {文件名: 音频字节}；按真实 eggrolls 包的新式方向写 media 映射
    （序号 → 文件名），包内成员以序号为名，[sound:文件名] 经映射解析回序号。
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
            if not media:
                z.writestr('media', '{}')
                return
            mapping = {}
            for idx, (name, blob) in enumerate(media.items()):
                z.writestr(str(idx), blob)
                mapping[str(idx)] = name
            z.writestr('media', json.dumps(mapping))


def write_manifest(path, **overrides):
    """一份 eggrolls 练习集清单：声明来源、字段影射、子卡组规则与能力声明。"""
    manifest = {
        'id': 'eggrolls-jlpt10k',
        'source': {'apkg': 'eggrolls-JLPT10k-v3.5.apkg'},
        'fields': {
            'headword': ['VocabKanji'],
            'reading': ['VocabFurigana'],
            'meaning': ['VocabDefSC'],
            'meaningTC': ['VocabDefTC'],
            'pos': ['VocabPoS'],
            'notes': ['VocabPlus'],
            'example': ['SentKanji1'],
            'exampleTranslation': ['SentDefSC1'],
            'exampleTranslationTC': ['SentDefTC1'],
            'audioKey': ['VocabAudio'],
            'frequency': ['Order'],
        },
        'subdeck': {'rule': 'first_tag_segment', 'tagPrefix': EGGROLLS_ROOT + '::'},
        'capabilities': {
            'contentLanguages': ['zh-CN', 'zh-TW'],
            'optionalFields': ['exampleTranslation', 'audioKey', 'frequency'],
        },
        'output': {'senseShape': 'structured'},
    }
    manifest.update(overrides)
    Path(path).write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding='utf-8')
    return manifest


def eggrolls_notes():
    """5 条小样本：N5 两条（含 関 关系词）、N4 一条（含 対）、N3 两条。"""
    did_by_tag = {
        f'{EGGROLLS_ROOT}::1-N5': 1756820802991,
        f'{EGGROLLS_ROOT}::2-N4': 1778656065169,
        f'{EGGROLLS_ROOT}::3-N3::N3低频': 1756820803000,
        f'{EGGROLLS_ROOT}::3-N3::N3高频': 1756820803001,
    }

    def n(tag, kanji, pitch, pos, furigana, sc, tc, audio, sent_type2='',
          sent_kanji2='', sent_def2='', order='100'):
        return {
            'tags': f' {tag} {EGGROLLS_ROOT}::v26.11.20 ',
            'did': did_by_tag[tag],
            'VocabKanji': kanji, 'VocabPitch': pitch, 'VocabPoS': pos,
            'VocabFurigana': furigana, 'VocabDefSC': sc, 'VocabDefTC': tc,
            'VocabPlus': '', 'VocabAudio': f'[sound:{audio}]',
            'SentKanji1': f'{kanji}を使う。', 'SentFurigana1': f'{furigana}を使う。',
            'SentDefSC1': f'用{sc}。', 'SentDefTC1': f'用{tc}。',
            'SentType1': '', 'SentType2': sent_type2, 'SentKanji2': sent_kanji2,
            'SentFurigana2': sent_kanji2, 'SentDefSC2': sent_def2, 'SentDefTC2': sent_def2,
            'SentType3': '', 'SentType4': '', 'Order': order,
            'NoteID': f'uuid-{kanji}', 'Alt1': '', 'Alt2': '',
        }
    return [
        n(f'{EGGROLLS_ROOT}::1-N5', '高校', '⓪', '名', 'こうこう', '高中', '高中',
          '高校.mp3', sent_type2='関', sent_kanji2='高等学校',
          sent_def2='（“高校”的全称）高级中学', order='19'),
        n(f'{EGGROLLS_ROOT}::1-N5', 'なす', '①', '名', 'なす', '茄子', '茄子',
          'なす.mp3', order='20'),
        n(f'{EGGROLLS_ROOT}::2-N4', '〜やすい', '', '形', '〜やすい', '容易的', '容易的',
          'やすい.mp3', sent_type2='対', sent_kanji2='〜にくい', sent_def2='难……', order='21'),
        n(f'{EGGROLLS_ROOT}::3-N3::N3低频', '再来月', '⓪②', '名', 'さらいげつ', '下下个月', '下下個月',
          '再来月.mp3', order='22'),
        n(f'{EGGROLLS_ROOT}::3-N3::N3高频', 'オーストラリア', '⑤', '名', 'Australia',
          '澳大利亚', '澳洲', 'オーストラリア.mp3', order='23'),
    ]


def eggrolls_relation_notes(readings):
    """造一批 eggrolls 小样本，每条附带一个「関」关系词，供括号假名解析用例使用。

    readings 是 [(关系词词形, SentFurigana2 的原值)]；词头依次用固定样本里的前几个，
    保证不同义词头唯一、子卡组规则不变。
    """
    vocab = [('高校', 'こうこう'), ('なす', 'なす'), ('再来月', 'さらいげつ'),
             ('〜やすい', '〜やすい'), ('オーストラリア', 'Australia')]
    notes = []
    for i, (headword, furigana) in enumerate(readings):
        kanji, reading = vocab[i % len(vocab)]
        notes.append({
            'tags': f' {EGGROLLS_ROOT}::1-N5 {EGGROLLS_ROOT}::v26.11.20 ',
            'did': 1756820802991,
            'VocabKanji': kanji, 'VocabPitch': '', 'VocabPoS': '名',
            'VocabFurigana': reading, 'VocabDefSC': f'释义{i}', 'VocabDefTC': f'釋義{i}',
            'VocabPlus': '', 'VocabAudio': '',
            'SentKanji1': f'{kanji}を使う。', 'SentFurigana1': f'{reading}を使う。',
            'SentDefSC1': '例句。', 'SentDefTC1': '例句。',
            'SentType1': '', 'SentType2': '関', 'SentKanji2': headword,
            'SentFurigana2': furigana, 'SentDefSC2': '关系词释义', 'SentDefTC2': '关系词释义',
            'SentType3': '', 'SentType4': '', 'Order': str(100 + i),
            'NoteID': f'uuid-{kanji}', 'Alt1': '', 'Alt2': '',
        })
    return notes


def write_legacy_page(path, deck, audio=None):
    """写一个只含 DECK/AUDIO 的旧版单文件页面，作为 `data --from-html` 的输入。

    只经过页面公开的数据契约（DECK/AUDIO），与页面模板长什么样无关。
    """
    data = 'const DECK=%s;\nconst AUDIO=%s;\n' % (
        json.dumps(deck, ensure_ascii=False, separators=(',', ':')),
        json.dumps(audio or {}, ensure_ascii=False, separators=(',', ':')),
    )
    Path(path).write_text('<html><script>\n' + data + '</script></html>', encoding='utf-8')
