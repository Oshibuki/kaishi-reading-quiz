"""练习集清单（card-pack manifest）的读取、字段影射与结构化义项构建。

一份清单声明卡包来源、字段影射、子卡组筛选规则与能力声明；构建期按影射读取
原生字段，未影射字段保留到 `extra`，义项以结构化对象产出。默认 Kaishi 路径
不经过本模块，仍走 build.py 的旧 8 元组逻辑，因此输出逐字节不变。
"""
import collections
import json
import re
import sqlite3
import tempfile
import zipfile
from pathlib import Path

from apkg import ApkgError, find_collection, _field_names
from text import clean

REQUIRED_KEYS = ('id', 'source', 'fields', 'subdeck', 'capabilities')
REQUIRED_MAPPINGS = ('headword', 'reading', 'meaning')

# 已影射的逻辑字段；其余原生字段进 extra。
MAPPED_LOGICAL = (
    'headword', 'reading', 'meaning', 'meaningTC', 'pos', 'notes', 'example',
    'exampleTranslation', 'exampleTranslationTC', 'audioKey', 'frequency',
)

# 内容语言能力声明的合法取值：简体中文 / 繁体中文 / 英文。
CONTENT_LANGUAGES = ('zh-CN', 'zh-TW', 'en')

RELATION_KINDS = {'関': 'synonym', '対': 'antonym'}

# Anki 录音标记：义项录音键来自 [sound:文件名]
SOUND_RE = re.compile(r'\[sound:(.+?)\]')

# 关系词假名的括号记法：每一段「漢字[かんじ]」，一个槽位里可以有多段
# （一[ひと]つ・ 二[ふた]つ / 月曜日[げつようび]・…）。整串单括号是老规则的特例。
_RELATION_BRACKET_RE = re.compile(r'([\u3400-\u9fff\uf900-\ufaff]+)\[([^\[\]]+)\]')
# 括号记法旁边允许出现的非假名标记：强调标签与分隔符，拼 ruby 时按纯文本处理
_RELATION_MARKUP_RE = re.compile(r'</?b>|</?br>')

# 练习集 ID 兼作 data/decks/ 与 dist 里的目录名：只允许路径安全字符；
# 默认练习集的 ID 是保留名，命名空间练习集不得占用。
DEFAULT_SET_ID = 'kaishi-1.5k'
SET_ID_RE = re.compile(r'[A-Za-z0-9][A-Za-z0-9._-]*')


class ManifestError(ValueError):
    """清单声明不合法时抛出，CLI 层转成可读错误。"""


def load_manifest(path):
    """读取并校验清单；缺必需键时给可读错误，不静默写数据。"""
    path = Path(path)
    try:
        data = json.loads(path.read_text(encoding='utf-8'))
    except FileNotFoundError:
        raise ManifestError(f'找不到清单：{path}')
    except (ValueError, UnicodeDecodeError) as e:
        raise ManifestError(f'清单不是合法 JSON：{path}：{e}')

    if not isinstance(data, dict):
        raise ManifestError(f'清单应是 JSON 对象：{path}')
    missing = [key for key in REQUIRED_KEYS if key not in data]
    if missing:
        raise ManifestError(f'清单缺少必需键：{", ".join(missing)}：{path}')
    fields = data['fields']
    if not isinstance(fields, dict):
        raise ManifestError(f'清单的 fields 应是对象：{path}')
    missing_map = [key for key in REQUIRED_MAPPINGS if key not in fields]
    if missing_map:
        raise ManifestError(f'清单字段影射缺少必需项：{", ".join(missing_map)}：{path}')
    rule = data['subdeck'].get('rule') if isinstance(data['subdeck'], dict) else None
    if rule not in ('first_tag_segment', 'card_deck', 'all'):
        raise ManifestError(f'清单的子卡组规则不受支持：{rule}：{path}')
    # 内容语言能力声明：声明的语种必须是简/繁/英之一，且繁体声明要有繁体影射，
    # 否则构建期就失败，不让「声明支持繁体却没数据」漂移到运行时显示空白。
    capabilities = data['capabilities']
    if not isinstance(capabilities, dict):
        raise ManifestError(f'清单的 capabilities 应是对象：{path}')
    langs = capabilities.get('contentLanguages')
    if not isinstance(langs, list) or not langs or not all(isinstance(x, str) for x in langs):
        raise ManifestError(f'清单的 contentLanguages 应是非空字符串数组：{path}')
    unknown = [x for x in langs if x not in CONTENT_LANGUAGES]
    if unknown:
        raise ManifestError(f'清单的内容语言不受支持：{", ".join(unknown)}（可选 {", ".join(CONTENT_LANGUAGES)}）：{path}')
    if 'zh-TW' in langs and not (fields.get('meaningTC') or []):
        raise ManifestError(f'清单声明支持繁体中文但 fields 缺少 meaningTC 影射：{path}')
    shape = data.get('output', {}).get('senseShape', 'structured')
    if shape not in ('structured', 'tuple'):
        raise ManifestError(f'清单的义项形状不受支持：{shape}：{path}')
    data['output'] = dict(data.get('output') or {}, senseShape=shape)
    # 清单所在目录作为相对 apkg 路径的基准
    data['_dir'] = path.parent.resolve()
    return data


