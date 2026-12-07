"""构建脚本的外部行为测试。

所有断言都通过命令行调用 build/build.py，并解析生成页面里的 DECK/AUDIO 数据，
不直接导入构建模块，也不断言内部实现细节。
"""
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BUILD = ROOT / 'build' / 'build.py'
BUILD_DIR = ROOT / 'build'
# 页面源文件：外壳 HTML、样式、脚本；构建把三者内联回单个 index.html
SOURCE_FILES = [BUILD_DIR / name for name in ('index.html', 'app.css', 'app.js')]
INDEX = ROOT / 'index.html'
# 真实英文卡包不入库：默认取开发者本机路径，可用环境变量覆盖；缺失时跳过真实数据用例
REAL_EN_APKG = Path(os.environ.get(
    'KAISHI_EN_APKG', '/home/chjlxxc/Downloads/Kaishi.1.5k.v2.4.3.apkg'))

# Kaishi 英文牌的 14 个字段，顺序与牌组定义一致（测试里会打乱写入顺序）
EN_FIELDS = ['Word', 'Word Reading', 'Word Meaning', 'Word Furigana',
             'Word Audio', 'Sentence', 'Sentence Meaning', 'Sentence Furigana',
             'Sentence Audio', 'Notes', 'Pitch Accent', 'Pitch Accent Notes',
             'Frequency', 'Picture']


def run_build(*args):
    cmd = [sys.executable, str(BUILD)] + [str(a) for a in args]
    return subprocess.run(cmd, capture_output=True, text=True, timeout=180)


def read_data(html):
    """从生成页面中取出 DECK 与 AUDIO（页面的公开数据契约）。"""
    m = re.search(r'const DECK=(.*?);\nconst AUDIO=(.*?);\n', html, re.S)
    if not m:
        raise AssertionError('生成页面缺少 DECK/AUDIO 数据')
    return json.loads(m.group(1)), json.loads(m.group(2))


def write_zh_html(path, deck, audio=None):
    """写一个只含中文数据的页面，作为中文输入。

    中文输入只经过页面公开的数据契约（DECK/AUDIO），与页面模板长什么样无关。
    """
    data = 'const DECK=%s;\nconst AUDIO=%s;\n' % (
        json.dumps(deck, ensure_ascii=False, separators=(',', ':')),
        json.dumps(audio or {}, ensure_ascii=False, separators=(',', ':')),
    )
    path.write_text('<html><script>\n' + data + '</script></html>', encoding='utf-8')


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


def make_old_apkg(path, notes, order):
    """旧版卡包：collection.anki2 为普通 SQLite，字段名在 col.models 里。"""
    with tempfile.TemporaryDirectory() as td:
        td = Path(td)
        db = td / 'collection.anki2'
        _write_old_format_collection(db, notes, order)
        with zipfile.ZipFile(path, 'w') as z:
            z.write(db, 'collection.anki2')
            z.writestr('media', '{}')


def zh_entry(word, reading, meaning, sense_reading=None, freq=19):
    return {'w': word, 'a': [sense_reading or reading], 'f': freq,
            'r': [[reading, meaning, '名词', '', '<b>%s</b>はアンです。' % word,
                   '我是安。', None, freq]]}


# 打乱的字段顺序：如果实现依赖固定下标，测试就会失败
SHUFFLED_ORDER = ['Sentence Meaning', 'Word', 'Frequency', 'Word Reading',
                  'Word Meaning', 'Sentence', 'Notes', 'Word Furigana',
                  'Word Audio', 'Sentence Furigana', 'Sentence Audio',
                  'Pitch Accent', 'Pitch Accent Notes', 'Picture']


