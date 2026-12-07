"""中英文义项合并：英文数据以增量形式附加到现有中文字段之后。"""
import collections

from text import clean

# 已知异形词归并到同一规范词头；显示时保留各语言原文
ALIASES = {'連れて来る': '連れてくる'}


def canonical(word):
    return ALIASES.get(word, word)


def group_english(notes):
    """把英文笔记按词头分组，保留英文原文用于显示。"""
    groups = collections.OrderedDict()
    for note in notes:
        word = clean(note.get('Word', ''))
        reading = clean(note.get('Word Reading', ''))
        if 'Welcome to Kaishi' in word or not reading:
            continue
        group = groups.setdefault(canonical(word), {'word': word, 'senses': []})
        group['senses'].append({
            'reading': reading,
            'meaning': clean(note.get('Word Meaning', '')),
            'notes': clean(note.get('Notes', '')),
            'sentence': clean(note.get('Sentence', '')),
            'sentenceMeaning': clean(note.get('Sentence Meaning', '')),
        })
    return groups


def attach_english(deck, groups):
    """返回附加了 ew/e 字段的新词条列表；返回 (deck, 未匹配的英文词头)。"""
    remaining = collections.OrderedDict(groups)
    merged = []
    for entry in deck:
        group = remaining.pop(canonical(entry['w']), None)
        item = dict(entry)
        item['ew'] = group['word'] if group else ''
        item['e'] = group['senses'] if group else []
        merged.append(item)
    return merged, list(remaining)
