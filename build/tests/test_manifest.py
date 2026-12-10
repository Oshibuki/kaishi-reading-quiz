"""清单驱动的构建期导入测试：字段影射、子卡组筛选、extra 保留、结构化义项。

写测试时不导入被测模块：全部走 build/build.py 的 data 命令行与清单文件，
断言读的是落盘的 deck.json —— 与 test_build.py 的公开接缝一致。
"""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fixtures import (eggrolls_notes, EGGROLLS_ROOT,  # noqa: E402
                      make_eggrolls_apkg as _make_eggrolls_apkg, write_manifest)

BUILD = Path(__file__).resolve().parents[1] / 'build.py'


def run_data(*args):
    cmd = [sys.executable, str(BUILD), 'data'] + [str(a) for a in args]
    return subprocess.run(cmd, capture_output=True, text=True, timeout=180)


def run_build_site(*args):
    cmd = [sys.executable, str(BUILD), 'site'] + [str(a) for a in args]
    return subprocess.run(cmd, capture_output=True, text=True, timeout=180)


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
        """VocabPitch/NoteID/Alt1 等未影射字段进入 extra，不再静默丢弃。"""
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
            self.assertEqual(extra['NoteID'], 'uuid-高校')
            self.assertIn('SentType1', extra)
            self.assertNotIn('VocabKanji', extra, '已影射字段不应重复出现在 extra')
            self.assertNotIn('VocabDefTC', extra, '繁体释义已影射到 meaningTC，不应留在 extra')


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
            expected_keys = {'reading', 'meaning', 'meaningTC', 'pos', 'notes', 'example',
                              'exampleTranslation', 'exampleTranslationTC', 'audioKey',
                              'frequency', 'relations', 'extra'}
            self.assertEqual(set(sense), expected_keys)
            self.assertEqual(sense['example'], '高校を使う。')
            self.assertEqual(sense['exampleTranslation'], '用高中。')
            self.assertEqual(sense['exampleTranslationTC'], '用高中。')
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


class ContentLanguageDeclarationTest(unittest.TestCase):
    """内容语言能力声明（spec #79 / ticket #85）：清单声明支持的释义语种，
    构建期校验声明合法、繁体声明有对应影射，声明随产物下发到运行时。"""

    def test_content_languages_must_be_known_codes(self):
        """内容语言只能是简/繁/英：未知语种要可读地失败，不静默写数据。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            manifest_path = td / 'manifest.json'
            write_manifest(manifest_path)
            text = json.loads(manifest_path.read_text(encoding='utf-8'))
            text['capabilities']['contentLanguages'] = ['fr']
            manifest_path.write_text(json.dumps(text, ensure_ascii=False), encoding='utf-8')

            r = run_data('--manifest', manifest_path, '--out', td / 'data')
            self.assertNotEqual(r.returncode, 0)
            self.assertIn('内容语言', r.stderr)
            self.assertNotIn('Traceback', r.stderr)

    def test_declared_traditional_chinese_requires_meaningTC_mapping(self):
        """声明支持繁体却没影射 VocabDefTC：构建期就要失败，不能等运行时显示空白。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            apkg_path = td / 'eggrolls.apkg'
            make_eggrolls_apkg(apkg_path)
            manifest_path = td / 'manifest.json'
            write_manifest(manifest_path, source={'apkg': str(apkg_path)},
                           fields={'headword': ['VocabKanji'], 'reading': ['VocabFurigana'],
                                   'meaning': ['VocabDefSC'], 'pos': ['VocabPoS'],
                                   'notes': ['VocabPlus'], 'example': ['SentKanji1'],
                                   'exampleTranslation': ['SentDefSC1'],
                                   'audioKey': ['VocabAudio'], 'frequency': ['Order']})

            r = run_data('--manifest', manifest_path, '--out', td / 'data')
            self.assertNotEqual(r.returncode, 0)
            self.assertIn('meaningTC', r.stderr)
            self.assertNotIn('Traceback', r.stderr)

    def test_traditional_meaning_and_translation_come_from_mapped_fields(self):
        """繁体释义与例句译文按影映射进结构化义项：运行时才有东西可显示。"""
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
            self.assertEqual(sense['meaningTC'], '高中', '繁体释义应来自 VocabDefTC')
            self.assertEqual(sense['exampleTranslationTC'], '用高中。',
                             '繁体例句译文应来自 SentDefTC1')


def make_eggrolls_apkg(path):
    """把固定的 5 条小样本写进一份 eggrolls 风格卡包。"""
    _make_eggrolls_apkg(path, eggrolls_notes())


