"""清单驱动的构建期导入测试：字段影射、子卡组筛选、extra 保留、结构化义项。

写测试时不导入被测模块：全部走 build/build.py 的 data 命令行与清单文件，
断言读的是落盘的 deck.json —— 与 test_build.py 的公开接缝一致。
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fixtures import (eggrolls_notes, eggrolls_relation_notes,  # noqa: E402
                      EGGROLLS_ROOT, real_mp3,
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


class ManifestApkgOverrideTest(unittest.TestCase):
    """`--apkg` 覆盖清单里的 source.apkg：清单只写文件名，机器路径由命令行传。

    真实 eggrolls 卡包 387MB，不入库；清单里只保留文件名，构建时用 --apkg 指向
    本机下载目录里的那一份，清单本身保持可提交。
    """

    def test_apkg_argument_overrides_manifest_source_path(self):
        """清单只写文件名（相对清单目录找不到），--apkg 给出机器路径即可正常导入。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            apkg_path = td / 'downloads' / 'eggrolls.apkg'
            apkg_path.parent.mkdir()
            make_eggrolls_apkg(apkg_path)
            manifest_path = td / 'manifest.json'
            write_manifest(manifest_path)  # source.apkg 只有文件名，清单目录里没有这个文件

            r = run_data('--manifest', manifest_path, '--apkg', apkg_path,
                         '--out', td / 'data')
            self.assertEqual(r.returncode, 0, r.stderr)
            deck = json.loads((td / 'data' / 'deck.json').read_text(encoding='utf-8'))
            self.assertEqual([e['w'] for e in deck],
                             ['高校', 'なす', '〜やすい', '再来月', 'オーストラリア'])

    def test_apkg_argument_wins_over_a_resolvable_manifest_relative_path(self):
        """清单目录里有同名卡包时，--apkg 仍以命令行为准，不静默混用两份数据。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            # 清单目录里的同名卡包只有一条笔记，用来证明 --apkg 生效
            stub = td / 'eggrolls-JLPT10k-v3.5.apkg'
            _make_eggrolls_apkg(stub, eggrolls_notes()[:1])
            arm = td / 'arm.apkg'
            make_eggrolls_apkg(arm)
            manifest_path = td / 'manifest.json'
            write_manifest(manifest_path)

            r = run_data('--manifest', manifest_path, '--apkg', arm, '--out', td / 'data')
            self.assertEqual(r.returncode, 0, r.stderr)
            deck = json.loads((td / 'data' / 'deck.json').read_text(encoding='utf-8'))
            self.assertEqual(len(deck), 5, '--apkg 指定的卡包应覆盖清单里的同名文件')

    def test_missing_apkg_argument_fails_readably_without_writing_data(self):
        """--apkg 指向不存在的文件：可读失败并指出路径，不留半成品数据。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            manifest_path = td / 'manifest.json'
            write_manifest(manifest_path)

            r = run_data('--manifest', manifest_path, '--apkg', td / 'nope.apkg',
                         '--out', td / 'data')
            self.assertNotEqual(r.returncode, 0)
            self.assertIn('nope.apkg', r.stderr)
            self.assertNotIn('Traceback', r.stderr)
            self.assertFalse((td / 'data' / 'deck.json').exists())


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


