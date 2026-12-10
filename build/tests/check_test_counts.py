"""测试数量守卫：实测用例数不得低于 `tests/test-baseline.json` 记录的基线。

每张工单都有一条「用例数不减」的验收项，过去每次合并都靠人翻日志数数（构建测试 N 条、
浏览器测试 M 条）。这个脚本把那次机械比对变成一条命令：`npm run check:counts`，
数量缩水时直接失败。它同时被 `build/tests/test_test_counts.py` 调用，所以 `npm run check`
的构建测试步骤也会跑它，CI 不需要再加一步。

两个数字都是现场测出来的，不是从基线文件里再读一遍：

- 构建测试：用 `unittest.TestLoader()` 收集 `build/tests`，取收集到的用例数。收集数不随
  工具链变化（装了 ffmpeg 时只是少跳过几条，收集数不变），所以本机与 CI 的数字相同，
  可以直接与基线比较。
- 浏览器测试：跑 `playwright test --list --reporter=json`，数声明出来的用例。`--list`
  只加载 spec 文件、不启动静态服务器、不打开浏览器、不需要 `dist/`，实测约 2 秒，
  比跑完整套（约 2.5 分钟）便宜得多；而统计口径与真实运行一致（一条声明对应用例结果里的
  一条记录）。被 `test.skip` / `test.fixme` 静态跳过的用例即使写在那儿也不会跑，因此
  按 `expectedStatus == 'passed'` 计为可运行用例，跳过它同样算数量减少。

只允许「持平或增加」：新增用例后把基线调高即可（脚本会打印该调成多少），删除用例或把
用例改成静态跳过会失败。想绕过检查只能手工把基线改小，那是一次显眼的 diff，由 review 判断。

退出码：0 通过；1 数量低于基线；2 守卫自身跑不下去（基线文件缺失/格式不对、Playwright 不可用）。
"""
import argparse
import json
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BASELINE = ROOT / 'tests' / 'test-baseline.json'
BASELINE_NAME = 'tests/test-baseline.json'
BUILD_TESTS = ROOT / 'build' / 'tests'

# 基线里的键与失败信息里的人话名字（顺序即输出顺序）
SUITES = (
    ('build', '构建测试'),
    ('browser', '浏览器测试'),
)

# 同一进程里 Playwright 清单只列一次：守卫自己跑一次，测试与 --bump 提示复用
_REPORTS = {}


class GuardError(Exception):
    """守卫跑不下去：基线文件不可用、Playwright 无法执行等。"""


def load_baseline(path=BASELINE):
    """读基线文件，返回 {suite: int}；缺失、格式不对或数值非法都抛 GuardError。"""
    path = Path(path)
    if not path.is_file():
        raise GuardError(f'找不到基线文件 {path}；用例数守卫需要这个提交入库的文件')
    try:
        data = json.loads(path.read_text(encoding='utf-8'))
    except json.JSONDecodeError as exc:
        raise GuardError(f'基线文件 {path} 不是合法 JSON：{exc}') from exc
    if not isinstance(data, dict):
        raise GuardError(f'基线文件 {path} 的顶层应是对象，实际是 {type(data).__name__}')
    baseline = {}
    for key, label in SUITES:
        if key not in data:
            raise GuardError(f'基线文件 {path} 缺少 "{key}"（{label}用例数下限）')
        value = data[key]
        if isinstance(value, bool) or not isinstance(value, int) or value < 0:
            raise GuardError(
                f'基线文件 {path} 的 "{key}" 应是非负整数，实际是 {value!r}')
        baseline[key] = value
    return baseline


def build_case_count(start=BUILD_TESTS):
    """收集 build/tests 里的构建测试用例数。

    收集而不是运行：与 `unittest discover` 的口径一致，但不付执行代价；
    环境条件跳过的用例（例如缺少 ffmpeg）仍会被收集，所以本机与 CI 上的数字相同。
    """
    start = Path(start)
    if not start.is_dir():
        raise GuardError(f'找不到构建测试目录 {start}')
    suite = unittest.TestLoader().discover(str(start))
    return suite.countTestCases()


def _specs(suites):
    """递归展开 Playwright JSON 报告里的套件树，产出每个 spec。"""
    for suite in suites or []:
        for spec in suite.get('specs') or []:
            yield spec
        yield from _specs(suite.get('suites'))


