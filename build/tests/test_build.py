"""构建脚本的外部行为测试。

所有断言都通过命令行调用 build/build.py，并读取磁盘上的产物（data/deck.json、
dist/ 里的资源），不直接导入构建模块，也不断言内部实现细节。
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
from fixtures import (SHUFFLED_ORDER, make_new_apkg, make_old_apkg, note,  # noqa: E402
                      write_legacy_page, zh_entry)

ROOT = Path(__file__).resolve().parents[2]
BUILD = ROOT / 'build' / 'build.py'
BUILD_DIR = ROOT / 'build'
DATA = ROOT / 'data'
# 页面源文件：外壳 HTML、样式、脚本；由 site 构建组装成 dist/
SOURCE_FILES = [BUILD_DIR / name for name in ('index.html', 'app.css', 'app.js')]
# 真实英文卡包不入库：默认取开发者本机路径，可用环境变量覆盖；缺失时跳过真实数据用例
REAL_EN_APKG = Path(os.environ.get(
    'KAISHI_EN_APKG', '/home/chjlxxc/Downloads/Kaishi.1.5k.v2.4.3.apkg'))


def run_build(*args):
    cmd = [sys.executable, str(BUILD)] + [str(a) for a in args]
    return subprocess.run(cmd, capture_output=True, text=True, timeout=180)


def run_build_without_ffmpeg(*args):
    """在没有 ffmpeg 的环境里跑构建：PATH 指向空目录。

    CI 的 ubuntu 镜像里没有 ffmpeg，开发者本机却常常装了——用空 PATH 让两边一致，
    这样「没有 ffmpeg 时会怎样」在本机也能验证。Python 用绝对路径启动，不受影响。
    """
    with tempfile.TemporaryDirectory() as empty_bin:
        env = dict(os.environ, PATH=empty_bin)
        cmd = [sys.executable, str(BUILD)] + [str(a) for a in args]
        return subprocess.run(cmd, capture_output=True, text=True, timeout=180, env=env)


def extract_deck(out_dir):
    """读出 data 子命令写下的词条（源数据的公开契约）。"""
    return json.loads((Path(out_dir) / 'deck.json').read_text(encoding='utf-8'))


def committed_deck():
    return json.loads((DATA / 'deck.json').read_text(encoding='utf-8'))


def merge_with_english(td, zh_deck, en_apkg):
    """用一份中文字段的旧版页面 + 英文卡包跑 data，返回合并后的词条。"""
    td = Path(td)
    zh = td / 'zh.html'
    write_legacy_page(zh, zh_deck)
    out = td / 'data'
    r = run_build('data', '--from-html', zh, '--en-apkg', en_apkg, '--out', out)
    return r, out


class NewFormatMergeTest(unittest.TestCase):
    def test_new_format_notes_merge_into_chinese_deck_by_field_name(self):
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            en = td / 'en.apkg'
            make_new_apkg(en, [note(**{'Word': '私', 'Word Reading': 'わたし',
                                       'Word Meaning': 'I (polite, general)',
                                       'Sentence': '<b>私</b>はアンです。',
                                       'Sentence Meaning': 'I am Ann.',
                                       'Frequency': '19'})], SHUFFLED_ORDER)
            r, out = merge_with_english(
                td, [zh_entry('私', 'わたし', '我（郑重、通用）')], en)

            self.assertEqual(r.returncode, 0, r.stderr)
            deck = extract_deck(out)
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
            r, out = merge_with_english(
                td, [zh_entry('私', 'わたし', '我（郑重、通用）'),
                     zh_entry('あなた', 'あなた', '你')], en)

            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual(r.stderr.strip(), '', '欢迎卡/空读音卡不应留下未匹配警告')
            deck = extract_deck(out)
            self.assertEqual([e['w'] for e in deck], ['私', 'あなた'])
            self.assertEqual([s['meaning'] for s in deck[0]['e']], ['I (polite, general)'])
            self.assertTrue(all(s['reading'] for e in deck for s in e['e']))


class AliasTest(unittest.TestCase):
    def test_alias_merges_variant_headword_and_keeps_each_surface(self):
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            en = td / 'en.apkg'
            make_new_apkg(en, [
                note(**{'Word': '連れて来る', 'Word Reading': 'つれてくる',
                        'Word Meaning': 'to bring over, to bring along'}),
                note(**{'Word': '連れて行く', 'Word Reading': 'つれていく',
                        'Word Meaning': 'to take (someone) along'}),
            ], SHUFFLED_ORDER)
            r, out = merge_with_english(
                td, [zh_entry('連れてくる', 'つれてくる', '带过来，领来'),
                     zh_entry('連れて行く', 'つれていく', '带去')], en)

            self.assertEqual(r.returncode, 0, r.stderr)
            deck = extract_deck(out)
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
            en = td / 'en.apkg'
            make_old_apkg(en, [note(**{'Word': '私', 'Word Reading': 'わたし',
                                       'Word Meaning': 'I (polite, general)',
                                       'Frequency': '19'})], SHUFFLED_ORDER)
            r, out = merge_with_english(
                td, [zh_entry('私', 'わたし', '我（郑重、通用）')], en)

            self.assertEqual(r.returncode, 0, r.stderr)
            deck = extract_deck(out)
            self.assertEqual(deck[0]['e'][0]['meaning'], 'I (polite, general)')
            self.assertEqual(deck[0]['r'][0][1], '我（郑重、通用）')


class PageSourceSplitTest(unittest.TestCase):
    """页面源文件拆成 HTML/CSS/JS 三个文件，由 site 构建组装成 dist/。"""

    def test_page_source_is_split_into_html_css_and_js(self):
        self.assertFalse((BUILD_DIR / 'template.html').exists(),
                         'build/template.html 应被三个源文件取代')
        for source in SOURCE_FILES:
            self.assertTrue(source.is_file(), f'缺少页面源文件 build/{source.name}')
            self.assertTrue(source.read_text(encoding='utf-8').strip(),
                            f'build/{source.name} 不应为空')

    def test_sources_do_not_hardcode_the_alias_table(self):
        """别名表只在构建里存一份，页面源文件里不应出现它的内容。"""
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
            out = td / 'data'
            r = run_build('data', '--zh-apkg', zh, '--out', out)

            self.assertEqual(r.returncode, 0, r.stderr)
            deck = extract_deck(out)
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
            self.assertEqual(sorted(p.name for p in (out / 'audio').glob('*')), [])


@unittest.skipUnless(shutil.which('ffmpeg'), '缺少 ffmpeg，跳过从卡包提取录音的用例')
class ChineseApkgAudioTest(unittest.TestCase):
    def test_recordings_referenced_by_notes_become_one_mp3_per_key(self):
        """卡包里的 [sound:...] 录音按需转码成 audio/<key>.mp3，词条用该 key 指过去。"""
        order = ['Word', 'Word Reading', 'Word Meaning', 'Word Audio', 'Frequency']
        zh_notes = [
            note(**{'Word': '私', 'Word Reading': 'わたし', 'Word Meaning': '我',
                    'Word Audio': '[sound:say.mp3]', 'Frequency': '19'}),
            note(**{'Word': 'あなた', 'Word Reading': 'あなた', 'Word Meaning': '你',
                    'Frequency': '20'}),
        ]
        # 用一段已提交的真实录音当卡包里的媒体，避免依赖合成音频
        media = {'say.mp3': (DATA / 'audio' / '0.mp3').read_bytes()}
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            zh = td / 'zh.apkg'
            make_old_apkg(zh, zh_notes, order, media=media)
            out = td / 'data'
            r = run_build('data', '--zh-apkg', zh, '--out', out)

            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual(sorted(p.name for p in (out / 'audio').glob('*.mp3')), ['0.mp3'])
            self.assertGreater((out / 'audio' / '0.mp3').stat().st_size, 0,
                               '转码后的录音不应是空文件')

            deck = extract_deck(out)
            self.assertEqual([e['w'] for e in deck], ['私', 'あなた'])
            self.assertEqual([e['r'][0][6] for e in deck], ['0', None],
                             '有录音的义项指向音频键，没有录音的义项为空')


class ChineseApkgWithoutFfmpegTest(unittest.TestCase):
    """没有 ffmpeg 时的中文卡包路径：只有真要转码录音才需要 ffmpeg。

    CI 的 runner 没装 ffmpeg，开发者本机常有；这些用例把 ffmpeg 从环境里拿掉，
    断言「没有录音的卡包不需要 ffmpeg」——它只读卡包，不该因为转码工具缺失而失败。
    """

    ORDER = ['Sentence Meaning', 'Word', 'Pos', 'Word Reading', 'Notes',
             'Word Meaning', 'Frequency', 'Sentence', 'Word Audio']

    def test_deck_without_recordings_is_read_without_ffmpeg(self):
        """卡包里没有录音时，读取数据不该要求 ffmpeg。"""
        zh_notes = [
            note(**{'Word': '下', 'Word Reading': 'した', 'Word Meaning': '下面',
                    'Pos': '名词', 'Sentence': '<b>下</b>を見る。',
                    'Sentence Meaning': '看下面。', 'Frequency': '10'}),
        ]
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            zh = td / 'zh.apkg'
            make_old_apkg(zh, zh_notes, self.ORDER)
            out = td / 'data'
            r = run_build_without_ffmpeg('data', '--zh-apkg', zh, '--out', out)

            self.assertEqual(r.returncode, 0, r.stderr)
            deck = extract_deck(out)
            self.assertEqual([e['w'] for e in deck], ['下'])
            self.assertEqual(deck[0]['r'][0][1], '下面')
            self.assertEqual(sorted(p.name for p in (out / 'audio').glob('*')), [])

    def test_deck_with_recordings_reports_missing_ffmpeg(self):
        """真有录音要转码时，缺 ffmpeg 仍要给出可读提示，而不是崩栈，也不留下半成品。"""
        zh_notes = [
            note(**{'Word': '私', 'Word Reading': 'わたし', 'Word Meaning': '我',
                    'Word Audio': '[sound:say.mp3]', 'Frequency': '19'}),
        ]
        media = {'say.mp3': (DATA / 'audio' / '0.mp3').read_bytes()}
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            zh = td / 'zh.apkg'
            make_old_apkg(zh, zh_notes, self.ORDER, media=media)
            out = td / 'data'
            r = run_build_without_ffmpeg('data', '--zh-apkg', zh, '--out', out)

            self.assertNotEqual(r.returncode, 0, '缺 ffmpeg 又有录音时不应假装成功')
            self.assertIn('需要先安装 ffmpeg', r.stderr,
                          '错误提示应说明缺的是 ffmpeg，并给出安装指引')
            self.assertNotIn('Traceback', r.stderr, '缺 ffmpeg 应是可读错误，不是崩栈')
            self.assertFalse((out / 'deck.json').exists(), '失败时不应留下半成品数据')


@unittest.skipUnless(REAL_EN_APKG.exists() and shutil.which('zstd'),
                     f'缺少真实英文卡包或 zstd，跳过真实数据验收（可用 KAISHI_EN_APKG 指定：{REAL_EN_APKG}）')
class RealDataTest(unittest.TestCase):
    def test_real_decks_produce_1476_bilingual_entries(self):
        with tempfile.TemporaryDirectory() as td:
            r, out = merge_with_english(td, committed_deck(), REAL_EN_APKG)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertNotIn('警告', r.stdout + r.stderr, '真实数据里不应有未匹配的英文词条')

            deck = extract_deck(out)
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

            # 中文字段原样保留
            original = committed_deck()
            zh_fields = ('w', 'a', 'f', 'r')
            self.assertEqual([{k: e[k] for k in zh_fields} for e in deck],
                             [{k: e[k] for k in zh_fields} for e in original])


class CliTest(unittest.TestCase):
    """构建入口只有 data / site 两个子命令；旧的内联单文件参数不再存在。"""

    def test_no_subcommand_fails_and_names_the_available_subcommands(self):
        r = run_build()

        self.assertNotEqual(r.returncode, 0, '缺少子命令时不应静默成功')
        for name in ('data', 'site'):
            self.assertIn(name, r.stderr, f'用法提示应列出 {name} 子命令')

    def test_unknown_subcommand_fails_and_names_the_available_subcommands(self):
        r = run_build('bogus')

        self.assertNotEqual(r.returncode, 0)
        for name in ('data', 'site'):
            self.assertIn(name, r.stderr, f'用法提示应列出 {name} 子命令')

    def test_legacy_single_file_flags_are_rejected(self):
        """旧的内联单文件入口已删除：--zh-html / -o 都不应再被接受。"""
        for args in (('--zh-html', 'page.html', '-o', 'out.html'),
                     ('some.apkg', '-o', 'out.html')):
            with self.subTest(args=args):
                r = run_build(*args)
                self.assertNotEqual(r.returncode, 0, f'{args} 应被拒绝')


if __name__ == '__main__':
    unittest.main()
