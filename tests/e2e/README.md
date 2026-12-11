# 浏览器测试基线

用 Playwright 在无头 Chromium 里加载 `build/build.py site` 生成的 `dist/` 站点，验证中文首页设置与「怎么练」说明、页脚仓库链接、开始一轮、答对/答错/跳过、结算和继续上一轮。

## 一条命令

```bash
npm ci                            # 首次，只装 @playwright/test（devDependency）
npx playwright install chromium   # 首次，下载/复用浏览器
npm run check                     # 构建脚本测试 + npm test，CI 跑的就是这条
```

本机装了 ffmpeg 时，`npm run check` 会多跑几条依赖 ffmpeg 的用例，和 CI 的 runner 不一致。要复现 runner 的工具集（没有 ffmpeg）用 `npm run check:ci`。

只跑浏览器测试时用 `npm test`：它的 `pretest` 先执行 `npm run site`（`python3 build/build.py site`），所以测的永远是当前模板与数据生成的页面，不会跑在过期产物上。

`npm test` 随后自己起一个只读静态服务器（`tests/e2e/static-server.js`，根目录 `dist/`，默认 `http://127.0.0.1:4173`），跑完自动关闭。端口被占用时直接失败（`reuseExistingServer: false`，避免复用旧服务器），可用 `KAISHI_TEST_PORT` 换一个——多个 worktree 并行跑测试时每个都要给不同的端口。

### 用例数不减

每张工单都要求「用例数不减」。这条不靠人数数：`npm run check:counts` 现场重新收集两套用例，与基线文件 `tests/test-baseline.json` 的 `build` / `browser` 比较，只允许持平或增加。

```bash
npm run check:counts     # 实测 vs 基线；降低即失败，exit 1
```

两个数字的来源：

- 构建测试：`unittest.TestLoader().discover('build/tests')` 的**收集数**（不执行，约 0.1 秒）。条件跳过的用例仍被收集，所以本机装了 ffmpeg 与 CI 上数字相同。
- 浏览器测试：`playwright test --list --reporter=json` 数出来的声明用例数（不启动静态服务器、不开浏览器、不需要 `dist/`，约 0.5 秒）。被 `test.skip` / `test.fixme` 静态跳过的用例不会运行，因此按「可运行用例」计——把它改成跳过同样算减少。

正当新增用例后把基线抬高到实测值即可（守卫会在通过时打印建议值）；把基线改小来「通过」是一次显眼的 diff，由 review 判断。守卫本身是 `build/tests/test_test_counts.py` 的一条用例，所以 `npm run check` 的构建测试步骤已经跑它，CI 不用额外加步骤。

## 为什么用静态服务器

站点是 ES 模块（`dist/assets/app.js` 用 `import` 读 `deck.js`），需要 http 源；页面还把设置、统计和答题进度都存在 `localStorage`，而没有 http 源的本地文件页面的 `localStorage` 行为不可靠。所以测试通过 `http://127.0.0.1` 加载 `dist/`，源固定、可预置。

## 数据来源固定，不依赖真实用户

- 每个用例都在新的浏览器上下文里运行，等于全新用户。
- 需要初始状态时，用 `openApp(page, { storage: {...} })` 预置 `localStorage`（会自动 `JSON.stringify`），例如：

  ```ts
  await openApp(page, { storage: { 'kaishi-set': settings({ count: 3 }) } });
  ```

  铺底只发生在首次导航，刷新页面后保留页面自己写下的进度。
- 需要「正确答案」时，从 `dist/assets/deck.js` 导入 `DECK`（与页面共用同一个模块实例）——这是数据夹具，不是被测行为。

## 目录

```
playwright.config.ts        测试配置（无头、超时、静态服务器根目录 dist/）
tests/e2e/static-server.js  只读静态服务器
tests/e2e/helpers/app.ts    打开页面、localStorage、首页设置、语言/内容语言开关与练习集选择器
tests/e2e/helpers/request-tracking.ts  请求清单与网络静置（first-screen / deck-slices 共用）
tests/e2e/helpers/nav.ts    导航：三个视图、当前项、切换与滚动、两层结构、外观菜单与分段选项
tests/e2e/helpers/quiz.ts   答题流程、进度/判定/结算读取、词表夹具
tests/e2e/helpers/stats.ts  统计页：点导航项进入、按名字读数、词条列表与掌握度、搜索与翻页、清空统计
tests/e2e/helpers/challenge.ts  自由挑战：入口与结束条件、进度/剩余时间、结算统计、手动结束
tests/e2e/helpers/review.ts     错词复习：统计视图入口卡、待复习数量徽标、`kaishi-fsrs` 调度卡、
                                复习答题链路（进度、下次再见天数、返回统计）、`#live` 播报文案