def validate_set_id(set_id):
    """练习集 ID 的合法性校验；不合法时返回可读错误，合法返回 None。"""
    if not SET_ID_RE.fullmatch(set_id or ''):
        return (f'练习集 ID 不合法：{set_id!r}'
                '（只允许字母、数字、点、下划线、连字符，且以字母或数字开头）')
    if set_id == DEFAULT_SET_ID:
        return f'练习集 ID {set_id} 是默认练习集的保留 ID，命名空间练习集不得占用'
    return None


def _pick(fields, mapping, key, default=''):
    """按清单声明的顺序取第一个非空原生字段值。"""
    for name in mapping.get(key, []) or []:
        value = fields.get(name, '')
        if value:
            return value
    return default


def subdeck_of(note, rule, tag_prefix=''):
    """按声明式规则取子卡组名；不在本子卡组的笔记返回 None。"""
    if rule == 'all':
        return ''
    if rule == 'first_tag_segment':
        tags = (note.get('tags') or '').split()
        if not tags:
            return None
        first = tags[0]
        if tag_prefix and not first.startswith(tag_prefix):
            return None
        remainder = first[len(tag_prefix):] if tag_prefix else first
        parts = remainder.split('::')
        # 9/11 的 eggrolls tag 去掉根前缀后是两段（N3::N3低频），取末段；
        # N5/N4 只有一段（1-N5），取整段。
        return parts[-1] if len(parts) >= 2 else parts[0]
    if rule == 'card_deck':
        return note.get('deckName') or None
    return None


def _relation_segments(value):
    """把 SentFuriganaN 的「漢字[かんじ]」记法解析成逐段读音，供 ruby 直接用。

    源字段有四种形态，全都得吃下，否则注音会错位：
    1. 整串单括号：豪州[ごうしゅう]            → [(豪州, ごうしゅう)]
    2. 夹心括号：  悪[わる]い                   → [(悪, わる)] + 尾部「い」
    3. 多段带送假名：一[ひと]つ・ 二[ふた]つ    → [(一,ひと),(二,ふた)] + 各种「つ」「・」
    4. 多段整词：  月曜日[げつようび]・…・日曜日[にちようび] → 每项一段

    返回 `{'segments': [{'base', 'reading'}], 'rest': [词形片段]}` 太笨重；这里直接
    返回「按出现顺序排列的片段表」：`[{'text': 词形}, {'base': 汉字, 'reading': 假名}]`，
    构建期就能确定每段读音属于哪个词，运行时只负责拼 HTML，不再猜。

    解析不了（有括号没被任何段落吃干净）时返回 None，调用方保留原值。
    """
    text = (value or '').strip()
    if not text:
        return None
    if not _RELATION_BRACKET_RE.search(text):
        return None
    parts = []
    pos = 0
    for m in _RELATION_BRACKET_RE.finditer(text):
        gap = text[pos:m.start()]
        # 括号记法之外允许有「送假名 / ・ / 空格 / <b></b>」，把它们当纯文本片段
        gap = _RELATION_MARKUP_RE.sub('', gap)
        if gap:
            parts.append({'text': gap})
        parts.append({'base': m.group(1), 'reading': m.group(2).strip()})
        pos = m.end()
    tail = _RELATION_MARKUP_RE.sub('', text[pos:])
    if tail:
        parts.append({'text': tail})
    if not any('reading' in p for p in parts):
        return None
    return parts


