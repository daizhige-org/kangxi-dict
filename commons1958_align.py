#!/usr/bin/env python3
"""Map our book pages (1..1683) to the Wikimedia Commons scan of the 中华书局 1958 photo-reprint:
File:SSID-10035931 康熙字典 1958中華書局.pdf (one PDF, 1688 pages, 982×1499 4-bit grey).

Usage:
    pdfimages -png SSID-10035931.pdf IMG/p           # IMG/p-000.png … p-1687.png
    python3 commons1958_align.py IMG [OUTPUT_DIR]    -> writes data/commons1958_pages.json

OUTPUT_DIR is extract_kangxi.py's output (pages/clean/NNNN.tif). Needs opencv-python and numpy.

The reprint is the same 同文書局 lithograph with five leaves in front (cover, title, 出版说明),
so PDF page = our page + 5 for every page, 1 to 1683 (the 1632–1683 stroke index included).
Whole-page fingerprints cannot tell neighbouring pages apart here (the disc's scans are cropped
and stretched differently), so each pair is checked with ORB keypoints and a RANSAC similarity
transform: the pair is kept if PDF page j+5 has more inliers than every PDF page j+2 … j+8.
Pages with no text to match (blank or ruled leaves) are in BLANK, checked by eye.
"""
import json, hashlib, os, sys, urllib.parse
from multiprocessing import Pool

import cv2
import numpy as np

NAME = 'SSID-10035931_康熙字典_1958中華書局.pdf'
OFFSET = 5
NPAGES = 1683
# blank, ruled or empty-frame leaves (few keypoints), checked by eye; 90 and 1294 are faint
# in the PDF but the same page
BLANK = {72, 90, 170, 222, 306, 374, 466, 486, 488, 508, 602, 696, 826, 874, 1016, 1106, 1130, 1294, 1344, 1506, 1584, 1632, 1636}


def load(path, w=900):
    a = cv2.imread(path, cv2.IMREAD_GRAYSCALE)
    s = w / a.shape[1]
    return cv2.resize(a, None, fx=s, fy=s, interpolation=cv2.INTER_AREA)


_orb = None


def feats(a):
    global _orb
    if _orb is None:
        _orb = cv2.ORB_create(3000)
    return _orb.detectAndCompute(a, None)


def inliers(A, B):
    (ka, da), (kb, db) = A, B
    if da is None or db is None or len(ka) < 10 or len(kb) < 10:
        return 0
    m = cv2.BFMatcher(cv2.NORM_HAMMING).knnMatch(da, db, k=2)
    good = [x[0] for x in m if len(x) == 2 and x[0].distance < 0.8 * x[1].distance]
    if len(good) < 8:
        return 0
    pa = np.float32([ka[g.queryIdx].pt for g in good])
    pb = np.float32([kb[g.trainIdx].pt for g in good])
    _, mask = cv2.estimateAffinePartial2D(pa, pb, method=cv2.RANSAC, ransacReprojThreshold=4)
    return int(mask.sum()) if mask is not None else 0


def check(args):
    img, out, j = args
    o = feats(load(os.path.join(out, 'pages/clean/%04d.tif' % j)))
    p = j + OFFSET
    sc = {q: inliers(o, feats(load(os.path.join(img, 'p-%03d.png' % (q - 1)))))
          for q in range(max(1, p - 3), p + 4)}
    return j, sc[p], max(v for q, v in sc.items() if q != p)


def main():
    img = sys.argv[1]
    out = sys.argv[2] if len(sys.argv) > 2 else 'output'
    pages, failed = {}, []
    with Pool() as P:
        for j, s, nb in P.imap(check, [(img, out, j) for j in range(1, NPAGES + 1)], chunksize=4):
            if s > nb or j in BLANK:
                pages[j] = [1, j + OFFSET]
            else:
                failed.append((j, s, nb))
    h = hashlib.md5(NAME.encode()).hexdigest()
    files = [{'name': NAME, 'path': '%s/%s/%s' % (h[0], h[:2], urllib.parse.quote(NAME))}]
    os.makedirs('data', exist_ok=True)
    with open('data/commons1958_pages.json', 'w', encoding='utf-8') as f:
        json.dump({'files': files, 'pages': {str(k): pages[k] for k in sorted(pages)}}, f,
                  ensure_ascii=False, separators=(',', ':'))
    print('mapped %d of %d pages; not verified (page, inliers, best neighbour): %s'
          % (len(pages), NPAGES, failed))


if __name__ == '__main__':
    main()
