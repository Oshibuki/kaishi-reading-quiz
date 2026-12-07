#!/usr/bin/env bash
#
# 清理某次 CI 运行里重复的 github-pages artifact。
#
# 背景：重跑包含 upload-pages-artifact 的作业时，上传步骤会再跑一遍；
# deploy-pages 只接受恰好一个名为 github-pages 的 artifact，多于一个会报
# "Multiple artifacts named github-pages were unexpectedly found"。
#
# 用法：
#   scripts/clean-pages-artifacts.sh [--run RUN_ID] [--all] [--apply]
#
#   --run RUN_ID  指定运行；默认取 main 上最新一次 CI 运行
#   --all         删除该运行下所有 github-pages artifact。重跑 Pages 部署前用：
#                 重跑会重新上传一个，所以要先清空，否则又会变成两个
#   默认          保留最新一个，删除更早的重复项
#   --apply       真正删除；不加时只打印将要删除的内容（dry-run）
#
# 例子：
#   scripts/clean-pages-artifacts.sh --run 47866883996
#   scripts/clean-pages-artifacts.sh --run 47866883996 --all --apply
set -euo pipefail

usage() {
  sed -n '2,20p' "$0"
}

RUN=""
ALL=0
APPLY=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --run)
      [[ $# -ge 2 ]] || { echo "--run 需要一个运行 ID" >&2; exit 2; }
      RUN="$2"
      shift 2
      ;;
    --all)
      ALL=1
      shift
      ;;
    --apply)
      APPLY=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "未知参数：$1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

command -v gh >/dev/null 2>&1 || { echo "需要 gh CLI" >&2; exit 1; }

REPO=$(gh repo view --json nameWithOwner --jq .nameWithOwner)

if [[ -z "$RUN" ]]; then
  RUN=$(gh run list --workflow CI --branch main --limit 1 --json databaseId --jq '.[0].databaseId')
  [[ -n "$RUN" && "$RUN" != "null" ]] || { echo "找不到 main 上最新的 CI 运行" >&2; exit 1; }
fi

if ! gh run view "$RUN" --json databaseId >/dev/null 2>&1; then
  echo "找不到运行 $RUN" >&2
  exit 1
fi

mapfile -t rows < <(
  gh api --paginate "repos/$REPO/actions/runs/$RUN/artifacts?per_page=100" \
    --jq '.artifacts[] | select(.name == "github-pages") | [.id, .created_at] | @tsv' \
    | sort -k2,2r
)

total=${#rows[@]}
echo "运行：https://github.com/$REPO/actions/runs/$RUN"

if (( total == 0 )); then
  echo "没有 github-pages artifact。"
  exit 0
fi

newest_id=$(printf '%s\n' "${rows[0]}" | cut -f1)
if (( ALL == 0 && total == 1 )); then
  echo "只有 1 个 github-pages artifact（id $newest_id），没有重复。"
  exit 0
fi

if (( ALL == 1 )); then
  to_delete=("${rows[@]}")
  echo "将删除全部 $total 个 github-pages artifact。"
else
  to_delete=("${rows[@]:1}")
  echo "保留最新 1 个（id $newest_id），将删除 ${#to_delete[@]} 个旧 artifact。"
fi

for row in "${to_delete[@]}"; do
  id=$(printf '%s\n' "$row" | cut -f1)
  created=$(printf '%s\n' "$row" | cut -f2)
  if (( APPLY == 1 )); then
    gh api -X DELETE "repos/$REPO/actions/artifacts/$id" >/dev/null
    echo "已删除 artifact $id（$created）"
  else
    echo "将删除 artifact $id（$created）"
  fi
done

if (( APPLY == 0 )); then
  echo "这是 dry-run；加 --apply 才会真正删除。"
elif (( ALL == 1 )); then
  echo "已清空。现在可以重跑 Pages 部署作业；它会重新上传一个 github-pages artifact。"
fi
