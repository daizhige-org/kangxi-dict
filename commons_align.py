#!/usr/bin/env python3
"""Map our book pages (web/img/pages/raw/NNNN.png, 1..1683) to the Wikimedia Commons
scan of the same 同文書局 lithograph: SSID-12848503_康熙字典_1.pdf … SSID-12848508_康熙字典_6.pdf.

Usage:
    python3 commons_align.py PDF_DIR [WEB_DIR]     -> writes data/commons_pages.json

PDF_DIR must hold v1.pdf … v6.pdf (the six Commons originals). Needs pymupdf, numpy, Pillow.

The page correspondence was established with an order-preserving alignment of image
fingerprints, and is fixed below as segments: our page j -> volume v, PDF page j+delta.
Every pair is re-checked here: it is kept only if its similarity is the local maximum among
PDF pages p±3 of the same volume (or it is in VISUAL_OK, pairs checked by eye whose
neighbours look alike). Result: 1603 of 1683 pages. Not on Commons: front matter that is
missing or ordered differently (1–6, 10–13, 18, 24, 50, 54, 58, 72), 119–124 (Commons has
「原书缺页」 placeholders at v1 p115–120), blank leaves 874 and 1130, 1271–1274 (missing from
the Commons scan), and 1632–1683 (the stroke index added by the 中华书局 reprint).
"""
import hashlib, json, os, sys, urllib.parse
from multiprocessing import Pool

import numpy as np
import pymupdf
from PIL import Image, ImageOps

FILES = ['SSID-%d_康熙字典_%d.pdf' % (12848502 + k, k) for k in range(1, 7)]
SEGMENTS = [  # (our_from, our_to, volume, delta): PDF page = our page + delta
    (7, 9, 1, -2), (14, 40, 1, 28), (41, 71, 1, -32), (73, 274, 1, -4),
    (275, 600, 2, -272), (601, 873, 3, -598), (875, 1129, 4, -872),
    (1131, 1166, 5, -1128), (1167, 1270, 5, -1126), (1275, 1430, 5, -1130),
    (1431, 1631, 6, -1428),
]
EXCLUDE = set(range(119, 125))  # Commons v1 p115–120 are 「原书缺页」 placeholders
VISUAL_OK = {309, 320, 331, 340, 1026, 1165, 1192, 1238, 1316, 1419, 1581, 1582}


def feat(im):
    a = np.asarray(ImageOps.autocontrast(im.convert('L')), dtype=np.float32)
    ink = a < 128
    r, c = np.where(ink.mean(1) > 0.02)[0], np.where(ink.mean(0) > 0.02)[0]
    if len(r) > 10 and len(c) > 10:
        a = a[r[0]:r[-1] + 1, c[0]:c[-1] + 1]
    x = np.asarray(Image.fromarray(a.astype(np.uint8)).resize((48, 64)), dtype=np.float32).ravel()
    x -= x.mean()
    n = np.linalg.norm(x)
    return x / n if n else x


def our_feat(args):
    web, p = args
    return feat(Image.open(os.path.join(web, 'img/pages/raw/%04d.png' % p)))


def vol_feats(path):
    out = []
    for pg in pymupdf.open(path):
        pix = pg.get_pixmap(matrix=pymupdf.Matrix(0.6, 0.6), colorspace=pymupdf.csGRAY)
        out.append(feat(Image.frombytes('L', (pix.width, pix.height), pix.samples)))
    return out


def main():
    pdf_dir = sys.argv[1]
    web = sys.argv[2] if len(sys.argv) > 2 else 'web'
    with Pool() as P:
        ours = dict(zip(range(1, 1684), P.map(our_feat, [(web, p) for p in range(1, 1684)], chunksize=20)))
        vols = P.map(vol_feats, [os.path.join(pdf_dir, 'v%d.pdf' % k) for k in range(1, 7)])
    pages, rejected = {}, []
    for a, b, v, d in SEGMENTS:
        for j in range(a, b + 1):
            p = j + d
            if j in EXCLUDE or not 1 <= p <= len(vols[v - 1]):
                continue
            sim = lambda q: float(vols[v - 1][q - 1] @ ours[j])
            s = sim(p)
            nb = max(sim(q) for q in range(max(1, p - 3), min(len(vols[v - 1]), p + 3) + 1) if q != p)
            if s >= nb or j in VISUAL_OK:
                pages[j] = [v, p]
            else:
                rejected.append(j)
    files = []
    for name in FILES:
        h = hashlib.md5(name.encode()).hexdigest()
        files.append({'name': name, 'path': '%s/%s/%s' % (h[0], h[:2], urllib.parse.quote(name))})
    os.makedirs('data', exist_ok=True)
    with open('data/commons_pages.json', 'w', encoding='utf-8') as f:
        json.dump({'files': files, 'pages': {str(k): pages[k] for k in sorted(pages)}}, f,
                  ensure_ascii=False, separators=(',', ':'))
    print('mapped %d of 1683 pages; rejected %s' % (len(pages), rejected))
    print('local-only pages:', [p for p in range(1, 1684) if p not in pages])


if __name__ == '__main__':
    main()
