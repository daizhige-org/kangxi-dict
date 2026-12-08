#!/usr/bin/env python3
"""Build the static web version from the output of extract_kangxi.py.

Usage:
    python3 build_web.py [OUTPUT_DIR] [WEB_DIR] [--full]   (defaults: output web)

By default (online layout) the build skips local page images for the pages that
data/commons_pages.json maps to the Wikimedia Commons scan (the site loads those from
upload.wikimedia.org) and skips the raw-scan entry images (only the cleaned ones are shown).
--full converts everything: all 1683 pages and both entry versions.

Converts TIFF G4 images to PNG (browsers cannot show G4 TIFF) into WEB_DIR/img
and writes WEB_DIR/data/*.json. Needs Pillow. Then serve with:
    python3 -m http.server -d web 8000
"""
import collections, csv, json, os, shutil, sys, unicodedata
from multiprocessing import Pool

from PIL import Image

_ARGS = [a for a in sys.argv[1:] if not a.startswith('--')]
SRC = _ARGS[0] if len(_ARGS) > 0 else 'output'
WEB = _ARGS[1] if len(_ARGS) > 1 else 'web'
FULL = '--full' in sys.argv
COMMONS = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'data', 'commons_pages.json')


def commons_pages():
    if not os.path.exists(COMMONS):
        return set()
    with open(COMMONS, encoding='utf-8') as f:
        return set(int(k) for k in json.load(f)['pages'])


# section starts the data gets wrong: the disc has no record for the main 龜 entry (1537, left
# half); its 龜 record is the 正字通 variant heading page 1538
START_FIX = {'龜': 1537}

# records whose code points the disc swapped; the images and positions are right, so swap the
# character, code, GBK and Big5. 0420.160 is the 正字通 譌 form 扌+日, encoded from this very
# position as U+22A8F (G source GKX-0420.16); 0420.170 is 抇 U+6287 扌+曰 (戶骨切). Unihan
# kKangXi, 漢語大字典 and 大漢和辭典 all agree.
CODE_SWAP = [(10268, 10269), (12134, 12557)]
CODE_FIELDS = ('char', 'ucode', 'gbkcode', 'big5')
CODE_NOTES = {
    10268: '光盘码位与 0420.170 互换：此为〔正字通〕所说抇之讹字（扌日），即 U+22A8F（G 源 GKX-0420.16）',
    10269: '光盘码位与 0420.160 互换：此为正字抇 U+6287（扌曰，戶骨切）',
    12134: '光盘码位与 0502.080 互换：此在日部，为 㫚 U+3ADA（Unicode 归日部；Unihan kKangXi 0492.020）',
    12557: '光盘码位与 0492.020 互换：此在曰部，为 曶 U+66F6（Unicode 归曰部；Unihan kKangXi 0502.080）',
}
# 12134/12557: the disc puts 曶 (曰部) on the 日部 page and 㫚 (日部) on the 曰部 page

# the rest of the corrections to the disc's headword list, with the evidence for each:
# headwords the disc lacks (added), real headwords it files as virtual ones elsewhere (moved),
# and a mistyped position (kxi_fix). Position numbers count the 古文 forms inside an entry too,
# so a gap the 古文 forms of the entry before it do not explain points at a missing entry.
FIXES = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'data', 'disc_fixes.json')

# standard stroke count of each of the 214 Kangxi radicals (first radical number of each stroke group)
_RAD_GROUPS = [1, 7, 30, 61, 95, 118, 147, 167, 176, 187, 195, 201, 205, 209, 211, 212, 214]
RAD_STROKES = [sum(1 for g in _RAD_GROUPS if g <= n) for n in range(1, 215)]


def convert(job):
    src, dst = job
    if os.path.exists(dst):
        return
    im = Image.open(src)
    tmp = dst + '.tmp'
    im.save(tmp, 'PNG', optimize=True)
    os.replace(tmp, dst)


def jobs():
    skip = set() if FULL else commons_pages()
    subs = ['entries/clean', 'pages/clean', 'pages/raw', 'glyphs'] + (['entries/raw'] if FULL else [])
    for sub in subs:
        sd, dd = os.path.join(SRC, sub), os.path.join(WEB, 'img', sub)
        os.makedirs(dd, exist_ok=True)
        for fn in sorted(os.listdir(sd)):
            if fn.endswith('.tif'):
                if sub.startswith('pages/') and int(fn[:4]) in skip:
                    continue
                yield os.path.join(sd, fn), os.path.join(dd, fn[:-4] + '.png')


def read_csv(name):
    with open(os.path.join(SRC, name), encoding='utf-8-sig') as f:
        return list(csv.DictReader(f))


