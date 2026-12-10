"""用例数不减的机械守卫（acceptance：每张工单的「用例数不减」）。

每张工单都写「用例数不减」，过去每次合并都要人翻 `npm run check` 的日志数数
（构建测试 N 条、浏览器测试 M 条）。这里把那次机械比对变成自动检查：

- 基线文件 `tests/test-baseline.json` 记录两套用例数的下限；
- 本用例现场重新收集两套用例（不是回读基线），低于基线即失败，并指出该看哪个数字；
- 持平或增加都通过，正当新增用例后按提示上调基线即可。

两个数字的来源：
- 构建测试：`unittest.TestLoader().discover('build/tests')` 的收集数。收集而非执行，
  所以不付执行代价；`skipUnless` 条件未满足的用例仍被收集，本机（有 ffmpeg）与
  CI（无 ffmpeg）上的数字一致。
- 浏览器测试：`playwright test --list --reporter=json` 的声明用例数。`--list` 只加载
  spec、不启动静态服务器、不打开浏览器、不需要 `dist/`，约 2 秒；先跑 `npm run site`
  再跑完整套则是约 2.5 分钟。被 `test.skip` / `test.fixme` 静态跳过的用例不会运行，
  因此按 `expectedStatus == 'passed'` 计为可运行用例，跳过它同样算数量减少。

它本身是 build/tests 里的一条用例，所以 `npm run check` 的构建测试步骤就在守它；
单跑这一条用 `npm run check:counts`。
"""
import contextlib
import json
import io
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import check_test_counts as guard  # noqa: E402


def browser_suite_available():
    """构建测试是纯标准库用例；没有 npm ci 时浏览器清单列不出来，这条守卫只能跳过。

    这与既有 `skipUnless(shutil.which('ffmpeg'), ...)` 是同一类环境条件跳过：
    装了 Playwright 的环境照常守，没装的环境不会把「没装依赖」误报成「用例变少」。
    """
    return (guard.ROOT / 'node_modules' / '.bin' / 'playwright').is_file()


def run_guard():
    """跑一次守卫，返回 (退出码, 标准输出与标准错误)。"""
    out = io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
        code = guard.check()
    return code, out.getvalue()


class RepositoryCountsTest(unittest.TestCase):
    """acceptance：仓库里两套用例数都不得低于基线文件。"""

    @classmethod
    def setUpClass(cls):
        # 守卫会现场跑一次 playwright --list（约 2 秒），同一组用例里只跑一次
        if not browser_suite_available():
            raise unittest.SkipTest('没有 npm ci 的 Playwright，无法列出浏览器用例')
        cls.guard_code, cls.guard_output = run_guard()
        cls.build_actual = guard.build_case_count()
        cls.browser_declared, cls.browser_runnable = guard.browser_case_counts()

    def test_repository_case_counts_do_not_fall_below_the_baseline(self):
        self.assertEqual(
            self.guard_code, 0,
            f'用例数守卫失败（退出码 {self.guard_code}）。只允许持平或增加；'
            f'删用例或改用例跳过应先说明理由并同步基线。\n{self.guard_output}')

    def test_the_guard_actually_measured_both_suites(self):
        """守卫不能空转：两套用例都收集到正数，否则上面的通过没有意义。"""
        self.assertGreater(self.build_actual, 0, '应收集到构建测试用例')
        self.assertGreater(self.browser_declared, 0, '应收集到浏览器测试用例')
        self.assertEqual(self.browser_runnable, self.browser_declared,
                         '当前仓库不应有被静态跳过的浏览器用例')

    def test_the_measured_numbers_cover_every_spec_and_build_test_file(self):
        """口径覆盖整棵树：构建测试文件数与 spec 文件数都参与收集，不是抽样。"""
        files = sorted((guard.ROOT / 'build' / 'tests').glob('test_*.py'))
        self.assertGreaterEqual(len(files), 5)
        specs = sorted((guard.ROOT / 'tests' / 'e2e').glob('*.spec.ts'))
        self.assertGreaterEqual(len(specs), 30)


