# TODO

来源：2026-12-07 的 retro。按优先级排序；每项完成后勾选，并记录实际验证命令与结果。

拆分构建产物（#10–#16）之后，P0 三项与「待提交 README」已收口；未做的三项迁到 GitHub Issues #17–#19。

## 2026-12-08 收口（首页说明 / 页脚链接 / CI 运维）

- [x] **首页「怎么练」引导卡与全局页脚 GitHub 链接**（spec #29，tickets #30 / #31）
  - 完成：练习设置页三步说明与 `s` / `d` / 进度提示；页脚仓库链接（新标签、`rel="noopener noreferrer"`、双语 `aria-label`）；引导卡只在设置子页出现。
  - 验证：`KAISHI_TEST_PORT=4326 npm run check` → Python 50 OK，Playwright 120 passed；PR #32 → #33 合并到 `main`。

- [x] **`uiStrings` 缺根选择器抛错**（复盘 1）
  - 完成：`tests/e2e/helpers/app.ts` 找不到根元素时抛错；`language.spec.ts` 增加自检用例。
  - 验证：同上，Playwright 120 passed。

- [x] **`AGENTS.md` 指向 ADR-0006 的角色令牌规则**（复盘 2）
  - 完成：仓库地图新增样式指针；判断规则已评论到 #18（#18 本身仍开放）。

- [x] **Pages 重跑与重复 artifact 脚本**（复盘 3 / CI 运维）
  - 完成：`scripts/clean-pages-artifacts.sh`；README「重跑 Pages 部署」与目录结构；PR #34 合并。
  - 验证：`bash -n`、dry-run；最近 5 次 `main` 运行各 1 个 `github-pages` artifact；`main` CI 47870359727 成功（检查 1m47s，Pages 14s）。

- [x] **`dada822` CI 失败定位**
  - 原因：`deploy-pages` 在 artifact 上传后查询到 0 个（GitHub 侧元数据/API 短暂不一致），不是代码或测试失败；重跑后成功。
  - 后续：恢复当前 `main` 时遇到同名 artifact 重复（2 个），清理后重跑部署成功；已封装脚本。

## 2026-12-07 retro（第二轮：闸门与环境）

- [x] **加源码形状检查**（`build/tests/test_source_shape.py`）
  - 内容：`build/**/*.py` 全部可解析；docstring 之外没有裸字符串语句。
  - 验证：变异测试——在 `build/text.py` 里塞一句孤立 docstring，用例转红并报 `text.py:38`，还原后转绿。

- [x] **加 `npm run check:ci`**（`build/tests/run_without_external_tools.py`）
  - 内容：构造剔除 ffmpeg/ffprobe/ffplay 的 PATH，再跑整套 Python 测试，复现 CI runner 的工具集。
  - 验证：`npm run check:ci` → 50 tests OK（skipped=1，只跳过 ffmpeg 录音用例）+ 83 Playwright。

- [x] **删除死脚本**：`pretest:e2e` / `test:e2e` / `test:install`（引用数均为 0，与 `pretest` / `test` / README 的 `npx` 重复）。

- [x] **node 工具链进 PATH**：把 node/npm/npx 软链到 `~/.local/bin`（已在 PATH 中），不再需要每次加前缀。

- [x] **code-review 技能加「前提自检」硬规则**：每条 finding 必须说明为确认真实性检查了什么，前提不成立就自行丢弃。

- [ ] **#18 只写判断类规则**：机械项已由上一条形状检查与既有测试覆盖，`CODING_STANDARDS.md` 不再重复它们。

## P0：测试可信度

- [x] **禁止 Playwright 复用陈旧静态服务器**（#13）
  - 完成：`playwright.config.ts` 改 `reuseExistingServer: false`，端口被占用时直接失败；换端口用 `KAISHI_TEST_PORT`。
  - 验证：`npm test` 不再复用端口上的旧服务器；README「测试」与 `tests/e2e/README.md` 已写明这条行为。

- [x] **增加统一检查命令与 CI**（#15）
  - 完成：`npm run check` = 构建脚本测试 + `npm test`；`.github/workflows/ci.yml` 在 PR 上跑 check，main 上组装 `dist/` 发布到 Pages。
  - 验证：`npm run check` 本地全绿；发布路径见 `.github/workflows/ci.yml`。

- [x] **增加生成页新鲜度检查** — wontfix，已被 #13 / #14 取代
  - 原因：根 `index.html` 已删除，`dist/` 不入库，`npm test` 的 `pretest` 每次都先跑 `build.py site`。没有提交产物，就没有「产物与模板不一致」可查。

## P1：代理与文档环境

- [x] **在 AGENTS.md 增加仓库地图**（#16）
  - 完成：`AGENTS.md` 新增「仓库地图」——页面源文件（`build/index.html` / `app.css` / `app.js`）、构建入口（`build.py data|site`）、`data/` 与 `dist/`、测试命令、`tests/e2e/README.md`。
  - 验证：从 `AGENTS.md` 一跳可达上述文件；指针不再指向已删除的旧模板文件。

- [ ] **泛化 implementer 子代理** → #17

- [ ] **增加 CODING_STANDARDS.md 与 PR checklist** → #18

