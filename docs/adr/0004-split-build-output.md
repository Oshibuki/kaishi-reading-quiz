# 构建产物拆成 data/ 与 dist/ 两段，站点改用外置资源

单文件 `index.html` 约 7 MB，其中 6.37 MB 是从未在首屏用到的 base64 录音：首屏要先把整份录音解析出来才能交互，改一个词也要重下整个文件。我们决定把构建拆成两段——`build.py data` 从卡包（或一份旧页面）产出可提交的源数据 `data/deck.json` 与 `data/audio/<key>.mp3`，`build.py site` 再把 `data/` 与 `build/` 组装成 `dist/`：约 1 KB 的 HTML 外壳，加外置的 `assets/app.css`、`assets/app.js`、`assets/deck.js` 和 1490 段录音。数据改走 ES Module，`deck.js` 只 `export const DECK` / `ALIASES`，`AUDIO` 映射删除，录音地址由义项的 `r[6]` 拼成 `assets/audio/<key>.mp3`，答题揭晓时才请求，新题出现时预取首段。这套结构要求纯 HTTP 访问，因此放弃 `file://` 离线打开。ADR-0001 定下的数据形状不变（`{w, a, f, r, ew, e}`、中文字段加英文平行数组、别名表只在 `build/merge.py` 存一份），变的只是注入方式：从「构建时内联进 HTML」改为「写进模块、由 `import` 读取」。

## 备选方案

- **保持单文件**：仍是 7 MB 一个文件，首屏与缓存的问题一点没解决，只是把成本留在原地，因此不采用。
- **录音分片**：把多段录音拼成一个 sprite 或按段切块，靠偏移表播放。需要额外的偏移数据与播放逻辑，收益不如「一段一个文件、按需请求」直接，因此不采用。
- **多页应用**：把首页、答题、统计拆成独立 HTML。现有的 `phase` 切换已经是清晰的单页状态机，拆页会把会话恢复、语言切换和统计的共享状态变成跨页传递，因此不采用。
- **拆分 DECK**：按频率或按轮次分包加载。DECK 全量约 640 KB，一次取回后筛选、出题顺序与统计都能同步计算；分片会引入异步边界和加载态，因此不采用。

## 后果

- 只能通过 HTTP 访问：本地 `npm run site` 后 `npm run serve`，CI 由静态服务器提供 `dist/`；用浏览器打开本地文件拿不到 ES 模块，页面不会工作。
- `dist/` 共 1494 个文件（外壳 + 3 个资源 + 1490 段录音），不再入库。仓库只提交 `data/`，约 5.1 MB（1476 个词条加 4.52 MB 录音），`dist/` 写进 `.gitignore`。
- `build.py site` 增量写产物：先把输入读齐算出产物清单，再逐文件按内容比对，一致的录音等文件原样保留、不重写也不删目录；只有变化的文件落盘，数据里已删除的录音和残留的多余文件才清理。这样重复构建不会给磁盘带来 1490 段录音的无谓写入，最终产物仍与全新构建逐字节一致（构建测试守着这两条）。
- 发布改为 GitHub Actions：`ci.yml` 在 PR 上跑 `npm run check`，main 上再 `build.py site`，用 `upload-pages-artifact` / `deploy-pages` 发布；仓库的 Pages Source 必须设为「GitHub Actions」，否则发布作业在 `configure-pages` 失败。
- 不做缓存哈希：依赖 GitHub Pages 默认的约 10 分钟缓存。改了 `app.js` 或 `deck.js` 后可能短暂拿到旧文件，刷新即可。
- 测试与本地预览都指向 `dist/`：`npm test` 的 `pretest` 先跑 `site`，端口被占用时直接失败，避免复用旧服务器跑在过期产物上。
