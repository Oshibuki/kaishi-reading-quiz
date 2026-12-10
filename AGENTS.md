## 仓库地图

- 页面源文件：`build/index.html`（外壳）、`build/app.css`、`build/app.js`（入口 ES 模块，负责启动与事件）、`build/modules/*.js`（12 个单向依赖模块：util/kana 纯函数层，deck 数据访问，state 状态，i18n/theme/fsrs/audio 服务层，practice/stats/challenge 视图，render 渲染编排，flow 流程控制）。改页面改这些源文件，不要读生成产物。
- 词表三份产物由 `build.py site` 生成：`assets/deck-index.js`（轻量索引，首屏静态加载）、`assets/deck-slices/slice-00..05.js`（每片 250 词、只存义项与英文义项，判定页按需加载）、`assets/deck.js`（全量词表，回退路径与测试夹具）。分片协议见 `docs/adr/0012-first-screen-deck-sharding.md`：显式加载表 `deck-slices/loader.js`（`loadSlice0..5` 动态 import，运行时不拼接路径）、索引/分片/全量同版本号（deck.json 内容 sha256 前 8 位）、双向回退（分片失败重试一次→全量；全量失败→分片；都失败保留页面 + `dataError` 可重试提示）。
- `build/vendor/fsrs.esm.js` 是提交入库的 FSRS 调度器单文件 ESM 产物（ts-fsrs 6.0.1，文件头写明重打包命令与 MIT 许可），`build.py site` 原样复制到 `dist/assets/vendor/`。`build/modules/fsrs.js` 在首帧后空闲时动态 import 它，首屏不加载调度器，所以页面脚本同样只能跑构建后的产物。
- 样式改动先读 `docs/adr/0006-material-design-baseline.md`；新增 CSS 声明只引用角色层令牌（`--primary` / `--surface` / `--outline` / `--outline-variant`），不要用 `--ai` / `--rule` 等旧变量。
- 构建入口：`build/build.py` 两个子命令——`data` 从卡包或旧页面写出 `data/`，`site` 从 `data/` 与 `build/` 组装 `dist/`。`data/` 提交；`dist/` 是生成产物，已 gitignore。`site` 的构建期校验：相对导入可解析、禁外部包、入口存在、无占位符残留、模块图无环且分层方向单向、索引/分片/全量三份数据一致、gzip 预算（索引 < 25 KB、单片 < 35 KB、分片总量 < 200 KB）、UI 元素 title 不得与 aria-label 或可见文本语义重复（`check_ui_no_redundant_titles`）。
- 多卡包数据层：一份 `.apkg` 的多个子卡组经仓库内清单 `data/decks/<id>/manifest.json`（字段影射、子卡组筛选、能力声明）在构建期转成可切换的练习集；进度按 `(练习集ID, 规范词头)` 隔离，旧键一次性迁移到 `kaishi-v2`。设计取舍见 `docs/adr/0013-multi-deck-data-layer.md`；术语见 `GLOSSARY.md` 的卡包 / 子卡组 / 练习集 / 关系词。运行时由 `build/modules/deck-storage.js` 持有存储键，`deck.js` 按当前练习集解析索引/分片/录音。
- 界面结构（spec #87 已落地）：桌面 ≥720px 顶部两层（第一层品牌 + 累计 + 「外观与语言」按钮，第二层三视图标签 + 练习集/内容语言选择器）；手机 <720px 三视图移到底部 64px 标签栏。外观与语言是一个菜单，内含视觉风格/主题/界面语言三组单选分段控件。判定页用朱印承载结论、`<ruby>` 标假名、独立例句区与差异对比（`docs/adr/0017-seal-sole-verdict-and-diff-contrast.md`）。新增样式只引用角色层令牌，响应式用 `@container` 而非 `@media`。
- 测试：`npm run check` = 构建脚本测试 + `npm test`；`npm test` 的 `pretest` 先跑 `npm run site`，Playwright 只测 `dist/`。本机装了 ffmpeg 时用 `npm run check:ci` 复现 CI 的工具集；新建 worktree 先 `npm ci`。用例约定与辅助函数见 `tests/e2e/README.md`。
- 运维：`scripts/clean-pages-artifacts.sh` 清理某次 CI 运行里重复的 `github-pages` artifact；默认保留最新，`--all` 清空后重跑 Pages 部署。
- 使用与构建细节见 `README.md`，术语见 `GLOSSARY.md`，决策见 `docs/adr/`。

## 合并流程（硬性）

- **每一处改动都必须走 PR，不允许 fast-forward 直推 `main`。**
- 流程：功能分支 → push → `gh pr create --base main` → 等 CI「检查」作业 pass → `gh pr merge --merge`（生成合并提交，保留 PR 记录）→ 删除功能分支。
- 禁止：`git push origin main` 直接推主分支；`git merge --ff-only` 后直推；`gh pr merge --rebase` / `--squash` 导致 PR 记录与提交历史脱节。
- 例外：无。紧急修复同样走 PR（可先开 draft 再标 ready）。
- 理由：PR 提供变更范围、CI 结果与讨论留痕；fast-forward 直推会丢掉这些，且事后无法补 PR（提交已在 `main` 上时 GitHub 拒绝创建无 diff 的 PR）。

## 临时进程清理（硬性）

- **子代理在报告完成前必须杀掉自己启动的所有后台进程**：`static-server.js`、Playwright 的 web server、截图用的临时服务、watcher 等。留下一个不杀就视为未完成。
- 起服务时记下 PID 与端口（例如 `nohup node tests/e2e/static-server.js --port 45xx --root dist & echo $! > /tmp/<task>-serve.pid`），收尾时按 PID 精确 `kill`，并确认端口已释放。
- 收尾自检：`ps -eo pid,cmd | grep static-server | grep -v grep` 应无本次任务的残留；`ss -ltn | grep :45` 确认端口不再监听。
- 不要用「反正下次会复用」当理由留着服务：端口被占会让后续子代理的 Playwright 直接报 `is already used` 而失败，且父 shell 退出后进程会被 systemd 收养、长期滞留。
- 只杀自己启动的进程：按 PID 与端口定位，不要 `pkill -f static-server` 一把扫掉别人的服务。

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