def _relation_reading(value, parts):
    """关系词的扁平读音：分段时取第一段的假名；解析不出分段时退回旧规则。"""
    if parts:
        for part in parts:
            if part.get('reading'):
                return part['reading']
    text = value or ''
    m = _RELATION_BRACKET_RE.fullmatch(text.strip())
    return m.group(1).strip() if m else text


def _frequency(value):
    """词频转整数：容忍 N5/N4 的「等级.序号」写法，不因为一个字段崩掉整次导入。

    eggrolls 的 N5/N4 子卡组把 Order 写成「等级.序号」（1.0168 = N5 第 168 位）：
    整数位是等级，小数部分是该级内序号。直接 int() 会崩，截断成整数又会把整集压成
    同一个值、让频次排序失效。这类按 10000 定点放大（等级 × 10000 + 序号），既保住
    全序又落在整数域里，与 N3/N2/N1 的纯整数 Order（如 6856）同处一条数轴。

    但同一个包里 N3/N2/N1 也有零星带小数点的序号（作り 2858.1、伸び伸び 22500.1），
    它们的小数是「序号的小数部分」而不是级内序号——放大 10000 倍会把这类词（2858.1
    → 28581000）甩到全表最后、彻底打乱频次顺序。所以只有整数位是等级（0–9）时才走
    放大，其余一律取整数部分。取不到数时退回 99999（排最后）。
    """
    text = str(value or '').strip()
    if not text:
        return 99999
    try:
        return int(text)
    except ValueError:
        pass
    try:
        number = float(text)
    except ValueError:
        return 99999
    # 「等级.序号」：整数位就是等级（eggrolls 的 N1–N5 落在 1–5）
    if 0 <= int(number) <= 9:
        return int(round(number * 10000))
    return int(number)


def strip_bracket_notation(text):
    """把「漢字[かんじ]」记法还原成无括号的词形：飴[あめ] → 飴、嚙[か]む → 嚙む。

    eggrolls 的 VocabKanji 有 174 条带这种注音括号（原生字段就长这样），它直接成为
    练习集的规范词头。词头会出现在题目、判定页大标题、统计与待复习清单里，留着方括号
    等于把原始记法漏给用户。读音另有 VocabFurigana 字段，不依赖这里剥下来的内容，
    所以直接去掉括号段即可，不重新拼读音。
    """
    return re.sub(r'\[[^\[\]]*\]', '', text or '')


def _relations(fields, mapping):
    """从 SentTypeN=関/対 与共享 Sent* 槽位提取关系词。"""
    relations = []
    for n in range(1, 5):
        kind = RELATION_KINDS.get(fields.get(f'SentType{n}', ''))
        headword = fields.get(f'SentKanji{n}', '')
        if not kind or not headword:
            continue
        raw_reading = fields.get(f'SentFurigana{n}', '')
        segments = _relation_segments(raw_reading)
        relation = {
            'headword': clean(headword),
            'reading': clean(_relation_reading(raw_reading, segments)),
            # 关系词释义只作胶囊里的次要文字，不渲染强调标记：<b> 由 clean 保留给
            # 义项正文，但这里用 esc 输出，留着只会把标签本身显示给用户。
            'meaning': _RELATION_MARKUP_RE.sub('', clean(fields.get(f'SentDefSC{n}', ''))),
            'kind': kind,
        }
        # 分段带上逐段读音：运行时据此把每个汉字段包成自己的 ruby，
        # 不再靠「读音只属于末项」这类猜测
        if segments:
            relation['segments'] = [
                {k: clean(v) for k, v in part.items()} for part in segments
            ]
        relations.append(relation)
    return relations