class RelationReadingTest(unittest.TestCase):
    """关系词假名：eggrolls 的 SentFuriganaN 记作「漢字[かんじ]」，产物要干净假名。

    判定页把 reading 当作 ruby 的注音直接渲染，原样保留「豪州[ごうしゅう]」会把
    括号和汉字一起标在词形上方。多词多括号的写法（「一[ひと]つ・ 二[ふた]つ」）
    没有单一注音，退回原值即可，不要过度解析。
    """

    def _relation_readings(self, td, readings):
        apkg_path = td / 'eggrolls.apkg'
        _make_eggrolls_apkg(apkg_path, eggrolls_relation_notes(readings))
        manifest_path = td / 'manifest.json'
        write_manifest(manifest_path, source={'apkg': str(apkg_path)})
        r = run_data('--manifest', manifest_path, '--out', td / 'data')
        self.assertEqual(r.returncode, 0, r.stderr)
        deck = json.loads((td / 'data' / 'deck.json').read_text(encoding='utf-8'))
        return [e['r'][0]['relations'][0]['reading'] for e in deck]

    def test_bracketed_kanji_reading_is_unwrapped_to_plain_kana(self):
        """「豪州[ごうしゅう]」→「ごうしゅう」：取括号内内容，去掉词形与方括号。"""
        with tempfile.TemporaryDirectory() as td:
            readings = self._relation_readings(Path(td), [('豪州', '豪州[ごうしゅう]')])
            self.assertEqual(readings, ['ごうしゅう'])

    def test_plain_kana_reading_is_kept_as_is(self):
        """没有方括号的读音原样保留：不能把纯假名再拆一遍。"""
        with tempfile.TemporaryDirectory() as td:
            readings = self._relation_readings(
                Path(td), [('高等学校', '高等学校[こうとうがっこう]'),
                           ('〜やすい', '〜やすい')])
            self.assertEqual(readings, ['こうとうがっこう', '〜やすい'])

    def test_multi_word_reading_takes_the_first_segment(self):
        """多词多括号（一[ひと]つ・ 二[ふた]つ）逐段解析：扁平 reading 取首段。

        逐段读音进 `segments`，每个词自带自己的假名；扁平 `reading` 只是给不识
        segments 的老消费者留的兼容值。具体分段由 RelationSegmentParsingTest 覆盖。
        """
        with tempfile.TemporaryDirectory() as td:
            readings = self._relation_readings(
                Path(td), [('一', '一[ひと]つ・ 二[ふた]つ')])
            self.assertEqual(readings, ['ひと'])

    def test_brackets_inside_the_word_are_parsed_too(self):
        """方括号夹在词中间（答[こた]え）同样解析：不是只认整串末尾括号。"""
        with tempfile.TemporaryDirectory() as td:
            readings = self._relation_readings(
                Path(td), [('答え', '答[こた]え'), ('前置', '前[まえ]もって')])
            self.assertEqual(readings, ['こた', 'まえ'])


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


HAVE_FFMPEG = shutil.which('ffmpeg')
NEED_FFMPEG = unittest.skipUnless(HAVE_FFMPEG, '缺少 ffmpeg，跳过需要转码录音的用例')