class NewFormatMergeTest(unittest.TestCase):
    def test_new_format_notes_merge_into_chinese_deck_by_field_name(self):
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            zh = td / 'zh.html'
            write_zh_html(zh, [zh_entry('私', 'わたし', '我（郑重、通用）')])
            en = td / 'en.apkg'
            make_new_apkg(en, [note(**{'Word': '私', 'Word Reading': 'わたし',
                                       'Word Meaning': 'I (polite, general)',
                                       'Sentence': '<b>私</b>はアンです。',
                                       'Sentence Meaning': 'I am Ann.',
                                       'Frequency': '19'})], SHUFFLED_ORDER)
            out = td / 'out.html'
            r = run_build('--zh-html', zh, '--en-apkg', en, '-o', out)

            self.assertEqual(r.returncode, 0, r.stderr)
            deck, _ = read_data(out.read_text(encoding='utf-8'))
            self.assertEqual(len(deck), 1)
            entry = deck[0]
            self.assertEqual(entry['w'], '私')
            self.assertEqual(entry['ew'], '私')
            self.assertEqual(entry['r'][0][1], '我（郑重、通用）')
            self.assertEqual(entry['e'], [{
                'reading': 'わたし',
                'meaning': 'I (polite, general)',
                'notes': '',
                'sentence': '<b>私</b>はアンです。',
                'sentenceMeaning': 'I am Ann.',
            }])


class FilterTest(unittest.TestCase):
    def test_welcome_card_and_empty_reading_notes_are_filtered(self):
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            zh = td / 'zh.html'
            write_zh_html(zh, [zh_entry('私', 'わたし', '我（郑重、通用）'),
                               zh_entry('あなた', 'あなた', '你')])
            en = td / 'en.apkg'
            make_new_apkg(en, [
                note(**{'Word': 'Welcome to Kaishi 1.5k! (version 2.4.3)',
                        'Word Reading': '',
                        'Word Meaning': 'Welcome to Kaishi 1.5k!'}),
                note(**{'Word': '私', 'Word Reading': '',
                        'Word Meaning': 'empty reading note'}),
                note(**{'Word': '私', 'Word Reading': 'わたし',
                        'Word Meaning': 'I (polite, general)'}),
            ], SHUFFLED_ORDER)
            out = td / 'out.html'
            r = run_build('--zh-html', zh, '--en-apkg', en, '-o', out)

            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual(r.stderr.strip(), '', '欢迎卡/空读音卡不应留下未匹配警告')
            deck, _ = read_data(out.read_text(encoding='utf-8'))
            self.assertEqual([e['w'] for e in deck], ['私', 'あなた'])
            self.assertEqual([s['meaning'] for s in deck[0]['e']], ['I (polite, general)'])
            self.assertTrue(all(s['reading'] for e in deck for s in e['e']))


class AliasTest(unittest.TestCase):
    def test_alias_merges_variant_headword_and_keeps_each_surface(self):
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            zh = td / 'zh.html'
            write_zh_html(zh, [zh_entry('連れてくる', 'つれてくる', '带过来，领来'),
                               zh_entry('連れて行く', 'つれていく', '带去')])
            en = td / 'en.apkg'
            make_new_apkg(en, [
                note(**{'Word': '連れて来る', 'Word Reading': 'つれてくる',
                        'Word Meaning': 'to bring over, to bring along'}),
                note(**{'Word': '連れて行く', 'Word Reading': 'つれていく',
                        'Word Meaning': 'to take (someone) along'}),
            ], SHUFFLED_ORDER)
            out = td / 'out.html'
            r = run_build('--zh-html', zh, '--en-apkg', en, '-o', out)

            self.assertEqual(r.returncode, 0, r.stderr)
            deck, _ = read_data(out.read_text(encoding='utf-8'))
            self.assertEqual([e['w'] for e in deck], ['連れてくる', '連れて行く'])
            self.assertEqual(deck[0]['ew'], '連れて来る')
            self.assertEqual(deck[0]['e'][0]['reading'], 'つれてくる')
            self.assertEqual(deck[0]['r'][0][0], 'つれてくる')
            self.assertEqual(deck[1]['ew'], '連れて行く')
            self.assertEqual(deck[1]['e'][0]['reading'], 'つれていく')


