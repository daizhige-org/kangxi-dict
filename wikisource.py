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
    """(radical, strokes, order, char, title, wikitext, mark) in page order; mark is a prefix
    the heading carries (（增）)"""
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
            mark = ''
            if h and re.fullmatch(r'（增）\S', h):        # 一部/二畫 ==（增）𠀃==
                mark, h = h[:-1], h[-1]
            if h and h not in NOT_HEAD and len(h) == 1:
                cur = [rad, sc, len(out), h, title, m.group(3) or '', mark]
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


# ---------------------------------------------------------------- one format
# Wikisource's pages come in two formats: "==字==" headings with the text cut into ":"-indented
# lines (359 pages; the cuts fall before book titles, mid-sense), and "字：釋義" paragraphs
# (3,069 pages). unified() writes every entry under a "==字==" heading (an anchor per headword)
# and normalize() brings its text to the conventions of the book:
#   the entry in ":" lines: the 古文 forms ({{small|古文}}, no 〔〕), then a line per reading or sense (。又) and per ○按;
#   [[links]] kept as they are;
#   book titles in 〖〗 (boxed in the print); 註/疏/傳/箋 boxed like them, so 〖註〗, never small
#   text ({{*|註：…}});
#   ○ before 按 (the print's circle; Wikisource also has ◎ and 〇);
#   𠀤 for 並 in "𠀤某某切 / 𠀤音" (the print's form; a few pages have 𡘋 or 並);
#   考證 (王引之, not in the entry image): <ref> notes stay where they are; after each entry that has
#   any, a 【考證】 paragraph with <references/> (the notes of that entry only), followed by the
#   考證 that Wikisource writes as "考證：" lines;
#   備考/補遺 (appendices of the book, merged in by Wikisource) as lines of their own;
#   unencoded characters as 〈部件〉 (some pages write <火果>, which a browser swallows).
# 〔古文〕 and the forms after it (up to the first book title, bracket or punctuation)
GUWEN = r'〔古文〕(?:〈[^〉]+〉|[^《〖〔（〈。，、；：\s])+'
NOTE = re.compile(r'^(考證|補遺|備考)[：:]\s*(.*)$')
CJK = r'[㐀-鿿\U00020000-\U0003ffff]'
BOOK = str.maketrans('《》', '〖〗')


def _small(m):
    s = m.group(1)
    k = re.match(r'(註|疏|傳|箋)[：:]\s*', s)
    return '《%s》%s' % (k.group(1), s[k.end():]) if k else s


def normalize(raw):
    """raw wikitext of one entry (without its heading) -> (body, [(label, text), ...]);
    <ref> notes and [[links]] stay in place, kept out of the rewriting below"""
    keep = []    # <ref> notes and [[links]], set aside and put back unchanged

    def hold(m):
        keep.append(re.sub(r'\s*\n\s*', '', m.group(0)))
        return '\0%d\0' % (len(keep) - 1)
    t = re.sub(r'<ref[^>/]*>.*?</ref>', hold, raw, flags=re.S)
    t = re.sub(r'\[\[[^\]]*\]\]', hold, t)
    t = re.sub(r'<references\s*/>|</?blockquote>|<pages[^>]*/>', '', t)
    t = re.sub(r'<([^\sA-Za-z/!>][^<>\s]{0,5})>', r'〈\1〉', t)
    t = re.sub(r'\{\{PUA\|([^{}]*)\}\}', r'\1', t)
    t = re.sub(r'\{\{!\|([^|{}]*)(?:\|[^{}]*)?\}\}', r'\1', t)
    t = re.sub(r'\{\{\*\|([^{}]*)\}\}', _small, t)
    t = re.sub(r'\{\{\*\|([^{}\n]*)', _small, t)          # left unclosed on a few pages
    t = re.sub(r'\{\{[^{}]*\}\}', '', t)
    t = re.sub(r"'{2,}", '', t)
    body, own = [], []
    for line in t.split('\n'):
        line = re.sub(r'^[:\s]+|\s+$', '', line)
        if not line or re.fullmatch(r'==\s*考證\s*==', line):   # page-level 考證 section heading
            continue
        m = NOTE.match(line)
        if m:
            own.append((m.group(1), re.sub(r'[ \t]+', '', m.group(2))))
        else:
            body.append(line)
    if not body and own and own[0][0] == '考證' and not re.search('謹|照|改', own[0][1]):
        body.append(own.pop(0)[1])                            # 踊: the entry itself labelled 考證
    b = re.sub(r'[ \t　]+', '', ''.join(body))
    b = re.sub(r'[◎〇](?=《?按)|[◎〇](?=\S)', '○', b)
    b = re.sub(r'○《按》', '○按', b)
    b = b.replace('○接', '○按')
    b = b.replace('𡘋', '𠀤')
    b = re.sub(r'(?<=》)並(?=\S\S切|音)', '𠀤', b)
    b = re.sub(r'(?<![《〔㐀-鿿])(註|疏|箋)[：:]', r'《\1》', b)
    b = re.sub(r'(?<=%s),' % CJK, '，', b)
    b = re.sub(r'(?<=%s);' % CJK, '；', b)
    own = [(k, re.sub(r'[◎〇](?=《?按)|[◎〇](?=\S)', '○', v)) for k, v in own]   # notes too
    put = lambda x: re.sub('\0(\\d+)\0', lambda m: keep[int(m.group(1))], x)
    # book titles (and 《註》《疏》) in hollow lenticular brackets 〖〗: the print boxes them, and
    # 《》 would read as modern punctuation. Character for character, so <ref> notes, 考證 and the
    # few unbalanced 《 on Wikisource are mapped the same way
    put = lambda x, p=put: p(x).translate(BOOK)
    return put(b), [(k, put(v)) for k, v in own]


