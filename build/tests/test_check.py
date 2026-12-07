"""`npm run check` 的外部行为测试。

只通过命令行调用 npm 脚本，断言退出码与「哪一步真的跑了」，
不断言脚本内部的实现写法（除了脚本本身必须按顺序串联这些步骤）。
"""
import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PACKAGE = ROOT / 'package.json'


def scripts():
    return json.loads(PACKAGE.read_text(encoding='utf-8'))['scripts']


class CheckScriptTest(unittest.TestCase):
    """`check` 把构建测试与浏览器测试串成一条命令。"""

    def test_check_runs_the_build_tests_before_the_browser_tests(self):
        """acceptance：npm run check 依次运行 Python 测试、site、Playwright。

        站点组装由 `npm test` 的 pretest 负责，所以「构建测试在前、npm test 在后」
        就等价于「构建测试 → site → Playwright」。
        """
        self.assertIn('check', scripts(), 'package.json 应提供统一的 check 脚本')

        steps = [s.strip() for s in scripts()['check'].split('&&') if s.strip()]
        build_test = [i for i, s in enumerate(steps) if 'unittest' in s and 'build/tests' in s]
        browser_test = [i for i, s in enumerate(steps) if 'npm test' in s]

        self.assertEqual(len(build_test), 1, 'check 应运行一次 build/tests 里的构建测试')
        self.assertEqual(len(browser_test), 1, 'check 应调用一次 npm test')
        self.assertLess(build_test[0], browser_test[0], '构建测试应排在浏览器测试之前')


# 假 npm：只截获 `npm test`（记一笔并假装通过），其余命令原样交给真正的 npm。
# 这样在临时目录里就能观察「浏览器测试这一步到底有没有被调用」，不必真的跑 Playwright。
FAKE_NPM = '''#!/bin/sh
if [ "$1" = "test" ]; then
  : > "$KAISHI_MARKER"
  exit 0
fi
exec "$KAISHI_REAL_NPM" "$@"
'''

FAILING_TEST = '''
import unittest


class FailingTest(unittest.TestCase):
    def test_boom(self):
        self.fail('构建测试失败')
'''

PASSING_TEST = '''
import unittest


class PassingTest(unittest.TestCase):
    def test_ok(self):
        self.assertTrue(True)
'''


class CheckFailurePropagationTest(unittest.TestCase):
    """acceptance：任一失败返回非零——构建测试失败时不能继续跑浏览器测试。"""

    def setUp(self):
        real_npm = shutil.which('npm')
        if real_npm is None:
            self.skipTest('需要 npm 才能验证 check 脚本的串联行为')
        self.real_npm = real_npm

    def run_check(self, td, build_test):
        """在临时项目里跑 package.json 里真正的 check 脚本，返回 (结果, 浏览器测试标记)。"""
        (td / 'package.json').write_bytes(PACKAGE.read_bytes())
        (td / 'build' / 'tests').mkdir(parents=True)
        (td / 'build' / 'tests' / 'test_sample.py').write_text(build_test, encoding='utf-8')

        fakebin = td / 'fakebin'
        fakebin.mkdir()
        fake_npm = fakebin / 'npm'
        fake_npm.write_text(FAKE_NPM, encoding='utf-8')
        fake_npm.chmod(0o755)

        marker = td / 'browser-tests-ran'
        env = dict(os.environ)
        env['PATH'] = os.pathsep.join([str(fakebin), str(Path(self.real_npm).parent),
                                       env.get('PATH', '')])
        env['KAISHI_MARKER'] = str(marker)
        env['KAISHI_REAL_NPM'] = self.real_npm
        env.pop('npm_config_prefix', None)

        r = subprocess.run([self.real_npm, 'run', 'check'], cwd=td, env=env,
                           capture_output=True, text=True, timeout=180)
        return r, marker.exists()

    def test_build_test_failure_stops_before_the_browser_tests(self):
        with tempfile.TemporaryDirectory() as td:
            r, browser_ran = self.run_check(Path(td), FAILING_TEST)

            self.assertNotEqual(r.returncode, 0, '构建测试失败时 check 应返回非零')
            self.assertFalse(browser_ran, '构建测试失败后不应继续跑浏览器测试')

    def test_build_test_success_goes_on_to_the_browser_tests(self):
        """对照组：构建测试通过时确实会走到 npm test，证明上一条不是假阳性。"""
        with tempfile.TemporaryDirectory() as td:
            r, browser_ran = self.run_check(Path(td), PASSING_TEST)

            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            self.assertTrue(browser_ran, '构建测试通过后应继续跑浏览器测试')


if __name__ == '__main__':
    unittest.main()