def browser_report(root=ROOT):
    """跑 `playwright test --list --reporter=json`，返回解析后的报告对象。

    `--list` 只收集用例，不启动静态服务器、不打开浏览器、不读 dist/，
    所以它不需要先跑 `npm run site`，代价约 2 秒。
    """
    root = Path(root)
    binary = root / 'node_modules' / '.bin' / 'playwright'
    if not binary.is_file():
        raise GuardError(f'找不到 {binary}；先运行 npm ci 装上 Playwright')
    key = str(binary)
    if key in _REPORTS:
        return _REPORTS[key]
    try:
        proc = subprocess.run(
            [str(binary), 'test', '--list', '--reporter=json'],
            cwd=root, capture_output=True, text=True, timeout=300, check=False)
    except OSError as exc:
        raise GuardError(f'无法执行 {binary}：{exc}') from exc
    if proc.returncode != 0:
        tail = (proc.stderr or proc.stdout or '').strip().splitlines()[-5:]
        raise GuardError(
            'playwright test --list 失败（退出码 {}）：\n{}'.format(
                proc.returncode, '\n'.join(tail)))
    try:
        report = json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        raise GuardError(f'playwright test --list 的输出不是 JSON：{exc}') from exc
    if report.get('errors'):
        raise GuardError(
            'playwright 收集用例时报错：'
            + json.dumps(report['errors'][:1], ensure_ascii=False))
    _REPORTS[key] = report
    return report


def summarise_report(report):
    """把 Playwright JSON 报告数成 (声明用例数, 可运行用例数)。

    可运行指 `expectedStatus == 'passed'`，即没有被 `test.skip` / `test.fixme`
    静态跳过；用 `test.describe.skip` 包起来同样计入声明数、不计入可运行数。
    """
    declared = 0
    runnable = 0
    for spec in _specs(report.get('suites')):
        for case in spec.get('tests') or []:
            declared += 1
            if case.get('expectedStatus') == 'passed':
                runnable += 1
    return declared, runnable


def browser_case_counts(root=ROOT):
    """返回 (声明用例数, 可运行用例数)。"""
    return summarise_report(browser_report(root))


def compare(baseline, counts):
    """比较基线与实测，返回 (失败说明列表, 上调提示列表)；都是可直接打印的句子。"""
    problems = []
    hints = []
    for key, label in SUITES:
        expected = baseline[key]
        actual = counts[key]
        if actual < expected:
            problems.append(
                f'{label}用例数减少：基线 {expected} 条，实际 {actual} 条'
                f'（少 {expected - actual} 条）。'
                f'基线文件：{BASELINE_NAME} 的 "{key}"。'
                '不允许删除用例或把用例改成静态跳过，请恢复它们。')
        elif actual > expected:
            hints.append(
                f'{label}实际 {actual} 条，高于基线 {expected} 条：'
                f'可以（不是必须）把 {BASELINE_NAME} 的 "{key}" 上调为 {actual}。')
    return problems, hints


def check(root=ROOT, baseline_path=BASELINE):
    """跑完整守卫，返回退出码；打印的内容就是给人看的报告。"""
    root = Path(root)
    baseline_path = Path(baseline_path)
    try:
        baseline = load_baseline(baseline_path)
        build_actual = build_case_count(root / 'build' / 'tests')
        browser_declared, browser_runnable = browser_case_counts(root)
    except GuardError as exc:
        print(f'测试数量守卫无法运行：{exc}', file=sys.stderr)
        return 2

    counts = {'build': build_actual, 'browser': browser_runnable}
    print(f'测试数量守卫（基线 {baseline_path}）')
    print(f'  构建测试：实际 {build_actual} 条，基线 {baseline["build"]} 条')
    extra = ''
    if browser_declared != browser_runnable:
        extra = f'，其中 {browser_declared - browser_runnable} 条被静态跳过'
    print(f'  浏览器测试：实际 {browser_runnable} 条（声明 {browser_declared} 条{extra}），'
          f'基线 {baseline["browser"]} 条')

    problems, hints = compare(baseline, counts)
    if problems:
        print('测试数量守卫失败：', file=sys.stderr)
        for problem in problems:
            print(f'  - {problem}', file=sys.stderr)
        print(
            '  只允许持平或增加。正当新增用例后按提示上调基线；'
            '删用例或跳过用例不是「调整基线」的理由。',
            file=sys.stderr)
        return 1
    print('通过：两套用例数都不低于基线。')
    for hint in hints:
        print(f'提示：{hint}')
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(
        description='测试数量守卫：实测用例数不得低于 tests/test-baseline.json 的基线。')
    parser.add_argument('--baseline', type=Path, default=BASELINE,
                        help=f'基线文件路径（默认 {BASELINE_NAME}）')
    args = parser.parse_args(argv)
    return check(ROOT, args.baseline)


if __name__ == '__main__':
    sys.exit(main())
