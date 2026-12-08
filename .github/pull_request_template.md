<!-- 判断型标准的出处是 CODING_STANDARDS.md（R1–R5）；机械检查看 CI「检查」作业。 -->

## 改动

<!-- 一句话说明改了什么。关联工单写 Closes #<n>。 -->

## 自检

- [ ] Python 构建测试通过：`python3 -m unittest discover -s build/tests -v`
- [ ] Playwright 通过：`npm test`（`pretest` 先跑 `python3 build/build.py site`，测的是当前源文件生成的 `dist/`）
- [ ] 改了 `build/` 源文件或 `data/` 后，确认 CI 组装通过；`dist/` 由 CI 现场组装，没有进这次提交
- [ ] 用户可见的入口、默认值、限制或前置工具有变化时，已同步 `README.md` 或对应专题文档（`CODING_STANDARDS.md` R3）
- [ ] 新增或改动的数据字段、持久化结构有生产端与消费端两侧测试（R2）
- [ ] 领域常量（别名、`I18N` 文案键、localStorage 键、视图名）只改在唯一权威位置（R1）
- [ ] 新增 CSS 声明只引用角色层令牌；没有新用 `--ai` / `--shu` / `--rule`（R4）

> 本机装了 ffmpeg 时 `npm run check` 会比 CI 多跑几条用例，改用 `npm run check:ci` 复现 runner 的工具集。

## Review 关注点

- [ ] 判断型规则逐条对照 `CODING_STANDARDS.md`；finding 引用规则编号与依据
- [ ] 领域概念用词与 `GLOSSARY.md` 一致，没有用它标注 _Avoid_ 的别名
- [ ] 样式改动对照 `docs/adr/0006-material-design-baseline.md`
- [ ] 构建产物与发布路径的改动对照 `docs/adr/0004-split-build-output.md`

## 验证

<!-- 贴真实命令与结果，例如：npm run check → Python 50 OK，Playwright 120 passed -->
