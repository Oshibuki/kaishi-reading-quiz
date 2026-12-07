"""读取 Anki .apkg。

兼容两种格式：
- 旧版：collection.anki2（或 collection.anki21），普通 SQLite，字段名在 col.models 的 JSON 里；
- 新版：collection.anki21b，zstd 压缩的 SQLite，字段名在 fields 表里。
字段一律按名称取值，不依赖固定下标。
"""
import json
import shutil
import sqlite3
import subprocess
import tempfile
import zipfile
from pathlib import Path

ZSTD_MAGIC = b'\x28\xb5\x2f\xfd'
COLLECTION_NAMES = ('collection.anki21b', 'collection.anki21', 'collection.anki2')


class ApkgError(RuntimeError):
    """卡包无法读取时抛出，调用方负责给出可读的错误信息。"""


def _is_zstd(path):
    with open(path, 'rb') as f:
        return f.read(4) == ZSTD_MAGIC


def _decompress(src, dst):
    if not shutil.which('zstd'):
        raise ApkgError('读取新版卡包需要 zstd 命令，请先安装 zstd')
    try:
        subprocess.run(['zstd', '-q', '-d', '-f', str(src), '-o', str(dst)],
                       check=True, capture_output=True, timeout=300)
    except subprocess.CalledProcessError as e:
        raise ApkgError(f'zstd 解压失败：{src.name}：{e.stderr.decode(errors="replace")}')


def find_collection(root):
    """在解包目录里定位 collection 数据库；新版 anki21b 会就地解压成 SQLite。

    新版包里的 collection.anki2 只是升级提示占位，所以优先使用 anki21b。
    """
    for name in COLLECTION_NAMES:
        path = root / name
        if path.exists():
            if _is_zstd(path):
                db = root / 'collection.sqlite'
                _decompress(path, db)
                return db
            return path
    raise ApkgError('卡包里没有 collection.anki2 / collection.anki21 / collection.anki21b')


def _field_names(con):
    """返回 {mid: {字段名: 下标}}，同时兼容 fields 表与 col.models JSON。"""
    tables = {row[0] for row in con.execute(
        "select name from sqlite_master where type='table'")}
    if 'fields' in tables:
        names = {}
        for ntid, ord_, name in con.execute('select ntid, ord, name from fields'):
            names.setdefault(ntid, {})[name] = int(ord_)
        return names

    row = con.execute('select models from col').fetchone()
    raw = row[0] if row else None
    if not raw:
        raise ApkgError('卡包里既没有 fields 表，也没有 col.models 字段定义')
    if isinstance(raw, bytes):
        raw = raw.decode('utf-8')
    models = json.loads(raw)
    return {int(mid): {f['name']: int(f.get('ord', i))
                       for i, f in enumerate(model.get('flds', []))}
            for mid, model in models.items()}


def read_notes_from_db(db_path):
    """按字段名读取一个 collection 数据库里的笔记。

    每条笔记是 {字段名: 字段文本}；只保留含 Word 字段的笔记类型（Kaishi 牌组），
    忽略牌组里附带的其它基础模板。解包与定位数据库由调用方负责。
    """
    con = sqlite3.connect(db_path)
    try:
        names_by_mid = _field_names(con)
        notes = []
        for _, mid, flds in con.execute('select id, mid, flds from notes'):
            names = names_by_mid.get(mid)
            if not names or 'Word' not in names:
                continue
            parts = flds.split('\x1f')
            notes.append({name: parts[ord_] if ord_ < len(parts) else ''
                          for name, ord_ in names.items()})
        return notes
    finally:
        con.close()


def read_notes(apkg_path):
    """解包并返回笔记列表，每条笔记是 {字段名: 字段文本}。"""
    apkg_path = Path(apkg_path)
    if not apkg_path.exists():
        raise ApkgError(f'找不到卡包：{apkg_path}')
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        try:
            with zipfile.ZipFile(apkg_path) as z:
                members = [n for n in z.namelist() if n.startswith('collection.')]
                if not members:
                    raise ApkgError(f'卡包里没有 collection 数据库：{apkg_path}')
                for name in members:
                    z.extract(name, root)
        except zipfile.BadZipFile:
            raise ApkgError(f'不是有效的 .apkg 文件：{apkg_path}')

        return read_notes_from_db(find_collection(root))
