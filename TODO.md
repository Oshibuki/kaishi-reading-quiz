# TODO

来源：2026-12-07 的 retro。按优先级排序；每项完成后勾选，并记录实际验证命令与结果。

拆分构建产物（#10–#16）之后，P0 三项与「待提交 README」已收口；未做的三项迁到 GitHub Issues #17–#19。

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

## P2：可复现性

- [ ] **记录英文卡包 fixture 路径** → #19

## 已收口

- [x] `README.md` 文档同步（#16）：改为 HTTP-only、`data` / `site` 两段式构建、新目录结构与测试命令；旧的单文件页面、本地文件打开与内联录音相关说法已全部删除，构建决策记入 `docs/adr/0004-split-build-output.md`。