def build_data():
    dd = os.path.join(WEB, 'data')
    os.makedirs(dd, exist_ok=True)
    rows = read_csv('index.csv')
    by_id = {int(r['Main_idx']): r for r in rows}
    for a, b in CODE_SWAP:
        for k in CODE_FIELDS:
            by_id[a][k], by_id[b][k] = by_id[b][k], by_id[a][k]
    fix = {i: ('code', n) for i, n in CODE_NOTES.items()}
    with open(FIXES, encoding='utf-8') as f:
        fixes = json.load(f)
    for m in fixes['moved']:
        r = by_id[m['id']]
        r.update(kxi=m['kxi'], rad=m['rad'], sc=str(m['sc']), tsc=str(m['tsc']))
        fix[m['id']] = ('move', m['basis'])
    for m in fixes['kxi_fix']:
        by_id[m['id']]['kxi'] = m['kxi']
        fix[m['id']] = ('kxi', '光盘位置号作 %s；%s' % (m['disc_kxi'], m['basis']))
    for a in fixes['added']:
        p = (a['py'].split() + [''] * 4)[:4]
        rows.append({'char': a['ch'], 'Main_idx': str(a['id']), 'ucode': '', 'gbkcode': '', 'big5': '',
                     'kxi': a['kxi'], 'rad': a['rad'], 'sc': str(a['sc']), 'tsc': str(a['tsc']),
                     'torder': '', 'torder_o': '', 'rad_new': '', 'strok_new': '', 'tstrk_new': '',
                     'p1': p[0], 'p2': p[1], 'p3': p[2], 'p4': p[3],
                     'p1_o': '', 'p2_o': '', 'p3_o': '', 'p4_o': ''})
        fix[a['id']] = ('add', a['basis'])
    has_entry = set(int(f[:-4]) for f in os.listdir(os.path.join(SRC, 'entries/clean')))
    has_glyph = set(int(f[:5]) for f in os.listdir(os.path.join(SRC, 'glyphs')) if f.endswith('_old.tif'))

    # 214 Kangxi radicals in standard order (Unicode Kangxi Radicals block)
    rad_chars = [unicodedata.normalize('NFKC', chr(0x2F00 + i)) for i in range(214)]
    rad_index = {c: i for i, c in enumerate(rad_chars)}
    rad_pages = collections.defaultdict(list)

    cols = ['id', 'ch', 'uc', 'kxi', 'rad', 'sc', 'tsc', 'ord', 'ordo', 'py', 'zy',
            'gbk', 'big5', 'radn', 'scn', 'tscn', 'img', 'gly', 'fix', 'fixn']
    data = []
    for r in rows:
        rid = int(r['Main_idx'])
        rad = r['rad']
        ri = rad_index.get(rad, -1)
        if ri < 0:
            print('unknown radical', rad, r['ucode'], file=sys.stderr)
        sc, tsc = int(r['sc'] or 0), int(r['tsc'] or 0)
        if r['kxi'].endswith('0'):
            rad_pages[ri].append(int(r['kxi'][:4]))
        ch = r['char']
        if not ch and r['ucode'].startswith('2-'):
            # the disc predates CJK Ext B and leaves those characters uncoded; its code 2-XXXX
            # is U+2XXXX (checked against Unihan kKangXi: after CODE_SWAP and the 𦁟 position
            # fix in disc_fixes.json, all 18,486 positions agree)
            ch = chr(0x20000 + int(r['ucode'][2:], 16))
        py = ' '.join(x for x in (r['p1'], r['p2'], r['p3'], r['p4']) if x)
        zy = ' '.join(x for x in (r['p1_o'], r['p2_o'], r['p3_o'], r['p4_o']) if x)
        data.append([rid, ch, r['ucode'], r['kxi'], ri, sc, tsc, r['torder'], r['torder_o'],
                     py, zy, r['gbkcode'], r['big5'], r['rad_new'], int(r['strok_new'] or 0),
                     int(r['tstrk_new'] or 0), 1 if rid in has_entry else 0, 1 if rid in has_glyph else 0,
                     *fix.get(rid, ('', ''))])
    # sort in book order (page.position)
    data.sort(key=lambda d: (d[3], d[0]))

    radicals = []
    for i, c in enumerate(rad_chars):
        ps = sorted(rad_pages[i])
        start = ps[len(ps) // 20] if ps else 0  # 5th percentile: robust to misplaced chars
        # the radical's own entry opens its section; it often sits on the page before most members
        own = [int(d[3][:4]) for d in data if d[1] == c and d[4] == i and d[3].endswith('0')]
        if own and own[0] < start:
            start = own[0]
        radicals.append([c, RAD_STROKES[i], START_FIX.get(c, start)])
    # make start pages monotonic in radical order
    for i in range(212, -1, -1):
        if radicals[i][2] > radicals[i + 1][2]:
            radicals[i][2] = radicals[i + 1][2]

    rel = {}
    for r in read_csv('relations.csv'):
        rel[r['char']] = r['relation']
    jp = {}
    for r in read_csv('japanese.csv'):
        v = [r['pronounce1'], r['pronounce2'], r['pronounce3'], r['pronounce4']]
        if any(v):
            jp[r['unicode']] = v
    npages = len([f for f in os.listdir(os.path.join(SRC, 'pages/clean')) if f.endswith('.tif')])

    with open(os.path.join(dd, 'index.json'), 'w', encoding='utf-8') as f:
        json.dump({'cols': cols, 'rows': data}, f, ensure_ascii=False, separators=(',', ':'))
    with open(os.path.join(dd, 'meta.json'), 'w', encoding='utf-8') as f:
        json.dump({'radicals': radicals, 'pages': npages, 'relations': rel, 'japanese': jp},
                  f, ensure_ascii=False, separators=(',', ':'))
    if os.path.exists(COMMONS):
        shutil.copyfile(COMMONS, os.path.join(dd, 'commons.json'))
    print('data:', len(data), 'records,', len(radicals), 'radicals,', npages, 'pages', file=sys.stderr)


def main():
    build_data()
    js = list(jobs())
    print('converting', len(js), 'images', file=sys.stderr)
    with Pool() as p:
        for n, _ in enumerate(p.imap_unordered(convert, js, chunksize=64), 1):
            if n % 10000 == 0:
                print(n, file=sys.stderr)
    print('done', file=sys.stderr)


if __name__ == '__main__':
    main()
