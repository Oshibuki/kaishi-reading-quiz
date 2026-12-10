"""Playwright 全局前置：`dist/` 必须比它的源文件新，否则直接失败。

`npm test` 的 `pretest` 会先 `npm run site`，但直接跑 `npx playwright test <file>`
绕过了 pretest——测试于是加载上一次构建的旧产物，改动看着「没生效」。
这个前置把「产物是否过期」变成机械判断，两条入口都覆盖。

判据是构建指纹 `.build-stamp`（产物目录同级）：`build.py site` 成功时把「此刻最新的源文件
mtime」写进去。源文件在那之后又改过，stamp 就比当前源文件旧，产物即过期。
不用产物 mtime 比较——产物是变换过的（注释被剥、模块被复制），且增量构建只在内容
变化时才写盘，没变的产物天然更旧，会误报。

`KAISHI_SKIP_DIST_GUARD=1` 可跳过（CI 或刻意对着旧产物调试时用）。
"""
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DIST = ROOT / 'dist'
STAMP = ROOT / '.build-stamp'
SOURCES = (ROOT / 'build', ROOT / 'data')
REQUIRED_ARTIFACTS = (DIST / 'index.html', DIST / 'assets' / 'app.css', DIST / 'assets' / 'app.js')
SKIP_ENV = 'KAISHI_SKIP_DIST_GUARD'


def newest_source_mtime():
    """`build/` 与 `data/` 下最新源文件的 mtime，与 build.py 的算法保持一致。

    `build/tests/` 是测试源码、`__pycache__` 是构建副产物，两者都不进 dist，
    参与比较会误报过期。
    """
    newest = 0.0
    for root in SOURCES:
        if not root.is_dir():
            continue
        for path in root.rglob('*'):
            if '__pycache__' in path.parts or 'tests' in path.parts or not path.is_file():
                continue
            newest = max(newest, path.stat().st_mtime)
    return newest


def stamp_mtime():
    """构建指纹里记录的源文件 mtime；缺失或格式不对时返回 None。"""
    if not STAMP.is_file():
        return None
    try:
        return float(STAMP.read_text(encoding='utf-8').strip())
    except (OSError, ValueError):
        return None


def main():
    if os.environ.get(SKIP_ENV) == '1':
        print(f'[dist-guard] 已按 {SKIP_ENV}=1 跳过产物新鲜度检查')
        return 0

    if not DIST.is_dir():
        print(
            '[dist-guard] 找不到 dist/：先跑 `python3 build/build.py site`（或 `npm test`，'
            '它的 pretest 会构建）。',
            file=sys.stderr,
        )
        return 1

    missing = [str(p.relative_to(ROOT)) for p in REQUIRED_ARTIFACTS if not p.is_file()]
    if missing:
        print(
            f'[dist-guard] dist/ 缺少产物：{", ".join(missing)}\n'
            '            先跑 `python3 build/build.py site`。',
            file=sys.stderr,
        )
        return 1

    stamped = stamp_mtime()
    if stamped is None:
        print(
            '[dist-guard] 找不到构建指纹 .build-stamp：无法判断产物是否新鲜。\n'
            '            先跑 `python3 build/build.py site` 重建（它会写指纹）。',
            file=sys.stderr,
        )
        return 1

    source_mtime = newest_source_mtime()
    # 指纹写的是构建那一刻的源文件 mtime；浮点往返有微秒级误差，给 1 秒容差，
    # 免得「刚重建完还判过期」这种假阳性。
    if stamped + 1.0 < source_mtime:
        print(
            '[dist-guard] dist/ 比源文件旧，继续跑会在过期产物上测试。\n'
            '            先重建：python3 build/build.py site\n'
            '            （或直接用 npm test，它的 pretest 会构建）',
            file=sys.stderr,
        )
        return 1

    print('[dist-guard] dist/ 比源文件新，可以测。')
    return 0


if __name__ == '__main__':
    sys.exit(main())