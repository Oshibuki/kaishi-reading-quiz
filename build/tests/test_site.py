"""`build.py site` 子命令的外部行为测试。

只通过命令行调用 build/build.py site，断言磁盘上的产物（dist/ 里的页面与静态资源），
不导入构建模块，也不断言 build.py 的内部实现细节。
"""
import collections
import gzip
import hashlib
import json
import os
import posixpath
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BUILD = ROOT / 'build' / 'build.py'
DATA = ROOT / 'data'
VENDOR = ROOT / 'build' / 'vendor' / 'fsrs.esm.js'

MP3 = b'\xff\xfb\x90\x00fake-mp3-bytes'


def run_site(*args):
    cmd = [sys.executable, str(BUILD), 'site'] + [str(a) for a in args]
    return subprocess.run(cmd, capture_output=True, text=True, timeout=180)


def run_build_in(td):
    """在变异副本目录里跑构建：build.py 按自身位置找模块，副本里的变异即生效。"""
    cmd = [sys.executable, str(Path(td) / 'build' / 'build.py'), 'site',
           '--data', str(ROOT / 'data'), '--out', str(Path(td) / 'dist')]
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


# UI 改版样式地基的五个组件（#88）；测试与断言共用同一份清单，避免改名后漏检
UI_BASELINE_SELECTORS = ('.seg-pill', '.action-bar', '.card-emph', '.btn.btn-danger',
                         '.diff-compare')


def strip_css_comments(css):
    """剥掉 CSS 注释再解析规则。

    注释紧贴规则时，正则会把注释文本并进选择器，那条规则就被静默跳过——
    `.seg-pill` / `.btn-danger` / `.verdict-tag` 的基规则正好都紧跟注释，
    不先剥注释就永远检查不到它们的 border-radius 与色值。
    """
    return re.sub(r'/\*.*?\*/', '', css, flags=re.S)


