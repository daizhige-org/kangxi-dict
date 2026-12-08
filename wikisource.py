#!/usr/bin/env python3
"""Attach the Wikisource transcription of the Kangxi Dictionary to the disc's headwords.

Usage:
    python3 wikisource.py fetch [CACHE]          download the text (default output/wikisource)
    python3 wikisource.py build [CACHE] [WEB]    align it and write WEB/data/text/ (default web)

zh.wikisource.org has a punctuated transcription, 康熙字典/<部>/<N畫>, one paragraph
"字：釋義" per headword (a few pages use "==字==" headings), with the 考證 of 王引之 and the
補遺 merged in as lines of their own. It is not a transcription of the 同文書局 print: the
text, punctuation and some character choices are the transcriber's; the app shows it beside
the entry image, labelled as such, never instead of it. Text: CC BY-SA 4.0, see the source
link of each entry.

Alignment: within each radical, the disc's headwords in book order against Wikisource's in
page and stroke order (difflib on the characters; runs of equal length that differ map by
position, e.g. 柺/枴). Character equality alone is not enough: Wikisource swaps 抇/𢪏 the
way the disc once did. So every pair is checked against the size of the entry image (the
text of an entry grows with its image, r = 0.95); pairs whose text length is far off are
marked 'check' or left out.

fetch needs network access; build needs Pillow (image sizes). Set KX_UA to send a
User-Agent with contact details (Wikimedia rate-limits anonymous scripts less then).
"""
import collections, difflib, json, math, os, re, statistics, sys, time
import urllib.error, urllib.parse, urllib.request

API = 'https://zh.wikisource.org/w/api.php'
PREFIX = '康熙字典/'
UA = os.environ.get('KX_UA', 'kangxi-dict-build/1.0 (static dictionary site)')
# 人部/一畫 repeats 人部/二畫 (as of 2026-12)
SKIP_PAGES = {'康熙字典/人部/一畫'}
# Wikisource titles 靑部 as 青部; its stray 𠂆部 and 部/四畫 pages repeat 厂部 and 歹部
RAD_ALIAS = {'青': '靑'}
# log ratio of text length to the length the entry image predicts
CHECK, DROP = 0.7, 1.2


def api(**q):
    q.update(format='json', formatversion='2')
    url = API + '?' + urllib.parse.urlencode(q)
    for k in range(8):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': UA}), timeout=90) as r:
                d = json.load(r)
            time.sleep(0.5)
            return d
        except urllib.error.HTTPError as e:
            if e.code not in (429, 503):
                raise
            time.sleep(int(e.headers.get('Retry-After') or 0) or 10 * (k + 1))
    raise RuntimeError('rate limited')


def fetch(cache):
    titles, cont = [], {}
    while True:
        d = api(action='query', list='allpages', apprefix=PREFIX, aplimit='500', **cont)
        titles += [p['title'] for p in d['query']['allpages']]
        if 'continue' not in d:
            break
        cont = d['continue']
    pages = {}
    for i in range(0, len(titles), 50):
        d = api(action='query', prop='revisions', rvprop='ids|content', rvslots='main', titles='|'.join(titles[i:i + 50]))
        for p in d['query']['pages']:
            if 'revisions' in p:
                rv = p['revisions'][0]
                pages[p['title']] = {'rev': rv['revid'], 'text': rv['slots']['main']['content']}
        print(len(pages), 'pages', file=sys.stderr)
    os.makedirs(cache, exist_ok=True)
    with open(os.path.join(cache, 'pages.json'), 'w', encoding='utf-8') as f:
        json.dump(pages, f, ensure_ascii=False)


# ---------------------------------------------------------------- parsing
NUM = '一二三四五六七八九十'


def strokes(title_part):
    """'二十一畫' -> 21; '人部' (the radical itself) -> 0"""
    s = title_part.replace('畫', '')
    if s.endswith('部'):
        return 0
    if '十' not in s:
        return NUM.index(s) + 1
    a, b = s.split('十')
    return (NUM.index(a) + 1 if a else 1) * 10 + (NUM.index(b) + 1 if b else 0)


HEAD = re.compile(r'^==\s*([^=]+?)\s*==\s*$|^([^\s：:=<>{}\[\]]{1,2})[：:](.*)$')
NOT_HEAD = ('考證', '補遺', '備考')


def entries(pages):
    """(radical, strokes, order, char, title, wikitext) in page order"""
    out = []
    for title, page in pages.items():
        parts = title.split('/')
        if len(parts) != 3 or title in SKIP_PAGES:
            continue
        rad, sc = parts[1][:-1], strokes(parts[2])
        rad = RAD_ALIAS.get(rad, rad)
        text = re.sub(r'&#(\d+);', lambda m: chr(int(m.group(1))), page['text'])
        cur = None
        for line in text.split('\n'):
            m = HEAD.match(line)
            h = m and (m.group(1) or m.group(2))
            if h and h not in NOT_HEAD and len(h) == 1:
                cur = [rad, sc, len(out), h, title, m.group(3) or '']
                out.append(cur)
            elif cur is not None and line.strip():
                cur[5] += '\n' + line
    return out


