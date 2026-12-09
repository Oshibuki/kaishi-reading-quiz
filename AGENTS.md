## 仓库地图

- 页面源文件：`build/index.html`（外壳）、`build/app.css`、`build/app.js`（入口 ES 模块，负责启动与事件）、`build/modules/*.js`（与状态无关的通用工具与假名/罗马字纯函数）。改页面改这些源文件，不要读生成产物。
- `build/vendor/fsrs.esm.js` 是提交入库的 FSRS 调度器单文件 ESM 产物（ts-fsrs 6.0.1，文件头写明重打包命令与 MIT 许可），`build.py site` 原样复制到 `dist/assets/vendor/`。`build/app.js` 以相对路径直接 import 它，所以页面脚本同样只能跑构建后的产物。
- 样式改动先读 `docs/adr/0006-material-design-baseline.md`；新增 CSS 声明只引用角色层令牌（`--primary` / `--surface` / `--outline` / `--outline-variant`），不要用 `--ai` / `--rule` 等旧变量。
- 构建入口：`build/build.py` 两个子命令——`data` 从卡包或旧页面写出 `data/`，`site` 从 `data/` 与 `build/` 组装 `dist/`。`data/` 提交；`dist/` 是生成产物，已 gitignore。
- 测试：`npm run check` = 构建脚本测试 + `npm test`；`npm test` 的 `pretest` 先跑 `npm run site`，Playwright 只测 `dist/`。本机装了 ffmpeg 时用 `npm run check:ci` 复现 CI 的工具集；新建 worktree 先 `npm ci`。用例约定与辅助函数见 `tests/e2e/README.md`。
- 运维：`scripts/clean-pages-artifacts.sh` 清理某次 CI 运行里重复的 `github-pages` artifact；默认保留最新，`--all` 清空后重跑 Pages 部署。
- 使用与构建细节见 `README.md`，术语见 `GLOSSARY.md`，决策见 `docs/adr/`。

## Agent skills

### Issue tracker

Issues live in GitHub Issues for `Oshibuki/kaishi-reading-quiz`. See `docs/agents/issue-tracker.md`.

### Triage labels

Five default triage labels are used: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout: root `GLOSSARY.md` and `docs/adr/`. See `docs/agents/domain.md`.

### Nightly loop

Matt engineering skills define the work, gnhf executes it overnight, morning review verifies with evidence. See `docs/agents/nightly-loop-sop.md`.

### Temp paths

All agent/skill temp artifacts use session-unique paths with an `OWNER` file; clean only the exact path. See the user-level `_shared/temp-paths.md` rule.