class CompareTest(unittest.TestCase):
    """守卫的比较规则：低于基线失败，持平与增加通过。"""

    def test_a_decrease_fails_and_names_expected_and_actual(self):
        """acceptance：数量减少时失败，并报出基线、实际与要改的文件。"""
        problems, hints = guard.compare({'build': 112, 'browser': 534},
                                        {'build': 111, 'browser': 534})
        self.assertEqual(len(problems), 1, problems)
        self.assertIn('构建测试', problems[0])
        self.assertIn('112', problems[0])
        self.assertIn('111', problems[0])
        self.assertIn(guard.BASELINE_NAME, problems[0])
        self.assertEqual(hints, [])

    def test_both_suites_are_checked_independently(self):
        problems, _ = guard.compare({'build': 112, 'browser': 534},
                                    {'build': 200, 'browser': 533})
        self.assertEqual(len(problems), 1, problems)
        self.assertIn('浏览器测试', problems[0])

    def test_equality_and_increases_pass_with_a_bump_hint(self):
        problems, hints = guard.compare({'build': 112, 'browser': 534},
                                        {'build': 113, 'browser': 534})
        self.assertEqual(problems, [])
        self.assertEqual(len(hints), 1)
        self.assertIn('113', hints[0])
        self.assertIn(guard.BASELINE_NAME, hints[0])


class BrowserReportTest(unittest.TestCase):
    """Playwright 清单的计数口径：静态跳过的用例不算可运行用例。"""

    @staticmethod
    def report(*expected):
        specs = [{'title': f'case-{i}', 'tests': [
            {'expectedStatus': status, 'annotations': []}]}
            for i, status in enumerate(expected)]
        return {'suites': [{'title': 'a.spec.ts', 'specs': specs,
                            'suites': [{'title': '组', 'specs': [
                                {'title': 'nested', 'tests': [
                                    {'expectedStatus': 'passed', 'annotations': []}]}]}]}]}

    def test_counts_runnable_cases_across_nested_suites(self):
        declared, runnable = guard.summarise_report(
            self.report('passed', 'passed', 'skipped'))
        self.assertEqual(declared, 4, '声明数应含嵌套套件与被静态跳过的用例')
        self.assertEqual(runnable, 3, '被 test.skip / test.fixme 标记的不算可运行用例')

    def test_an_empty_report_counts_zero(self):
        self.assertEqual(guard.summarise_report({}), (0, 0))


class BaselineTest(unittest.TestCase):
    """基线文件本身的读取与格式校验。"""

    def test_the_committed_baseline_is_readable(self):
        baseline = guard.load_baseline()
        self.assertIsInstance(baseline['build'], int)
        self.assertIsInstance(baseline['browser'], int)

    def test_a_missing_baseline_is_an_error_not_a_silent_pass(self):
        with self.assertRaises(guard.GuardError):
            guard.load_baseline(Path('/nonexistent/test-baseline.json'))

    def test_a_malformed_baseline_is_rejected(self):
        """基线写错时守卫要报错退出，而不是把坏数据当成 0 条悄悄放过。"""
        import json
        import tempfile
        with tempfile.TemporaryDirectory() as td:
            for name, body in (('not-json.json', '这不是 JSON'),
                               ('missing-key.json', json.dumps({'build': 1})),
                               ('wrong-type.json', json.dumps({'build': '111',
                                                               'browser': 534})),
                               ('negative.json', json.dumps({'build': -1,
                                                             'browser': 534}))):
                with self.subTest(name=name):
                    path = Path(td) / name
                    path.write_text(body, encoding='utf-8')
                    with self.assertRaises(guard.GuardError):
                        guard.load_baseline(path)


class CheckCommandTest(unittest.TestCase):
    """`npm run check:counts` 是守卫的入口，check 里也要跑到它。"""

    def test_package_provides_a_counts_script_pointing_at_the_guard(self):
        scripts = json.loads(
            (guard.ROOT / 'package.json').read_text(encoding='utf-8'))['scripts']
        self.assertIn('check:counts', scripts, 'package.json 应提供 check:counts')
        self.assertIn('check_test_counts.py', scripts['check:counts'],
                      'check:counts 应调用守卫脚本')

    def test_the_unified_check_runs_the_build_tests_that_include_this_guard(self):
        """守卫是 build/tests 的一条用例，所以 `npm run check` 的构建测试步骤就守住了它。"""
        scripts = json.loads(
            (guard.ROOT / 'package.json').read_text(encoding='utf-8'))['scripts']
        self.assertIn('build/tests', scripts['check'])


if __name__ == '__main__':
    unittest.main()
