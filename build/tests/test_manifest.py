"""清单驱动的构建期导入测试：字段影射、子卡组筛选、extra 保留、结构化义项。

写测试时不导入被测模块：全部走 build/build.py 的 data 命令行与清单文件，
断言读的是落盘的 deck.json —— 与 test_build.py 的公开接缝一致。
"""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fixtures import EGGROLLS_ROOT, make_eggrolls_apkg as _make_eggrolls_apkg  # noqa: E402

BUILD = Path(__file__).resolve().parents[1] / 'build.py'


def run_data(*args):
    cmd = [sys.executable, str(BUILD), 'data'] + [str(a) for a in args]
    return subprocess.run(cmd, capture_output=True, text=True, timeout=180)


def write_manifest(path, **overrides):
    manifest = {
        'id': 'eggrolls-jlpt10k',
        'source': {'apkg': 'eggrolls-JLPT10k-v3.5.apkg'},
        'fields': {
            'headword': ['VocabKanji'],
            'reading': ['VocabFurigana'],
            'meaning': ['VocabDefSC'],
            'pos': ['VocabPoS'],
            'notes': ['VocabPlus'],
            'example': ['SentKanji1'],
            'exampleTranslation': ['SentDefSC1'],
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


class ManifestShapeTest(unittest.TestCase):
    def test_manifest_declares_source_mapping_subdeck_and_capabilities(self):
        """清单把卡包来源、字段影射、子卡组规则与能力声明都放在可读取的位置。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            apkg_path = td / 'eggrolls-JLPT10k-v3.5.apkg'
            make_eggrolls_apkg(apkg_path)
            manifest_path = td / 'manifest.json'
            manifest = write_manifest(manifest_path)

            self.assertEqual(manifest['source']['apkg'], 'eggrolls-JLPT10k-v3.5.apkg')
            self.assertIn('VocabKanji', manifest['fields']['headword'])
            self.assertEqual(manifest['subdeck']['rule'], 'first_tag_segment')
            self.assertIn('zh-TW', manifest['capabilities']['contentLanguages'])

            r = run_data('--manifest', manifest_path, '--out', td / 'data')
            self.assertEqual(r.returncode, 0, r.stderr)

    def test_manifest_missing_required_key_fails_readably(self):
        """缺字段影射或来源的清单不能静默写数据，要给可读错误。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            manifest_path = td / 'manifest.json'
            write_manifest(manifest_path)
            text = json.loads(manifest_path.read_text(encoding='utf-8'))
            del text['fields']
            manifest_path.write_text(json.dumps(text, ensure_ascii=False), encoding='utf-8')

            r = run_data('--manifest', manifest_path, '--out', td / 'data')
            self.assertNotEqual(r.returncode, 0)
            self.assertIn('fields', r.stderr)
            self.assertNotIn('Traceback', r.stderr)


class ManifestFieldMappingTest(unittest.TestCase):
    def test_headword_comes_from_mapped_field_not_literal_Word(self):
        """eggrolls 没有 Word 字段：词头必须来自清单声明的 VocabKanji。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            apkg_path = td / 'eggrolls.apkg'
            make_eggrolls_apkg(apkg_path)
            manifest_path = td / 'manifest.json'
            write_manifest(manifest_path, source={'apkg': str(apkg_path)})

            r = run_data('--manifest', manifest_path, '--out', td / 'data')
            self.assertEqual(r.returncode, 0, r.stderr)
            deck = json.loads((td / 'data' / 'deck.json').read_text(encoding='utf-8'))
            self.assertEqual([e['w'] for e in deck],
                             ['高校', 'なす', '〜やすい', '再来月', 'オーストラリア'])
            self.assertEqual(deck[0]['r'][0]['reading'], 'こうこう')
            self.assertEqual(deck[0]['r'][0]['meaning'], '高中')
            self.assertEqual(deck[0]['r'][0]['pos'], '名')

    def test_unmapped_native_fields_are_kept_in_extra(self):
        """VocabPitch/VocabDefTC/NoteID/Alt1 等未影射字段进入 extra，不再静默丢弃。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            apkg_path = td / 'eggrolls.apkg'
            make_eggrolls_apkg(apkg_path)
            manifest_path = td / 'manifest.json'
            write_manifest(manifest_path, source={'apkg': str(apkg_path)})

            r = run_data('--manifest', manifest_path, '--out', td / 'data')
            self.assertEqual(r.returncode, 0, r.stderr)
            deck = json.loads((td / 'data' / 'deck.json').read_text(encoding='utf-8'))
            extra = deck[0]['r'][0]['extra']
            self.assertEqual(extra['VocabPitch'], '⓪')
            self.assertEqual(extra['VocabDefTC'], '高中')
            self.assertEqual(extra['NoteID'], 'uuid-高校')
            self.assertIn('SentType1', extra)
            self.assertNotIn('VocabKanji', extra, '已影射字段不应重复出现在 extra')


class ManifestSubdeckTest(unittest.TestCase):
    def test_first_tag_segment_selects_subdecks(self):
        """3 段 tag 取末段、2 段 tag 取整段；不同子卡组可分别过滤。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            apkg_path = td / 'eggrolls.apkg'
            make_eggrolls_apkg(apkg_path)
            manifest_path = td / 'manifest.json'
            write_manifest(manifest_path, source={'apkg': str(apkg_path)})

            r = run_data('--manifest', manifest_path, '--subdeck', 'N3低频',
                         '--out', td / 'data-n3-low')
            self.assertEqual(r.returncode, 0, r.stderr)
            deck = json.loads((td / 'data-n3-low' / 'deck.json').read_text(encoding='utf-8'))
            self.assertEqual([e['w'] for e in deck], ['再来月'])

            r = run_data('--manifest', manifest_path, '--subdeck', '1-N5',
                         '--out', td / 'data-n5')
            self.assertEqual(r.returncode, 0, r.stderr)
            deck = json.loads((td / 'data-n5' / 'deck.json').read_text(encoding='utf-8'))
            self.assertEqual([e['w'] for e in deck], ['高校', 'なす'])

    def test_subdeck_can_also_come_from_cards_did(self):
        """cards.did→col.decks 的名字也可作为子卡组来源（声明式 rule=card_deck）。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            apkg_path = td / 'eggrolls.apkg'
            make_eggrolls_apkg(apkg_path)
            manifest_path = td / 'manifest.json'
            write_manifest(manifest_path, source={'apkg': str(apkg_path)},
                           subdeck={'rule': 'card_deck'})

            r = run_data('--manifest', manifest_path, '--subdeck',
                         f'{EGGROLLS_ROOT}::3-N3::1-高频', '--out', td / 'data')
            self.assertEqual(r.returncode, 0, r.stderr)
            deck = json.loads((td / 'data' / 'deck.json').read_text(encoding='utf-8'))
            self.assertEqual([e['w'] for e in deck], ['再来月'])


class StructuredSenseTest(unittest.TestCase):
    def test_structured_senses_have_stable_keys_and_extra(self):
        """结构化义项含读音/中文义/词性/备注/例句/例句译文/录音键/词频/关系词/extra。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            apkg_path = td / 'eggrolls.apkg'
            make_eggrolls_apkg(apkg_path)
            manifest_path = td / 'manifest.json'
            write_manifest(manifest_path, source={'apkg': str(apkg_path)})

            r = run_data('--manifest', manifest_path, '--out', td / 'data')
            self.assertEqual(r.returncode, 0, r.stderr)
            deck = json.loads((td / 'data' / 'deck.json').read_text(encoding='utf-8'))
            sense = deck[0]['r'][0]
            expected_keys = {'reading', 'meaning', 'pos', 'notes', 'example',
                             'exampleTranslation', 'audioKey', 'frequency',
                             'relations', 'extra'}
            self.assertEqual(set(sense), expected_keys)
            self.assertEqual(sense['example'], '高校を使う。')
            self.assertEqual(sense['exampleTranslation'], '用高中。')
            self.assertEqual(sense['frequency'], 19)
            self.assertEqual(sense['relations'], [{
                'headword': '高等学校', 'reading': '高等学校',
                'meaning': '（“高校”的全称）高级中学', 'kind': 'synonym'}])

    def test_antonym_relation_is_distinguished(self):
        """SentTypeN=対 应产出 kind=antonym，且不进入判题字段。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            apkg_path = td / 'eggrolls.apkg'
            make_eggrolls_apkg(apkg_path)
            manifest_path = td / 'manifest.json'
            write_manifest(manifest_path, source={'apkg': str(apkg_path)})

            r = run_data('--manifest', manifest_path, '--out', td / 'data')
            self.assertEqual(r.returncode, 0, r.stderr)
            deck = json.loads((td / 'data' / 'deck.json').read_text(encoding='utf-8'))
            entry = next(e for e in deck if e['w'] == '〜やすい')
            self.assertEqual(entry['r'][0]['relations'][0]['kind'], 'antonym')
            self.assertEqual(entry['r'][0]['relations'][0]['headword'], '〜にくい')


class LegacyShapeCompatibilityTest(unittest.TestCase):
    def test_default_path_still_emits_old_eight_tuples(self):
        """默认 --zh-apkg 路径继续产出旧 8 元组，逐字段等价。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            from fixtures import make_old_apkg, note
            order = ['Word', 'Word Reading', 'Word Meaning', 'Pos', 'Notes',
                     'Sentence', 'Sentence Meaning', 'Frequency']
            make_old_apkg(td / 'zh.apkg', [
                note(**{'Word': '下', 'Word Reading': 'した', 'Word Meaning': '下面',
                        'Pos': '名词', 'Sentence': '<b>下</b>を見る。',
                        'Sentence Meaning': '看下面。', 'Frequency': '10'}),
            ], order)
            r = run_data('--zh-apkg', td / 'zh.apkg', '--out', td / 'data')
            self.assertEqual(r.returncode, 0, r.stderr)
            entry = json.loads((td / 'data' / 'deck.json').read_text(encoding='utf-8'))[0]
            self.assertIsInstance(entry['r'][0], list)
            self.assertEqual(len(entry['r'][0]), 8)
            self.assertEqual(entry['r'][0], ['した', '下面', '名词', '',
                                             '<b>下</b>を見る。', '看下面。', None, 10])


def make_eggrolls_apkg(path):
    """把固定的 5 条小样本写进一份 eggrolls 风格卡包。"""
    _make_eggrolls_apkg(path, eggrolls_notes())
