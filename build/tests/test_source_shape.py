"""构建脚本源码的形状检查。

这些不是行为测试，而是守住三条机械约束，让同类问题在提交前被拦下，而不是等到
code review 或线上才暴露：

1. `build/` 下每个 `.py` 都能被解析。语法错误不该等到那条代码路径被执行才暴露。
2. 没有「裸字符串表达式」——docstring 之外、单独占一条语句的字符串字面量。
   这种写法通常是想写注释或漏写了 `def`：运行时什么都不做，却会被当成注释误导读者。
   之前 `test_site.py` 里就有一句这样的孤立 docstring，导致三段断言寄生在别的用例里。
3. `tests/e2e/README.md` 的目录块列出每个 spec 与 helper 文件，防止新增用例后文档漂移。
"""
import ast
import re
import unittest
from pathlib import Path

BUILD = Path(__file__).resolve().parents[1]
REPO = BUILD.parent
E2E = REPO / 'tests' / 'e2e'
README = E2E / 'README.md'
SOURCES = sorted(BUILD.rglob('*.py'))


def e2e_directory_block():
    """README「## 目录」下的代码块；文件名只在这块里登记，正文顺带提及不算。"""
    text = README.read_text(encoding='utf-8')
    marker = '## 目录'
    if marker not in text:
        return ''
    match = re.search(r'```[^\n]*\n(.*?)```', text.split(marker, 1)[1], re.S)
    return match.group(1) if match else ''


def docstring_statements(tree):
    """返回所有处于 docstring 位置的 `ast.Expr` 节点的 id。

    docstring 位置指模块、类、同步/异步函数体的第一条语句，且该语句是字符串常量。
    """
    found = set()
    owners = (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)
    for node in ast.walk(tree):
        if not isinstance(node, owners):
            continue
        body = getattr(node, 'body', None)
        if not body:
            continue
        first = body[0]
        if (isinstance(first, ast.Expr)
                and isinstance(first.value, ast.Constant)
                and isinstance(first.value.value, str)):
            found.add(id(first))
    return found


class SourceShapeTest(unittest.TestCase):
    def test_every_build_source_parses(self):
        """build/ 下每个 .py 都应能解析，语法错误在测试阶段就暴露。"""
        self.assertTrue(SOURCES, '应至少找到一个构建脚本')
        for path in SOURCES:
            with self.subTest(source=path.relative_to(BUILD).as_posix()):
                try:
                    ast.parse(path.read_text(encoding='utf-8'), filename=str(path))
                except SyntaxError as exc:
                    self.fail(f'{path.relative_to(BUILD).as_posix()} 解析失败：{exc}')

    def test_no_bare_string_statements(self):
        """docstring 之外不应有单独成句的字符串字面量——它什么都不做，只会误导。"""
        offenders = []
        for path in SOURCES:
            tree = ast.parse(path.read_text(encoding='utf-8'), filename=str(path))
            docstrings = docstring_statements(tree)
            for node in ast.walk(tree):
                if (isinstance(node, ast.Expr)
                        and isinstance(node.value, ast.Constant)
                        and isinstance(node.value.value, str)
                        and id(node) not in docstrings):
                    offenders.append(f'{path.relative_to(BUILD).as_posix()}:{node.lineno}')
        self.assertEqual(
            offenders, [],
            'docstring 之外出现了裸字符串语句（多半是漏写的 def 或想写注释）：'
            f'{offenders}')

    def test_e2e_readme_lists_every_spec_and_helper(self):
        """每个 spec/helper 都要在 tests/e2e/README.md 的目录块登记，防 R3 漂移。"""
        block = e2e_directory_block()
        self.assertTrue(block, 'tests/e2e/README.md 缺少「## 目录」代码块')
        entries = []
        for path in sorted(E2E.glob('*.spec.ts')):
            entries.append((path.name, path.name[:-len('.spec.ts')]))
        for path in sorted((E2E / 'helpers').glob('*.ts')):
            entries.append((path.name, path.name))
        self.assertTrue(entries, 'tests/e2e 下应至少有一个 spec 或 helper')
        missing = [name for name, needle in entries if needle not in block]
        self.assertEqual(
            missing, [],
            'tests/e2e/README.md 的目录块未登记：' + ', '.join(missing))
