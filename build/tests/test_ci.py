"""`.github/workflows/ci.yml` 的外部行为测试。

工作流是 YAML 配置，测试读它并断言语义（触发事件、作业、步骤、权限），
不依赖 PyYAML（构建测试保持只依赖标准库），也不断言缩进与书写顺序。
"""
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = ROOT / '.github' / 'workflows' / 'ci.yml'


def _scalar(text):
    text = text.strip()
    if len(text) >= 2 and text[0] == text[-1] and text[0] in '\'"':
        return text[1:-1]
    return text


def _is_map_start(text):
    """`key:` 或 `key: value` 形式，用来区分序列里的映射项与纯标量项。"""
    key, sep, _ = text.partition(':')
    return bool(sep) and ' ' not in key.strip()


def _parse_map(lines, i, indent):
    out = {}
    while i < len(lines) and lines[i][0] == indent and not lines[i][1].startswith('- '):
        key, sep, rest = lines[i][1].partition(':')
        if not sep:
            raise ValueError(f'无法解析的行：{lines[i][1]!r}')
        key = _scalar(key)
        rest = rest.strip()
        i += 1
        if rest:
            out[key] = _scalar(rest)
        elif i < len(lines) and lines[i][0] > indent:
            out[key], i = _parse_block(lines, i, lines[i][0])
        else:
            out[key] = None
    return out, i


def _parse_seq(lines, i, indent):
    out = []
    while i < len(lines) and lines[i][0] == indent and lines[i][1].startswith('- '):
        item_indent = indent + 2
        lines[i] = (item_indent, lines[i][1][2:].strip())
        if _is_map_start(lines[i][1]):
            value, i = _parse_map(lines, i, item_indent)
        else:
            value, i = _scalar(lines[i][1]), i + 1
        out.append(value)
    return out, i


def _parse_block(lines, i, indent):
    if lines[i][1].startswith('- '):
        return _parse_seq(lines, i, indent)
    return _parse_map(lines, i, indent)


def parse_yaml(text):
    """极简 YAML 子集解析：映射、序列、标量与整行注释，够读工作流。"""
    lines = []
    for raw in text.splitlines():
        stripped = raw.strip()
        if not stripped or stripped.startswith('#'):
            continue
        lines.append((len(raw) - len(raw.lstrip(' ')), stripped))
    value, i = _parse_block(lines, 0, lines[0][0])
    if i != len(lines):
        raise ValueError(f'第 {i + 1} 条有效行没有归属，缩进可能不一致')
    return value


def workflow():
    return parse_yaml(WORKFLOW.read_text(encoding='utf-8'))


def steps_of(job):
    return job['steps']


def uses_of(job):
    return [s.get('uses', '') for s in steps_of(job)]


def runs_of(job):
    return [s.get('run', '') for s in steps_of(job)]


def step_using(job, action):
    for step in steps_of(job):
        if step.get('uses', '').startswith(action):
            return step
    raise AssertionError(f'缺少 {action} 步骤')


class WorkflowShapeTest(unittest.TestCase):
    def test_workflow_file_exists(self):
        self.assertTrue(WORKFLOW.is_file(), '.github/workflows/ci.yml 应存在')

    def test_runs_on_pushes_and_pull_requests(self):
        """acceptance：在 push / PR 上运行 check，PR 页面才看得到结果。"""
        triggers = workflow()['on']
        self.assertIn('push', triggers, 'push 应触发工作流')
        self.assertIn('pull_request', triggers, 'pull_request 应触发工作流')


class CheckJobTest(unittest.TestCase):
    """acceptance：npm run check 是 CI 里唯一的检查入口。"""

    def setUp(self):
        self.job = workflow()['jobs']['check']

    def test_runs_on_a_linux_runner(self):
        self.assertTrue(self.job['runs-on'].startswith('ubuntu-'), '需要 Linux 跑 Chromium')

    def test_installs_the_same_toolchain_as_the_project_expects(self):
        self.assertTrue(any(u.startswith('actions/checkout') for u in uses_of(self.job)))
        self.assertEqual(step_using(self.job, 'actions/setup-python')['with']['python-version'],
                         '3.12')
        self.assertEqual(step_using(self.job, 'actions/setup-node')['with']['node-version'], '20')

    def test_installs_dependencies_and_browsers_before_running_the_check(self):
        runs = runs_of(self.job)
        self.assertIn('npm ci', runs, '应按 lockfile 安装依赖')
        browser = [i for i, r in enumerate(runs)
                   if 'playwright install' in r and 'chromium' in r]
        self.assertEqual(len(browser), 1, '应安装 Chromium')
        self.assertTrue(any('--with-deps' in runs[i] for i in browser),
                        'CI 上需要 --with-deps 装系统依赖')

    def test_runs_the_unified_check_command(self):
        runs = runs_of(self.job)
        self.assertIn('npm run check', runs)
        self.assertLess(runs.index('npm ci'), runs.index('npm run check'),
                        '先装依赖再检查')


class DeployJobTest(unittest.TestCase):
    """acceptance：main 合并后自动把 dist/ 发布到 GitHub Pages。"""

    def setUp(self):
        self.job = workflow()['jobs']['deploy']

    def test_waits_for_the_check(self):
        self.assertEqual(self.job['needs'], 'check', '检查没过不应发布')

    def test_only_deploys_from_a_push_to_main(self):
        condition = self.job['if']
        self.assertIn("github.event_name == 'push'", condition)
        self.assertIn("github.ref == 'refs/heads/main'", condition)

    def test_publishes_the_assembled_dist_directory(self):
        self.assertEqual(step_using(self.job, 'actions/upload-pages-artifact')['with']['path'],
                         'dist', '发布的是 CI 现场组装的 dist/')
        self.assertIn('python3 build/build.py site', runs_of(self.job),
                      '发布前应在 CI 里组装 dist/')

    def test_uses_the_pages_deployment_actions_and_environment(self):
        uses = uses_of(self.job)
        self.assertTrue(any(u.startswith('actions/configure-pages') for u in uses))
        self.assertTrue(any(u.startswith('actions/deploy-pages') for u in uses))
        self.assertEqual(self.job['environment']['name'], 'github-pages')

    def test_has_the_permissions_pages_deployment_requires(self):
        self.assertEqual(self.job['permissions'],
                         {'contents': 'read', 'pages': 'write', 'id-token': 'write'})

    def test_serialises_deployments_instead_of_cancelling_them(self):
        self.assertEqual(self.job['concurrency']['group'], 'pages')
        self.assertEqual(self.job['concurrency']['cancel-in-progress'], 'false',
                         '发布不能中途取消，否则 Pages 可能停在半成品')


if __name__ == '__main__':
    unittest.main()