def _extra(fields, mapping):
    """未影射字段全部进 extra：原生字段不静默丢弃，关系词槽位也原样保留以便复核。

    关系词槽位同时被抽取到 `relations`，这里保留原字段不是重复语义，而是保留
    构建期可见的原始证据（例如 SentTypeN 的完整取值和例句意项）。
    """
    mapped = {name for key in MAPPED_LOGICAL for name in (mapping.get(key) or [])}
    internal = {'tags', 'deckName', '_subdeck'}
    return {name: value for name, value in fields.items()
            if name not in mapped and name not in internal}


def sense_from_note(note, mapping, structured=True):
    """按影射产出一条义项：结构化对象或兼容旧 8 元组。

    繁体字段（meaningTC / exampleTranslationTC）只在清单影射了它们时才产出：
    没有繁体声明的卡包保持原有形状，不凭空多出空键。
    """
    has_tc = bool(mapping.get('meaningTC') or mapping.get('exampleTranslationTC'))
    reading = clean(_pick(note, mapping, 'reading'))
    if not structured:
        return [reading, clean(_pick(note, mapping, 'meaning')),
                clean(_pick(note, mapping, 'pos')), clean(_pick(note, mapping, 'notes')),
                clean(_pick(note, mapping, 'example')),
                clean(_pick(note, mapping, 'exampleTranslation')),
                _pick(note, mapping, 'audioKey') or None,
                _frequency(_pick(note, mapping, 'frequency', ''))]
    sense = {
        'reading': reading,
        'meaning': clean(_pick(note, mapping, 'meaning')),
        'pos': clean(_pick(note, mapping, 'pos')),
        'notes': clean(_pick(note, mapping, 'notes')),
        'example': clean(_pick(note, mapping, 'example')),
        'exampleTranslation': clean(_pick(note, mapping, 'exampleTranslation')),
        'audioKey': _pick(note, mapping, 'audioKey') or None,
        'frequency': _frequency(_pick(note, mapping, 'frequency', '')),
        'relations': _relations(note, mapping),
        'extra': _extra(note, mapping),
    }
    if has_tc:
        sense['meaningTC'] = clean(_pick(note, mapping, 'meaningTC'))
        sense['exampleTranslationTC'] = clean(_pick(note, mapping, 'exampleTranslationTC'))
    return sense


def read_notes_with_subdeck(apkg_path, mapping, rule, tag_prefix=''):
    """解包卡包，按字段名读取笔记并附加上子卡组名；兼容 anki21b/21/2。"""
    apkg_path = Path(apkg_path)
    if not apkg_path.exists():
        raise ApkgError(f'找不到卡包：{apkg_path}')
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        with zipfile.ZipFile(apkg_path) as z:
            members = [n for n in z.namelist() if n.startswith('collection.')]
            if not members:
                raise ApkgError(f'卡包里没有 collection 数据库：{apkg_path}')
            for name in members:
                z.extract(name, root)
        con = sqlite3.connect(find_collection(root))
        try:
            names_by_mid = _field_names(con)
            has_cards = any(row[0] == 'cards' for row in con.execute(
                "select name from sqlite_master where type='table'"))
            deck_names = {}
            if has_cards and rule == 'card_deck':
                try:
                    decks = json.loads(con.execute('select decks from col').fetchone()[0])
                    deck_names = {int(did): d.get('name', '') for did, d in decks.items()}
                except (ValueError, TypeError, IndexError):
                    deck_names = {}
            note_deck = {}
            if has_cards:
                for nid, did in con.execute('select nid, did from cards'):
                    note_deck[nid] = deck_names.get(did, '')
            rows = list(con.execute('select id, mid, flds, tags from notes'))
        finally:
            con.close()

    notes = []
    for nid, mid, flds, tags in rows:
        names = names_by_mid.get(mid)
        if not names:
            continue
        parts = flds.split('\x1f')
        fields = {name: parts[ord_] if ord_ < len(parts) else ''
                  for name, ord_ in names.items()}
        fields['tags'] = tags or ''
        fields['deckName'] = note_deck.get(nid, '')
        subdeck = subdeck_of(fields, rule, tag_prefix)
        if subdeck is None:
            continue
        fields['_subdeck'] = subdeck
        notes.append(fields)
    return notes