def clean(t):
    """wikitext -> plain text; lines are paragraphs, 考證/補遺/備考 lines keep their label"""
    t = re.sub(r'<ref[^>/]*>(.*?)</ref>', r'〔考證：\1〕', t, flags=re.S)
    t = re.sub(r'<references\s*/>|</?blockquote>|<pages[^>]*/>', '', t)
    t = re.sub(r'\[\[(?:[^|\]]*\|)?([^\]]*)\]\]', r'\1', t)
    t = re.sub(r'\{\{\*\|([^{}]*)\}\}', r'（\1）', t)
    t = re.sub(r'\{\{!\|([^|{}]*)(?:\|[^{}]*)?\}\}', r'\1', t)
    t = re.sub(r'\{\{PUA\|([^{}]*)\}\}', r'\1', t)
    t = re.sub(r'\{\{[^{}]*\}\}', '', t)
    t = re.sub(r"'{2,}", '', t)
    lines = [re.sub(r'^[:\s]+', '', x).strip() for x in t.split('\n')]
    return '\n'.join(x for x in lines if x)


def hanzi(t):
    return sum(1 for c in t if '㐀' <= c <= '鿿' or c > '￿')


# ---------------------------------------------------------------- build
def build(cache, web):
    from PIL import Image
    with open(os.path.join(cache, 'pages.json'), encoding='utf-8') as f:
        pages = json.load(f)
    with open(os.path.join(web, 'data', 'index.json'), encoding='utf-8') as f:
        d = json.load(f)
    with open(os.path.join(web, 'data', 'meta.json'), encoding='utf-8') as f:
        radch = [r[0] for r in json.load(f)['radicals']]
    rows = [dict(zip(d['cols'], r)) for r in d['rows']]
    real = [r for r in rows if r['kxi'].endswith('0')]

    W = collections.defaultdict(list)
    for e in entries(pages):
        W[e[0]].append(e)
    D = collections.defaultdict(list)
    for r in sorted(real, key=lambda r: r['kxi']):
        D[r['rad']].append(r)

    pairs = {}   # id -> (how, entry)
    for ri, dl in D.items():
        wl = sorted(W.get(radch[ri], []), key=lambda e: (e[1], e[2]))
        sm = difflib.SequenceMatcher(None, [r['ch'] for r in dl], [e[3] for e in wl], autojunk=False)
        for tag, i1, i2, j1, j2 in sm.get_opcodes():
            if tag == 'equal' or (tag == 'replace' and i2 - i1 == j2 - j1):
                for k in range(i2 - i1):
                    pairs[dl[i1 + k]['id']] = ('same' if tag == 'equal' else 'pos', wl[j1 + k])

    # check each pair against the entry image: area per character, robust over all pairs
    texts, size = {}, {}
    for rid, (how, e) in pairs.items():
        texts[rid] = clean(e[5])
        main = re.sub(r'\n(考證|補遺|備考)：.*', '', texts[rid], flags=re.S)
        size[rid] = hanzi(main)
    area = {}
    for r in real:
        if r['img'] and r['id'] in pairs:
            w, h = Image.open(os.path.join(web, 'img', 'entries', 'clean', '%05d.png' % r['id'])).size
            area[r['id']] = w * h
    per = statistics.median(area[i] / (size[i] + 3) for i in area)
    stat = collections.Counter()
    out = collections.defaultdict(lambda: {'src': [], 'e': {}})
    byid = {r['id']: r for r in real}
    for rid, (how, e) in pairs.items():
        if rid in area:
            dev = abs(math.log((size[rid] + 5) / (area[rid] / per - 3 + 5)))
            status = 'ok' if dev < CHECK else 'check' if dev < DROP else None
        else:
            status = 'noimg'   # headwords the disc lacks: nothing to check against
        stat[status or 'dropped'] += 1
        if status is None:
            continue
        f = out[byid[rid]['rad']]
        if e[4] not in f['src']:
            f['src'].append(e[4])
        f['e'][rid] = [f['src'].index(e[4]), status, e[3], texts[rid]]

    dd = os.path.join(web, 'data', 'text')
    os.makedirs(dd, exist_ok=True)
    for fn in os.listdir(dd):
        if fn.endswith('.json'):
            os.remove(os.path.join(dd, fn))
    revs = {t: p['rev'] for t, p in pages.items()}
    for ri, f in out.items():
        f['rev'] = [revs[t] for t in f['src']]
        with open(os.path.join(dd, '%03d.json' % ri), 'w', encoding='utf-8') as fh:
            json.dump(f, fh, ensure_ascii=False, separators=(',', ':'))
    print('headwords in book: %d; Wikisource text attached: %d (%s)' % (
        len(real), sum(len(f['e']) for f in out.values()),
        ', '.join('%s %d' % kv for kv in stat.most_common())), file=sys.stderr)


def main():
    args = sys.argv[1:]
    if not args or args[0] not in ('fetch', 'build'):
        sys.exit(__doc__)
    cache = args[1] if len(args) > 1 else os.path.join('output', 'wikisource')
    if args[0] == 'fetch':
        fetch(cache)
    else:
        build(cache, args[2] if len(args) > 2 else 'web')


if __name__ == '__main__':
    main()
