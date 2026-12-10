# 编码标准

本文件只收**判断型**规则：要读代码语义才能判定，机械检查抓不到。review 的每条 finding 引用规则编号（R1–R5），并说明判定用的是哪条依据。

## 分工：机械项由命令守，不由本文守

以下各项由命令与 CI 直接判，本文只留出处、不复述内容；review 时看 `.github/workflows/ci.yml`「检查」作业的结果：

- 源码形状看 `build/tests/test_source_shape.py`。
- 构建脚本行为与浏览器行为看 `build/tests/` 与 `tests/e2e/*.spec.ts`，入口是 `npm run check`。
- `dist/` 的新鲜度由 Playwright 的 global setup 守卫：直接跑 `npx playwright test` 也会在产物过期时失败并提示重建命令。
- UI 元素的 `title` 不得与 `aria-label` 或可见文本语义重复，由构建期 `check_ui_no_redundant_titles` 守卫（`build/build.py`）。
- 样式表产物不得残留 CSS 注释，由 `check_css_no_comments` 守卫；注释只留在 `build/app.css` 源码里。
- 测试数量不得减少，由 `npm run check:counts` 对照基线文件守卫；正当新增用例后需要同步抬高基线。

## R1 领域常量只有一处权威定义

**触发**：新增或修改一份「同一事实」的取值——别名归并、界面语言文案键、localStorage 键、视图名。

**要求**：取值只留在唯一权威位置，其他位置通过导入、构建注入或读取该位置取得；不在别处留第二份手工副本。

**判定**：改动该取值只需改一处。若改一处后另一处必须同步编辑才不会漂移，即为违反。

**依据**：ADR-0001「文案表与别名表」——别名表只在 `build/merge.py` 的 `ALIASES` 里存一份，构建时注入 `dist/assets/deck.js`，页面不再保留硬编码副本；界面语言文案集中在 `build/app.js` 的 `I18N`，持久化键集中在 `LS`，视图名取自 `VIEWS_LIST`（ADR-0005 定的 `practice | stats | challenge`）。

**例外**：别名归并只影响统计、不改变界面显示文本（ADR-0002），因此「显示原文」与「统计键」刻意不同，不算两份副本。

## R2 数据字段必须有生产端与消费端两侧的测试

**触发**：给 `data/deck.json` 的词条、`localStorage` 里的持久化结构，或 `dist/assets/` 的资源加入或改动一个字段。

**要求**：同一个 PR 里写两侧断言，按字段来源分两种情况：

- 构建产出的字段（`data/deck.json` 的词条、`dist/assets/` 的资源）：生产端在构建脚本（Python 侧），消费端在页面（Playwright 侧）。
- 页面持久化的字段（`localStorage` 里的结构）：生产端与消费端都在页面（Playwright 侧），写入与读取各有用例。

**判定**：删掉生产端代码会有用例转红，删掉消费端代码也会有用例转红。只断言字段存在、没有用例验证它被使用，或只验证界面文案、没有用例覆盖它的来源，都算违反。

**依据**：ADR-0001 的数据形状 `{w, a, f, r, ew, e}`——`ew` / `e` 由 `build/merge.py` 生产，页面按读音对齐消费；`tests/e2e/README.md`「数据来源固定，不依赖真实用户」用 `DECK` 作夹具，消费端断言取的就是构建写入的数据。

## R3 用户可见功能必须同步使用文档

**触发**：改动用户能看到的入口、默认值、限制条件或前置工具——新的视图或导航项、新的必装工具、新的命令、新的限制（例如自由挑战「至少设一项结束条件」）。

**要求**：同一次提交内更新 `README.md` 的使用、测试或构建段落，或对应的专题文档（例如 `tests/e2e/README.md`），写清入口、前置条件与限制；命令照抄出处（`package.json` 的 script、`.github/workflows/ci.yml`、`build/build.py {data|site}`），不凭记忆写。

**判定**：只读文档的人能照文档用上该功能；文档里出现的每条命令都能在上述文件里找到同一行。

**依据**：63f26b7 把 ADR-0005、`GLOSSARY.md` 与 `README.md` 的导航说明放在同一次提交；`README.md`「测试」段落与 `npm run check` / `npm run check:ci` 保持一致，并写明本机装了 ffmpeg 时 `npm run check` 不代表 CI 结果。

## R4 新增或修改的样式优先引用角色层令牌

**触发**：在 `build/app.css` 新增选择器，或给已有选择器加新的颜色、描边声明；在 `build/index.html` 里新增内联颜色。

**要求**：颜色与描边引用角色层令牌：`--primary`、`--on-primary`、`--surface`、`--surface-card`、`--surface-variant`、`--on-surface`、`--on-surface-variant`、`--outline`、`--outline-variant`、`--error`。`--ai`、`--shu`、`--rule` 只允许留在尚未迁移的既有声明里。

**判定**：diff 的新增行里不出现 `--ai` / `--shu` / `--rule`。改动既有声明时可以原样保留旧变量，但不得借这次改动把旧变量用到新选择器或新属性上。

**依据**：ADR-0006「后果」段——旧变量与角色令牌会短期共存，新增样式必须引用角色层，否则 P1 迁移时会漏改。这条不写成 lint：机械检查分不清「新增」与「既有」，只能留给 review 判断（见工单 #18 的评论）。

## R5 改源文件或模板后确认 CI 组装通过，不提交生成产物

**触发**：改了 `build/index.html`、`build/app.css`、`build/app.js`、`build/build.py` 或 `data/`。

**要求**：本地跑 `npm run check`，确认 CI 能组装并通过检查；`dist/` 由 CI 在发布作业里现场组装（`python3 build/build.py site`），不进入提交，PR 也不需要附带任何产物。

**判定**：改动的文件里没有 `dist/`、`node_modules/`、`test-results/`、`playwright-report/` 这些已 gitignore 的生成物；CI「检查」作业为绿。本机装了 ffmpeg 时以 `npm run check:ci` 的结果为准，它复现了 runner 的工具集。

**依据**：ADR-0004「后果」——`dist/` 不入库，发布改由 GitHub Actions 现场组装；`.github/workflows/ci.yml` 的 `check` 与 `deploy` 两个作业分别是这两件事的出处。

## 用词

规则、review finding 与 PR 描述里的领域概念用 `GLOSSARY.md` 的词（词条、义项、规范词头、别名、轮、自由挑战、视图、导航项），不用它标注 _Avoid_ 的别名。
