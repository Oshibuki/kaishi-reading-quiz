# Kaishi 读音练习

一个练习日语单词读音的单页网页，提供中文和英文界面。当前数据来自 [Kaishi 1.5k 中文版](https://github.com/maimemo/kaishi-zh-cn) 与 [Kaishi 1.5k](https://github.com/donkuri/Kaishi) 两个牌组的合并；出题方式模仿 Discord 上 TheMoyWay 频道 JPDB「大辞林 1000」测试：给出汉字，打出读音，任一读音答对即通过。

> 数据经构建期从 Anki 卡包按子卡组导入，一份 `.apkg` 的每个子卡组成为一个可切换、进度独立的**练习集**（默认 `kaishi-1.5k`）。仓库另带 eggrolls 卡包按 JLPT 难度切出的 11 个练习集：N5（794 词）→ N4（753）→ N3 高频 / 中频 / 低频（379 / 702 / 732）→ N2 高频 / 中频 / 低频（848 / 1300 / 1064）→ N1 高频 / 中频 / 低频（598 / 1302 / 2157）。设计取舍见 `docs/adr/0013-multi-deck-data-layer.md`。

**在线使用**：<https://oshibuki.github.io/kaishi-reading-quiz/>

## 快速开始

### 在线使用

打开上面的发布页面即可使用，无需安装。站点由 GitHub Actions 发布：推送到 `main` 后，`CI` 工作流先跑 `npm run check`，再用 `python3 build/build.py site` 现场组装 `dist/` 并发布。

### 本地使用

站点是 ES 模块，样式、脚本和录音都是外置文件，必须通过 HTTP 访问；用浏览器打开本地文件不会工作。先构建再起本地服务器：

```bash
npm run site    # data/ + build/ → dist/（只需要 python3）
npm run serve   # http://127.0.0.1:4173/（只需要 node）
```

`npm run serve` 是 `tests/e2e/static-server.js`，根目录固定为 `dist/`。不想用 npm 时，用 `python3 -m http.server -d dist`（默认 8000 端口）等价。这两条都不需要 `npm ci`——浏览器测试才要装依赖。页面使用系统字体，无需联网加载。

## 功能

- **多读音词**：同一个汉字的多个读音都算正确。答完后会列出该词的全部读音、各自的释义、词性、注释，例如「下」同时接受「した」和「もと」。
- **自动朗读**：答完自动依次播放每个读音的 NHK 录音，再用浏览器语音朗读例句（可在设置里关闭）。
- **模拟 JPDB 测试的筛选条件**：只含汉字的词、读音不超过 3 个、词长不超过 4 个字。
- **出题方式**：优先练习未答对过的词（其次按使用频率），或随机出题；每轮 10 / 20 / 50 题或全部。
- **进度保存**：刷新页面或关闭后重新打开，都会回到原来的题目。未完成的一轮可以暂停，之后点「继续上一轮」接着做。
- **键盘操作**：回车提交或进入下一题；输入 `ｓ` 跳过（会显示答案）；输入 `ｄ` 本轮不再出现该词（全角是日文输入法直接打出的字符，半角 `s` / `d` 同样有效）。
- **错题重做**：答错的词会在之后几题中再次出现，直到答对或达到重做次数上限。
- **判定页纠错**：答错时把输入与最接近的正确读音逐字对比，标出不同的假名，并给出长音 / 促音 / 浊音等类型；罗马字默认只在答错时显示，可在设置里改为「关闭」或「总是显示」。
- **判定页题头**：判定块左侧是朱印（正 / 誤 / 跳，四主题可见，`aria-hidden` 不重复朗读），右侧题头的汉字上方用 ruby 标出该词的首个受容读音（假名约为汉字 40% 字号、提亮到四主题 AA 对比，带 `<rp>` 退化括号），题头右侧是判定标签——答对实心主色配 ✓、答错描边配 ✗、跳过描边配短横，都写「答对了 / 不对 / 已跳过」，不只靠颜色。答错时「你的答案」旁再多一枚「誤答」小标签；「你的答案」同样把打错的假名用 `<mark>` 标出。
- **判定页例句独立区**：标题「例句 · N 条」，默认显示 3 条，其余折在「展开另外 N 条」里；每条有朗读按钮、原句与译文。义项区只留读音、词性、义项数与释义，不再平铺例句。
- **判定页关系词卡片**：关联词 / 反义词做成独立卡片，每个词是一枚胶囊标签，假名标在汉字上方；没有反义词时显示「这个词暂无反义词。」。关系词只作展示，不参与出题、判题与复习调度。
- **判定页主操作**：底部吸附「下一题 · Enter」，最后一题换成「查看结果」。复习判定页的非末条沿用「下一题」，末条是「查看本次结果」。
- **例句深链**：判定页与结算的错词行都有「例句」链接，按词头打开 Nadeshiko 的日语例句页；在新标签页打开，本页已开过的标签页会复用。
- **中英文界面**：「外观与语言」菜单的「界面语言」组里直接选中文或 English。英文模式用牌组自带的英文释义、注释和例句译文，词头与读音仍是日语原文；缺少英文内容时显示 `—`。首次访问按浏览器语言选择（`en*` 用英文，其余中文），之后记住选择。
- **统计**：自上而下是错词复习强调卡（待复习与需重学两个数量 +「开始复习」，为空时给引导文案）、累计（3 格）与本轮（4 格）数字块、待复习清单（四组：待复习 / 学习中 / 已稳定 / 需重学，组标题带数量，每项带假名 ruby 与「已到期 N 天」，空组「暂无」）、词条掌握度和清空统计。掌握度按规范词头记录累计答对、累计答错、最近结果和连续答对：搜索框与表格同卡，「最近结果」是「答对 / 答错」文字徽章（不只靠颜色）；长列表默认 Top 50 并注明「默认显示前 50 个词条」，可搜索、翻页；窄容器（<720px）下表格改成卡片列表，不出现横向滚动。清空统计用危险按钮（`.btn.btn-danger`），点击在原处展开警告与「确认清空 / 取消」二次确认。统计是顶部导航的一项，从任何视图都能直达。
- **错词复习（统计视图内的模式）**：点「开始复习」只出到期的错词，进度写「复习 N/M」，题目池与入口徽标同一口径；复习中只能作答（没有跳过与「不再出现」）。判定页沿用练习的朱印与差异对比，另加一行「下次再见约 N 天」；末条按钮是「查看本次结果」，结算页给「复习完成」+「答对 K 条，答错 B 条。」与答对/答错两个数字块，「返回统计」回到统计页。
- **自由挑战**：顶部导航的独立一项。设置页是标题 + 说明 +「结束条件」卡片（题数 / 时长 / 正确率三行，各为复选框 + 数字输入；未勾选的输入框禁用并变灰）+ 与练习设置共用的词条范围卡片，底部固定栏左侧显示「结束条件：…」摘要、右侧「开始自由挑战」，一项都没勾时摘要改为「至少设置一项结束条件」且开始按钮禁用。进行中顶部显示「已答 N 题 · 答对 K 题」与倒计时、剩余进度条和「结束条件：… · 剩余 …」行，答题区与普通练习一致，「结束挑战」是危险描边按钮、与实心「提交」明显区分。结果页给出结束原因、六个数字（题数 / 答对 / 答错 / 跳过 / 正确率 / 用时）、计入说明与「再来一次 / 返回设置 / 查看统计」三个操作。结果计入累计统计与词条掌握度，但不写入续玩会话，刷新即结束。
- **练习设置页**：标题「开始一轮练习」。词条范围三项仍是复选框；出题方式、题数、罗马字三组改成胶囊分段控件（选中项实心主色），自动朗读仍是复选框。底部固定操作栏左侧是当前摘要（如「20 题 · 未答对优先 · 自动朗读」）、右侧「开始 · N 题」主按钮，可用词为 0 时禁用。有未完成一轮时顶部出现强调卡「有一轮没做完」+「已完成 N / M 题」，配「放弃并重开」（次要）与「继续上一轮」（主）。练习集选择器只在导航第二层，设置页标题行不再放它。
- **顶部导航**：练习 / 统计 / 自由挑战三项随时切换；切走再切回，练习进度、当前题与界面语言都不丢，自由挑战的计时继续走。刷新页面后仍停在同一视图。桌面（可用宽度 ≥720px）分两层：第一层是品牌、副标题、`累计 N 题 · 正确率 P%`（无数据时「尚未开始」）与「外观与语言」按钮，第二层是三个视图标签（选中项主色加粗 + 3px 下划线）与练习集 / 内容语言选择器。手机（<720px）把三个视图移到底部 64px 标签栏（选中项顶部 3px 主色线），`body` 让出底栏高度并保留安全区，累计统计隐藏。
- **外观与语言菜单**：点「外观与语言」打开，里面三组都是单选分段控件——视觉风格（二次元 / 纸墨）、主题（跟随系统 / 浅色 / 深色）、界面语言（中文 / English），选中一项立即生效并记入 `localStorage`；点菜单外部或按 Esc 收起。
- **练习集切换**：顶部提供练习集选择器，一个 Anki 子卡组对应一个练习集。当前可选默认集 `kaishi-1.5k` 与 eggrolls 卡包按 JLPT 难度切出的 11 个集（N5、N4、N3 高 / 中 / 低频、N2 高 / 中 / 低频、N1 高 / 中 / 低频，按难度曲线排列）。统计、调度、待复习清单与会话按练习集隔离；切换时重置当前轮，默认 `kaishi-1.5k`。新增卡包见下方「添加卡包」。
- **视觉风格与主题组合**：在「外观与语言」菜单里直接选二次元 / 纸墨视觉风格与跟随系统 / 浅色 / 深色主题；两者合成四种主题组合，选择都记入 `localStorage`。四组合共用同一套布局与组件，二次元不出吉祥物与背景立绘；四组合下判定页朱印、判定标签、例句区、关系词卡片与底部主操作都成立。

## 开发

### 更新数据与构建站点

构建分两段，按改动的东西选跑哪一段：

```bash
# 1. 数据：只在更新卡包时跑。需要 ffmpeg / zstd / .apkg
python3 build/build.py data \
  --zh-apkg "Kaishi 1.5k zh-CN.apkg" \
  --en-apkg "/path/to/Kaishi.1.5k.v2.4.3.apkg"

# 2. 站点：改外壳、样式或脚本后跑。纯 Python，无外部依赖
python3 build/build.py site
```

- `data` 把词条写成 `data/deck.json`（一条一行，更新卡包时 diff 可读），录音写成 `data/audio/<key>.mp3`，并删掉数据里已不存在的旧录音。默认输出到 `data`，可用 `--out` 改。
- `site` 读 `data/` 与 `build/`，增量组装 `dist/`：逐个比对产物内容，只有变化的文件才写入，未变的录音保持原文件不被重写；数据里已删除的录音与上次残留的多余文件仍会清掉（`--data` / `--out` 可改）。`dist/` 是生成产物，不入库。
- `data --from-html <旧页面>` 是一次性迁移路径：从旧版单文件页面里抽出 `DECK` / `AUDIO` 重建 `data/`。仓库里的数据早已迁完，只有再导入一份旧页面时才用得到。

### 添加卡包

新增卡包是一份仓库内清单加一次构建，不需要改页面脚本：

- 在 `data/decks/<练习集ID>/manifest.json` 声明卡包来源、字段影射、子卡组筛选规则与能力声明；构建期遍历清单，为每个练习集生成索引 / 分片 / 音频，浏览器只消费产物，不在运行时解析 `.apkg`。
- 大卡包不入库：清单的 `source.apkg` 只写**文件名**，构建时用 `--apkg` 传真实路径，源 `.apkg` 留在本机（eggrolls 的 387 MB 源包就是这样排除在仓库外的）。子卡组也写在清单里（`subdeck.subdeck`），不加 `--subdeck` 就按它筛选——漏写会把整个卡包导成一个集。
- 清单导入的录音**经 ffmpeg 转码**为单声道 22.05 kHz mp3（`--bitrate` 默认 24k，与默认集同一基线），所以 `data --manifest` 也需要 ffmpeg。

导入一份新卡包：

```bash
python3 build/build.py data \
  --manifest data/decks/<练习集ID>/manifest.json \
  --apkg /path/to/源卡包.apkg \
  --set-id <练习集ID>
```

产物写在 `data/decks/<练习集ID>/`（`deck.json` + `audio/<练习集ID>/*.mp3`），并在 `data/decks/manifest.json` 登记；登记顺序就是选择器的展示顺序（eggrolls 按 N5→N1 难度曲线登记），`--set-id` 自动登记的条目**没有显示名**，需要手工补 `name`。
- 字段影射按卡包配置（例如 egg rolls 包 `w←VocabKanji`、`a←VocabPitch`/`VocabFurigana`、`r←VocabDefSC`），未影射的原生字段保留到 `extra`，不再静默丢弃。必需字段是规范词头、受容读音与中文义项；英文义项、词频、录音键、别名可选。
- 子卡组由声明式筛选规则确定，不假设一个 note 只属于一个 deck。egg rolls 包用「第一个 tag 以 `::` 分三段，最后一段为子卡组中文名」。
- 义项用结构化对象，兼容旧 8 元组；关联词 / 反义词作为「关系词」只在判定页展示。内容语言按能力声明支持简 / 繁 / 英，缺失时降级。
- 录音按练习集加命名空间、分目录存放；数据版本按练习集哈希，索引 / 分片 / 全量同版本且 ID / 音频命名空间匹配。gzip 预算按当前练习集计算，不放宽。
- 旧数据一次性迁移到 `kaishi-v2` 的 `byDeck['kaishi-1.5k']`，旧键保留只读。细节与取舍见 `docs/adr/0013-multi-deck-data-layer.md`。

依赖：

- Python 3.8 及以上；`site` 只使用标准库
- 命令行可用的 [ffmpeg](https://ffmpeg.org/)，`data` 用它把录音压缩为 24kbps 单声道 mp3（`--zh-apkg` 与 `--manifest` 两条路径都要）
- 命令行可用的 `zstd`，用于读取新版（`collection.anki21b`）卡包

脚本同时支持新旧两种卡包，无需手动解压：旧版的 `collection.anki2`（字段名在 `col.models` 里）和新版的 `collection.anki21b`（zstd 压缩的 SQLite，字段名在 `fields` 表里）。字段一律按名称映射，不依赖固定下标；欢迎卡与空读音卡会被过滤。英文数据以 `ew`（英文词形）和 `e`（英文义项，按读音与中文字段对齐）附加到现有中文字段之后，中文字段 `w`／`a`／`f`／`r` 保持不变。`連れて来る` 等已知异形词归并到规范词头，显示时保留各自原文；别名表只在 `build/merge.py` 里存一份，构建时随数据一起写进 `dist/assets/deck.js`。产出的 `data/` 是 1476 个词条加 1490 段录音，约 5.1 MB。

### 测试

一条命令跑完全部检查（CI 跑的就是这条）：

```bash
npm run check
```

本机装了 ffmpeg 时，`npm run check` 会比 CI 多跑几条依赖 ffmpeg 的用例，**不代表 CI 结果**。要复现 runner 的工具集（没有 ffmpeg）：

```bash
npm run check:ci
```

也可以分开跑：

```bash
python3 -m unittest discover -s build/tests -v   # 构建脚本测试
npm test                                          # pretest 先跑 site，再用 Playwright 测 dist/
npm run check:counts                              # 用例数是否低于 tests/test-baseline.json 的基线
npm run serve                                     # 手动预览 dist/，http://127.0.0.1:4173/
```

`npm run check:counts` 守「用例数不减」：现场收集两套用例（构建测试用 unittest 收集、浏览器测试用 `playwright test --list`，都不实际执行），低于 `tests/test-baseline.json` 的 `build` / `browser` 即失败，高于或持平通过。正当新增用例后把基线改成实测值。细节见 `tests/e2e/README.md` 的「用例数不减」。

浏览器测试首次需要安装依赖和 Chromium：

```bash
npm ci
npx playwright install chromium
```

`npm test` 的 `pretest` 先执行 `npm run site`，所以测的永远是当前源文件生成的 `dist/`，不会跑在过期产物上。默认使用 `http://127.0.0.1:4173`；端口被占用时直接失败而不是复用那个服务器（复用会让测试静默跑在旧页面上），用 `KAISHI_TEST_PORT=4212 npm test` 换端口。测试用例覆盖中英文切换、轮次练习、统计、词条掌握度、自由挑战、会话隔离和 320 / 768 / 1440 布局；细节见 `tests/e2e/README.md`。

### 重跑 Pages 部署

仓库需要一次性把 Settings → Pages → Source 设为 **GitHub Actions**。旧的分支目录发布方式会去取分支里的目录，而 `dist/` 不入库，取到的页面是空的。

重跑包含 `upload-pages-artifact` 的作业会再上传一个同名 `github-pages` artifact；`deploy-pages` 只接受恰好一个，遇到多个会报 `Multiple artifacts named "github-pages" were unexpectedly found`。用脚本清理：

```bash
scripts/clean-pages-artifacts.sh --run <run-id>                # 保留最新，删除旧的重复项
scripts/clean-pages-artifacts.sh --run <run-id> --all --apply  # 清空后重跑 Pages 部署
```

不传 `--run` 时取 `main` 上最新一次 CI 运行；默认是 dry-run，加 `--apply` 才删除。`--all` 之后重跑部署作业，它会重新上传一个 artifact。

## 实现说明

- 站点由一个小 HTML 外壳加外置资源组成，使用原生 JavaScript，没有框架和构建依赖。页面源文件是 `build/index.html`（外壳）、`build/app.css`（样式）、`build/app.js`（入口 ES 模块：启动、事件与编排）与 `build/modules/*.js`（12 个单向依赖模块：util/kana 纯函数、deck 数据访问、state 状态、i18n/theme/fsrs/audio 服务、practice/stats/challenge 视图、render 渲染编排、flow 流程控制）。`build.py site` 把它们和数据拼成 `dist/index.html`（约 1 KB）加 `dist/assets/` 下的样式、应用模块、数据模块和录音。
- 数据按需分层加载：首屏只静态加载轻量词表索引 `assets/deck-index.js`（约 20 KB gzip，每条只含词头、受容读音、词频、英文词形与首义项录音键）；判定页按需加载词条所在分片 `assets/deck-slices/slice-00..05.js`（每片 250 词、只存中文义项与英文义项，按位置与索引一一对齐）；全量词表 `assets/deck.js` 保留作回退与测试夹具。分片失败先重试一次再回退全量词表，全量词表失败走分片，两者都失败则保留当前页并给出可重试提示；词条对象的义项到达后原地补全，引用不变。详见 `docs/adr/0012-first-screen-deck-sharding.md`。
- FSRS 调度器以编译产物 `build/vendor/fsrs.esm.js` 提交入库（ts-fsrs 6.0.1，文件头写明重打包命令与 MIT 许可），`build.py site` 原样复制到 `dist/assets/vendor/`；`build/modules/fsrs.js` 在首帧后的空闲时刻动态 import 它，首屏不加载调度器。运行时因此没有任何 npm 依赖与外部请求，调度卡由页面自己算。
- 数据是 ES 模块：首屏只加载轻量索引 `assets/deck-index.js`（约 20 KB gzip），判定页按需加载词条分片（每片 250 词），全量词表 `assets/deck.js` 留作回退与测试夹具，分片与全量都失败时保留页面并给出可重试提示。没有 `AUDIO` 映射，录音地址由义项录音键按当前练习集命名空间拼成 `assets/decks/<练习集ID>/audio/<key>.mp3`，答题揭晓时才请求，新题出现时先预取首段。
- `data/` 是提交的源数据（`deck.json` 与 `audio/*.mp3`），`dist/` 是生成产物（已 gitignore）。两者都由 `build/build.py` 处理，源文件与数据都靠 HTTP 加载，没有单文件产物，也不支持离线打开。
- 进度、当前视图和统计保存在浏览器的 `localStorage` 中，只对当前浏览器和当前网址有效。清除网站数据、换设备或使用无痕模式时，进度会丢失。
- 统计与续玩会话语言无关：统计键使用 `(练习集ID, 规范词头)` 复合身份，切换中英文不会重置数字或当前题目；词条掌握度按该复合身份累计，跳过不影响掌握度，跨练习集不共享进度。
- 旧版裸词头的 `kaishi-stats` / `kaishi-fsrs` / `kaishi-session` 在首次启动且新键不存在时一次性迁移到 `kaishi-v2` 的 `byDeck['kaishi-1.5k']`，旧键保留只读。
- 自由挑战状态只保存在内存，不写入 `kaishi-session`；刷新页面即结束，不提供续玩。
- 当前英文模式优先使用英文牌组的词形、释义、注释和例句译文；缺少英文内容时显示 `—`，不回退到中文。释义语言由练习集能力声明驱动，支持简 / 繁 / 英中的若干种，缺失时降级到第一可用语种；默认练习集保持英文优先、缺失显示 `—` 且不回退中文。
- 视觉风格写入 `kaishi-art`（默认二次元），主题偏好写入 `kaishi-theme`（默认跟随系统），两者与界面语言正交；主题色元信息随四组合切换。新增样式只引用角色层令牌（`--primary` / `--surface` / `--outline`），不碰已删除的旧皮肤变量（见 ADR-0006 / ADR-0009）。
- 多读音判定规则：
  - 牌组中同一汉字的多条笔记合并为一题；
  - 读音字段中用「・」「／」「、」分隔的多个读音（如「なに・なん」）分别都算正确；
  - 输入的片假名会自动转换为平假名再比较。
- 例句朗读依赖系统是否安装了日语语音。部分设备（尤其是 iOS 的某些浏览器）可能会拦截自动播放，此时点击 ▶ 即可手动播放。
- 牌组中有 5 个词的录音文件缺失、1 个词没有录音，这些会改用语音朗读。

## 目录结构

```
build/
  build.py              构建入口：data / site 两个子命令
  index.html            页面外壳（构建时换成外置样式与脚本引用）
  app.css               页面样式
  app.js                入口逻辑（ES 模块：启动、事件与编排，数据由 import 引入）
  modules/              独立 ES 模块（单向依赖）：util.js（通用工具）、kana.js（假名/罗马字纯函数）、
                        deck.js（数据访问：索引/分片/全量唯一读取处）、state.js（共享状态）、
                        i18n.js（文案）、theme.js（视觉风格）、fsrs.js（调度卡）、audio.js（音频与语音）、
                        practice.js / stats.js / challenge.js（三个视图）、render.js（渲染编排）、
                        flow.js（流程控制）
  apkg.py               读取新旧格式 .apkg，按字段名映射
  merge.py              中英文义项合并与异形词归一
  text.py               占位符替换与字段清理
  vendor/               FSRS 调度器单文件 ESM 产物
  tests/                构建脚本的行为测试
data/                   提交：源数据
  deck.json             1476 个词条（一条一行）
  audio/<key>.mp3       1490 段录音
  decks/<id>/manifest.json  卡包清单：来源、字段影射、子卡组筛选、能力声明
dist/                   生成：站点产物（gitignore）
  index.html            页面外壳
  assets/               app.css / app.js / modules/*.js / deck-index.js / deck-slices/ /
                        deck.js / audio/*.mp3 / decks/<集ID>/ audio / vendor/
tests/e2e/              Playwright 浏览器测试、静态服务器与辅助函数
scripts/
  clean-pages-artifacts.sh  清理重复的 GitHub Pages artifact
.github/workflows/ci.yml  统一检查与 GitHub Pages 发布
package.json            npm 脚本（site / serve / test / check / check:ci）与测试依赖
playwright.config.ts    浏览器测试配置
docs/adr/               架构决策记录（0004 拆分构建产物、0008 双皮肤视觉风格、0012 首屏词表分片、0013 多卡包数据层）
docs/agents/            agent 工作约定
docs/specs/             功能规格
GLOSSARY.md             领域术语表（词条、错词、视图、视觉风格等）
AGENTS.md               agent 入口、仓库地图与文档指针
CODING_STANDARDS.md     编码规范
README.md
```

## 文档导航

开发者和 agent 按需要读：

| 文档 | 用途 |
|------|------|
| `AGENTS.md` | agent 入口：仓库地图、页面源文件与构建入口、样式令牌规则、各项 skill 指针 |
| `GLOSSARY.md` | 领域术语表，定义词条 / 错词 / 复习 / 视图 / 视觉风格等用词，`_Avoid_` 列出避用词 |
| `docs/adr/` | 架构决策：0004 拆分构建产物、0005 顶级导航、0006 Material 基线、0007 FSRS 调度、0008 双皮肤视觉风格、0012 首屏词表分片、0013 多卡包数据层 |
| `docs/specs/` | 功能规格（Problem Statement / Solution / Acceptance Criteria），实现前先读 |
| `docs/agents/` | issue tracker、triage 标签、领域文档、夜间循环 SOP 等 agent 工作约定 |
| `CODING_STANDARDS.md` | 编码规范与 PR checklist |
| `tests/e2e/README.md` | 浏览器测试基线：helper 清单、数据来源约定、失败排查 |

改页面只读 `build/` 下的外壳、样式、入口与 `build/modules/` 里的模块源文件，**不要读生成产物 `dist/`**。术语按 `GLOSSARY.md` 用词；新增 CSS 只引用角色层令牌（`--primary` / `--surface` / `--outline`），不碰旧变量。

## 致谢

- **[Kaishi 1.5k](https://github.com/donkuri/Kaishi)**：原始牌组，由 donkuri 及社区成员共同制作，包括词条筛选、例句与译文、音频、音高重音、振假名和卡片设计。本页面的词条、例句和录音均源自该牌组；英文模式使用该牌组 v2.4.3 的英文释义、注释和例句译文。
- **[maimemo/kaishi-zh-cn](https://github.com/maimemo/kaishi-zh-cn)**：Kaishi 1.5k 的中文汉化版，本页面使用的牌组是在该汉化版基础上改造的「读音测试」版本（卡片字段与笔记类型保持不变）。感谢汉化团队对释义、例句和校对的付出。
- **JPDB「大辞林 1000」测试**（Marv 制作）：本项目出题方式和筛选条件的参考。
- **[kanabr](https://github.com/L-M-Sherlock/kanabr)**：参考项目，用于设计模仿练习的思路。
- 字体：优先使用各平台系统字体（中文：PingFang SC / Microsoft YaHei / Noto Sans CJK SC 等；日语：Hiragino Mincho / Yu Mincho / Noto Serif CJK JP 等），无需联网加载。

## 许可证

本仓库尚未指定许可证。页面中的词条、例句和录音等内容源自 Kaishi 1.5k 及其汉化版，二次分发前请先查阅上游项目的许可证和使用条款。录音中标注为 NHK 2016 的部分，请同样注意其版权归属。