def _media_name_index(media):
    """包内 media 映射兼容两种历史方向：{序号: 文件名}（新式）与 {文件名: 序号}（旧式）。

    全数字键按新式解析（eggrolls 包即此方向）；其余按旧式取值里的序号。
    """
    if not media:
        return {}
    if all(str(k).isdigit() for k in media):
        return {str(name): int(idx) for idx, name in media.items()}
    return {str(name): int(idx) for name, idx in media.items() if str(idx).isdigit()}


def resolve_audio(apkg_path, notes, mapping):
    """把影射录音字段里的 [sound:文件名] 解析成卡包媒体序号键，并抽出 mp3 字节。

    返回 (notes, audio)：命中媒体文件的笔记把第一个影射录音字段改写成序号键（与默认
    Kaishi 数据的键形状一致），其余录音字段清空；没有命中媒体的 [sound:...] 也清空，
    义项的录音键为空、运行时回退语音朗读。audio 是 {序号键: mp3 字节}，录音按包内
    原样复制、不转码：清单导入不需要 ffmpeg。
    """
    fields = mapping.get('audioKey') or []
    if not fields:
        return notes, {}
    with zipfile.ZipFile(apkg_path) as z:
        members = set(z.namelist())
        media = json.loads(z.read('media').decode('utf-8')) if 'media' in members else {}
        name_to_idx = _media_name_index(media)
        audio = {}
        for note in notes:
            resolved = None
            for name in fields:
                m = SOUND_RE.fullmatch((note.get(name) or '').strip())
                idx = name_to_idx.get(m.group(1)) if m else None
                if resolved is None and idx is not None and str(idx) in members:
                    resolved = str(idx)
                note[name] = ''
            if resolved is None:
                continue
            note[fields[0]] = resolved
            if resolved not in audio:
                audio[resolved] = z.read(resolved)
    return notes, audio


def build_deck(notes, manifest, subdeck=None):
    """按清单把笔记转为词条列表；同词头的多个义项合并为一个词条。"""
    mapping = manifest['fields']
    rule = manifest['subdeck']['rule']
    tag_prefix = manifest['subdeck'].get('tagPrefix', '')
    structured = manifest.get('output', {}).get('senseShape', 'structured') == 'structured'
    if subdeck is not None:
        notes = [n for n in notes if n.get('_subdeck') == subdeck]

    groups = collections.OrderedDict()
    for note in notes:
        # 词头剥掉「漢字[かんじ]」注音括号：它会出现在题目与判定页大标题上
        word = clean(strip_bracket_notation(_pick(note, mapping, 'headword')))
        if not word:
            continue
        groups.setdefault(word, []).append(note)

    deck = []
    for word, ns in groups.items():
        senses = [sense_from_note(n, mapping, structured) for n in ns]
        if structured:
            readings = []
            for sense in senses:
                for alt in re_split_readings(sense['reading']):
                    if alt not in readings:
                        readings.append(alt)
            deck.append({'w': word, 'a': readings,
                         'f': min(s['frequency'] for s in senses), 'r': senses})
        else:
            readings = []
            for sense in senses:
                for alt in re_split_readings(sense[0]):
                    if alt not in readings:
                        readings.append(alt)
            deck.append({'w': word, 'a': readings,
                         'f': min(s[7] for s in senses), 'r': senses})
    return deck


def re_split_readings(text):
    """「なに・なん」这类分隔读音拆开，去 HTML 标签与首尾空白。"""
    from html import unescape
    plain = re.sub(r'<[^>]*>', '', unescape(text))
    return [part.strip() for part in re.split(r'[・／/、，,]', plain) if part.strip()]
