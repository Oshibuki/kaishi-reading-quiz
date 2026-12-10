#!/usr/bin/env bash
# 检测并清理「孤儿」静态服务器进程。
#
# 背景：子代理为截图/预览起 `tests/e2e/static-server.js`，父 shell 退出后进程被
# systemd 收养，长期占着端口。后续子代理的 Playwright 会因端口被占直接失败
# （报 "is already used"）。本脚本把判断机械化，不靠人记规则。
#
# 孤儿判定（三条同时成立）：
#   1. 命令行是 `static-server.js`；
#   2. 最近 N 秒内没有 ESTABLISHED 连接落到它监听的端口；
#   3. 父进程是 PID 1 或 systemd --user（说明启动它的 shell 已经退出）。
#
# 用法：
#   scripts/check-orphan-servers.sh            # 只报告，不杀（默认）
#   scripts/check-orphan-servers.sh --kill     # 报告并杀掉孤儿
#   scripts/check-orphan-servers.sh --idle 600 # 自定义静默阈值（秒，默认 300）
#
# 退出码：发现孤儿且未加 --kill 时为 1，否则 0。

set -uo pipefail

KILL=0
IDLE_SECONDS=300

while [ $# -gt 0 ]; do
  case "$1" in
    --kill) KILL=1; shift ;;
    --idle) IDLE_SECONDS="${2:?--idle 需要一个秒数}"; shift 2 ;;
    -h|--help) sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "未知参数：$1" >&2; exit 2 ;;
  esac
done

# 没有 static-server 进程就早退，避免依赖下面用到的 ss 等工具
if ! pgrep -f 'node .*static-server\.js' > /dev/null 2>&1; then
  echo "没有 static-server 进程。"
  exit 0
fi

found=0
killed=0

for pid in $(pgrep -f 'node .*static-server\.js'); do
  # 端口：从命令行取 --port，缺省 4173（static-server.js 的默认值）
  port="$(tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null | grep -oP '(?<=--port )\d+' | head -1)"
  [ -n "${port:-}" ] || port=4173

  # 父进程：已被 systemd 收养说明原 shell 退了
  ppid="$(ps -o ppid= -p "$pid" 2>/dev/null | tr -d ' ')"
  if [ -z "${ppid:-}" ]; then
    continue
  fi
  ppid_cmd="$(ps -o cmd= -p "$ppid" 2>/dev/null | head -1)"
  case "$ppid_cmd" in
    *systemd*|'') orphan_parent=1 ;;
    *) orphan_parent=0 ;;
  esac

  # 活跃连接：有 ESTABLISHED 就说明还在被用
  conns="$(ss -tn 2>/dev/null | awk -v p=":$port" '$4 ~ p && $1 == "ESTAB" {n++} END {print n+0}')"

  # 进程存续时长（秒）：用来在拿不到连接信息时做兜底判断
  etimes="$(ps -o etimes= -p "$pid" 2>/dev/null | tr -d ' ')"

  status="活跃"
  if [ "${orphan_parent:-0}" = "1" ] && [ "${conns:-0}" = "0" ] && [ "${etimes:-0}" -ge "$IDLE_SECONDS" ]; then
    status="孤儿"
    found=$((found + 1))
  fi

  printf 'pid=%-8s port=%-6s 父进程=%-8s(%s) 连接=%-3s 存活=%ss → %s\n' \
    "$pid" "$port" "${ppid:-?}" "$([ "${orphan_parent:-0}" = "1" ] && echo systemd || echo 正常)" \
    "${conns:-0}" "${etimes:-0}" "$status"

  if [ "$status" = "孤儿" ] && [ "$KILL" = "1" ]; then
    if kill -TERM "$pid" 2>/dev/null; then
      killed=$((killed + 1))
      echo "  已发送 TERM 到 $pid"
    else
      echo "  TERM 失败：$pid" >&2
    fi
  fi
done

echo
if [ "$found" = "0" ]; then
  echo "未发现孤儿静态服务器。"
  exit 0
fi

if [ "$KILL" = "1" ]; then
  echo "共发现 $found 个孤儿，已请求终止 $killed 个。"
  exit 0
fi

echo "共发现 $found 个孤儿静态服务器。加 --kill 清理。"
exit 1