MP3 = b'\xff\xfb\x90\x00fake-mp3-bytes'


class ManifestAudioTest(unittest.TestCase):
    def test_sound_fields_resolve_to_media_index_keys_and_files(self):
        """[sound:文件名] 经包内 media 映射解析成序号键，录音字节原样写进 audio/<键>.mp3。

        键形状与默认 Kaishi 数据一致（媒体序号字符串），没有命中媒体的 [sound:...]
        不留下原始文本，义项回退语音朗读。
        """
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            apkg_path = td / 'eggrolls.apkg'
            _make_eggrolls_apkg(apkg_path, eggrolls_notes(),
                                media={'高校.mp3': MP3, 'なす.mp3': MP3 + b'2'})
            manifest_path = td / 'manifest.json'
            write_manifest(manifest_path, source={'apkg': str(apkg_path)})

            r = run_data('--manifest', manifest_path, '--out', td / 'data')
            self.assertEqual(r.returncode, 0, r.stderr)
            deck = json.loads((td / 'data' / 'deck.json').read_text(encoding='utf-8'))
            by_word = {e['w']: e for e in deck}
            self.assertEqual(by_word['高校']['r'][0]['audioKey'], '0')
            self.assertEqual(by_word['なす']['r'][0]['audioKey'], '1')
            self.assertIsNone(by_word['〜やすい']['r'][0]['audioKey'],
                              'media 里没有的 [sound:...] 不该留下原始文本')
            self.assertEqual(sorted(p.name for p in (td / 'data' / 'audio').glob('*.mp3')),
                             ['0.mp3', '1.mp3'])
            self.assertEqual((td / 'data' / 'audio' / '0.mp3').read_bytes(), MP3)
            self.assertEqual((td / 'data' / 'audio' / '1.mp3').read_bytes(), MP3 + b'2')

    def test_manifest_audio_copies_bytes_without_ffmpeg(self):
        """清单导入的录音按原样复制字节、不转码：没有 ffmpeg 也能产出完整数据。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            apkg_path = td / 'eggrolls.apkg'
            _make_eggrolls_apkg(apkg_path, eggrolls_notes(), media={'高校.mp3': MP3})
            manifest_path = td / 'manifest.json'
            write_manifest(manifest_path, source={'apkg': str(apkg_path)})

            with tempfile.TemporaryDirectory() as empty_bin:
                env = dict(os.environ, PATH=empty_bin)
                cmd = [sys.executable, str(BUILD), 'data', '--manifest', str(manifest_path),
                       '--out', str(td / 'data')]
                r = subprocess.run(cmd, capture_output=True, text=True, timeout=180, env=env)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual((td / 'data' / 'audio' / '0.mp3').read_bytes(), MP3)


class SetNamespaceTest(unittest.TestCase):
    def test_set_id_writes_namespaced_source_data(self):
        """--set-id 把本次导入写成命名空间练习集：<out>/decks/<id>/（deck.json + audio/<id>/）。

        录音键也带练习集命名空间：不同集的同名录音不会串音。默认练习集仍住在
        data 根（deck.json + audio/），命名空间集不与它混放。
        """
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            apkg_path = td / 'eggrolls.apkg'
            _make_eggrolls_apkg(apkg_path, eggrolls_notes(), media={'高校.mp3': MP3})
            manifest_path = td / 'manifest.json'
            write_manifest(manifest_path, source={'apkg': str(apkg_path)})

            r = run_data('--manifest', manifest_path, '--set-id', 'eggrolls-jlpt10k',
                         '--out', td / 'data')
            self.assertEqual(r.returncode, 0, r.stderr)
            set_dir = td / 'data' / 'decks' / 'eggrolls-jlpt10k'
            self.assertTrue((set_dir / 'deck.json').is_file(), '练习集数据应写进 decks/<id>/')
            deck = json.loads((set_dir / 'deck.json').read_text(encoding='utf-8'))
            keys = {s['audioKey'] for e in deck for s in e['r'] if s.get('audioKey')}
            self.assertEqual(keys, {'eggrolls-jlpt10k/0'}, '录音键应带练习集命名空间')
            self.assertEqual((set_dir / 'audio' / 'eggrolls-jlpt10k' / '0.mp3').read_bytes(), MP3)
            self.assertFalse((set_dir / 'audio' / '0.mp3').exists(),
                             '命名空间集不应留下未带命名空间的录音')
            self.assertFalse((td / 'data' / 'deck.json').exists(),
                             '命名空间练习集不应占据默认集的 data 根')

    def test_set_id_rejects_unsafe_and_reserved_ids(self):
        """练习集 ID 兼作目录名：路径不安全或占用默认集保留 ID 都要可读地失败。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            manifest_path = td / 'manifest.json'
            write_manifest(manifest_path)
            apkg_path = td / 'eggrolls.apkg'
            _make_eggrolls_apkg(apkg_path, eggrolls_notes(), media={'高校.mp3': MP3})
            write_manifest(manifest_path, source={'apkg': str(apkg_path)})
            data_dir = td / 'bad-data'
            for bad in ('../evil', 'a/b', 'kaishi-1.5k', '', '.hidden'):
                with self.subTest(set_id=bad):
                    r = run_data('--manifest', manifest_path, '--set-id', bad,
                                 '--out', data_dir)
                    self.assertNotEqual(r.returncode, 0, f'{bad!r} 应被拒绝')
                    self.assertIn('练习集 ID', r.stderr)
                    self.assertNotIn('Traceback', r.stderr)
            self.assertFalse(data_dir.exists(),
                             'ID 校验失败应发生在建目录之前，不留下半成品')

    def test_subdeck_builds_a_complete_second_set(self):
        """--subdeck 从同一卡包生成完整第二练习集：index/slices/full/audio 全来自该子卡组。

        这是构建夹具的最终目的：证明同一套构建能为一个子卡组产出可独立校验的数据，
        而不是把整个卡包压成一集。默认 data/ 与 dist/ 都不受影响。
        """
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            notes = eggrolls_notes()
            media = {'高校.mp3': MP3, 'なす.mp3': MP3 + b'2'}
            apkg_path = td / 'eggrolls.apkg'
            _make_eggrolls_apkg(apkg_path, notes, media=media)
            manifest_path = td / 'manifest.json'
            write_manifest(manifest_path, id='eggrolls-n5', source={'apkg': str(apkg_path)})

            data_dir = td / 'data'
            # site 构建总是有一个默认集（真实 data/ 里始终存在）；夹具里复制一份最小默认集，
            # 让这条用例验证的是「第二集产物齐备」而不是「没有默认集时的边界」。
            (data_dir / 'audio').mkdir(parents=True)
            (data_dir / 'deck.json').write_text('[]', encoding='utf-8')
            r = run_data('--manifest', manifest_path, '--subdeck', '1-N5',
                         '--set-id', 'eggrolls-n5', '--out', data_dir)
            self.assertEqual(r.returncode, 0, r.stderr)
            set_dir = data_dir / 'decks' / 'eggrolls-n5'
            deck = json.loads((set_dir / 'deck.json').read_text(encoding='utf-8'))
            self.assertEqual([e['w'] for e in deck], ['高校', 'なす'],
                             '子卡组筛选应只留下该子卡组的词条')
            self.assertEqual(sorted(p.name for p in (set_dir / 'audio' / 'eggrolls-n5').glob('*.mp3')),
                             ['eggrolls-n5/0.mp3'.split('/')[-1], 'eggrolls-n5/1.mp3'.split('/')[-1]])
            self.assertEqual((set_dir / 'audio' / 'eggrolls-n5' / '0.mp3').read_bytes(), MP3)
            self.assertEqual((set_dir / 'audio' / 'eggrolls-n5' / '1.mp3').read_bytes(), MP3 + b'2')

            site = run_build_site('--data', td / 'data', '--out', td / 'dist')
            self.assertEqual(site.returncode, 0, site.stderr)
            site_files = sorted(p.relative_to(td / 'dist').as_posix() for p in (td / 'dist').rglob('*') if p.is_file())
            for rel in ('assets/decks/eggrolls-n5/deck-index.js',
                        'assets/decks/eggrolls-n5/deck.js',
                        'assets/decks/eggrolls-n5/deck-slices/slice-00.js',
                        'assets/decks/eggrolls-n5/deck-slices/loader.js',
                        'assets/decks/eggrolls-n5/audio/eggrolls-n5/0.mp3',
                        'assets/decks/eggrolls-n5/audio/eggrolls-n5/1.mp3',
                        'assets/decks/manifest.json'):
                self.assertIn(rel, site_files, f'第二练习集缺少产物 {rel}')
            for rel in site_files:
                self.assertFalse(rel.startswith('assets/decks/kaishi-1.5k'),
                                 '第二集不应把默认集的数据重复写进 dist')
