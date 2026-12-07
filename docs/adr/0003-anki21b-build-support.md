# build.py 直接支持 Anki 21b 的 zstd 卡包

英文 Kaishi 2.4.3 的 `collection.anki2` 只是升级提示占位，真实数据在 zstd 压缩的 `collection.anki21b`，模型有 14 个字段。我们决定扩展 `build.py`：检测并解压 `collection.anki21b`，按字段名而不是固定下标读取，过滤欢迎卡，再映射到统一的 `sense` 结构；旧 `collection.anki2` 继续兼容。备选方案是要求用户先用 Anki 导出旧格式或外部预处理，但这会让构建步骤不可复现，因此不采用。
