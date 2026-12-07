# TODO

来源：2026-12-07 的 retro。按优先级排序；每项完成后勾选，并记录实际验证命令与结果。

## P0：测试可信度

- [ ] **禁止 Playwright 复用陈旧静态服务器**
  - 问题：`playwright.config.ts` 使用 `reuseExistingServer: true`，4173 端口上的旧 worktree 服务器会让测试实际加载旧页面。
  - 行动：默认改为 `reuseExistingServer: false`；端口被占用时快速失败并给出明确错误。或为每个 worktree 分配独立端口。
  - 验收：先占用 4173 启动旧页面，再运行 `npm test`；测试必须失败或改用新端口，不能静默通过。
  - 涉及：`playwright.config.ts`、`tests/e2e/static-server.js`、`README.md`。

- [ ] **增加统一检查命令与 CI**
  - 问题：Python 构建测试和 Playwright 是两条命令；仓库没有 `.github/workflows`，PR 没有自动检查。
  - 行动：增加 `npm run check`（Python 构建测试 + Playwright + 生成页一致性）；增加 GitHub Actions 在 push / PR 上运行同一命令。
  - 验收：干净环境执行一条命令即可跑完所有检查；PR 页面能看到 CI 结果。
  - 涉及：`package.json`、`.github/workflows/`、`README.md`。

- [ ] **增加生成页新鲜度检查**
  - 问题：`index.html` 是约 7 MB 的提交产物；模板改了但忘记重新生成时，测试仍会加载旧页面。
  - 行动：增加一个不依赖 ffmpeg / 真实卡包的检查：从已提交的 `index.html` 提取 `DECK`、`AUDIO`、`ALIASES`，按当前模板重新拼接，再与提交的 `index.html` 比较；或提供等价的重生成 + `git diff --exit-code` 检查。
  - 验收：只修改 `build/template.html` 而不重新生成 `index.html` 时，检查失败并指出文件不一致。
  - 涉及：`build/tests/`、`package.json`、CI。

## P1：代理与文档环境

- [ ] **泛化 implementer 子代理**
  - 问题：当前 `isolated-implementer` 硬编码 `/tmp/nm-desktop/CONTEXT.md`，并假定存在 `app/`、`backend-patches/`；本仓库只能临时伪造上下文绕过。
  - 行动：提供通用 implementer 定义，把 context 路径改为仓库内 `.scratch/<effort>/CONTEXT.md`，删除项目专属路径与目录假设。
  - 验收：新 effort 不需要创建 `/tmp/nm-desktop` 就能启动 implementer；agent 定义中不再出现 `/tmp/nm-desktop`、`app/`、`backend-patches/`。
  - 涉及：agent 定义、`docs/agents/`。

- [ ] **在 AGENTS.md 增加仓库地图**
  - 问题：`index.html` 是生成产物但约 7 MB；agent 容易直接读它，而不是读 `build/template.html`。
  - 行动：在 `AGENTS.md` 增加 2–3 行导航指针：页面源文件、生成产物、测试命令、测试辅助函数文档。
  - 验收：从 `AGENTS.md` 一跳即可找到 `build/template.html`、`README.md`、`tests/e2e/README.md`。
  - 涉及：`AGENTS.md`。

- [ ] **增加 CODING_STANDARDS.md 与 PR checklist**
  - 问题：review 发现的重复别名表、ADR 与实现漂移、测试魔术字符串等问题，一部分适合自动检查，一部分需要判断型标准。
  - 行动：新增简短的 `CODING_STANDARDS.md`，只写判断型规则：领域常量单一来源、生产者字段必须有消费者测试、用户可见功能必须同步 README、生成产物必须重生成。增加 `.github/pull_request_template.md`，包含重生成、README、Python 测试、Playwright、code review 检查项。
  - 验收：新 PR 自动带 checklist；review 能引用 `CODING_STANDARDS.md` 的规则。
  - 涉及：`CODING_STANDARDS.md`、`.github/pull_request_template.md`、`AGENTS.md`。

## P2：可复现性

- [ ] **记录英文卡包 fixture 路径**
  - 问题：真实数据测试依赖 `KAISHI_EN_APKG`，但文档没有说明；干净环境无法完整复现真实数据测试。
  - 行动：在 `README.md` 与 `tests/e2e/README.md` 记录 `KAISHI_EN_APKG` 的用途、默认路径和缺失时的 skip 行为；如需 CI 覆盖，增加一个小型双语 fixture。
  - 验收：新环境按文档设置 `KAISHI_EN_APKG` 后能跑真实数据测试；未设置时 skip 原因清晰。
  - 涉及：`README.md`、`tests/e2e/README.md`、`build/tests/`。

## 当前待提交

- [ ] `README.md` 文档同步尚未提交：双语来源、统计/掌握度/自由挑战、测试命令、目录结构、英文牌组致谢。