@NEED_FFMPEG
class ManifestAudioTest(unittest.TestCase):
    """清单导入的录音与中文卡包路径一样经 ffmpeg 转码，键仍是媒体序号字符串。"""

    def test_sound_fields_resolve_to_media_index_keys_and_files(self):
        """[sound:文件名] 经包内 media 映射解析成序号键，录音写进 audio/<键>.mp3。

        键形状与默认 Kaishi 数据一致（媒体序号字符串），没有命中媒体的 [sound:...]
        不留下原始文本，义项回退语音朗读。
        """
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            apkg_path = td / 'eggrolls.apkg'
            _make_eggrolls_apkg(apkg_path, eggrolls_notes(),
                                media={'高校.mp3': real_mp3()})
            manifest_path = td / 'manifest.json'
            write_manifest(manifest_path, source={'apkg': str(apkg_path)})

            r = run_data('--manifest', manifest_path, '--out', td / 'data')
            self.assertEqual(r.returncode, 0, r.stderr)
            deck = json.loads((td / 'data' / 'deck.json').read_text(encoding='utf-8'))
            by_word = {e['w']: e for e in deck}
            self.assertEqual(by_word['高校']['r'][0]['audioKey'], '0')
            self.assertIsNone(by_word['なす']['r'][0]['audioKey'],
                              'media 里没有的 [sound:...] 不该留下原始文本')
            self.assertIsNone(by_word['〜やすい']['r'][0]['audioKey'],
                              'media 里没有的 [sound:...] 不该留下原始文本')
            self.assertEqual(sorted(p.name for p in (td / 'data' / 'audio').glob('*.mp3')),
                             ['0.mp3'])
            self.assertGreater((td / 'data' / 'audio' / '0.mp3').stat().st_size, 0,
                               '转码后的录音不应是空文件')

    def test_manifest_audio_is_transcoded_at_the_requested_bitrate(self):
        """清单导入的录音与中文卡包路径一样走 ffmpeg 转码：单声道 22.05kHz、按 --bitrate。

        真实 eggrolls 包的原始录音合计约 97MB，原样入库不可接受；转码后体积按码率收敛。
        """
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            apkg_path = td / 'eggrolls.apkg'
            _make_eggrolls_apkg(apkg_path, eggrolls_notes(), media={'高校.mp3': real_mp3()})
            manifest_path = td / 'manifest.json'
            write_manifest(manifest_path, source={'apkg': str(apkg_path)})

            r = run_data('--manifest', manifest_path, '--bitrate', '8k', '--out', td / 'data')
            self.assertEqual(r.returncode, 0, r.stderr)
            out = td / 'data' / 'audio' / '0.mp3'
            self.assertTrue(out.is_file())
            probe = subprocess.run(
                ['ffprobe', '-v', 'error', '-show_entries', 'stream=channels,sample_rate,bit_rate',
                 '-of', 'default=noprint_wrappers=1', str(out)],
                capture_output=True, text=True, timeout=60)
            self.assertEqual(probe.returncode, 0, probe.stderr)
            stream = dict(line.split('=', 1) for line in probe.stdout.split() if '=' in line)
            self.assertEqual(stream['channels'], '1', '转码应压成单声道')
            self.assertEqual(stream['sample_rate'], '22050', '转码采样率应为 22.05kHz')
            self.assertEqual(stream['bit_rate'], '8000', '码率应取自 --bitrate')

    def test_transcoding_replaces_package_bytes_instead_of_copying_them(self):
        """落盘的字节是转码结果，不是包内原样复制：原始体积与产物体积不同。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            apkg_path = td / 'eggrolls.apkg'
            source = real_mp3()
            _make_eggrolls_apkg(apkg_path, eggrolls_notes(), media={'高校.mp3': source})
            manifest_path = td / 'manifest.json'
            write_manifest(manifest_path, source={'apkg': str(apkg_path)})

            r = run_data('--manifest', manifest_path, '--out', td / 'data')
            self.assertEqual(r.returncode, 0, r.stderr)
            written = (td / 'data' / 'audio' / '0.mp3').read_bytes()
            self.assertNotEqual(written, source, '落盘字节应是转码产物，而不是包内原样复制')
            self.assertTrue(written.startswith((b'ID3', b'\xff\xfb')),
                            '产物应是 mp3 容器（ID3 标签或 mp3 帧）')


class ManifestAudioWithoutFfmpegTest(unittest.TestCase):
    """没有 ffmpeg 时清单导入的表现：有录音要转码就要求装 ffmpeg，且不写半成品。"""

    def test_manifest_import_requires_ffmpeg_when_recordings_exist(self):
        """清单导入有录音要转码时，缺 ffmpeg 给可读提示，不崩栈也不留半成品。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            apkg_path = td / 'eggrolls.apkg'
            _make_eggrolls_apkg(apkg_path, eggrolls_notes(), media={'高校.mp3': real_mp3()})
            manifest_path = td / 'manifest.json'
            write_manifest(manifest_path, source={'apkg': str(apkg_path)})

            with tempfile.TemporaryDirectory() as empty_bin:
                env = dict(os.environ, PATH=empty_bin)
                cmd = [sys.executable, str(BUILD), 'data', '--manifest', str(manifest_path),
                       '--out', str(td / 'data')]
                r = subprocess.run(cmd, capture_output=True, text=True, timeout=180, env=env)
            self.assertNotEqual(r.returncode, 0, '有录音要转码时缺 ffmpeg 不应假装成功')
            self.assertIn('需要先安装 ffmpeg', r.stderr)
            self.assertNotIn('Traceback', r.stderr)
            self.assertFalse((td / 'data' / 'deck.json').exists(), '失败时不应留下半成品数据')