class OldFormatMergeTest(unittest.TestCase):
    def test_old_format_notes_merge_into_chinese_deck_by_field_name(self):
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            zh = td / 'zh.html'
            write_zh_html(zh, [zh_entry('私', 'わたし', '我（郑重、通用）')])
            en = td / 'en.apkg'
            make_old_apkg(en, [note(**{'Word': '私', 'Word Reading': 'わたし',
                                       'Word Meaning': 'I (polite, general)',
                                       'Frequency': '19'})], SHUFFLED_ORDER)
            out = td / 'out.html'
            r = run_build('--zh-html', zh, '--en-apkg', en, '-o', out)

            self.assertEqual(r.returncode, 0, r.stderr)
            deck, _ = read_data(out.read_text(encoding='utf-8'))
            self.assertEqual(deck[0]['e'][0]['meaning'], 'I (polite, general)')
            self.assertEqual(deck[0]['r'][0][1], '我（郑重、通用）')


class ChineseNoRegressionTest(unittest.TestCase):
    def test_rebuilding_chinese_page_without_english_keeps_page_unchanged(self):
        with tempfile.TemporaryDirectory() as td:
            out = Path(td) / 'out.html'
            r = run_build('--zh-html', INDEX, '-o', out)

            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual(out.read_bytes(), INDEX.read_bytes(),
                             '只带中文输入时生成的页面应与现有页面一致')


class PageSourceSplitTest(unittest.TestCase):
    """页面源文件拆成 HTML/CSS/JS 三个文件，构建再把它们内联回单文件页面。"""

    def test_page_source_is_split_into_html_css_and_js(self):
        self.assertFalse((BUILD_DIR / 'template.html').exists(),
                         'build/template.html 应被三个源文件取代')
        for source in SOURCE_FILES:
            self.assertTrue(source.is_file(), f'缺少页面源文件 build/{source.name}')
            self.assertTrue(source.read_text(encoding='utf-8').strip(),
                            f'build/{source.name} 不应为空')

    def test_generated_page_inlines_the_split_sources_into_one_self_contained_file(self):
        """三个源文件仍被内联回单个页面：数据可用，且不新增任何外部请求。"""
        with tempfile.TemporaryDirectory() as td:
            out = Path(td) / 'out.html'
            r = run_build('--zh-html', INDEX, '-o', out)
            self.assertEqual(r.returncode, 0, r.stderr)
            page = out.read_text(encoding='utf-8')

            css = (BUILD_DIR / 'app.css').read_text(encoding='utf-8')
            app = (BUILD_DIR / 'app.js').read_text(encoding='utf-8')
            self.assertIn(css, page, '页面应内联 app.css 的全部样式')
            self.assertIn(app.split('/*__DATA__*/', 1)[1], page,
                          '页面应内联 app.js 的全部脚本')
            self.assertNotIn('/*__DATA__*/', page, '数据占位符应被真实数据替换')

            deck, audio = read_data(page)
            self.assertEqual(len(deck), 1476)
            self.assertTrue(audio, '录音仍内联在页面里')
            self.assertIn('const ALIASES={"連れて来る":"連れてくる"}', page)

            for external in ('<link', '<script src', 'src="http', 'href="http'):
                self.assertNotIn(external, page,
                                 f'单文件页面不应出现外部引用：{external}')


class PageContractTest(unittest.TestCase):
    def test_page_uses_i18n_table_and_single_injected_alias_table(self):
        """文案表按 ADR-0001 叫 I18N；别名表由构建注入，模板里不再有第二份。"""
        with tempfile.TemporaryDirectory() as td:
            out = Path(td) / 'out.html'
            r = run_build('--zh-html', INDEX, '-o', out)
            self.assertEqual(r.returncode, 0, r.stderr)
            page = out.read_text(encoding='utf-8')

            self.assertIn('const I18N', page, '页面文案表应按 ADR-0001 命名为 I18N')
            self.assertNotIn('STRINGS', page, '不应再有 STRINGS 这份文案表')
            self.assertIn('const ALIASES={"連れて来る":"連れてくる"}', page,
                          '别名表应由构建注入到页面数据里')

        for source in SOURCE_FILES:
            self.assertNotIn('連れて来る', source.read_text(encoding='utf-8'),
                             f'{source.name} 里不应硬编码别名表，别名只在构建里存一份')


