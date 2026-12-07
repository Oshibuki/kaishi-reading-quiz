"""`build.py data` 子命令的外部行为测试。

只通过命令行调用 build/build.py data，断言磁盘上的产物（deck.json 与 audio/*.mp3），
不导入构建模块，也不断言内部实现细节。
"""
import base64
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BUILD = ROOT / 'build' / 'build.py'
INDEX = ROOT / 'index.html'
DATA = ROOT / 'data'

MP3 = b'\xff\xfb\x90\x00fake-mp3-bytes'


def run_data(*args):
    cmd = [sys.executable, str(BUILD), 'data'] + [str(a) for a in args]
    return subprocess.run(cmd, capture_output=True, text=True, timeout=180)


def data_url(blob):
    return 'data:audio/mpeg;base64,' + base64.b64encode(blob).decode()


def write_page(path, deck, audio):
    """写一个只含 DECK/AUDIO 的最小页面，作为 data 子命令的输入。"""
    data = 'const DECK=%s;\nconst AUDIO=%s;\n' % (
        json.dumps(deck, ensure_ascii=False, separators=(',', ':')),
        json.dumps(audio, ensure_ascii=False, separators=(',', ':')),
    )
    path.write_text('<html><script>\n' + data + '</script></html>', encoding='utf-8')


def entry(word, reading, key):
    return {'w': word, 'a': [reading], 'f': 19,
            'r': [[reading, '释义', '名词', '', '<b>%s</b>はアンです。' % word,
                   '我是安。', key, 19]]}


class DataCommandTest(unittest.TestCase):
    def test_data_command_writes_deck_json_and_one_mp3_per_sense_audio(self):
        deck = [entry('私', 'わたし', '7'), entry('あなた', 'あなた', None)]
        audio = {'7': data_url(MP3)}
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            page = td / 'page.html'
            write_page(page, deck, audio)
            out = td / 'data'
            r = run_data('--from-html', page, '--out', out)

            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual(json.loads((out / 'deck.json').read_text(encoding='utf-8')), deck)
            self.assertEqual(sorted(p.name for p in (out / 'audio').iterdir()), ['7.mp3'])
            self.assertEqual((out / 'audio' / '7.mp3').read_bytes(), MP3)

    def test_rerun_is_repeatable_and_drops_audio_no_longer_in_the_data(self):
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            page = td / 'page.html'
            out = td / 'data'
            write_page(page, [entry('私', 'わたし', '1'), entry('あなた', 'あなた', '2')],
                       {'1': data_url(MP3), '2': data_url(MP3 + b'2')})
            self.assertEqual(run_data('--from-html', page, '--out', out).returncode, 0)
            first = {p.name: p.read_bytes() for p in out.rglob('*') if p.is_file()}

            self.assertEqual(run_data('--from-html', page, '--out', out).returncode, 0)
            self.assertEqual({p.name: p.read_bytes() for p in out.rglob('*') if p.is_file()},
                             first, '同样的输入重复运行应得到同样的产物')

            write_page(page, [entry('私', 'わたし', '1')], {'1': data_url(MP3)})
            self.assertEqual(run_data('--from-html', page, '--out', out).returncode, 0)
            self.assertEqual(sorted(p.name for p in (out / 'audio').iterdir()), ['1.mp3'],
                             '不再出现在数据里的旧录音应被清理')

    def test_page_without_deck_data_fails_without_writing_output(self):
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            page = td / 'page.html'
            page.write_text('<html><body>没有数据</body></html>', encoding='utf-8')
            out = td / 'data'
            r = run_data('--from-html', page, '--out', out)

            self.assertNotEqual(r.returncode, 0)
            self.assertIn('DECK', r.stderr)
            self.assertFalse((out / 'deck.json').exists(), '失败时不应留下半成品')

    def test_audio_that_is_not_a_base64_mp3_fails_instead_of_writing_garbage(self):
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            page = td / 'page.html'
            write_page(page, [entry('私', 'わたし', '7')], {'7': 'https://example.com/7.mp3'})
            out = td / 'data'
            r = run_data('--from-html', page, '--out', out)

            self.assertNotEqual(r.returncode, 0)
            self.assertIn('7', r.stderr)
            self.assertFalse((out / 'audio' / '7.mp3').exists())


class CommittedDataTest(unittest.TestCase):
    """data/ 是提交进 git 的源数据，必须自带完整数据与录音。"""

    def test_committed_deck_has_1476_entries_and_1500_senses(self):
        deck = json.loads((DATA / 'deck.json').read_text(encoding='utf-8'))
        self.assertEqual(len(deck), 1476)
        self.assertEqual(sum(len(e['r']) for e in deck), 1500)

    def test_committed_audio_has_one_file_per_sense_audio(self):
        deck = json.loads((DATA / 'deck.json').read_text(encoding='utf-8'))
        files = sorted(p.name for p in (DATA / 'audio').glob('*.mp3'))
        self.assertEqual(len(files), 1490)
        total = sum((DATA / 'audio' / name).stat().st_size for name in files)
        self.assertAlmostEqual(total / 1024 / 1024, 4.52, delta=0.1, msg='录音合计约 4.52 MB')

        missing = [s[6] for e in deck for s in e['r']
                   if s[6] is not None and f'{s[6]}.mp3' not in files]
        self.assertEqual(missing, [], '每个义项的录音键都应有对应文件')


@unittest.skipUnless(INDEX.exists(), '根 index.html 已删除（见 #14）')
class RealPageMigrationTest(unittest.TestCase):
    def test_data_command_reproduces_committed_data_from_the_page(self):
        with tempfile.TemporaryDirectory() as td:
            out = Path(td) / 'data'
            r = run_data('--from-html', INDEX, '--out', out)

            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual(json.loads((out / 'deck.json').read_text(encoding='utf-8')),
                             json.loads((DATA / 'deck.json').read_text(encoding='utf-8')))
            self.assertEqual({p.name for p in (out / 'audio').iterdir()},
                             {p.name for p in (DATA / 'audio').iterdir()})
            for name in sorted(p.name for p in (DATA / 'audio').iterdir()):
                self.assertEqual((out / 'audio' / name).read_bytes(),
                                 (DATA / 'audio' / name).read_bytes(), name)


if __name__ == '__main__':
    unittest.main()