def lines(body):
    """an entry cut into lines for reading: the 古文 forms; then a line for each 又 that opens a
    sentence (a new reading or sense: the print sets a space before 又 there, see 凡例 「轉音俱用
    空格加一又字於上」, though not before every such 又); and one for the ○按 note.
    <ref> and [[links]] are never cut."""
    keep = []

    def hold(m):
        keep.append(m.group(0))
        return '\0%d\0' % (len(keep) - 1)
    t = re.sub(r'<ref[^>]*>.*?</ref>|\[\[[^\]]*\]\]', hold, body)
    t = re.sub(r'^(%s)' % GUWEN, r'\1\n', t)
    t = re.sub(r'(?<=。)((?:\0\d+\0)*)(?=又)', r'\1\n', t)
    t = re.sub(r'(?=○按)', '\n', t)
    return [re.sub('\0(\\d+)\0', lambda m: keep[int(m.group(1))], x) for x in t.split('\n') if x]


def kuang(t):
    """〖書名〗 -> {{圆角框|書名}} (Template:圆角框: the print's rounded box, with hidden 〖〗 for plain
    text); <ref> notes inside get the same, so the whole page reads one way. An unbalanced 〖 (43
    entries on Wikisource) stays as it is"""
    return re.sub(r'〖([^〖〗]+)〗', r'{{圆角框|\1}}', t)


def unified(ch, raw, mark=''):
    """one entry in the unified wikitext format: a "==字==" heading (MediaWiki makes it an
    anchor, 康熙字典/人部/十畫#傀), the entry as ":" lines (see lines()), 備考/補遺 as paragraphs of their
    own (blank lines: a single newline would run them into the entry when rendered), then
    【考證】 with the entry's <ref> notes and the 考證 written out as lines"""
    body, notes = normalize(raw)
    # 古文: a small label in the print, no brackets; the forms after it at full size
    ls = [kuang(re.sub(r'〔古文〕', '{{small|古文}}', x)) for x in lines(body)]
    out = ['==%s%s==\n%s' % (mark, ch, '\n'.join(':' + x for x in ls))]
    out += ['%s：%s' % (k, kuang(v)) for k, v in notes if k != '考證']
    kz = [v for k, v in notes if k == '考證']
    ref = '<ref' in '\n'.join([body] + [v for _, v in notes])
    if ref or kz:
        out.append('【考證】' + ('\n<references/>' if ref else ''))
        out += [kuang(v) for v in kz]
    return '\n\n'.join(out)


def unified_page(title, text):
    """a whole 康熙字典/<部>/<N畫> page in the unified format. What stands before the first
    heading is kept; the page-level "==考證==" section with its <references/> is dropped, the
    notes now being listed under each entry."""
    es = [e for e in entries({title: {'text': text}})]
    if not es:
        return text if text.endswith('\n') else text + '\n'    # e.g. 人部/人部: only a <pages/> transclusion
    first = re.search(r'^(==[^=\n]+==\s*$|[^\s：:=<>{}\[\]]{1,2}[：:])', text, re.M)
    head = text[:first.start()].strip() if first else ''
    return '\n\n'.join(([head] if head else []) + [unified(e[3], e[5], e[6]) for e in es]) + '\n'



# ---------------------------------------------------------------- the app's text
# The site shows an entry the way unified() lays it out on Wikisource, as plain lines:
#   the entry's lines (lines()); book titles and 註/疏 in 〖〗 (drawn as boxes like {{圆角框}});
#   <ref> notes as ⟦n⟧ in the text, listed after the entry as "考證：⟦n⟧…"; a named ref
#   used again gets the same number; [[links]] reduced to their text;
#   then 備考/補遺 lines ("備考：…"), the <ref> notes, and the 考證 written as lines ("考證：…").
REFMARK = '⟦%d⟧'
_REF = re.compile(r'<ref(?:\s+name\s*=\s*"?([^">/]+?)"?)?\s*>(.*?)</ref>|<ref\s+name\s*=\s*"?([^">/]+?)"?\s*/>', re.S)


