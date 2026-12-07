"""在没有 ffmpeg 的环境里跑构建测试，复现 CI runner 的工具集。

CI 的 ubuntu runner 没装 ffmpeg，本机通常装了——于是「本机绿」不代表「CI 绿」。
这个脚本构造一个不含 ffmpeg / ffprobe / ffplay 的 PATH，再跑整套 unittest，
让「CI 会怎么跑」在本地一条命令可验：`npm run check:ci`。

只剔除 ffmpeg 家族。zstd 在 CI 镜像里是有的，且真实卡包用例本就因缺 fixture 跳过，
剔除它反而会偏离 CI 的真实条件。
"""
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BLOCKED = {'ffmpeg', 'ffprobe', 'ffplay'}


def scrubbed_path(target):
    """把 PATH 里的每个可执行文件软链到 target，跳过 BLOCKED 里的名字。"""
    linked = set()
    for entry in os.environ.get('PATH', '').split(os.pathsep):
        directory = Path(entry)
        if not directory.is_dir():
            continue
        for item in directory.iterdir():
            name = item.name
            if name in BLOCKED or name in linked:
                continue
            if not item.is_file() or not os.access(item, os.X_OK):
                continue
            linked.add(name)
            try:
                os.symlink(item, Path(target) / name)
            except OSError:
                linked.discard(name)
    return target


def main():
    with tempfile.TemporaryDirectory() as tmp:
        path = scrubbed_path(tmp)
        if shutil.which('ffmpeg', path=path):
            sys.exit('未能从 PATH 中移除 ffmpeg，脚本自身有问题')
        env = dict(os.environ, PATH=path)
        cmd = [sys.executable, '-m', 'unittest', 'discover', '-s', 'build/tests', '-v']
        return subprocess.run(cmd, cwd=ROOT, env=env).returncode


if __name__ == '__main__':
    sys.exit(main())