tests/e2e/helpers/review-list.ts  待复习清单：四组状态、组计数与词条、ruby 假名、折叠、到期标记、清单里的播放按钮
tests/e2e/helpers/layout.ts     横向溢出检查（layout、challenge 与 nav 共用）
tests/e2e/helpers/four-theme.ts 四主题验收共用口径：组合矩阵、契约 §3.2 修正后色值、WCAG 对比工具
tests/e2e/*.spec.ts         用例：smoke / dist / first-screen / deck-slices / home / footer / nav / quiz / answers /
                            round / language / language-default / layout / stats / challenge /
                            review / visual-style / theme-tokens / nav-controls /
                            answer-four-theme / verdict-done-four-theme /
                            stats-challenge-four-theme / review-four-theme /
                            speech / verdict-feedback / nadeshiko /
                            verdict（判定页改版：题头 ruby、朱印独占判定结论、差异对比两行标错、
                                   例句独立区、关系词卡片、Nadeshiko 入口、底部吸附主操作）/
                            verdict-refine（#106 复审：朱印独占、文字标签与誤答标签删除、
                                            差异对比为主信息、ruby 保持 AA 对比）/
                            multi-deck-storage（按练习集隔离的存储与一次性迁移）/
                            multi-deck-switch（练习集选择器与 11 个 eggrolls 集端到端可练，n5 出题与数据一致）/
                            setup（练习设置页改版：标题、胶囊分段控件、续玩卡、底部操作栏、空态）/
                            setup-four-theme（设置页四组合色值与对比度）/
                            multi-deck-relations（关系词判定页关系词卡片：展示、只展示、中英与四主题）/
                            content-language（内容语言能力声明与降级）/
```

`dist.spec.ts` 守住「测的是 `dist/` 产物」这条前提：页面外链样式与模块脚本、文档里没有内联 base64 录音、
静态服务器只暴露 `dist/`（`/build/app.js` 应是 404）、`deck.js` 导出 `DECK`/`ALIASES`、页面外壳不缓存而录音可短暂缓存；
以及调度器随站点本地提供——断网（只放行 `127.0.0.1`）加载页面时 `assets/vendor/fsrs.esm.js` 由页面脚本自己 import 到，
能建出第一张调度卡，且全程没有外部请求。

`first-screen.spec.ts` 与 `deck-slices.spec.ts` 守住首屏数据分层（ADR-0012）：首屏只请求 `assets/deck-index.js`，
不请求全量词表、任何分片与调度器；开始一轮后只请求 1–3 个分片（预取当前题之后两三题的片）。
分片协议：词表按位置切成 6 片（`slice-00..05.js`，每片 250 词，只存中文义项与英文义项），
显式加载表 `assets/deck-slices/loader.js` 里写死每片的动态 import；索引、分片与全量词表同版本号
（deck.json 内容 sha256 前 8 位），版本不一致即视为不可用。回退路径由 `page.route` 阻断模拟：
阻断全部分片时回退全量词表完成一轮；只阻断全量词表时走分片完成一轮；两者都失败保留页面并给可重试提示。
`openApp` 等待 HTML 根元素上的启动完成标记 `data-booted="1"`（入口脚本先清空、`boot()` 首帧渲染后置位），
而不是只看「内容区非空」，避免恢复判定/结算页时停在中间态。
需要「正确答案」时分片用例从轻量索引读读音（全量词表被阻断时不能再拿它当夹具），回退用例仍从 `dist/assets/deck.js` 读。

`language*.spec.ts` 验证中英文切换：「外观与语言」菜单的界面语言组里直接选中英各一枚（不再点按循环）、
选中态用 `aria-checked` 表达、菜单按钮名与组名选项文案都跟随界面语言；以及英文模式下
各页与页脚文案、词头与读音保持日语、状态不丢、选择记忆、缺少英文内容时的占位符，与首次访问按浏览器语言
选择（用 `test.use({ locale })` 覆盖默认的 `zh-CN`）。
`layout.spec.ts` 在 320 / 768 / 1440 三个宽度下检查英文长文本与页脚不横向溢出。
`footer.spec.ts` 验证页脚：仓库链接在三个视图都可见、指向仓库根目录、在新标签页打开并带
`rel="noopener noreferrer"`，链接文案与无障碍名称跟随界面语言；以及「相关资源」空槽位
（`nav[aria-label="相关资源"]`，当前不含链接、名称随语言变）、窄容器下页脚居中纵向排列且链接 ≥44px、
宽屏两端对齐。
`home.spec.ts` 验证中文首页设置与「怎么练」引导卡，包括引导卡只出现在设置子页、
不进入答题/判定/结算与自由挑战。
`nav.spec.ts` 验证顶部导航：三个导航项的文案与 `aria-current`、点「统计」直达统计视图、
「自由挑战」独占条件表单、答题中点「练习」回到同一题、来回切视图不丢本轮进度、
点当前项是 no-op、切视图后内容区回顶部、切语言后导航文案更新而视图与输入都不丢、
从正在朗读的判定页切到统计会停掉朗读、挑战在后台到点时不掐断当前视图的朗读、
挑战计时切走后继续走到点切回即见结算；桌面两层（第一层品牌+累计+外观按钮、第二层三个标签+练习集
选择器）与窄容器底部标签栏（固定视口底、64px 高、选中项顶部 3px 主色线、`body` 让出高度）；
答完一题进入答案页后宽屏头部仍是两层且标签同行（不因累计统计变长而折行）、
窄容器下标签整项折行，以及刷新恢复视图与旧会话（没有 `view` 字段）的迁移。
`stats.spec.ts` 验证统计页（#93 改版口径，DESIGN §4.6）：统计对练习而言只有导航项一个入口（首页与练习结算页都没有「查看统计」，
统计视图也没有「返回」按钮；#94 起自由挑战结算页恢复提供「查看统计」操作，用例断言它在 `#ch-done [data-act="ch-stats"]`）、
区块自上而下的顺序（复习卡 → 累计/本轮 → 清单 → 掌握度 → 清空）、累计/本轮数字、旧结构（`w[词]` 为数字）自动迁移、
异形词归并到规范词头、中英文标签切换、词条列表的 Top 50 与搜索翻页（超过一页注明「默认显示前 50 个词条」）、刷新后仍在；
以及词条掌握度（词条列带假名 ruby、答对/答错累计、最近结果是文字徽章不只靠颜色、连续答对，跳过不写）、
窄容器（<720px）下词条表变卡片列表且页面不横向溢出、清空统计是危险按钮（`.btn.btn-danger`）且二次确认展开警告与确认/取消、
清空不影响会话与设置、1476 条数据默认只渲染一页。
`challenge.spec.ts` 验证自由挑战：独立视图的条件表单与「至少一项结束条件」的限制（未勾选的输入框禁用且变灰、
一项未勾时开始按钮禁用、底部固定栏条件摘要）、词条范围与练习设置共用（改一边写回同一份设置）、复用筛选与出题顺序、
进行中的顶部统计/倒计时/剩余进度条/「结束条件…·剩余…」行、「结束挑战」危险描边与「提交」的区分、
题数/正确率/时间三类结束条件（到时无交互也会结算）、随时手动结束、结果页六数字+计入说明+三操作（再来一次/返回设置/查看统计）、结果计入累计统计与掌握度、
统计页「本轮」显示本次挑战、挑战期间切走与到点都不动轮次进度只更新当前视图、切走再切回的当前题/已答数/剩余时间
与练习互不覆盖（判定页也不串题）、停在统计视图到点不被打断而切回即见结算、刷新后回到可用的条件表单、
切换语言保持计时/当前题/已输入内容，以及 320 / 768 / 1440 下的布局与计时刷新不打断输入。
`review.spec.ts` 验证错词复习入口与待复习数量：统计视图最上方的入口卡（标题、数量徽标、按钮、空态引导）、
入口卡是强调卡片（`.card-emph` 2px 主色边框）并同时给出待复习与需重学两个数量、
练习与自由挑战里首次答错按规范词头建卡、新卡 due 为当前时间因此立即计入数量、同一轮重做再答错不涨到 2、
跳过与「不再出现」不入清单、刷新后数量与调度卡不变、异形词与 ISO 日期旧数据的归并、中英文文案；
以及复习答题链路：入口只出当前到期的词条、进度标成「复习 N/M」、不给跳过与「不再出现」、
答对按 Good 推后 due（判定页给出「下次再见约 N 天」）并让数量减一、答错按 Again 更新且该词仍待复习、
复习作答照常写累计统计与词条掌握度（`ST.n`/`ST.ok`、`last`/`streak`）、结算页给出本次答对/答错数、
结算页的答对/答错数字块与去向说明（§4.7 ReviewSummary）、
复习中切走再切回不串题、整条链路（答错入队→复习答对→due 推后→数量减一→刷新保持）与断网下可完成。
`review.spec.ts` 的「复习刷新续做」一组守会话里的复习进度（`kaishi-session` 的 `rev` / `revPhase`）：
复习中途刷新后回到当前复习题与已答进度（判定页、答题页、结算页各一条），复习进度里只存词头与计数、
调度卡仍只在 `kaishi-fsrs` 里；切到练习或自由挑战再刷新只恢复那个视图、不带出复习进度；
词头全失效时留在统计视图，判定页记着的词失效时退回该题的答题页；复习结束后再刷新停在统计视图，徽标按调度卡重算。
`visual-style.spec.ts` 验证视觉风格开关：无偏好时默认二次元、`kaishi-art` 写入与刷新恢复、
预置纸墨值首屏生效、中英文文案与无障碍名称同步，以及切风格不丢当前视图、题目、进度与已输入内容。
`theme-tokens.spec.ts` 验证四组合角色色值落到真实元素、主题三态持久化与跟随系统，
以及次按钮描边对底色 ≥3.2:1（ADR-0006）、主按钮文字过 AA。
`nav-controls.spec.ts` 验证「外观与语言」菜单：按钮开合与可读名称（带当前主题态）、三组单选分段控件的
选中态与直接选择（主题三态 / 视觉风格两态 / 界面语言两态都一步到位，保留 `data-art-toggle` /
`data-theme-toggle` / `data-lang-toggle` 委托入口）、44px 触控目标、键盘选中与 Esc 收起、点外部收起、
选择刷新后保持、四组合形状阶圆角、窄屏隐藏累计统计、菜单与选项不溢出。
`answer-four-theme.spec.ts`、`verdict-done-four-theme.spec.ts`、`stats-challenge-four-theme.spec.ts`、
`review-four-theme.spec.ts` 分别覆盖答题、判定/结算、统计/自由挑战、复习流程在四组合与
320 / 390 / 720 / 1440 宽度下的色值、对比度、布局与触控目标。
`verdict.spec.ts` 验证判定页改版（spec #87 Stories 11–17 / ticket #91、#106 复审）：题头 ruby
的假名字号与颜色、朱印独占右上角（字形正/誤/跳 + `role="img"` 的 `aria-label` + 答对实心/
答错描边）、答错时 `.diff-compare` 并排两行「你的答案 / 正确读音」且两侧都用 `<mark>` 标出差异、
答对与跳过不摆空的对比列、例句独立区默认 3 条与「展开另外 N 条」折叠、关联词/反义词卡片与空态、
Nadeshiko 描边按钮与深链、底部吸附的「下一题 · Enter」与末题「查看结果」。例句折叠阈值在真实
词表上触发不到（每词最多 2 条例句），用例用 `mutateWordData` 造一个 5 条例句的词条来验证折叠本身。
`verdict-refine.spec.ts` 验证 #106 复审补丁（spec #87）：四主题下朱印可见并独占判定结论
（文字标签 `.verdict-tag` 与「誤答」`.wrong-tag` 都已删除）、朱印的填充方式区分对错、
差异对比块是答错页的主信息（两行、两侧 `<mark>`、不再重复旧的整行读音）、ruby 约 40% 字号且
计算色在题头真实背景上过 AA 4.5:1；中文界面断言正/誤/跳与无障碍名称答对了/不对/已跳过，
英文界面断言 OK/X/– 与 Correct/Not quite/Skipped。
`speech.spec.ts` 用替身语音接口验证例句朗读按内容语言选语音、语音表晚到时等待就绪。

## 可复用的辅助函数

后续的语言切换、统计和自由挑战测试直接用这些，不必重写选择器：

| 辅助函数 | 用途 |
| --- | --- |
| `openApp(page, { storage })` | 预置 `localStorage` 后加载 `dist/` 页面 |
| `trackRequests(page)` / `settled(page)` | 按序收集站内请求路径 / 等待网络静置（首屏与分片用例共用） |
| `STORAGE` | 全部 localStorage 键（设置、统计、会话、语言、挑战条件）；测试里不裸写键名 |
| `readStored<T>(page, key)` | 读取 `STORAGE` 里的任意一项 |
| `settings({...})` | 基线测试设置（10 题、关闭自动朗读） |
| `setting(page, name, value?)` | 首页选项控件 |
| `availableCount(page)` / `tally(page)` | 可用词数 / 顶部累计统计行 |
| `githubLink(page)` | 页脚的 GitHub 仓库链接 |
| `expectHome` / `expectQuiz` / `expectDone` | 三个界面状态的断言 |
| `startRound` / `resumeRound` / `goHome` / `reloadApp` | 导航 |
| `submitAnswer(text)` / `answerCorrectly()` / `dropCurrent()` / `nextCard()` | 答题动作 |
| `verdict(page)` | 判定结果（朱印的无障碍名称与字形、你的答案、读音列表） |
| `verdictHeadword(page)` | 判定页题头的词头文字（去掉 ruby 的假名与退化括号） |
| `progress(page)` / `missedWords(page)` | 本轮进度 / 结算页错词 |
| `deckWords(page, n)` / `acceptedReadings(page, word)` | 词表夹具 |
| `deckEntry(page, word)` | 词条完整数据（含英文义项 `e`），用于断言英文文案来源 |
| `setLanguage(page, 'en')` / `segOption(page, 'lang', 'en')` | 切到目标界面语言并等待 `<html lang>` 同步（已是目标语言则不操作）/ 外观菜单里界面语言组的单个选项 |
| `appearanceButton(page)` / `appearanceMenu(page)` / `openAppearanceMenu(page)` | 「外观与语言」按钮 / 展开后的菜单 / 打开菜单（已展开时不重复点） |
| `artButton(page)` / `toggleArt(page)` / `expectArt(page, art)` | 视觉风格组的选项 / 经菜单切到另一种皮肤 / 断言皮肤属性与该组选中态一致 |
| `readArt(page)` / `expectArt(page, art)` | 读当前皮肤（`anime` / `paper`）/ 断言皮肤与 `aria-pressed` 一致 |
| `readToken(page, '--token')` | 读取 documentElement 上 CSS 令牌的计算值（trim 前后空格、缺失抛错） |
| `uiStrings(page)` / `cjkStrings(texts)` | 收集界面文案（跳过日语内容与语言开关）/ 找出其中的中日文字符 |
| `navItem(page, view)` / `navBar(page)` | 某个导航项 / 导航条本身 |
| `gotoView(page, view)` / `currentView(page)` / `expectCurrentView(page, view)` | 切视图 / 读当前项 / 断言 `aria-current` 落在哪一项 |
| `navLabels(page)` / `expectNavLabels(page, lang)` | 三个导航项的文案 / 断言它们是某语言的文案 |
| `boxOf(locator)` / `sameRow(a, b)` | 元素包围盒 / 两个盒子是否在同一行 |
| `navItemFitsText(page, view)` | 导航项文字是否完整显示（没被截断） |
| `scrollTo(page, y)` / `scrollY(page)` | 滚动页面 / 读滚动位置 |
| `openStats(page)` | 点导航项「统计」进入统计视图（页内没有别的入口） |
| `statsNumbers(page)` | 统计页上的累计与本轮数字（按 `data-stat` 名字读取） |
| `listWords(page)` / `searchWords(page, text)` / `pagerButton` / `pagerStatus` | 词条列表、搜索与翻页 |
| `masteryRows(page)` / `listHeaders(page)` | 掌握度表格的每行数据（按 `data-mastery` 名字读取）与表头 |
| `storedMastery(page, word)` | 某个词条在 `kaishi-stats` 里的掌握度记录 |
| `askClearStats(page)` / `clearCancelButton` / `clearStats(page)` | 清空统计：只弹确认 / 取消 / 确认清空 |
| `challenge({...})` | 自由挑战的结束条件（预置到 `STORAGE.challenge`） |
| `challengeEntry(page)` / `challengeForm(page, name)` / `expectChallengeForm(page)` | 开始按钮 / 结束条件控件 / 切到「自由挑战」并看到条件表单 |
| `startChallenge(page)` / `expectChallengeQuiz(page)` / `expectChallengeDone(page)` | 开始挑战 / 挑战答题中 / 挑战结算页 |
| `challengeProgress(page)` / `remainingTime(page)` / `secondsOf(text)` | 已答与答对数 / 剩余时间 / mm:ss 转秒 |
| `challengeNumbers(page)` / `challengeReason(page)` | 结算页的本次统计（`data-chal` 读数）/ 结束原因 |
| `challengeAnswerCorrectly(page)` / `challengeAnswerWrong(page)` / `challengeSubmit(page, text)` | 挑战里答对 / 答错 / 提交任意输入 |
| `endChallenge(page)` | 在答题或答案视图里手动结束挑战 |
| `chartBars(page)` | 统计页条形图的各根条（名字、标签、条宽、百分比） |
| `overflowAt(page)` / `documentOverflow(page)` / `WIDTHS` | 横向溢出元素列表 / 文档级横向溢出像素 / 布局用例统一覆盖的视口宽度 |
| `WRONG_READING` | 一定不会与任何读音相同的错误输入，答错用例共用 |
| `reviewEntry(page)` / `dueBadge(page)` / `reviewStartButton(page)` | 统计视图的错词复习入口卡 / 待复习数量徽标 / 「开始复习」按钮 |
| `startReview(page)` / `reviewProgress(page)` / `reviewNextDays(page)` | 进入复习答题页 / 读「复习 N/M」进度 / 读「下次再见约 N 天」 |
| `reviewBackButton(page)` / `reviewBack(page)` / `reviewDoneNumbers(page)` | 「返回统计」按钮 / 结束复习回统计 / 复习结算的答对、答错数 |
| `dueCount(page)` | 徽标上的待复习数量（读成数字） |
| `storedFsrs(page)` / `storedCards(page)` / `dueMs(card)` | `kaishi-fsrs` 的调度状态 / 其中的卡 / 卡的到期毫秒 |
| `EMPTY_FSRS` / `FSRS_STATE` / `fsrsWith` / `fsrsCard` / `laterCard` | 空卡表 / 状态名（New、Learning、Review、Relearning）/ 卡表 / 到期卡 / 未到期卡（预置用） |
| `liveAnnouncement(page)` | 读屏播报区 `#live` 的当前文案（待复习数量变化、复习开始与结束） |
| `reviewList(page)` / `reviewGroup(page, group)` / `reviewGroupSummary(page, group)` | 待复习清单卡 / 某一组（`<details>`）/ 该组的标题行 |
| `reviewGroupOrder(page)` / `reviewGroupCount(page, group)` / `reviewGroupWords(page, group)` | 四组按渲染顺序的组名 / 组计数 / 组内词头 |
| `CASES` / `COLORS` / `contrast` / `lum` | 四组合矩阵（显式偏好与系统偏好相反）、契约 §3.2 修正后色值、WCAG 对比工具；五个四主题 spec 共用 |
| `reviewDueLabel(page, word)` / `reviewPlayButton(page, word)` / `scheduleCard(state, due)` | 词条的到期标记 / 词条的播放按钮 / 预置一张指定状态与到期的卡 |

新增用例时优先复用上表；只有出现新的界面契约（例如语言切换按钮、统计卡片）才在 helper 里加函数。

## 失败时

- 断言信息是中文，并带上实际收到的值。
- 失败用例的截图、trace 和最后页面快照在 `test-results/`（已 gitignore）。
- 单条用例默认 60s 超时，避免卡死。