class SetNamespaceTest(unittest.TestCase):
    @NEED_FFMPEG
    def test_set_id_writes_namespaced_source_data(self):
        """--set-id 把本次导入写成命名空间练习集：<out>/decks/<id>/（deck.json + audio/<id>/）。

        录音键也带练习集命名空间：不同集的同名录音不会串音。默认练习集仍住在
        data 根（deck.json + audio/），命名空间集不与它混放。
        """
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            apkg_path = td / 'eggrolls.apkg'
            _make_eggrolls_apkg(apkg_path, eggrolls_notes(), media={'高校.mp3': real_mp3()})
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
            self.assertGreater((set_dir / 'audio' / 'eggrolls-jlpt10k' / '0.mp3')
                               .stat().st_size, 0, '命名空间集应写出转码后的录音')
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
            _make_eggrolls_apkg(apkg_path, eggrolls_notes(), media={'高校.mp3': real_mp3()})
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

    @NEED_FFMPEG
    def test_subdeck_builds_a_complete_second_set(self):
        """--subdeck 从同一卡包生成完整第二练习集：index/slices/full/audio 全来自该子卡组。

        这是构建夹具的最终目的：证明同一套构建能为一个子卡组产出可独立校验的数据，
        而不是把整个卡包压成一集。默认 data/ 与 dist/ 都不受影响。
        """
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            notes = eggrolls_notes()
            media = {'高校.mp3': real_mp3(), 'なす.mp3': real_mp3()[:-1]}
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
            for name in ('0.mp3', '1.mp3'):
                self.assertGreater((set_dir / 'audio' / 'eggrolls-n5' / name).stat().st_size, 0,
                                   f'子卡组集合应写出转码后的录音 {name}')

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


