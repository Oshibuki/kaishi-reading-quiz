"""`build.py site` 子命令的外部行为测试。

只通过命令行调用 build/build.py site，断言磁盘上的产物（dist/ 里的页面与静态资源），
不导入构建模块，也不断言 build.py 的内部实现细节。
"""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BUILD = ROOT / 'build' / 'build.py'
DATA = ROOT / 'data'

MP3 = b'\xff\xfb\x90\x00fake-mp3-bytes'


def run_site(*args):
    cmd = [sys.executable, str(BUILD), 'site'] + [str(a) for a in args]
    return subprocess.run(cmd, capture_output=True, text=True, timeout=180)


def entry(word, reading, key):
    return {'w': word, 'a': [reading], 'f': 19,
            'r': [[reading, '释义', '名词', '', '<b>%s</b>はアンです。' % word,
                   '我是安。', key, 19]]}


def write_data_fixture(data_dir, deck, audio):
    """写一份最小的源数据目录，形状与 data/ 一致：deck.json + audio/<key>.mp3。"""
    (data_dir / 'audio').mkdir(parents=True)
    (data_dir / 'deck.json').write_text(
        json.dumps(deck, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    for key, blob in audio.items():
        (data_dir / 'audio' / f'{key}.mp3').write_bytes(blob)


def fixture_data(td):
    data = td / 'data'
    write_data_fixture(data, [entry('私', 'わたし', '1'), entry('あなた', 'あなた', '2')],
                       {'1': MP3, '2': MP3 + b'2'})
    return data


def files_of(out):
    return sorted(p.relative_to(out).as_posix() for p in out.rglob('*') if p.is_file())


class SiteCommandTest(unittest.TestCase):
    def test_site_command_writes_the_page_shell_and_its_assets(self):
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            out = td / 'dist'
            r = run_site('--data', fixture_data(td), '--out', out)

            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual(files_of(out), [
                'assets/app.css',
                'assets/app.js',
                'assets/audio/1.mp3',
                'assets/audio/2.mp3',
                'assets/deck.js',
                'index.html',
            ])

    def test_shipped_script_is_a_module_that_imports_deck_and_fetches_audio_by_key(self):
        """脚本变成 ES Module：DECK 从 deck.js 导入，录音地址按义项的 key 拼成 assets/audio/<key>.mp3。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', fixture_data(td), '--out', out).returncode, 0)
            app = (out / 'assets' / 'app.js').read_text(encoding='utf-8')

            self.assertIn("import {DECK, ALIASES} from './deck.js';", app)
            self.assertNotIn('/*__DATA__*/', app, '数据占位符应被导入语句替换')
            self.assertNotIn('const DECK=', app, 'DECK 应由 deck.js 导入，不再内联')
            self.assertNotIn('AUDIO', app, '脚本里不应残留 AUDIO 映射（单文件构建已删除）')
            self.assertNotIn('data:audio', app, '脚本里不应出现 base64 录音')
            self.assertIn("'assets/audio/'", app, '录音应按需从 assets/audio/ 取')

    def test_deck_module_exports_the_deck_and_the_alias_table(self):
        """deck.js 是数据的唯一出口：DECK 与源数据一致，ALIASES 来自构建里的别名表，且没有 AUDIO。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', fixture_data(td), '--out', out).returncode, 0)
            deck_js = (out / 'assets' / 'deck.js').read_text(encoding='utf-8')

            self.assertTrue(deck_js.startswith('export const DECK='), 'DECK 应以 ES Module 导出')
            self.assertIn('export const ALIASES=', deck_js)
            self.assertNotIn('AUDIO', deck_js, '录音不再内联成映射表')

            exported = deck_js.split('export const DECK=', 1)[1].split(';\nexport const ALIASES=', 1)[0]
            self.assertEqual(json.loads(exported),
                             json.loads((td / 'data' / 'deck.json').read_text(encoding='utf-8')),
                             'DECK 应与源数据逐字段一致')

    def test_recordings_are_copied_byte_for_byte(self):
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', fixture_data(td), '--out', out).returncode, 0)
            self.assertEqual((out / 'assets' / 'audio' / '1.mp3').read_bytes(), MP3)
            self.assertEqual((out / 'assets' / 'audio' / '2.mp3').read_bytes(), MP3 + b'2')

    def test_rerun_rebuilds_the_same_output_and_drops_stale_files(self):
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            data = fixture_data(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', data, '--out', out).returncode, 0)
            first = {p.relative_to(out).as_posix(): p.read_bytes()
                     for p in out.rglob('*') if p.is_file()}

            self.assertEqual(run_site('--data', data, '--out', out).returncode, 0)
            self.assertEqual({p.relative_to(out).as_posix(): p.read_bytes()
                              for p in out.rglob('*') if p.is_file()},
                             first, '同样的输入重复运行应得到同样的产物')

            # 上次构建残留的资源与半成品都不应留下来
            (out / 'assets' / 'audio' / 'stale.mp3').write_bytes(b'stale')
            (out / 'assets' / 'old.js').write_text('old', encoding='utf-8')
            self.assertEqual(run_site('--data', data, '--out', out).returncode, 0)
            self.assertEqual({p.relative_to(out).as_posix(): p.read_bytes()
                              for p in out.rglob('*') if p.is_file()},
                             first, '重新构建应清掉上一次的产物')

    def test_shipped_page_uses_i18n_table_and_a_single_injected_alias_table(self):
        """文案表按 ADR-0001 叫 I18N；别名表由构建注入 deck.js，源文件里不再有第二份。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', fixture_data(td), '--out', out).returncode, 0)
            app = (out / 'assets' / 'app.js').read_text(encoding='utf-8')
            deck_js = (out / 'assets' / 'deck.js').read_text(encoding='utf-8')

            self.assertIn('const I18N', app, '页面文案表应按 ADR-0001 命名为 I18N')
            self.assertNotIn('STRINGS', app, '不应再有 STRINGS 这份文案表')
            self.assertIn('"連れて来る":"連れてくる"', deck_js,
                          '别名表应由构建注入到数据模块里')

    def test_missing_deck_data_fails_without_writing_output(self):
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            out = td / 'dist'
            r = run_site('--data', td / 'nowhere', '--out', out)

            self.assertNotEqual(r.returncode, 0)
            self.assertFalse((out / 'index.html').exists(), '失败时不应留下半成品')

    def test_deck_module_carries_the_single_alias_table(self):
        """别名表只此一份：由构建注入 deck.js，形如 {'連れて来る': '連れてくる'}。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', fixture_data(td), '--out', out).returncode, 0)
            deck_js = (out / 'assets' / 'deck.js').read_text(encoding='utf-8')
            aliases = json.loads(deck_js.split('export const ALIASES=', 1)[1].rstrip().rstrip(';'))
            self.assertEqual(aliases, {'連れて来る': '連れてくる'})

    def test_stylesheet_is_copied_byte_for_byte(self):
        """样式表原样复制：dist/assets/app.css 与 build/app.css 逐字节相同。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', fixture_data(td), '--out', out).returncode, 0)
            self.assertEqual((out / 'assets' / 'app.css').read_bytes(),
                             (ROOT / 'build' / 'app.css').read_bytes())

    def test_shipped_page_is_structure_only(self):
        """站点页面只剩结构：样式与脚本都外置，页面里没有任何内联数据。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', fixture_data(td), '--out', out).returncode, 0)
            page = (out / 'index.html').read_text(encoding='utf-8')

            self.assertIn('<link rel="stylesheet" href="assets/app.css">', page)
            self.assertIn('<script type="module" src="assets/app.js"></script>', page)
            self.assertNotIn('<style>', page, '样式应外置到 assets/app.css')
            for placeholder in ('/*__CSS__*/', '/*__APP__*/'):
                self.assertNotIn(placeholder, page, f'占位符 {placeholder} 应被替换')
            self.assertNotIn('data:audio', page, '页面里不应有 base64 录音')
            self.assertNotIn('わたし', page, '词条数据应放在 assets/deck.js，不内联进页面')
            self.assertLess(len(page.encode('utf-8')), 100 * 1024, '页面应远小于 100 KB')


class RealDataSiteTest(unittest.TestCase):
    """对提交进 git 的 data/ 生成站点：验收页面体积与录音数量。"""

    def test_site_from_committed_data_ships_every_recording_and_a_small_page(self):
        with tempfile.TemporaryDirectory() as td:
            out = Path(td) / 'dist'
            r = run_site('--data', DATA, '--out', out)

            self.assertEqual(r.returncode, 0, r.stderr)
            audio = sorted(p.name for p in (out / 'assets' / 'audio').glob('*.mp3'))
            self.assertEqual(len(audio), 1490)

            page = (out / 'index.html').read_bytes()
            self.assertLess(len(page), 100 * 1024, '首屏页面应小于 100 KB')
            self.assertNotIn(b'data:audio', page, '页面里不应有 base64 录音')

            deck_js = (out / 'assets' / 'deck.js').read_text(encoding='utf-8')
            self.assertNotIn('base64', deck_js, '录音不内联进数据模块')
            deck = json.loads(deck_js.split('export const DECK=', 1)[1]
                              .split(';\nexport const ALIASES=', 1)[0])
            self.assertEqual(len(deck), 1476)

            missing = [s[6] for e in deck for s in e['r']
                       if s[6] is not None and f'{s[6]}.mp3' not in audio]
            self.assertEqual(missing, [], '每个义项的录音键都应有对应文件')

    def test_committed_data_is_untouched_by_the_site_build(self):
        """site 只读源数据：重复构建不应改动 data/。"""
        before = {p.relative_to(DATA).as_posix(): p.read_bytes()
                  for p in DATA.rglob('*') if p.is_file()}
        with tempfile.TemporaryDirectory() as td:
            self.assertEqual(run_site('--data', DATA, '--out', Path(td) / 'dist').returncode, 0)
        after = {p.relative_to(DATA).as_posix(): p.read_bytes()
                 for p in DATA.rglob('*') if p.is_file()}
        self.assertEqual(after, before)


if __name__ == '__main__':
    unittest.main()