def css_rules(prefixes, css=None):
    """样式表里选择器以 prefixes 开头的规则，返回 [(选择器, 声明体)]。"""
    if css is None:
        css = (ROOT / 'build' / 'app.css').read_text(encoding='utf-8')
    css = strip_css_comments(css)
    return [(sel.strip(), body) for sel, body in re.findall(r'([^{}]+)\{([^{}]*)\}', css)
            if sel.strip().startswith(prefixes)]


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
                'assets/deck-index.js',
                'assets/deck-slices/loader.js',
                'assets/deck-slices/slice-00.js',
                'assets/deck.js',
                'assets/decks/registry.js',
                'assets/modules/audio.js',
                'assets/modules/challenge.js',
                'assets/modules/deck-storage.js',
                'assets/modules/deck.js',
                'assets/modules/flow.js',
                'assets/modules/fsrs.js',
                'assets/modules/i18n.js',
                'assets/modules/kana.js',
                'assets/modules/practice.js',
                'assets/modules/render.js',
                'assets/modules/state.js',
                'assets/modules/stats.js',
                'assets/modules/theme.js',
                'assets/modules/util.js',
                'assets/vendor/fsrs.esm.js',
                'index.html',
            ])
            self.assertFalse((out / 'assets' / 'art').exists(),
                             '四主题不再使用立绘，产物不应含 assets/art/ 资源')

    def test_site_never_ships_character_art(self):
        """旧双皮肤的背景立绘已从构建移除，连空目录都不该留在产物里。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', fixture_data(td), '--out', out).returncode, 0)
            art = [p for p in out.rglob('*') if 'art' in p.relative_to(out).parts]
            self.assertEqual(art, [], f'产物里不应有立绘资源，实际：{art}')

    def test_shipped_script_is_a_module_that_imports_deck_and_fetches_audio_by_key(self):
        """脚本变成 ES Module：首屏经 modules/deck.js 读取轻量索引（deck-index.js），
        判定页按需再加载全量词表（deck.js），录音地址按义项的 key 拼成 assets/audio/<key>.mp3。

        入口瘦身（ticket 05）后入口不再直接导入词表模块——数据访问由流程/渲染层的
        模块经 modules/deck.js 完成，入口只做路由。
        """
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', fixture_data(td), '--out', out).returncode, 0)
            app = (out / 'assets' / 'app.js').read_text(encoding='utf-8')
            deck_mod = (out / 'assets' / 'modules' / 'deck.js').read_text(encoding='utf-8')

            self.assertIn("from '../deck-index.js'", deck_mod,
                          '词表访问模块应静态依赖轻量索引，全量词表按需加载')
            self.assertIn("from './deck.js'", (out / 'assets' / 'modules' / 'flow.js').read_text(encoding='utf-8'),
                          '词表访问应由流程层模块完成，入口不再直接导入词表')
            self.assertNotIn("from './modules/deck.js'", app,
                             '入口应只做路由：不再直接导入词表模块')
            self.assertNotIn('/*__DATA__*/', app, '数据占位符应被导入语句替换')
            self.assertNotIn('AUDIO', app, '脚本里不应残留 AUDIO 映射（单文件构建已删除）')
            self.assertNotIn('data:audio', app, '脚本里不应出现 base64 录音')
            audio_mod = (out / 'assets' / 'modules' / 'audio.js').read_text(encoding='utf-8')
            self.assertIn("'assets/audio/'", audio_mod, '录音应按需从 assets/audio/ 取')

    def test_shipped_storage_isolates_state_per_practice_set(self):
        """按练习集隔离的存储（spec #79 / ticket #81）：产物里应有按集存储模块，
        状态层与调度卡层都经它读写 kaishi-v2 的 byDeck['kaishi-1.5k']，不再直碰旧裸词头键。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', fixture_data(td), '--out', out).returncode, 0)
            storage = (out / 'assets' / 'modules' / 'deck-storage.js').read_text(encoding='utf-8')
            self.assertIn("'kaishi-v2'", storage, '按集存储应写进新键 kaishi-v2')
            self.assertIn("'kaishi-1.5k'", storage, '默认练习集 ID 应为 kaishi-1.5k')
            self.assertIn('byDeck', storage, '存储结构应包进 byDeck[练习集ID]')
            state = (out / 'assets' / 'modules' / 'state.js').read_text(encoding='utf-8')
            self.assertIn("from './deck-storage.js'", state, '状态层应经按集存储模块读写')
            self.assertNotIn("'kaishi-stats'", state, '状态层不再直接读写旧裸词头键')
            self.assertNotIn("'kaishi-session'", state, '会话不再写旧裸词头键')
            fsrs = (out / 'assets' / 'modules' / 'fsrs.js').read_text(encoding='utf-8')
            self.assertNotIn("'kaishi-fsrs'", fsrs, '调度卡层不再直接读写旧裸词头键')

    def test_deck_index_module_carries_the_light_index(self):
        """轻量索引（ticket 06）：DECK_INDEX 每条只带 [词头, 受容读音, 词频, 英文词形或空, 首义项录音键]，
        与全量词表同版本号；首屏只下载它，判定页才按需加载全量词表。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', fixture_data(td), '--out', out).returncode, 0)
            index_js = (out / 'assets' / 'deck-index.js').read_text(encoding='utf-8')

            self.assertTrue(index_js.startswith('export const DECK_VERSION='),
                            '索引应以 ES Module 导出并带数据版本号')
            self.assertIn('export const DECK_INDEX=', index_js)
            self.assertIn('export const ALIASES=', index_js)

            body = index_js.split('export const DECK_INDEX=', 1)[1].split(';\n', 1)[0]
            rows = json.loads(body)
            source = json.loads((td / 'data' / 'deck.json').read_text(encoding='utf-8'))
            self.assertEqual(len(rows), len(source), '索引条数应与源数据一致')
            for row, entry in zip(rows, source):
                self.assertEqual(row[0], entry['w'], '索引词头应与源数据一致')
                self.assertEqual(row[1], entry['a'], '索引受容读音应与源数据一致')
                self.assertEqual(row[2], entry['f'], '索引词频应与源数据一致')
                self.assertEqual(row[4], (entry['r'][0][6] if entry.get('r') else None),
                                 '索引首义项录音键应与源数据一致')

    def test_deck_module_exports_the_deck_and_the_alias_table(self):
        """全量词表模块：DECK 与源数据一致，ALIASES 来自构建里的别名表，且没有 AUDIO。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', fixture_data(td), '--out', out).returncode, 0)
            deck_js = (out / 'assets' / 'deck.js').read_text(encoding='utf-8')

            self.assertTrue(deck_js.startswith('export const DECK_VERSION='),
                            '全量词表应带数据版本号，供索引比对')
            self.assertIn('export const DECK=', deck_js)
            self.assertIn('export const ALIASES=', deck_js)
            self.assertNotIn('AUDIO', deck_js, '录音不再内联成映射表')

            exported = deck_js.split('export const DECK=', 1)[1].split(';\nexport const ALIASES=', 1)[0]
            self.assertEqual(json.loads(exported),
                             json.loads((td / 'data' / 'deck.json').read_text(encoding='utf-8')),
                             'DECK 应与源数据逐字段一致')

    def test_index_and_full_deck_share_one_data_version(self):
        """索引与全量词表带同一版本号：版本不一致即视为不可用，构建期先对齐。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', fixture_data(td), '--out', out).returncode, 0)
            index_js = (out / 'assets' / 'deck-index.js').read_text(encoding='utf-8')
            deck_js = (out / 'assets' / 'deck.js').read_text(encoding='utf-8')

            index_version = json.loads(index_js.split('export const DECK_VERSION=', 1)[1].split(';\n', 1)[0])
            full_version = json.loads(deck_js.split('export const DECK_VERSION=', 1)[1].split(';\n', 1)[0])
            self.assertEqual(index_version, full_version, '索引与全量词表应带同一数据版本号')
            self.assertEqual(len(index_version), 8, '数据版本号应为 deck.json 内容哈希前 8 位')

    def test_index_gzip_stays_under_the_budget(self):
        """体积预算：索引 gzip < 25 KB。首屏只下载索引，全量词表留给判定页按需加载。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', DATA, '--out', out).returncode, 0)
            blob = (out / 'assets' / 'deck-index.js').read_bytes()
            size = len(gzip.compress(blob))
            self.assertLess(size, 25 * 1024, f'索引 gzip {size} 字节超出 25 KB 预算')

    def test_slices_carry_senses_aligned_with_the_index(self):
        """词条分片（ticket 08）：每片 250 词、只存 {中文义项, 英文义项}，
        按位置与索引一一对齐；片数由词表长度决定（1476 词 → 6 片，末片 226 词）。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', DATA, '--out', out).returncode, 0)
            source = json.loads((DATA / 'deck.json').read_text(encoding='utf-8'))
            self.assertEqual(len(source), 1476)

            slice_files = sorted((out / 'assets' / 'deck-slices').glob('slice-*.js'))
            self.assertEqual(len(slice_files), 6, '1476 词应切成 6 片')
            for n, path in enumerate(slice_files):
                text = path.read_text(encoding='utf-8')
                self.assertIn('export const SLICE_VERSION=', text, f'{path.name} 应带数据版本号')
                rows = json.loads(text.split('export const SLICE=', 1)[1].split(';\n', 1)[0])
                start = n * 250
                expect = source[start:start + 250]
                self.assertEqual(len(rows), len(expect), f'{path.name} 条数应与索引对齐')
                for row, entry in zip(rows, expect):
                    self.assertEqual(row[0], entry['r'], f'{path.name} 中文义项应与源数据一致')
                    self.assertEqual(row[1], entry['e'], f'{path.name} 英文义项应与源数据一致')

    def test_slice_first_word_aligns_with_the_index(self):
        """构建期校验：每片首词与索引对齐（分片与索引同源生成，漂移会立刻失败）。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', DATA, '--out', out).returncode, 0)
            index_js = (out / 'assets' / 'deck-index.js').read_text(encoding='utf-8')
            index_rows = json.loads(index_js.split('export const DECK_INDEX=', 1)[1].split(';\n', 1)[0])

            for n, path in enumerate(sorted((out / 'assets' / 'deck-slices').glob('slice-*.js'))):
                rows = json.loads(path.read_text(encoding='utf-8')
                                  .split('export const SLICE=', 1)[1].split(';\n', 1)[0])
                first = index_rows[n * 250]
                self.assertEqual(rows[0][0][0][0], first[1][0],
                                 f'{path.name} 首读音应与索引对齐')

    def test_slice_first_sense_readings_align_with_the_index(self):
        """构建期校验：分片首词的首义项读音须与索引受容读音一致（逐字比对，不能只比首字符）。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', DATA, '--out', out).returncode, 0)
            index_js = (out / 'assets' / 'deck-index.js').read_text(encoding='utf-8')
            index_rows = json.loads(index_js.split('export const DECK_INDEX=', 1)[1].split(';\n', 1)[0])

            for n, path in enumerate(sorted((out / 'assets' / 'deck-slices').glob('slice-*.js'))):
                rows = json.loads(path.read_text(encoding='utf-8')
                                  .split('export const SLICE=', 1)[1].split(';\n', 1)[0])
                first = index_rows[n * 250]
                first_readings = re.split(r'[・／/、，,]', rows[0][0][0][0])
                self.assertEqual(first_readings, first[1],
                                 f'{path.name} 首义项读音应与索引受容读音逐字对齐')

    def test_a_reading_drift_beyond_the_first_character_makes_the_build_fail(self):
        """变异验证：把首词读音从「なに」改成同首字的「なな」也必须让构建失败。

        旧校验只比 rows[0][0][0][0]（首字符），这类漂移会漏过。
        """
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            shutil.copytree(ROOT / 'build', td / 'build')
            build_py = td / 'build' / 'build.py'
            src = build_py.read_text(encoding='utf-8')
            # 只改索引生成：把第 1 片首词的读音改成同首字但不同的读音，
            # 分片/全量仍来自原 deck；第 0 片索引首词不动，绕开「索引首词 vs 全量」那条检查，
            # 让漂移只由新的「分片首词读音 vs 索引」逐字校验来拦。
            marker = "        rows.append([d['w'], d['a'], d['f'], ew if ew and ew != d['w'] else '', key])\n"
            self.assertIn(marker, src)
            mutation_src = src.replace(
                marker,
                "        if len(rows) == 250:\n"
                "            d = dict(d); d['a'] = [x[0] + 'X' + x[1:] for x in d['a']]\n"
                + marker,
            )
            build_py.write_text(mutation_src, encoding='utf-8')
            r = run_build_in(td)
            self.assertNotEqual(r.returncode, 0, '读音漂移应让构建失败')
            self.assertIn('读音与索引不对齐', r.stderr + r.stdout)

    def test_loader_exports_the_slice_size_used_by_the_runtime(self):
        """加载表导出 SLICE_SIZE：运行时分片大小只有一份来源，不再手写两处。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', DATA, '--out', out).returncode, 0)
            loader = (out / 'assets' / 'deck-slices' / 'loader.js').read_text(encoding='utf-8')
            self.assertIn('export const SLICE_SIZE=250;', loader,
                          '加载表应导出分片大小供 deck.js 导入')

    def test_slice_loader_is_an_explicit_table_of_dynamic_imports(self):
        """显式加载表：每片一个动态 import 函数，模块路径写死在表里，运行时不拼接。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', DATA, '--out', out).returncode, 0)
            loader = (out / 'assets' / 'deck-slices' / 'loader.js').read_text(encoding='utf-8')

            self.assertIn('export const SLICE_VERSION=', loader, '加载表应带数据版本号')
            for n in range(6):
                self.assertIn(f"import('./slice-{n:02d}.js')", loader,
                              f'加载表应为第 {n} 片准备动态 import')
            self.assertNotIn('SLICE_DIR', loader, '运行时不拼接模块路径')
            self.assertNotIn('`slice-', loader, '加载表不使用模板字符串拼路径')

    def test_slice_gzip_budgets(self):
        """体积预算（ticket 08）：索引 < 25 KB、单片 < 35 KB、分片总量 < 200 KB。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', DATA, '--out', out).returncode, 0)

            index = len(gzip.compress((out / 'assets' / 'deck-index.js').read_bytes()))
            self.assertLess(index, 25 * 1024, f'索引 gzip {index} 字节超出 25 KB 预算')

            total = 0
            for path in sorted((out / 'assets' / 'deck-slices').glob('slice-*.js')):
                size = len(gzip.compress(path.read_bytes()))
                total += size
                self.assertLess(size, 35 * 1024, f'{path.name} gzip {size} 字节超出 35 KB 预算')
            self.assertLess(total, 200 * 1024, f'分片总量 gzip {total} 字节超出 200 KB 预算')

    def test_slices_and_full_deck_agree_field_by_field(self):
        """三份数据一致：分片的中文/英文义项与全量词表逐字段一致，版本号相同。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', DATA, '--out', out).returncode, 0)

            deck_js = (out / 'assets' / 'deck.js').read_text(encoding='utf-8')
            full = json.loads(deck_js.split('export const DECK=', 1)[1]
                              .split(';\nexport const ALIASES=', 1)[0])
            index_version = json.loads(
                (out / 'assets' / 'deck-index.js').read_text(encoding='utf-8')
                .split('export const DECK_VERSION=', 1)[1].split(';\n', 1)[0])

            total = 0
            for n, path in enumerate(sorted((out / 'assets' / 'deck-slices').glob('slice-*.js'))):
                text = path.read_text(encoding='utf-8')
                slice_version = json.loads(text.split('export const SLICE_VERSION=', 1)[1]
                                           .split(';\n', 1)[0])
                self.assertEqual(slice_version, index_version, '分片应与索引同版本号')
                rows = json.loads(text.split('export const SLICE=', 1)[1].split(';\n', 1)[0])
                for row, entry in zip(rows, full[n * 250:n * 250 + 250]):
                    self.assertEqual(row[0], entry['r'], '分片中文义项应与全量词表一致')
                    self.assertEqual(row[1], entry['e'], '分片英文义项应与全量词表一致')
                total += len(rows)
            self.assertEqual(total, len(full), '分片合计应与全量词表条数一致')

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
            (out / 'assets' / 'old-dir').mkdir()
            (out / 'assets' / 'old-dir' / 'x.txt').write_text('x', encoding='utf-8')
            self.assertEqual(run_site('--data', data, '--out', out).returncode, 0)
            self.assertEqual({p.relative_to(out).as_posix(): p.read_bytes()
                              for p in out.rglob('*') if p.is_file()},
                             first, '重新构建应清掉上一次的产物')
            self.assertFalse((out / 'assets' / 'old-dir').exists(), '空掉的旧目录也不该残留')

    def test_unchanged_output_files_survive_a_rerun_without_being_rewritten(self):
        """同样的输入再构建一次：不删目录、不重写文件，连输出目录的 inode 都不变。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            data = fixture_data(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', data, '--out', out).returncode, 0)

            stamp = 1_600_000_000_000_000_000
            for p in out.rglob('*'):
                if p.is_file():
                    os.utime(p, ns=(stamp, stamp))
            before = {p.relative_to(out).as_posix(): p.stat().st_mtime_ns
                      for p in out.rglob('*') if p.is_file()}
            dir_inode = out.stat().st_ino

            self.assertEqual(run_site('--data', data, '--out', out).returncode, 0)
            after = {p.relative_to(out).as_posix(): p.stat().st_mtime_ns
                     for p in out.rglob('*') if p.is_file()}
            self.assertEqual(after, before, '输入没变时每个产物都该保持原文件，不被重写')
            self.assertEqual(out.stat().st_ino, dir_inode, '不该整目录删除再重建')

    def test_changed_added_and_removed_recordings_only_touch_their_own_files(self):
        """录音改内容/新增/删除时只动相关文件，其余保留；最终产物与全新构建逐字节一致。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            data = fixture_data(td)
            (data / 'audio' / '3.mp3').write_bytes(MP3 + b'3')
            out = td / 'dist'
            self.assertEqual(run_site('--data', data, '--out', out).returncode, 0)

            stamp = 1_600_000_000_000_000_000
            for p in out.rglob('*'):
                if p.is_file():
                    os.utime(p, ns=(stamp, stamp))

            (data / 'audio' / '1.mp3').write_bytes(MP3 + b'changed')
            (data / 'audio' / '4.mp3').write_bytes(MP3 + b'4')
            (data / 'audio' / '3.mp3').unlink()
            self.assertEqual(run_site('--data', data, '--out', out).returncode, 0)

            audio = out / 'assets' / 'audio'
            self.assertEqual((audio / '1.mp3').read_bytes(), MP3 + b'changed')
            self.assertNotEqual((audio / '1.mp3').stat().st_mtime_ns, stamp, '改动的录音应被重写')
            self.assertEqual((audio / '2.mp3').read_bytes(), MP3 + b'2')
            self.assertEqual((audio / '2.mp3').stat().st_mtime_ns, stamp, '未变的录音不该被重写')
            self.assertEqual((audio / '4.mp3').read_bytes(), MP3 + b'4')
            self.assertFalse((audio / '3.mp3').exists(), '源数据里删掉的录音不该留在产物里')
            for rel in ('index.html', 'assets/app.css', 'assets/app.js', 'assets/deck.js',
                        'assets/modules/audio.js', 'assets/modules/challenge.js',
                        'assets/modules/deck.js', 'assets/modules/flow.js',
                        'assets/modules/fsrs.js', 'assets/modules/i18n.js',
                        'assets/modules/kana.js', 'assets/modules/practice.js',
                        'assets/modules/render.js', 'assets/modules/state.js',
                        'assets/modules/stats.js', 'assets/modules/theme.js',
                        'assets/modules/util.js', 'assets/vendor/fsrs.esm.js'):
                self.assertEqual((out / rel).stat().st_mtime_ns, stamp, f'{rel} 未变不该被重写')

            fresh = td / 'fresh'
            self.assertEqual(run_site('--data', data, '--out', fresh).returncode, 0)
            self.assertEqual(
                {p.relative_to(out).as_posix(): p.read_bytes()
                 for p in out.rglob('*') if p.is_file()},
                {p.relative_to(fresh).as_posix(): p.read_bytes()
                 for p in fresh.rglob('*') if p.is_file()},
                '增量构建的最终结果必须与全新构建一致',
            )

    def test_shipped_page_uses_i18n_table_and_a_single_injected_alias_table(self):
        """文案表按 ADR-0001 叫 I18N；别名表由构建注入 deck.js，源文件里不再有第二份。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', fixture_data(td), '--out', out).returncode, 0)
            app = (out / 'assets' / 'app.js').read_text(encoding='utf-8')
            deck_js = (out / 'assets' / 'deck.js').read_text(encoding='utf-8')

            self.assertIn('const I18N',
                          (out / 'assets' / 'modules' / 'i18n.js').read_text(encoding='utf-8'),
                          '页面文案表应按 ADR-0001 命名为 I18N')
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

    def test_stylesheet_ships_with_comments_stripped(self):
        """样式表产物 = 源码剥掉 /* ... */ 注释后的字节（#76）。

        断言三件事，缺一不可：
        1. 产物里没有 CSS 注释，源码里注释还在（注释只从产物消失，不删源码）；
        2. 产物与「源码删掉注释区间」逐字节相同——既证明注释被剥掉，也证明
           没有任何选择器/声明被顺手删掉（多删一个字节就失败）；
        3. 注释之外的空白与换行原样保留，产物仍是人类可读、diff 友好的文本。
        """
        source = (ROOT / 'build' / 'app.css').read_text(encoding='utf-8')
        comments = re.findall(r'/\*.*?\*/', source, re.S)
        self.assertTrue(comments, 'build/app.css 里应仍有注释供人阅读')

        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', fixture_data(td), '--out', out).returncode, 0)
            shipped = (out / 'assets' / 'app.css').read_text(encoding='utf-8')

            # 1. 产物不含注释；构建跑完后源码逐字节不变（注释仍在源码里，只从产物消失）
            self.assertNotIn('/*', shipped, '产物里不应残留 CSS 注释')
            self.assertNotIn('*/', shipped, '产物里不应残留 CSS 注释结束符')
            self.assertEqual((ROOT / 'build' / 'app.css').read_text(encoding='utf-8'), source,
                             '构建不应改写源码 build/app.css')

            # 2. 产物 == 源码删掉注释区间：多删/少删一个字节都会失败。
            #    这里的正则是不认字符串/url() 的朴素实现，与 build.py 里按词法走的
            #    剥离器是两条独立实现——两者结果一致才说明词法处理没有多删或少删。
            expected = re.sub(r'/\*.*?\*/', '', source, flags=re.S)
            self.assertEqual(shipped, expected)
            self.assertNotEqual(shipped, source, '产物不应与源码逐字节相同')

            # 2b. 结构性兜底：选择器与声明块的数量不得减少
            self.assertEqual(shipped.count('{'), source.count('{'), '花括号块数应不变')
            self.assertEqual(shipped.count('}'), source.count('}'), '花括号块数应不变')
            self.assertEqual(shipped.count(';'), source.count(';'), '声明数应不变')

            # 3. 注释之外的空白/换行原样保留。只删注释区间本身：注释内部的换行随之
            #    消失，注释之外的每一个换行都还在，代码行逐行原样、原序出现。
            self.assertEqual(shipped.count('\n'),
                             source.count('\n') - sum(c.count('\n') for c in comments),
                             '注释之外的换行数应不变')
            self.assertEqual(len(shipped), len(source) - sum(len(c) for c in comments),
                             '只应删掉注释区间的字符，不该折叠空白')
            #    逐行核对：被任何注释区间覆盖的行之外的代码行，必须原样、原序出现在
            #    产物里。注释行只留下它的缩进（空白行），所以这里跳过注释覆盖的行。
            comment_lines = set()
            for m in re.finditer(r'/\*.*?\*/', source, re.S):
                comment_lines.update(
                    range(source.count('\n', 0, m.start()),
                          source.count('\n', 0, m.end()) + 1))
            code_lines = [ln for idx, ln in enumerate(source.split('\n'))
                          if idx not in comment_lines and ln.strip()]
            self.assertTrue(code_lines, '注释之外应有代码行')
            shipped_lines = shipped.split('\n')
            pos = 0
            for line in code_lines:
                try:
                    pos = shipped_lines.index(line, pos) + 1
                except ValueError:
                    self.fail(f'注释之外的代码行应原样、原序保留，缺失：{line[:60]!r}')

    def test_stylesheet_gzip_shrinks_by_at_least_45_percent(self):
        """注释剥离要真的瘦身：产物 gzip 比源码 gzip 少 45% 以上（#76）。"""
        source = (ROOT / 'build' / 'app.css').read_bytes()
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', fixture_data(td), '--out', out).returncode, 0)
            shipped = (out / 'assets' / 'app.css').read_bytes()
        before = len(gzip.compress(source, 9))
        after = len(gzip.compress(shipped, 9))
        self.assertLess(after, before)
        reduction = 1 - after / before
        self.assertGreaterEqual(reduction, 0.45,
                                f'gzip 降幅应 ≥45%，实际 {reduction:.1%}（{before} -> {after}）')

    def test_a_css_comment_reaching_the_product_makes_the_build_fail(self):
        """变异验证：只要有 CSS 注释漏进产物，构建就必须失败并说明原因（#77）。

        剥离逻辑本身（#76）只保证「按当前源码算得对」，不保证将来有人改坏它。
        这里用两种独立的变异把注释逼进产物，证明校验读的是产物字节而不是相信剥离器：

        1. 摘掉剥离调用（最真实的回归：有人把 strip_css_comments 从构建链里删了）；
        2. 剥离器工作正常、但注释藏在字符串里（按 CSS 词法它不是注释，剥离器故意
           保留），于是 /* 照样进了产物——这条只有校验产物本身才拦得住。
        """
        # 变异 1：构建链里不再调用剥离器，源码的 53 处注释原样进产物
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            shutil.copytree(ROOT / 'build', td / 'build')
            build_py = td / 'build' / 'build.py'
            src = build_py.read_text(encoding='utf-8')
            marker = ("    css = strip_css_comments((HERE / 'app.css')"
                      ".read_text(encoding='utf-8'))\n")
            self.assertIn(marker, src, '剥离调用点已变化，请同步本变异用例')
            build_py.write_text(src.replace(marker, "    css = (HERE / 'app.css')"
                                                    ".read_text(encoding='utf-8')\n"),
                                encoding='utf-8')
            r = run_build_in(td)
            self.assertNotEqual(r.returncode, 0, '产物残留注释应让构建失败')
            self.assertIn('assets/app.css', r.stderr + r.stdout, '失败信息应指明是哪个产物')
            self.assertIn('残留 CSS 注释', r.stderr + r.stdout, '失败信息应说明原因是残留注释')

        # 变异 2：剥离器不动，把 /* 藏进字符串字面量——按词法不是注释，会留在产物里
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            shutil.copytree(ROOT / 'build', td / 'build')
            css = td / 'build' / 'app.css'
            css.write_text(css.read_text(encoding='utf-8')
                           + '\n.x-guard::after{content:"/* 不是注释 */"}\n', encoding='utf-8')
            r = run_build_in(td)
            self.assertNotEqual(r.returncode, 0, '产物里出现 /* 就应让构建失败，不论来源')
            self.assertIn('assets/app.css', r.stderr + r.stdout, '失败信息应指明是哪个产物')
            self.assertIn('残留 CSS 注释', r.stderr + r.stdout, '失败信息应说明原因是残留注释')

    def test_vendored_scheduler_is_copied_byte_for_byte(self):
        """调度器随站点一起发：dist/assets/vendor/fsrs.esm.js 与 build/vendor/fsrs.esm.js 逐字节相同。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', fixture_data(td), '--out', out).returncode, 0)
            shipped = out / 'assets' / 'vendor' / 'fsrs.esm.js'

            self.assertTrue(shipped.is_file(), '产物里应有 assets/vendor/fsrs.esm.js')
            self.assertEqual(shipped.read_bytes(), VENDOR.read_bytes(),
                             '调度器产物应原样复制，不在构建里加工')

    def test_import_paths_in_the_shipped_script_all_resolve_inside_the_output(self):
        """产物里的模块依赖只能指向产物自己：相对路径逐个解析成真实文件，没有外部包或 CDN。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', fixture_data(td), '--out', out).returncode, 0)
            app_path = out / 'assets' / 'app.js'
            app = app_path.read_text(encoding='utf-8')

            self.assertIn("import('../vendor/fsrs.esm.js')",
                          (out / 'assets' / 'modules' / 'fsrs.js').read_text(encoding='utf-8'),
                          '调度器应改为动态导入，不在首屏静态依赖里')
            self.assertNotIn("from '../vendor/fsrs.esm.js'",
                             (out / 'assets' / 'modules' / 'fsrs.js').read_text(encoding='utf-8'),
                             '调度器不得再被静态导入')
            self.assertNotIn('/*__FSRS__*/', app, '调度器占位符应被导入语句替换')

            specifiers = re.findall(r"""from\s*['"]([^'"]+)['"]""", app)
            for spec in specifiers:
                with self.subTest(specifier=spec):
                    self.assertTrue(spec.startswith('./') or spec.startswith('../'),
                                    f'导入必须用相对路径，不应引用外部包：{spec}')
                    target = (app_path.parent / spec).resolve()
                    self.assertTrue(target.is_file(),
                                    f'导入路径 {spec} 应解析到产物里的文件：{target}')

            # 拆分出的模块同样只能相对引用产物内的文件
            modules = sorted((out / 'assets' / 'modules').glob('*.js'))
            self.assertEqual([p.name for p in modules],
                             ['audio.js', 'challenge.js', 'deck-storage.js', 'deck.js', 'flow.js', 'fsrs.js',
                              'i18n.js', 'kana.js', 'practice.js', 'render.js',
                              'state.js', 'stats.js', 'theme.js', 'util.js'],
                             '产物应含拆分出的文案、主题、调度卡、音频、视图、渲染与流程模块与词表/状态/纯函数模块')
            for module in modules:
                for spec in re.findall(r"""from\s*['"]([^'"]+)['"]""",
                                       module.read_text(encoding='utf-8')):
                    with self.subTest(module=module.name, specifier=spec):
                        self.assertTrue(spec.startswith('./') or spec.startswith('../'),
                                        f'模块导入必须用相对路径：{spec}')
                        target = (module.parent / spec).resolve()
                        self.assertTrue(target.is_file(),
                                        f'模块 {module.name} 的导入 {spec} 应解析到产物里的文件：{target}')

    def test_vendored_scheduler_exports_what_the_shipped_script_imports(self):
        """导入的名字在 vendor 产物里真实存在：文件过期或换包会在这里先红。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', fixture_data(td), '--out', out).returncode, 0)
            fsrs_mod = (out / 'assets' / 'modules' / 'fsrs.js').read_text(encoding='utf-8')
            app = (out / 'assets' / 'app.js').read_text(encoding='utf-8')

            # 调度器懒加载（ticket 07）：fsrs.js 只能动态导入 vendor，不得静态导入
            self.assertNotIn("from '../vendor/fsrs.esm.js'", fsrs_mod,
                             '调度卡模块不得静态导入 vendor 产物')
            self.assertIn("import('../vendor/fsrs.esm.js')", fsrs_mod,
                           '调度卡模块应动态导入 vendor 产物')

            # 页面要用的入口在 vendor 产物里真实存在：文件过期或换包会在这里先红
            used = ['fsrs', 'generatorParameters', 'createEmptyCard', 'Rating']
            vendor = (out / 'assets' / 'vendor' / 'fsrs.esm.js').read_text(encoding='utf-8')
            exported = {n.strip().rstrip(',') for n in vendor.rsplit('export {', 1)[1]
                        .split('}', 1)[0].split('\n') if n.strip()}
            for name in used:
                self.assertIn(name, exported, f'vendor 产物应导出 {name}')

    def test_review_group_constants_match_the_scheduler_state_enum(self):
        """复习清单四分组的状态常量与调度器 State 枚举一致：常量抄错会在这里先红。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', fixture_data(td), '--out', out).returncode, 0)
            fsrs_mod = (out / 'assets' / 'modules' / 'fsrs.js').read_text(encoding='utf-8')
            stats_mod = (out / 'assets' / 'modules' / 'stats.js').read_text(encoding='utf-8')

            self.assertNotIn("from '../vendor/fsrs.esm.js'", stats_mod,
                             '视图层不得直接导入 vendor：分组常量应由调度卡模块导出')

            # vendor 产物里 State 枚举的真实值（对象字面量，解析出四个名字到数字的映射）
            vendor = (out / 'assets' / 'vendor' / 'fsrs.esm.js').read_text(encoding='utf-8')
            match = re.search(r'State = Object\.freeze\(\{(.*?)\}\)', vendor, re.S)
            self.assertIsNotNone(match, 'vendor 产物里应能找到 State 枚举')
            enum = dict(re.findall(r'(\w+):\s*(\d+)', match.group(1)))

            # 调度卡模块导出的四个分组常量：name → state
            groups = re.search(r'export const RAGroups = \[(.*?)\];', fsrs_mod, re.S)
            self.assertIsNotNone(groups, '调度卡模块应导出 RAGroups 常量')
            constants = re.findall(r"\['(\w+)',\s*(\d+)", groups.group(1))
            self.assertEqual([name for name, _ in constants],
                             ['New', 'Learning', 'Review', 'Relearning'],
                             '复习清单四分组应为 New / Learning / Review / Relearning')
            for name, value in constants:
                self.assertEqual(int(value), int(enum[name]),
                                 f'分组常量 {name} 应与调度器 State 枚举一致')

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


class ModuleGraphTest(unittest.TestCase):
    """构建期模块图校验：依赖方向单向、无环、无占位符残留、入口存在。"""

    def shipped_graph(self, out):
        """读 dist 产物里的模块依赖图（相对导入解析成产物内路径）。"""
        import re
        graph = {}
        # 入口 + 模块 + 被导入的数据模块（索引与全量词表）与 vendor 产物（后两者无出边，是图里的叶子）
        # 入口 + 模块 + 被导入的数据模块（索引、全量词表、分片加载表与各分片）与 vendor 产物
        # （后几类无出边，是图里的叶子）
        roots = ['assets/app.js', 'assets/deck-index.js', 'assets/deck.js',
                 'assets/decks/registry.js', 'assets/deck-slices/loader.js'] + sorted(
            p.relative_to(out).as_posix() for p in (out / 'assets' / 'deck-slices').glob('slice-*.js'))
        roots += sorted(p.relative_to(out).as_posix() for p in (out / 'assets' / 'modules').glob('*.js'))
        roots += sorted(p.relative_to(out).as_posix()
                        for p in (out / 'assets' / 'vendor').glob('*.js'))
        for rel in roots:
            text = (out / rel).read_text(encoding='utf-8')
            deps = []
            for spec in re.findall(r"""(?:import|export)\s[^;'"]*?from\s*['"]([^'"]+)['"]""", text):
                self.assertTrue(spec.startswith('./') or spec.startswith('../'),
                                f'{rel} 导入了非相对模块：{spec}')
                deps.append(posixpath.normpath((Path(rel).parent / spec).as_posix()))
            graph[rel] = deps
        return graph

    def test_shipped_modules_form_an_acyclic_graph_with_one_way_dependencies(self):
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', fixture_data(td), '--out', out).returncode, 0)
            graph = self.shipped_graph(out)

            self.assertIn('assets/app.js', graph, '入口必须在产物里')
            # 视图不得依赖渲染或流程；渲染不得依赖流程；方向只能从入口指向叶子
            views = ['assets/modules/practice.js', 'assets/modules/stats.js',
                     'assets/modules/challenge.js']
            for v in views:
                for dep in graph[v]:
                    self.assertNotIn('render', dep, f'{v} 不得依赖渲染模块')
                    self.assertNotIn('flow', dep, f'{v} 不得依赖流程模块')
            self.assertNotIn('assets/modules/flow.js', graph['assets/modules/render.js'],
                             '渲染不得依赖流程')
            # 环检测：拓扑排序能排出全部节点即无环
            remaining = dict(graph)
            ordered = []
            while remaining:
                ready = [n for n, deps in remaining.items() if all(d in ordered for d in deps)]
                self.assertTrue(ready, f'模块图存在环，剩余：{sorted(remaining)}')
                ordered += ready
                for n in ready:
                    del remaining[n]
            self.assertEqual(len(ordered), len(graph))

    def test_entry_static_dependencies_do_not_import_the_scheduler(self):
        """首屏静态依赖不导入调度器：入口沿静态 import 传递闭包里不应出现 vendor。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', fixture_data(td), '--out', out).returncode, 0)

            # 只走静态 `from '...'`（动态 import(...) 是运行时按需加载，不算首屏依赖）
            static_re = re.compile(r"""(?:import|export)\s[^;'"]*?from\s*['"]([^'"]+)['"]""")
            seen = {'assets/app.js'}
            frontier = ['assets/app.js']
            while frontier:
                rel = frontier.pop()
                text = (out / rel).read_text(encoding='utf-8')
                for spec in static_re.findall(text):
                    if not (spec.startswith('./') or spec.startswith('../')):
                        continue
                    target = posixpath.normpath((Path(rel).parent / spec).as_posix())
                    if target not in seen:
                        seen.add(target)
                        frontier.append(target)

            self.assertFalse([p for p in seen if p.startswith('assets/vendor')],
                             f'首屏静态依赖不应导入 vendor 产物，实际闭包：{sorted(seen)}')

    def test_shipped_modules_carry_no_data_or_scheduler_placeholders(self):
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', fixture_data(td), '--out', out).returncode, 0)
            for rel in ['assets/app.js'] + sorted(
                    p.relative_to(out).as_posix() for p in (out / 'assets' / 'modules').glob('*.js')):
                text = (out / rel).read_text(encoding='utf-8')
                for placeholder in ('/*__DATA__*/', '/*__FSRS__*/'):
                    self.assertNotIn(placeholder, text, f'{rel} 不应残留占位符 {placeholder}')

    def test_a_cyclic_dependency_makes_the_build_fail(self):
        """变异验证：把一条循环依赖注入复制出的 build/ 后构建必须失败。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            # build.py 按自身所在目录找模块，复制整个 build/ 即可在副本里做变异
            shutil.copytree(ROOT / 'build', td / 'build')
            util = td / 'build' / 'modules' / 'util.js'
            util.write_text(util.read_text(encoding='utf-8')
                            + "\nimport {hira} from './kana.js';\n", encoding='utf-8')
            r = run_build_in(td)
            self.assertNotEqual(r.returncode, 0, '循环依赖应让构建失败')
            self.assertIn('环', r.stderr + r.stdout)

    def test_shipped_ui_has_no_redundant_titles(self):
        """UI 元素语义重复 lint：index.html 与各模块的 title 不得与 aria-label 或可见文本重复。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', fixture_data(td), '--out', out).returncode, 0)
            # 检查跑在每次 site 构建里：真实源码能构建成功即无违规；
            # 这里再显式断言产物页面与模块里没有 title 与 aria-label/可见文本同值的元素
            for rel in ['index.html'] + sorted(
                    p.relative_to(out).as_posix() for p in (out / 'assets' / 'modules').glob('*.js')):
                text = (out / rel).read_text(encoding='utf-8')
                for tag in re.finditer(r'<[a-zA-Z][^>]*>', text):
                    attrs = dict(re.findall(r'([a-zA-Z-]+)="([^"]*)"', tag.group(0)))
                    title = attrs.get('title')
                    if title is None:
                        continue
                    self.assertNotEqual(
                        attrs.get('aria-label'), title,
                        f'{rel} 的元素 title 与 aria-label 语义重复：{title}')
                    self.assertNotEqual(
                        text[tag.end():tag.end() + len(title)], title,
                        f'{rel} 的元素 title 与可见文本语义重复：{title}')

    def test_skip_hints_use_japanese_ime_fullwidth_glyphs(self):
        """跳过 / 不再出现的快捷键提示用日文输入法直接打出的全角 ｓ / ｄ。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', fixture_data(td), '--out', out).returncode, 0)
            i18n = (out / 'assets' / 'modules' / 'i18n.js').read_text(encoding='utf-8')
            # 中英文各一条，逐条检查所有匹配项
            pairs = re.findall(r"\b(skip|drop):'([^']*)'", i18n)
            self.assertEqual(len(pairs), 4, f'中英文应有 4 条快捷键文案，实际：{pairs}')
            for key, text in pairs:
                self.assertIn('ｓ' if key == 'skip' else 'ｄ', text,
                              f'{key} 提示应使用全角字符：{text}')
                self.assertNotRegex(text, r'(?<![A-Za-z])[sd](?![A-Za-z])',
                                    f'{key} 提示不应再写半角 s / d：{text}')
            practice = (out / 'assets' / 'modules' / 'practice.js').read_text(encoding='utf-8')
            m = re.search(r"howTip',\s*\{s:'<kbd>([^<]*)</kbd>',\s*d:'<kbd>([^<]*)</kbd>'\}", practice)
            self.assertIsNotNone(m, 'howTip 应有 s / d 的 kbd 提示')
            self.assertEqual(m.groups(), ('ｓ', 'ｄ'))

    def test_halfwidth_skip_hint_makes_the_build_fail(self):
        """变异验证：把快捷键提示改回半角 s / d 后构建必须失败。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            shutil.copytree(ROOT / 'build', td / 'build')
            i18n = td / 'build' / 'modules' / 'i18n.js'
            src = i18n.read_text(encoding='utf-8')
            self.assertIn("skip:'跳过（输入 ｓ）'", src)
            i18n.write_text(src.replace("skip:'跳过（输入 ｓ）'", "skip:'跳过（输入 s）'"),
                            encoding='utf-8')
            r = run_build_in(td)
            self.assertNotEqual(r.returncode, 0, '半角快捷键提示应让构建失败')
            self.assertIn('全角', r.stderr + r.stdout)

            shutil.copytree(ROOT / 'build', td / 'build2')
            practice = td / 'build2' / 'modules' / 'practice.js'
            src = practice.read_text(encoding='utf-8')
            self.assertIn("{s:'<kbd>ｓ</kbd>', d:'<kbd>ｄ</kbd>'}", src)
            practice.write_text(src.replace("{s:'<kbd>ｓ</kbd>', d:'<kbd>ｄ</kbd>'}",
                                            "{s:'<kbd>s</kbd>', d:'<kbd>ｄ</kbd>'}"),
                                encoding='utf-8')
            r = subprocess.run([sys.executable, str(td / 'build2' / 'build.py'), 'site',
                                '--data', str(ROOT / 'data'), '--out', str(td / 'dist2')],
                               capture_output=True, text=True, timeout=180)
            self.assertNotEqual(r.returncode, 0, 'howTip 半角 kbd 应让构建失败')
            self.assertIn('全角', r.stderr + r.stdout)

    def test_a_redundant_title_makes_the_build_fail(self):
        """变异验证：注入 title 与 aria-label 同值（或与可见文本同值）的元素后构建必须失败。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            shutil.copytree(ROOT / 'build', td / 'build')
            util = td / 'build' / 'modules' / 'util.js'
            util.write_text(util.read_text(encoding='utf-8')
                            + '\nexport const BAD = \'<button title="播放读音" '
                            'aria-label="播放读音">▶</button>\';\n', encoding='utf-8')
            r = run_build_in(td)
            self.assertNotEqual(r.returncode, 0, 'title 与 aria-label 重复应让构建失败')
            self.assertIn('语义重复', r.stderr + r.stdout)

            shutil.copytree(ROOT / 'build', td / 'build2')
            util = td / 'build2' / 'modules' / 'util.js'
            util.write_text(util.read_text(encoding='utf-8')
                            + '\nexport const BAD2 = \'<button title="播放读音">播放读音</button>\';\n',
                            encoding='utf-8')
            r = run_build_in(td)
            self.assertNotEqual(r.returncode, 0, 'title 与可见文本重复应让构建失败')
            self.assertIn('语义重复', r.stderr + r.stdout)


class VendoredSchedulerTest(unittest.TestCase):
    """提交进 build/vendor/ 的调度器产物：断网可用的前提是它自身不拉任何外部东西。"""

    def test_vendored_scheduler_is_a_self_contained_bundle(self):
        """单文件 ESM：没有模块依赖边，也没有任何取网 API 或 CDN 主机名。

        上游的文档注释里留着指向 issue 与 MDN 的链接，那些只是注释文本，
        运行时不请求；真正的断网证据是 e2e 里的「零外部请求」用例。
        """
        text = VENDOR.read_text(encoding='utf-8')

        self.assertNotRegex(text, r'(?m)^\s*import[\s{*]', '产物不应再 import 任何模块')
        self.assertNotRegex(text, r'(?m)^\s*export\s+\*\s*from', '产物不应再 re-export 任何模块')
        self.assertNotIn('require(', text, '产物不应含 CommonJS require')
        self.assertNotRegex(text, r'\bimport\s*\(', '产物不应含动态 import')
        for api in ('fetch(', 'XMLHttpRequest', 'importScripts', 'sendBeacon'):
            self.assertNotIn(api, text, f'产物不应含取网 API：{api}')
        for host in ('esm.sh', 'jsdelivr', 'unpkg', 'cdnjs', 'cdn.'):
            self.assertNotIn(host, text, f'产物不应引用 CDN：{host}')

    def test_vendored_scheduler_carries_its_provenance_and_license(self):
        """文件头写明版本、打包命令与 MIT 来源：重新打包时能照着复现，删除许可会被拦下。"""
        head = VENDOR.read_text(encoding='utf-8')[:4096]

        self.assertIn('ts-fsrs 6.0.1', head, '应写明上游包与版本')
        self.assertIn('esbuild', head, '应写明打包工具')
        self.assertIn('--bundle', head, '应写明可复现的打包命令')
        self.assertIn('--format=esm', head, '应写明产物格式')
        self.assertIn('MIT', head, '应写明许可')
        self.assertIn('Permission is hereby granted', head, '应带上 MIT 许可全文')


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


SET_ID = 'eggrolls-jlpt10k'


def write_second_set(data_dir, version=None, content_languages=None):
    """在 data/decks/<id>/ 写一份最小的第二练习集（含一条带命名空间的录音键）。"""
    set_dir = Path(data_dir) / 'decks' / SET_ID
    audio_dir = set_dir / 'audio' / SET_ID
    audio_dir.mkdir(parents=True)
    d = {'w': '高校', 'a': ['こうこう'], 'f': 19,
         'r': [{'reading': 'こうこう', 'meaning': '高中', 'meaningTC': '高中', 'pos': '名', 'notes': '',
                'example': '', 'exampleTranslation': '', 'exampleTranslationTC': '',
                'audioKey': SET_ID + '/0', 'frequency': 19,
                'relations': [{'headword': '高等学校', 'reading': '高等学校',
                               'meaning': '（“高校”的全称）高级中学', 'kind': 'synonym'}],
                'extra': {}}]}
    (set_dir / 'deck.json').write_text(json.dumps([d], ensure_ascii=False, separators=(',', ':')),
                                       encoding='utf-8')
    (audio_dir / '0.mp3').write_bytes(MP3 + b'2')
    registry_dir = Path(data_dir) / 'decks'
    registry_dir.mkdir(parents=True, exist_ok=True)
    registry = registry_dir / 'manifest.json'
    spec = {'version': 1, 'sets': []}
    if registry.is_file():
        spec = json.loads(registry.read_text(encoding='utf-8'))
    entry = {'id': SET_ID, 'path': f'decks/{SET_ID}', 'audioNamespace': SET_ID}
    if content_languages is not None:
        entry['contentLanguages'] = content_languages
    spec['sets'].append(entry)
    registry.write_text(json.dumps(spec, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    if version is not None:
        (set_dir / 'version.txt').write_text(version, encoding='utf-8')
    return set_dir


def read_export(text, name):
    """从生成的 ES Module 文本里读出导出的 JSON 值。"""
    return json.loads(text.split(f'export const {name}=', 1)[1].split(';\n', 1)[0])


class PerSetSiteTest(unittest.TestCase):
    """每练习集一份数据版本与产物（spec #79 / ticket #82）。默认集布局与版本不变。"""

    def test_default_version_is_unchanged_and_second_set_has_its_own(self):
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            data = td / 'data'
            write_data_fixture(data, [entry('私', 'わたし', '1')], {'1': MP3})
            write_second_set(data)
            out = td / 'dist'
            r = run_site('--data', data, '--out', out)
            self.assertEqual(r.returncode, 0, r.stderr)

            default_version = hashlib.sha256((data / 'deck.json').read_bytes()).hexdigest()[:8]
            index = (out / 'assets' / 'deck-index.js').read_text(encoding='utf-8')
            full = (out / 'assets' / 'deck.js').read_text(encoding='utf-8')
            self.assertEqual(read_export(index, 'DECK_VERSION'), default_version)
            self.assertEqual(read_export(full, 'DECK_VERSION'), default_version)

            prefix = 'assets/decks/' + SET_ID
            set_index = (out / prefix / 'deck-index.js').read_text(encoding='utf-8')
            set_full = (out / prefix / 'deck.js').read_text(encoding='utf-8')
            set_version = read_export(set_index, 'DECK_VERSION')
            self.assertNotEqual(set_version, default_version, '第二集应有独立数据版本')
            self.assertEqual(len(set_version), 8)
            self.assertEqual(read_export(set_full, 'DECK_VERSION'), set_version)
            loader = (out / prefix / 'deck-slices/loader.js').read_text(encoding='utf-8')
            self.assertEqual(read_export(loader, 'SLICE_VERSION'), set_version)
            self.assertIn('export const DECK_SET_ID=' + json.dumps(SET_ID), set_index)
            self.assertIn('export const DECK_SET_ID=' + json.dumps(SET_ID), set_full)
            self.assertIn('export const AUDIO_NAMESPACE=' + json.dumps(SET_ID), set_index)
            set_audio = (out / prefix / 'modules' / 'audio.js').read_text(encoding='utf-8')
            self.assertIn("import {DECK_SET_ID} from '../deck-index.js'", set_audio)
            self.assertIn("'assets/decks/' + DECK_SET_ID + '/audio/'", set_audio,
                          '命名集的 audio.js 应按当前集解析录音目录')

    def test_second_set_slices_are_count_aligned_and_namespaced_audio_is_shipped(self):
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            data = td / 'data'
            write_data_fixture(data, [entry('私', 'わたし', '1')], {'1': MP3})
            write_second_set(data)
            out = td / 'dist'
            self.assertEqual(run_site('--data', data, '--out', out).returncode, 0)

            prefix = out / 'assets' / 'decks' / SET_ID
            rows = read_export((prefix / 'deck-index.js').read_text(encoding='utf-8'), 'DECK_INDEX')
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0][4], SET_ID + '/0', '索引录音键应带命名空间')
            slices = sorted((prefix / 'deck-slices').glob('slice-*.js'))
            self.assertEqual(len(slices), 1)
            slice_rows = read_export(slices[0].read_text(encoding='utf-8'), 'SLICE')
            self.assertEqual(len(slice_rows), 1)
            self.assertEqual(slice_rows[0][0][0]['audioKey'], SET_ID + '/0')
            self.assertEqual((prefix / 'audio' / SET_ID / '0.mp3').read_bytes(), MP3 + b'2')
            self.assertFalse((prefix / 'audio' / '0.mp3').exists(),
                             '命名空间集不应有未命名空间的音频文件')

    def test_relations_ride_along_in_the_shipped_set_data(self):
        """关系词随结构化义项进入命名集产物（判定页附件的数据来源，spec #79 / ticket #84）：
        分片与全量词表都带 relations，判定页附件才有数据可展示；默认集义项仍是旧 8 元组。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            data = td / 'data'
            write_data_fixture(data, [entry('私', 'わたし', '1')], {'1': MP3})
            write_second_set(data)
            out = td / 'dist'
            self.assertEqual(run_site('--data', data, '--out', out).returncode, 0)

            prefix = out / 'assets' / 'decks' / SET_ID
            slice_rows = read_export((prefix / 'deck-slices' / 'slice-00.js').read_text(encoding='utf-8'), 'SLICE')
            self.assertEqual(
                slice_rows[0][0][0]['relations'],
                [{'headword': '高等学校', 'reading': '高等学校',
                  'meaning': '（“高校”的全称）高级中学', 'kind': 'synonym'}],
                '分片义项应带关系词，判定页附件才有数据来源',
            )
            full = read_export((prefix / 'deck.js').read_text(encoding='utf-8'), 'DECK')
            self.assertEqual(full[0]['r'][0]['relations'], slice_rows[0][0][0]['relations'],
                             '全量词表与分片的关系词应一致')

            default = read_export((out / 'assets' / 'deck.js').read_text(encoding='utf-8'), 'DECK')
            self.assertEqual(default[0]['r'][0], ['わたし', '释义', '名词', '', '<b>私</b>はアンです。',
                                                 '我是安。', '1', 19],
                             '默认集义项保持旧 8 元组，没有关系词')

    def test_verdict_page_components_use_role_layer_tokens_only(self):
        """判定页改版（#91）的样式只引用角色层令牌（ADR-0006 基线）：不碰 --ai / --rule。

        覆盖关系词卡片 .rel-card、例句区 .examples、题头 ruby 的 rt 与判定标签；
        旧的内嵌 .rels 块已随改版删除，这里改查新选择器。
        """
        css = strip_css_comments((ROOT / 'build' / 'app.css').read_text(encoding='utf-8'))
        wanted = ('.rel-card', '.examples', '.verdict-head rt', '.verdict-head .seal', '.diff-compare')
        rules = [(sel, body) for sel, body in re.findall(r'([^{}]+)\{([^{}]*)\}', css)]
        for prefix in wanted:
            self.assertTrue(any(sel.strip().startswith(prefix) for sel, _ in rules),
                            f'样式表里应存在 {prefix} 的规则')
        for sel, body in rules:
            if not any(sel.strip().startswith(p) for p in wanted):
                continue
            self.assertNotIn('--ai', body, f'{sel} 引用旧变量 --ai')
            self.assertNotIn('--rule', body, f'{sel} 引用旧变量 --rule')
            self.assertIsNone(re.search(r'#[0-9a-fA-F]{3,8}\b', body),
                             f'{sel} 写死了十六进制色值，应改用角色层令牌')
            self.assertIsNone(re.search(r'\brgba?\(', body),
                             f'{sel} 写死了 rgb 色值，应改用角色层令牌')

    def test_ui_baseline_components_use_role_layer_tokens_only(self):
        """UI 改版样式地基（#88）：分段控件、底部操作栏、强调卡片、危险按钮、对错标签
        只引用角色层令牌，不写死色值、不碰 --ai / --rule 旧变量。"""
        rules = css_rules(UI_BASELINE_SELECTORS)
        # 五个组件各自都要被覆盖到，防止某个组件改名后整条规则被漏检
        for prefix in UI_BASELINE_SELECTORS:
            self.assertTrue(any(sel.startswith(prefix) for sel, _ in rules),
                            f'缺少 {prefix} 的组件规则')
        for sel, body in rules:
            for old in ('--ai', '--rule'):
                self.assertNotIn(old, body, f'{sel} 引用旧变量 {old}')
            self.assertIsNone(re.search(r'#[0-9a-fA-F]{3,8}\b', body),
                              f'{sel} 写死了十六进制色值，应改用角色层令牌')
            self.assertIsNone(re.search(r'\brgba?\(', body),
                              f'{sel} 写死了 rgb 色值，应改用角色层令牌')

    def test_seal_states_differ_by_more_than_hue(self):
        """对错不只靠颜色（spec #87 Story 15/25）：--error 与 --primary 在四主题同色，
        所以朱印三态必须靠填充方式与字形可分（#106 起判定结论由朱印独占）。"""
        css = strip_css_comments((ROOT / 'build' / 'app.css').read_text(encoding='utf-8'))
        base = re.search(r'\.verdict-head \.seal\{([^{}]*)\}', css)
        bad = re.search(r'\.verdict-head \.seal\.bad\{([^{}]*)\}', css)
        skip = re.search(r'\.verdict-head \.seal\.skip\{([^{}]*)\}', css)
        self.assertIsNotNone(base, '应有 .verdict-head .seal 基础规则')
        self.assertIsNotNone(bad, '应有 .verdict-head .seal.bad 规则')
        self.assertIsNotNone(skip, '应有 .verdict-head .seal.skip 规则')
        self.assertIn('background:var(--primary)', base.group(1), '答对应实心主色填充')
        self.assertIn('background:transparent', bad.group(1), '答错应描边不填充，与答对可区分')
        self.assertNotEqual(bad.group(1), skip.group(1), '答错与跳过不能只有类名不同')

    def test_interactive_controls_meet_the_44px_touch_target(self):
        """可点击元素最小高度 44px（DESIGN §9 / spec #87 验收条款）。

        只查样式表里直接声明的高度下限：原生 checkbox/radio 在视觉上被 label 包裹、
        实际点击区由 label 撑起，不在此列的判定范围内（浏览器用例覆盖真实点击区）。
        """
        css = strip_css_comments((ROOT / 'build' / 'app.css').read_text(encoding='utf-8'))
        for selector, body in re.findall(r'([^{}]+)\{([^{}]*)\}', css):
            if not re.search(r'min-height:\s*(\d+)px', body):
                continue
            sel = selector.strip()
            if not any(token in sel for token in ('.deck-pick select', '.content-pick select')):
                continue
            height = int(re.search(r'min-height:\s*(\d+)px', body).group(1))
            self.assertGreaterEqual(height, 44, f'{sel} 的可点击高度 {height}px 低于 44px 下限')

    def test_paper_themes_shrink_capsules_to_the_small_radius(self):
        """纸墨组合的胶囊要收成小圆角（spec #87 §2「不要写死 999px」）。
        做法是用组件令牌 --shape-pill，只影响这些新组件，不动共享的 --shape-full。"""
        css = strip_css_comments((ROOT / 'build' / 'app.css').read_text(encoding='utf-8'))
        self.assertRegex(css, r'\[data-ui-theme\^=paper\]\{[^{}]*--shape-pill:var\(--shape-sm\)',
                         '纸墨组合应把 --shape-pill 收成 --shape-sm')
        self.assertNotRegex(css, r'\[data-ui-theme\^=paper\]\{[^{}]*--shape-full:',
                            '不应改写共享的 --shape-full，避免波及既有胶囊组件')
        rules = css_rules(UI_BASELINE_SELECTORS)
        for sel, body in rules:
            self.assertIsNone(re.search(r'border-radius:\s*\d', body),
                              f'{sel} 写死了圆角数值，应改用形状令牌')

    def test_unknown_set_id_makes_the_build_fail(self):
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            data = td / 'data'
            write_data_fixture(data, [entry('私', 'わたし', '1')], {'1': MP3})
            set_dir = write_second_set(data)
            self.assertEqual(run_site('--data', data, '--out', td / 'dist').returncode, 0)
            registry = data / 'decks' / 'manifest.json'
            spec = json.loads(registry.read_text(encoding='utf-8'))
            spec['sets'] = []
            registry.write_text(json.dumps(spec, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
            r = run_site('--data', data, '--out', td / 'dist2')
            self.assertNotEqual(r.returncode, 0)
            self.assertIn('练习集 ID', r.stderr)
            self.assertFalse((td / 'dist2').exists(), '校验失败不应留下半成品')

    def test_audio_namespace_mismatch_makes_the_build_fail(self):
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            data = td / 'data'
            write_data_fixture(data, [entry('私', 'わたし', '1')], {'1': MP3})
            set_dir = write_second_set(data)
            self.assertEqual(run_site('--data', data, '--out', td / 'dist').returncode, 0)
            # 只改数据里的录音键，磁盘上的音频目录仍是 eggrolls-jlpt10k/：命名空间错配
            deck = json.loads((set_dir / 'deck.json').read_text(encoding='utf-8'))
            deck[0]['r'][0]['audioKey'] = 'wrong-namespace/0'
            (set_dir / 'deck.json').write_text(json.dumps(deck, ensure_ascii=False, separators=(',', ':')),
                                               encoding='utf-8')
            r = run_site('--data', data, '--out', td / 'dist2')
            self.assertNotEqual(r.returncode, 0)
            self.assertIn('音频命名空间', r.stderr)
            self.assertFalse((td / 'dist2').exists())

    def test_version_drift_between_index_and_slice_makes_the_build_fail(self):
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            shutil.copytree(ROOT / 'build', td / 'build')
            build_py = td / 'build' / 'build.py'
            src = build_py.read_text(encoding='utf-8')
            marker = "def slice_loader_js(slice_count, version):"
            self.assertIn(marker, src)
            # 让加载表带一个与索引/分片不同的版本号：构建前的同版本校验必须拦下漂移
            build_py.write_text(src.replace(
                marker,
                "def slice_loader_js(slice_count, version):\n    version = version + 'X'"),
                encoding='utf-8')
            data = td / 'data'
            write_data_fixture(data, [entry('私', 'わたし', '1')], {'1': MP3})
            cmd = [sys.executable, str(build_py), 'site', '--data', data, '--out', td / 'dist']
            r = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
            self.assertNotEqual(r.returncode, 0, '索引与分片版本漂移应让构建失败')
            self.assertIn('版本', r.stderr)

    def test_each_set_declares_its_supported_content_languages(self):
        """内容语言能力声明随产物下发（spec #79 / ticket #85）：每集索引与全量词表
        都导出 CONTENT_LANGUAGES；默认集声明英文+简体，命名集按登记表声明。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            data = td / 'data'
            write_data_fixture(data, [entry('私', 'わたし', '1')], {'1': MP3})
            write_second_set(data, content_languages=['zh-CN', 'zh-TW'])
            out = td / 'dist'
            r = run_site('--data', data, '--out', out)
            self.assertEqual(r.returncode, 0, r.stderr)

            default_index = (out / 'assets' / 'deck-index.js').read_text(encoding='utf-8')
            self.assertIn('export const CONTENT_LANGUAGES=', default_index,
                          '默认集索引应导出内容语言声明')
            self.assertEqual(read_export(default_index, 'CONTENT_LANGUAGES'),
                             ['en', 'zh-CN'], '默认集应声明英文优先 + 简体中文')

            default_full = (out / 'assets' / 'deck.js').read_text(encoding='utf-8')
            self.assertEqual(read_export(default_full, 'CONTENT_LANGUAGES'), ['en', 'zh-CN'])

            prefix = 'assets/decks/' + SET_ID
            set_index = (out / prefix / 'deck-index.js').read_text(encoding='utf-8')
            self.assertEqual(read_export(set_index, 'CONTENT_LANGUAGES'),
                             ['zh-CN', 'zh-TW'], '命名集应按登记表声明简繁两种内容语言')
            set_full = (out / prefix / 'deck.js').read_text(encoding='utf-8')
            self.assertEqual(read_export(set_full, 'CONTENT_LANGUAGES'), ['zh-CN', 'zh-TW'])

    def test_unknown_content_language_in_registry_makes_the_build_fail(self):
        """登记表里的内容语言声明不受支持时构建失败，不让非法声明下发到运行时。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            data = td / 'data'
            write_data_fixture(data, [entry('私', 'わたし', '1')], {'1': MP3})
            write_second_set(data, content_languages=['zh-CN', 'fr'])
            r = run_site('--data', data, '--out', td / 'dist')
            self.assertNotEqual(r.returncode, 0)
            self.assertIn('内容语言', r.stderr)
            self.assertFalse((td / 'dist').exists(), '校验失败不应留下半成品')

    def test_committed_default_site_output_is_byte_identical(self):
        """默认集产物逐字节不变：新增的多练习集产物不能改动默认路径上的任何文件。"""
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            baseline = td / 'baseline'
            self.assertEqual(run_site('--data', DATA, '--out', baseline).returncode, 0)

            data = td / 'data'
            shutil.copytree(DATA, data)
            write_second_set(data)
            current = td / 'current'
            self.assertEqual(run_site('--data', data, '--out', current).returncode, 0)

            def default_only(root):
                return {p.relative_to(root).as_posix(): p.read_bytes()
                        for p in root.rglob('*')
                        if p.is_file() and not p.relative_to(root).as_posix().startswith('assets/decks/')}

            before = default_only(baseline)
            after = default_only(current)
            self.assertEqual(after, before, '加入第二集不应改变默认集产物的任何一个字节')
            self.assertIn('4f89de5e', (current / 'assets' / 'deck-index.js').read_text(encoding='utf-8'))


class PerSetIndexBudgetTest(unittest.TestCase):
    """命名集的索引预算按词数折算：默认集阈值是按 1476 词调的。

    eggrolls 的读音数组另存完整假名（19.0 B/词 vs 默认集 13.7 B/词），2157 词的
    n1-low 索引 41 KB 会顶穿按 1476 词定的 25 KB 线。索引体积与词数线性相关，按
    每词上限折算；默认集仍走原来那条固定阈值，回归时照样报警。
    """

    def test_index_budget_scales_with_word_count(self):
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            data = td / 'data'
            # 造一个远超默认集阈值、但与词数相称的第二集
            big = []
            for i in range(3000):
                big.append({
                    'w': f'言葉{i:04d}', 'a': [f'ことば{i:04d}'], 'f': i,
                    'r': [{'reading': f'ことば{i:04d}', 'meaning': '测试', 'pos': '名',
                           'notes': '', 'example': '', 'exampleTranslation': '',
                           'exampleTranslationTC': '', 'audioKey': None, 'frequency': i,
                           'relations': [], 'extra': {}}],
                })
            set_dir = data / 'decks' / SET_ID
            set_dir.mkdir(parents=True)
            (set_dir / 'deck.json').write_text(
                json.dumps(big, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
            write_second_set(data)  # 覆写 registry 与录音，词表保留上面这份
            (set_dir / 'deck.json').write_text(
                json.dumps(big, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
            write_data_fixture(data, [entry('私', 'わたし', '1')], {})

            out = td / 'dist'
            r = run_site('--data', data, '--out', out)
            self.assertEqual(r.returncode, 0,
                             f'3000 词的命名集应按词数折算索引预算，不该被 25 KB 挡住：{r.stderr}')
            size = len(gzip.compress((out / 'assets/decks' / SET_ID / 'deck-index.js').read_bytes()))
            self.assertLess(size, 3000 * 25, '3000 词的索引应在折算预算内')


class RepeatedBuildDoesNotRewriteRecordingsTest(unittest.TestCase):
    """重复构建不重写音频：一万多个录音每次重写会白白磨损 SSD。

    write_site 靠内容比对跳过未变文件，这里用 mtime + inode 双重断言锁住这个保证：
    连续构建两次，所有录音的时间戳与 inode 都必须原样不动。inode 变化意味着文件被
    删掉重建过——那同样是多余的写。
    """

    def test_repeated_build_leaves_every_recording_untouched(self):
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            data = fixture_data(td)
            out = td / 'dist'
            self.assertEqual(run_site('--data', data, '--out', out).returncode, 0)

            def snapshot():
                return {p.relative_to(out).as_posix(): (p.stat().st_ino, p.stat().st_mtime_ns)
                        for p in out.rglob('*.mp3')}

            before = snapshot()
            self.assertTrue(before, '夹具应产出录音，否则这条断言是空的')
            # 连跑两次：第一次是常规重跑，第二次确认状态没被上次构建改变
            for _ in range(2):
                self.assertEqual(run_site('--data', data, '--out', out).returncode, 0)
                self.assertEqual(snapshot(), before,
                                 '未变的录音在重复构建后不该被重写（mtime / inode 都要原样）')


class RegistryKeepsDeclarationOrderTest(unittest.TestCase):
    """练习集选择器按登记表声明顺序展示：顺序就是难度曲线，不能被字母序打乱。

    eggrolls 按 N5→N1 登记（ADR-0013 的循序渐进目标）。registry.js 一度用
    sorted() 输出，把顺序变成 n1-high…n5 的字母序，等于把难度曲线倒过来；集合
    比较式的测试发现不了，只有逐位比较顺序才能拦住。
    """

    def test_registry_preserves_the_order_declared_in_the_manifest(self):
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            data = td / 'data'
            write_data_fixture(data, [entry('私', 'わたし', '1')], {'1': MP3})
            # 故意用故意「逆字母序」的 ID，确保任何排序都会改变它
            declared = ['zzz-first', 'mmm-second', 'aaa-third']
            registry_dir = data / 'decks'
            registry_dir.mkdir(parents=True, exist_ok=True)
            (registry_dir / 'manifest.json').write_text(json.dumps({
                'version': 1,
                'sets': [{'id': i, 'path': f'decks/{i}', 'audioNamespace': i,
                          'contentLanguages': ['zh-CN']} for i in declared],
            }, ensure_ascii=False), encoding='utf-8')
            for i in declared:
                d = registry_dir / i
                d.mkdir(parents=True)
                (d / 'deck.json').write_text(json.dumps([{
                    'w': '高校', 'a': ['こうこう'], 'f': 1,
                    'r': [{'reading': 'こうこう', 'meaning': '高中', 'pos': '名',
                           'notes': '', 'example': '', 'exampleTranslation': '',
                           'exampleTranslationTC': '', 'audioKey': None,
                           'frequency': 1, 'relations': [], 'extra': {}}],
                }], ensure_ascii=False), encoding='utf-8')

            out = td / 'dist'
            r = run_site('--data', data, '--out', out)
            self.assertEqual(r.returncode, 0, r.stderr)

            registry_text = (out / 'assets/decks/registry.js').read_text(encoding='utf-8')
            start = registry_text.index('export const DECKS=') + len('export const DECKS=')
            decks = json.loads(registry_text[start:registry_text.rindex(';')])
            ids = [d['id'] for d in decks]
            self.assertEqual(ids[0], 'kaishi-1.5k', '默认集仍排第一')
            self.assertEqual(ids[1:], declared,
                             '命名集必须按登记表声明顺序输出，不能按 ID 排序')

class SliceTrimsBuildTimeEvidenceTest(unittest.TestCase):
    """分片只装运行时字段：extra 这类构建期证据不进首屏载荷。

    这条必须独立断言分片产物本身。check_data_consistency 两侧都调 slice_sense，
    裁剪逻辑整个删掉它也照样绿——那样 extra 会悄悄重新膨胀到载荷里（实测占 58%，
    eggrolls-n5 一片 47 KB 顶穿 35 KB 预算）。
    """

    def test_slice_drops_extra_but_full_deck_keeps_it(self):
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            data = td / 'data'
            write_data_fixture(data, [entry('私', 'わたし', '1')], {'1': MP3})
            set_dir = data / 'decks' / SET_ID
            (set_dir / 'audio' / SET_ID).mkdir(parents=True)
            sense = {
                'reading': 'こうこう', 'meaning': '高中', 'pos': '名', 'notes': '',
                'example': '', 'exampleTranslation': '', 'exampleTranslationTC': '',
                'audioKey': None, 'frequency': 1, 'relations': [],
                'meaningTC': '高中',
                # 构建期证据：真实导入里是 Sent*2/3/4、NoteID 等未影射原生字段
                'extra': {'NoteID': 'uuid-高校', 'SentAudio1': '[sound:x.mp3]'},
            }
            (set_dir / 'deck.json').write_text(json.dumps([{
                'w': '高校', 'a': ['こうこう'], 'f': 1, 'r': [sense],
            }], ensure_ascii=False), encoding='utf-8')
            registry = data / 'decks' / 'manifest.json'
            registry.write_text(json.dumps({'version': 1, 'sets': [{
                'id': SET_ID, 'path': f'decks/{SET_ID}', 'audioNamespace': SET_ID,
                'contentLanguages': ['zh-CN'],
            }]}, ensure_ascii=False), encoding='utf-8')

            out = td / 'dist'
            r = run_site('--data', data, '--out', out)
            self.assertEqual(r.returncode, 0, r.stderr)

            prefix = out / 'assets/decks' / SET_ID
            slice_text = (prefix / 'deck-slices/slice-00.js').read_text(encoding='utf-8')
            self.assertNotIn('extra', slice_text, '分片不该带构建期证据 extra')
            self.assertNotIn('NoteID', slice_text)
            self.assertNotIn('SentAudio1', slice_text)
            # 运行时字段必须都在，否则判定页取不到数据
            for key in ('reading', 'meaning', 'pos', 'notes', 'example',
                        'exampleTranslation', 'audioKey', 'frequency',
                        'meaningTC', 'exampleTranslationTC'):
                self.assertIn(key, slice_text, f'分片丢了运行时字段 {key}')
            # 全量词表是回退路径与数据归档，extra 要完整保留
            full_text = (prefix / 'deck.js').read_text(encoding='utf-8')
            self.assertIn('NoteID', full_text, '全量词表应保留完整 extra')


if __name__ == '__main__':
    unittest.main()