def _delink(t):
    t = re.sub(r'\[\[(?:[^|\]]*\|)?([^\]]*)\]\]', r'\1', t)
    return re.sub(r'<[^<>]+>', '', t)


def app_text(raw):
    body, notes = normalize(raw)
    refs, names = [], {}

    def ref(m):
        name = (m.group(1) or m.group(3) or '').strip()
        if m.group(2) is not None:
            refs.append(_delink(m.group(2)).strip())
            n = len(refs)
            if name:
                names[name] = n
        else:
            n = names.get(name)
        return REFMARK % n if n else ''
    out = [_delink(_REF.sub(ref, x)) for x in lines(body)]
    out += ['%s：%s' % (k, _delink(_REF.sub(ref, v))) for k, v in notes if k != '考證']
    out += ['考證：' + REFMARK % (i + 1) + r for i, r in enumerate(refs)]
    out += ['考證：' + _delink(_REF.sub(ref, v)) for k, v in notes if k == '考證']
    return '\n'.join(x for x in out if x)

# ---------------------------------------------------------------- page frame
# Every page gets a {{Header}} (the book, the section, previous / next page in book order) and
# {{康熙字典部首}} (Template:康熙字典部首: radical list and the radical's stroke pages) at the end.
# nocat=1: times=清 would put every page in Category:清朝 (section= does not stop that one)
# Book order: the 214 radicals; in each, the radical's own page (人部/人部), then by strokes.
# Left out of the order: pages that duplicate others (𠂆部 = 厂部; 部/四畫 = 歹部/四畫;
# 人部/一畫 = 人部/二畫, 人部 having no 一畫).
DUPES = re.compile(r'^康熙字典/(𠂆部(/.*)?|部/四畫|人部/一畫)$')   # 人部/一畫: an older copy of 人部/二畫


def sub_strokes(rad, sub):
    """'人部' under 人部 -> 0; '六畫' -> 6; '三部' (鼎部 has a few pages so named) -> 3"""
    return 0 if sub == rad + '部' else strokes(sub[:-1] + '畫')


def book_order(titles, radicals):
    """content pages (康熙字典/<部>/<sub>) in book order; radicals = the 214 radical characters"""
    by = collections.defaultdict(list)
    for t in titles:
        m = re.fullmatch(r'康熙字典/([^/]+)部/([^/]+)', t)
        if m and not DUPES.match(t):
            by[m.group(1)].append((sub_strokes(m.group(1), m.group(2)), t))
    return [t for r in radicals for _, t in sorted(by.get(r, []))]


def _label(t, here):
    """link text for a neighbour: '五畫' within the radical, '儿部' / '亠部十三畫' across"""
    rad, sub = t.split('/')[1:]
    return '[[%s|%s]]' % (t, sub if rad == here else (sub if sub == rad else rad + sub))


def header(title, order):
    """{{Header}} for a content page; order = book_order(...)"""
    i = order.index(title)
    rad, sub = title.split('/')[1:]
    nb = lambda j: _label(order[j], rad) if 0 <= j < len(order) else ''
    return ('{{Header\n|title=[[康熙字典]]\n|section=[[康熙字典/%s|%s]] %s\n|times=清\n|nocat=1\n'
            '|previous=%s\n|next=%s\n}}' % (rad, rad, '' if sub == rad else sub, nb(i - 1), nb(i + 1))
            ).replace(' \n', '\n')


def index_header(rad, radicals):
    """{{Header}} for a radical's list page 康熙字典/<部>; radicals = the 214 as page names (人部)"""
    i = radicals.index(rad)
    nb = lambda j: '[[康熙字典/%s|%s]]' % (radicals[j], radicals[j]) if 0 <= j < len(radicals) else ''
    return '{{Header\n|title=[[康熙字典]]\n|section=%s\n|times=清\n|nocat=1\n|previous=%s\n|next=%s\n}}' % (
        rad, nb(i - 1), nb(i + 1))


def index_page(rad, radicals):
    """a radical's page 康熙字典/<部>: the header and the navigation, which lists the radical's
    stroke pages (so no list of its own)"""
    return '%s\n{{康熙字典部首|部=%s}}\n' % (index_header(rad, radicals), rad)


def framed(head, body):
    """header on top, the radical navigation at the end"""
    return '%s\n%s\n\n{{康熙字典部首}}\n' % (head, body.strip('\n'))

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
        texts[rid] = app_text(e[5])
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