- [ ] **智能体文本审计 · 第二批：规格 / ADR / `tests/e2e/README.md`** — deferred
  - 范围：`docs/specs/*`（约 37.9KB）、`docs/adr/*`（约 22.5KB）、`tests/e2e/README.md`（16.7KB），合计约 77KB。
  - 推迟理由：2026-12-09 审计方法评估 Q4 定案——第一批只做常驻指令层（AGENTS.md + CODING_STANDARDS.md + `docs/agents/*`，约 30KB）。规格 / ADR 是按需查阅的决策记录，`tests/e2e/README.md` 由测试强制，误删代价比常驻层高；待第一批简化验证跑通、确认删改收益后再评估。
  - 验证：以第一批 A/C 对比的结论为准重新决策；本轮不动这些文件。
  - 用户级 `~/.codebuddy/skills/` 不在仓库内，按 Q4 排除。

## P2：可复现性

- [ ] **记录英文卡包 fixture 路径** → #19

## 已收口

- [x] `README.md` 文档同步（#16）：改为 HTTP-only、`data` / `site` 两段式构建、新目录结构与测试命令；旧的单文件页面、本地文件打开与内联录音相关说法已全部删除，构建决策记入 `docs/adr/0004-split-build-output.md`。

## 样式改造（2026-12-07 Material 审查后）

决策见 `docs/adr/0006-material-design-baseline.md`：结构层用 M3，保留纸墨配色、日文明朝题字与朱印。

- [x] **P0 规范硬伤**：`color-scheme` 与 `theme-color`、答题输入框可见焦点、语言开关 / 文本按钮 / 播放按钮 / 表单控件提升到 44px、表单字号 16px（避免 iOS 聚焦缩放）、控件描边改用 3.2:1 的 `--outline`。
  - 验证：`python3 -m unittest discover -s build/tests` 50 OK；`KAISHI_TEST_PORT=4321 npx playwright test` 83 passed（dist 由当前源码构建）。
- [x] **P1 组件规格**：按钮改 44dp 胶囊 + hover/pressed 状态层；答题输入改 filled text field（4dp 顶圆角、底部分隔线、聚焦 2dp 主色）；搜索框 56dp outlined；行内数字框与下拉 48dp outlined；卡片 12dp 圆角 + 16dp 内边距；进度条 4dp 圆端；文本按钮去下划线；统计表头/行距按 12/14 字号重排。
  - 验证：`KAISHI_TEST_PORT=4321 npx playwright test --output="$SESSION_TMP/pw"` 83 passed；320 / 390 / 768 / 1440 与深浅色实拍无横向溢出。
- [x] **P1 语义**：`<main aria-live="polite">` 改为独立的 `#live` sr-only 区域，只在判定、结算与视图切换时播报；统计页 `p.sum-h` 改 `h3`。
  - 验证：答错后 `#live` 内容为「不对：こと」；统计页 `#app h3` 为「累计 / 本轮 / 词条」。
- [x] **P2 排版与布局**：字号收敛为 7 档令牌；间距归 4dp；正文 68ch 行长；≥1024 设置页双列；窄屏统计改堆叠列表。

## 2026-12-09 新增（用户提出）

- [ ] **CSS 文件与 deck.js 过大，首屏加载很慢**
  - 现状：`assets/app.css` 与 `assets/deck.js`（全量词表约 188 KB gzip，占首屏约 70%）在首屏全部加载。
  - 已覆盖：`deck.js` 的瘦身正由 spec #66 的索引 / 分片工单（#72、#74）解决——首屏只加载约 20 KB 词表索引，词条按需加载。
  - 未覆盖：`app.css` 拆分在 #66 的 Out of Scope（「拆分样式文件」），需另立工单评估（如按视图拆样式、首屏只加载设置页所需声明）。

- [ ] **页面下方添加友链**（新增用户可见功能，需先出设计方案审议再动 `build/` 代码）
  - 链接三处：`https://l-m-sherlock.github.io/yokubi-zh-cn/`、`https://l-m-sherlock.github.io/katsuyo-dojo/`、`https://nadeshiko.co/`
  - 口径：以站点名为文字内容，链接地址为 `<a>` 标签的 `href`。
  - 待审议：位置（页脚现有 GitHub 链接旁还是独立一行）、双语文案（现有页脚走 I18N 双语 `aria-label`）、是否 `target="_blank" rel="noopener noreferrer"`（与现有 GitHub 链接一致）、窄屏布局与横向溢出检查。

- [x] **回顾页「更多例句」悬停提示重复**（2026-12-09 用户提出并拍板）
  - 完成：`build/modules/practice.js` 的 `nadeHTML` 去掉 `title` 属性——判定页与回顾页的例句链接都不再弹悬停提示；「在新标签页打开」由判定页整页可见的 `.nade-note` 说明承担，回顾页不再添加提示。`aria-label` 保留，读屏用户仍能听到完整说明。
  - 验证：`KAISHI_TEST_PORT=4495 npm run check` → 62 构建用例 OK + 385 浏览器用例 passed（含 nadeshiko.spec.ts 6 条），提交 `0df9946`。

- [x] **UI 元素语义重复 lint 规则**（2026-12-09 用户要求：上条教训固化为构建期校验）
  - 完成：`build/build.py` 新增 `check_ui_no_redundant_titles`——`index.html` 与各模块里，元素 `title` 与 `aria-label` 同值、或 `title` 与元素紧跟的可见文本同值即构建失败；接入 `site_outputs` 校验链。`build/tests/test_site.py` 配两条用例：真实源码无违规 + 变异验证（注入违规必红）。
  - 验证：`KAISHI_TEST_PORT=4501 npm run check` → 74 构建用例 OK（72+2）+ 395 浏览器用例 passed，提交 `af6ae77`。
  - 沉淀：规则已写入 `~/.codebuddy/agents/isolated-implementer.md`——实现代理被纠正时，除修代码外要把教训固化成项目构建期机械校验 + 变异用例。