class ChineseApkgFieldNameTest(unittest.TestCase):
    def test_chinese_apkg_reads_fields_by_name_not_by_index(self):
        """中文卡包路径也按字段名读取：字段顺序被打乱时数据仍正确。"""
        order = ['Sentence Meaning', 'Word', 'Pos', 'Word Reading', 'Notes',
                 'Word Meaning', 'Frequency', 'Sentence', 'Word Audio']
        zh_notes = [
            note(**{'Word': '下', 'Word Reading': 'した', 'Word Meaning': '下面',
                    'Pos': '名词', 'Sentence': '<b>下</b>を見る。',
                    'Sentence Meaning': '看下面。', 'Frequency': '10'}),
            note(**{'Word': '下', 'Word Reading': 'もと', 'Word Meaning': '根本',
                    'Pos': '名词', 'Sentence': '<b>下</b>で待つ。',
                    'Sentence Meaning': '在下面等。', 'Frequency': '12'}),
        ]
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            zh = td / 'zh.apkg'
            make_old_apkg(zh, zh_notes, order)
            out = td / 'out.html'
            r = run_build(zh, '-o', out)

            self.assertEqual(r.returncode, 0, r.stderr)
            deck, audio = read_data(out.read_text(encoding='utf-8'))
            self.assertEqual(len(deck), 1)
            entry = deck[0]
            self.assertEqual(entry['w'], '下')
            self.assertEqual(entry['a'], ['した', 'もと'])
            self.assertEqual(entry['f'], 10)
            self.assertEqual([s[0] for s in entry['r']], ['した', 'もと'])
            self.assertEqual([s[1] for s in entry['r']], ['下面', '根本'])
            self.assertEqual([s[2] for s in entry['r']], ['名词', '名词'])
            self.assertEqual(entry['r'][0][4], '<b>下</b>を見る。')
            self.assertEqual(entry['r'][0][5], '看下面。')
            self.assertEqual([s[6] for s in entry['r']], [None, None])
            self.assertEqual(audio, {})


@unittest.skipUnless(REAL_EN_APKG.exists() and shutil.which('zstd'),
                     f'缺少真实英文卡包或 zstd，跳过真实数据验收（可用 KAISHI_EN_APKG 指定：{REAL_EN_APKG}）')
class RealDataTest(unittest.TestCase):
    def test_real_decks_produce_1476_bilingual_entries(self):
        with tempfile.TemporaryDirectory() as td:
            out = Path(td) / 'out.html'
            r = run_build('--zh-html', INDEX, '--en-apkg', REAL_EN_APKG, '-o', out)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertNotIn('警告', r.stdout + r.stderr, '真实数据里不应有未匹配的英文词条')

            deck, _ = read_data(out.read_text(encoding='utf-8'))
            self.assertEqual(len(deck), 1476)
            self.assertEqual(len({e['w'] for e in deck}), 1476, '规范词头不应重复')

            # 中英原形完全相同的共有词条：义项数一致
            shared = [e for e in deck if e['ew'] == e['w']]
            self.assertEqual(len(shared), 1475)
            self.assertEqual([e['w'] for e in shared if len(e['r']) != len(e['e'])], [])

            # 异形词归并后仍是一个词条，两种原文都保留
            alias = [e for e in deck if e['w'] == '連れてくる']
            self.assertEqual(len(alias), 1)
            self.assertEqual(alias[0]['ew'], '連れて来る')
            self.assertEqual(len(alias[0]['r']), len(alias[0]['e']))

            self.assertFalse([e for e in deck if 'Welcome to Kaishi' in e['w']])
            self.assertTrue(all(s['reading'] and s['meaning'] for e in deck for s in e['e']))

            # 中文字段与现有页面完全一致
            original, _ = read_data(INDEX.read_text(encoding='utf-8'))
            zh_fields = ('w', 'a', 'f', 'r')
            self.assertEqual([{k: e[k] for k in zh_fields} for e in deck],
                             [{k: e[k] for k in zh_fields} for e in original])


if __name__ == '__main__':
    unittest.main()