class FrequencyParsingTest(unittest.TestCase):
    """词频容忍小数写法：eggrolls 的 N5/N4 把 Order 写成「等级.序号」。

    真实包 1575/10654 条是 1.0168 这类值，int() 会崩掉整次导入；截断成整数又会把
    整集压成同一个频次、让排序失效。定点放大保序，取不到数退回 99999 排最后。
    """

    def _frequencies(self, td, orders):
        """orders 是 [(词头序号, Order 原值)]，返回产物里对应的 f 序列。"""
        notes = eggrolls_notes()
        for i, value in orders:
            notes[i]['Order'] = value
        apkg_path = td / 'eggrolls.apkg'
        _make_eggrolls_apkg(apkg_path, notes)
        manifest_path = td / 'manifest.json'
        write_manifest(manifest_path, source={'apkg': str(apkg_path)})
        r = run_data('--manifest', manifest_path, '--out', td / 'data')
        self.assertEqual(r.returncode, 0, r.stderr)
        deck = json.loads((td / 'data' / 'deck.json').read_text(encoding='utf-8'))
        return {e['w']: e['f'] for e in deck}

    def test_decimal_order_is_scaled_instead_of_crashing(self):
        """「1.0168」不崩，且放大后仍保住先后顺序（不是被截断成同一个值）。"""
        with tempfile.TemporaryDirectory() as td:
            got = self._frequencies(Path(td), [(0, '1.0168'), (1, '1.0338')])
            self.assertEqual(got['高校'], 10168)
            self.assertEqual(got['なす'], 10338)
            self.assertLess(got['高校'], got['なす'], '放大后仍应按原值先后排序')

    def test_plain_integer_order_is_unchanged(self):
        """纯整数 Order（N3/N2/N1 的写法）不走放大，保持原值。"""
        with tempfile.TemporaryDirectory() as td:
            got = self._frequencies(Path(td), [(0, '6856'), (1, '4285')])
            self.assertEqual(got['高校'], 6856)
            self.assertEqual(got['なす'], 4285)

    def test_missing_order_falls_back_to_last(self):
        """非数字的 Order 退回 99999 排最后，不让一个脏字段崩掉整次导入。"""
        with tempfile.TemporaryDirectory() as td:
            got = self._frequencies(Path(td), [(0, ''), (1, 'n/a')])
            self.assertEqual(got['高校'], 99999)
            self.assertEqual(got['なす'], 99999)

    def test_manifest_declared_subdeck_applies_without_the_flag(self):
        """清单里声明的 subdeck 不手传 --subdeck 也生效：清单是「取哪一集」的声明处。

        真实 eggrolls 卡包有 10,654 条笔记，漏传子卡组会把整包导入成一个集——
        这类失误是静默的（构建照样成功），只能靠这里挡住。
        """
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            apkg_path = td / 'eggrolls.apkg'
            make_eggrolls_apkg(apkg_path)
            manifest_path = td / 'manifest.json'
            write_manifest(manifest_path, source={'apkg': str(apkg_path)},
                           subdeck={'rule': 'first_tag_segment',
                                    'tagPrefix': EGGROLLS_ROOT + '::',
                                    'subdeck': '1-N5'})

            r = run_data('--manifest', manifest_path, '--out', td / 'data')
            self.assertEqual(r.returncode, 0, r.stderr)
            deck = json.loads((td / 'data' / 'deck.json').read_text(encoding='utf-8'))
            self.assertEqual([e['w'] for e in deck], ['高校', 'なす'],
                             '清单声明 1-N5 时不应把其他子卡组一并导入')

    def test_command_line_subdeck_wins_over_the_manifest(self):
        """命令行 --subdeck 优先于清单声明：临时只导一档时不用改清单。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            apkg_path = td / 'eggrolls.apkg'
            make_eggrolls_apkg(apkg_path)
            manifest_path = td / 'manifest.json'
            write_manifest(manifest_path, source={'apkg': str(apkg_path)},
                           subdeck={'rule': 'first_tag_segment',
                                    'tagPrefix': EGGROLLS_ROOT + '::',
                                    'subdeck': '1-N5'})

            r = run_data('--manifest', manifest_path, '--subdeck', 'N3低频',
                         '--out', td / 'data')
            self.assertEqual(r.returncode, 0, r.stderr)
            deck = json.loads((td / 'data' / 'deck.json').read_text(encoding='utf-8'))
            self.assertEqual([e['w'] for e in deck], ['再来月'],
                             '命令行指定 N3低频 时应以命令行为准，不用清单里的 1-N5')


class HeadwordBracketNotationTest(unittest.TestCase):
    """词头剥掉「漢字[かんじ]」注音括号：真实包有 174 条 VocabKanji 长这样。

    词头会出现在题目、判定页大标题、统计与待复习清单上，留着方括号等于把原始
    注音记法漏给用户；读音另有 VocabFurigana 字段，不依赖剥下来的内容。
    """

    def _headwords(self, td, pairs):
        notes = eggrolls_notes()
        for i, (kanji, furigana) in pairs:
            notes[i]['VocabKanji'] = kanji
            notes[i]['VocabFurigana'] = furigana
        apkg_path = td / 'eggrolls.apkg'
        _make_eggrolls_apkg(apkg_path, notes)
        manifest_path = td / 'manifest.json'
        write_manifest(manifest_path, source={'apkg': str(apkg_path)})
        r = run_data('--manifest', manifest_path, '--out', td / 'data')
        self.assertEqual(r.returncode, 0, r.stderr)
        deck = json.loads((td / 'data' / 'deck.json').read_text(encoding='utf-8'))
        return {e['w']: e['a'] for e in deck}

    def test_trailing_bracket_is_stripped(self):
        """「飴[あめ]」→「飴」：整串末尾括号去掉，读音仍取 VocabFurigana。"""
        with tempfile.TemporaryDirectory() as td:
            got = self._headwords(Path(td), [(0, ('飴[あめ]', 'あめ'))])
            self.assertIn('飴', got)
            self.assertEqual(got['飴'], ['あめ'])

    def test_infix_bracket_is_stripped_and_okurigana_kept(self):
        """「嚙[か]む」→「嚙む」：夹心括号去掉，送假名原样保留。"""
        with tempfile.TemporaryDirectory() as td:
            got = self._headwords(Path(td), [(0, ('嚙[か]む', 'かむ'))])
            self.assertIn('嚙む', got)
            self.assertEqual(got['嚙む'], ['かむ'])

    def test_headword_without_brackets_is_unchanged(self):
        """没有括号的词头一个字节都不动。"""
        with tempfile.TemporaryDirectory() as td:
            got = self._headwords(Path(td), [(0, ('高校', 'こうこう'))])
            self.assertIn('高校', got)


class FrequencyFormatDisambiguationTest(unittest.TestCase):
    """词频的两种小数格式必须区分：等级.序号 vs 词频序号.小数部分。

    N5/N4 把 Order 写成「等级.序号」（1.0168 = N5 第 168 位），放大 10000 倍才能
    保住级内全序；但 N3/N2/N1 也有零星带小数的词频序号（作り 2858.1、伸び伸び
    22500.1），它们的小数是序号的小数部分，放大 10000 倍会把这类词甩到全表最后、
    彻底打乱频次顺序。区分依据是整数位：0–9 才是等级。
    """

    def _frequencies(self, td, orders):
        notes = eggrolls_notes()
        for i, value in orders:
            notes[i]['Order'] = value
        apkg_path = td / 'eggrolls.apkg'
        _make_eggrolls_apkg(apkg_path, notes)
        manifest_path = td / 'manifest.json'
        write_manifest(manifest_path, source={'apkg': str(apkg_path)})
        r = run_data('--manifest', manifest_path, '--out', td / 'data')
        self.assertEqual(r.returncode, 0, r.stderr)
        deck = json.loads((td / 'data' / 'deck.json').read_text(encoding='utf-8'))
        return {e['w']: e['f'] for e in deck}

    def test_large_decimal_order_is_truncated_not_scaled(self):
        """2858.1 / 22500.1 是词频序号带小数，取整数部分，不能放大 10000 倍。"""
        with tempfile.TemporaryDirectory() as td:
            got = self._frequencies(Path(td), [(0, '2858.1'), (1, '22500.1')])
            self.assertEqual(got['高校'], 2858)
            self.assertEqual(got['なす'], 22500)
            self.assertLess(got['高校'], got['なす'], '截断后仍保持原词频先后')

    def test_single_digit_decimal_order_is_scaled(self):
        """1.0168 是「等级.序号」，放大 10000 倍保住级内全序。"""
        with tempfile.TemporaryDirectory() as td:
            got = self._frequencies(Path(td), [(0, '1.0168'), (1, '2.0026')])
            self.assertEqual(got['高校'], 10168)
            self.assertEqual(got['なす'], 20026)


class CommittedEggrollsManifestsTest(unittest.TestCase):
    """仓库里 11 份真实清单本身要被测到：它们决定每个集取哪个子卡组。

    合成 fixture 只能验证导入机制，拦不住「某份清单的 subdeck 写错一个字符」这类
    错误——那会让该集导进错误的子卡组、或者整包导入，而且构建照样成功。
    """

    SETS = ['n5', 'n4', 'n3-high', 'n3-mid', 'n3-low',
            'n2-high', 'n2-mid', 'n2-low', 'n1-high', 'n1-mid', 'n1-low']
    EXPECTED_SUBDECK = {
        'n5': '1-N5', 'n4': '2-N4',
        'n3-high': 'N3高频', 'n3-mid': 'N3中频', 'n3-low': 'N3低频',
        'n2-high': 'N2高频', 'n2-mid': 'N2中频', 'n2-low': 'N2低频',
        'n1-high': 'N1高频', 'n1-mid': 'N1中频', 'n1-low': 'N1低频',
    }

    def test_every_committed_manifest_declares_its_subdeck_and_source(self):
        repo = Path(__file__).resolve().parents[2]
        for short in self.SETS:
            set_id = f'eggrolls-{short}'
            path = repo / 'data' / 'decks' / set_id / 'manifest.json'
            manifest = json.loads(path.read_text(encoding='utf-8'))
            self.assertEqual(manifest['id'], set_id, f'{set_id} 清单 id 与目录名不一致')
            self.assertEqual(manifest['subdeck']['rule'], 'first_tag_segment')
            self.assertEqual(manifest['subdeck']['tagPrefix'], 'eggrolls-JLPT10k-v3.5::')
            self.assertEqual(manifest['subdeck'].get('subdeck'),
                             self.EXPECTED_SUBDECK[short],
                             f'{set_id} 声明的子卡组应取「{self.EXPECTED_SUBDECK[short]}」')
            # 源卡包只写文件名：387 MB 的 .apkg 不入库
            self.assertEqual(manifest['source']['apkg'], 'eggrolls-JLPT10k-v3.5.apkg',
                             f'{set_id} 的 source.apkg 应只有文件名')

    def test_registry_lists_all_sets_in_difficulty_order(self):
        """登记表顺序就是选择器顺序：N5→N1 的难度曲线，每级内 高→中→低。"""
        repo = Path(__file__).resolve().parents[2]
        registry = json.loads((repo / 'data' / 'decks' / 'manifest.json').read_text(encoding='utf-8'))
        ids = [s['id'] for s in registry['sets']]
        self.assertEqual(ids, [f'eggrolls-{s}' for s in self.SETS],
                         '登记表应按 N5→N1 难度曲线声明（选择器照此展示）')
        for entry in registry['sets']:
            self.assertTrue(entry.get('name', {}).get('zh'),
                            f'{entry["id"]} 缺少中文显示名，选择器会显示裸 ID')


class RelationSegmentParsingTest(unittest.TestCase):
    """关系词读音按「漢字[かんじ]」逐段解析：每段读音必须属于自己那个词。

    源字段有四种形态：整串单括号、夹心括号、多段带送假名、多段整词。只认「整串
    一个末尾括号」会让其余三种把读音盖到整个词头上——「月曜日・…・日曜日」标成
    一个「にちようび」、「二十人」标成一个「にん」，都是可见的错位。
    """

    def _relations(self, td, furigana):
        notes = eggrolls_notes()
        notes[0]['SentType2'] = '関'
        notes[0]['SentKanji2'] = '二十人'
        notes[0]['SentFurigana2'] = furigana
        notes[0]['SentDefSC2'] = '二十人'
        apkg_path = td / 'eggrolls.apkg'
        _make_eggrolls_apkg(apkg_path, notes)
        manifest_path = td / 'manifest.json'
        write_manifest(manifest_path, source={'apkg': str(apkg_path)})
        r = run_data('--manifest', manifest_path, '--out', td / 'data')
        self.assertEqual(r.returncode, 0, r.stderr)
        deck = json.loads((td / 'data' / 'deck.json').read_text(encoding='utf-8'))
        return deck[0]['r'][0]['relations'][0]

    def test_multi_segment_furigana_keeps_every_reading(self):
        """多段整词：每项带自己的读音，不是只留末项。"""
        with tempfile.TemporaryDirectory() as td:
            rel = self._relations(
                Path(td),
                '月曜日[げつようび]・ 火曜日[かようび]・ 日曜日[にちようび]')
            self.assertEqual(
                [s.get('reading') for s in rel['segments'] if s.get('reading')],
                ['げつようび', 'かようび', 'にちようび'],
                '三段读音都要留住，且各自对应自己的词',
            )
            self.assertEqual(rel['reading'], 'げつようび', '扁平读音取首段')

    def test_emphasis_tags_do_not_leak_into_segments(self):
        """源数据带 <b> 强调时只当标记剥掉，不进词形也不进假名。"""
        with tempfile.TemporaryDirectory() as td:
            rel = self._relations(Path(td), '<b>二十[にじゅう]</b> 人[にん]')
            for seg in rel['segments']:
                for v in seg.values():
                    self.assertNotIn('<b>', v, f'标记不该出现在片段里：{v}')
                    self.assertNotIn('</b>', v)
            self.assertEqual(
                [(s.get('base'), s.get('reading')) for s in rel['segments'] if s.get('reading')],
                [('二十', 'にじゅう'), ('人', 'にん')],
                '两段读音各自对应自己的词，不会被压成一个',
            )

    def test_single_bracket_relation_also_gets_segments(self):
        """整串单括号也走分段：运行时统一按片段渲染，不必分两条路径。"""
        with tempfile.TemporaryDirectory() as td:
            rel = self._relations(Path(td), '二十人[にじゅうにん]')
            self.assertEqual(rel['segments'],
                             [{'base': '二十人', 'reading': 'にじゅうにん'}])
            self.assertEqual(rel['reading'], 'にじゅうにん')
