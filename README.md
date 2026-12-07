# Kaishi 读音练习

一个练习日语单词读音的单页网页。词条与录音来自 [Kaishi 1.5k 中文版](https://github.com/maimemo/kaishi-zh-cn) 牌组，出题方式模仿 Discord 上 TheMoyWay 频道 JPDB「大辞林 1000」测试：给出汉字，打出读音，任一读音答对即通过。

## 功能

- **多读音词**：同一个汉字的多个读音都算正确。答完后会列出该词的全部读音、各自的释义、词性、注释和例句，例如「下」同时接受「した」和「もと」。
- **自动朗读**：答完自动依次播放每个读音的 NHK 录音，再用浏览器语音朗读例句（可在设置里关闭）。
- **模拟 JPDB 测试的筛选条件**：只含汉字的词、读音不超过 3 个、词长不超过 4 个字。
- **出题方式**：优先练习未答对过的词（其次按使用频率），或随机出题；每轮 10 / 20 / 50 题或全部。
- **进度保存**：刷新页面或关闭后重新打开，都会回到原来的题目。未完成的一轮可以暂停，之后点「继续上一轮」接着做。
- **键盘操作**：回车提交或进入下一题；输入 `s` 跳过（会显示答案）；输入 `d` 本轮不再出现该词。
- **错题重做**：答错的词会在之后几题中再次出现，直到答对或达到重做次数上限。

## 使用

### 在线使用（GitHub Pages）

在仓库的 Settings → Pages 中，将分支设为 `main`，目录选 `/ (root)`，保存后访问生成的网址即可。

### 本地使用

直接用浏览器打开 `index.html`。页面使用系统字体，无需联网加载。

## 重新生成页面

`index.html` 已经内嵌了词条数据和录音。仓库里没有中文卡包，现有中文数据来自已生成的页面，可以在此基础上附加英文义项：

```bash
python3 build/build.py --zh-html index.html \
  --en-apkg "/path/to/Kaishi.1.5k.v2.4.3.apkg" -o index.html
```

也可以用中文卡包重新生成（旧用法）：

```bash
python3 build/build.py "Kaishi 1.5k zh-CN.apkg" -o index.html
```

依赖：

- Python 3.8 及以上（只使用标准库）
- 命令行可用的 [ffmpeg](https://ffmpeg.org/)，用于把录音压缩为 24kbps 单声道 mp3
- 命令行可用的 `zstd`，用于读取新版（`collection.anki21b`）卡包

脚本同时支持新旧两种卡包，无需手动解压：旧版的 `collection.anki2`（字段名在 `col.models` 里）和新版的 `collection.anki21b`（zstd 压缩的 SQLite，字段名在 `fields` 表里）。字段一律按名称映射，不依赖固定下标；欢迎卡与空读音卡会被过滤。英文数据以 `ew`（英文词形）和 `e`（英文义项）附加到现有中文字段之后，中文字段 `w`／`a`／`f`／`r` 保持不变。`連れて来る` 等已知异形词归并到规范词头，显示时保留各自原文。生成的文件约 7.0MB，全部内容都在一个 HTML 文件里。

构建测试：

```bash
python3 -m unittest discover -s build/tests -v
```

## 实现说明

- 单个 HTML 文件，使用原生 JavaScript，没有框架和构建依赖。模板在 `build/template.html`，数据通过 `build/build.py` 注入。
- 进度和统计保存在浏览器的 `localStorage` 中，只对当前浏览器和当前网址有效。清除网站数据、换设备或使用无痕模式时，进度会丢失。
- 多读音判定规则：
  - 牌组中同一汉字的多条笔记合并为一题；
  - 读音字段中用「・」「／」「、」分隔的多个读音（如「なに・なん」）分别都算正确；
  - 输入的片假名会自动转换为平假名再比较。
- 例句朗读依赖系统是否安装了日语语音。部分设备（尤其是 iOS 的某些浏览器）可能会拦截自动播放，此时点击 ▶ 即可手动播放。
- 牌组中有 5 个词的录音文件缺失、1 个词没有录音，这些会改用语音朗读。

## 目录结构

```
index.html            页面（已生成，可直接使用）
build/build.py        构建入口：读取中英文数据并生成 index.html
build/apkg.py         读取新旧格式 .apkg，按字段名映射
build/merge.py        中英文义项合并与异形词归一
build/text.py         模板占位符替换与字段清理
build/template.html   页面模板（不含数据）
build/tests/          构建脚本的行为测试
README.md
```

## 致谢

- **[Kaishi 1.5k](https://github.com/donkuri/Kaishi)**：原始牌组，由 donkuri 及社区成员共同制作，包括词条筛选、例句与译文、音频、音高重音、振假名和卡片设计。本页面的词条、例句和录音均源自该牌组。
- **[maimemo/kaishi-zh-cn](https://github.com/maimemo/kaishi-zh-cn)**：Kaishi 1.5k 的中文汉化版，本页面使用的牌组是在该汉化版基础上改造的「读音测试」版本（卡片字段与笔记类型保持不变）。感谢汉化团队对释义、例句和校对的付出。
- **JPDB「大辞林 1000」测试**（Marv 制作）：本项目出题方式和筛选条件的参考。
- **[kanabr](https://github.com/L-M-Sherlock/kanabr)**：参考项目，用于设计模仿练习的思路。
- 字体：优先使用各平台系统字体（中文：PingFang SC / Microsoft YaHei / Noto Sans CJK SC 等；日语：Hiragino Mincho / Yu Mincho / Noto Serif CJK JP 等），无需联网加载。

## 许可证

本仓库尚未指定许可证。页面中的词条、例句和录音等内容源自 Kaishi 1.5k 及其汉化版，二次分发前请先查阅上游项目的许可证和使用条款。录音中标注为 NHK 2016 的部分，请同样注意其版权归属。
