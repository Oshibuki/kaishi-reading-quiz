"""页面数据与文本清理：模板占位符、JS 字面量、字段清理。"""
import html
import json
import re

DATA_RE = re.compile(r'const DECK=(.*?);\nconst AUDIO=(.*?);\n', re.S)


def clean(s):
    """只保留 <b>、</b>、<br> 三种标签，其余内容转义为纯文本，避免注入。"""
    out = []
    for part in re.split(r'(<b>|</b>|<br>)', s):
        if part in ('<b>', '</b>', '<br>'):
            out.append(part)
        else:
            text = html.unescape(re.sub(r'<[^>]*>', '', part))
            out.append(html.escape(text, quote=False))
    return ''.join(out).strip()


def js_json(obj):
    """序列化为 JS 字面量，并避免 </script> 等字符提前结束脚本标签。"""
    return (json.dumps(obj, ensure_ascii=False, separators=(',', ':'))
            .replace('<', '\\u003c')
            .replace('\u2028', '\\u2028'))


def read_page_data(page_html):
    """从已生成的页面读取 DECK 与 AUDIO。"""
    m = DATA_RE.search(page_html)
    if not m:
        raise ValueError('页面中没有找到 DECK/AUDIO 数据，无法作为中文输入')
    return json.loads(m.group(1)), json.loads(m.group(2))
