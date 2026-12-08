#!/usr/bin/env python3
"""Extract all data from the 《康熙字典》电子版 discs (UniHan, KANGXI 1.0, 2000-10-1).

Usage:
    python3 extract_kangxi.py DISC1.iso DISC2.iso OUTDIR [--png] [--limit N]

Requires: pycryptodome  (pip install pycryptodome); Pillow only for --png.

File formats (reverse engineered):
  * ISO: plain ISO9660 + Joliet (pycdlib refuses it because of a bad PVD field).
  * *.udb ("EPS1.0"): custom column store.
      0x100  u32 ntables, then ntables x {name utf16[0xf4], u32 off, u32 size}
      table: u32 hdrsize, nrec, tabsize, datasize, idxstart, ?, nfld
             nfld x {name utf16[0x100], u32 type, flag, dataoff, datalen, idxtype, idxoff, idxlen}
      rows at off+hdrsize, nrec+1 rows; per field: type0=u32 int, type1=u16 char,
      type2 (utf16 string) / type4 (blob) = u32 offset into that field's data area
      (data area at off+tabsize+dataoff); length = next row's offset - this one.
  * blobs: one or more {u32 plainlen, CAST-128-ECB ciphertext padded to 8} chunks;
      key "How old are you?", key and blocks read as little-endian u32 words.
      Each decrypted chunk is a TIFF (CCITT G4, 1-bit).

Output:
  index.csv      44745 headwords: Unicode/GBK/Big5, kxi (page.position, Unihan
                 kIRGKangXi style), radical, strokes, stroke order, pinyin/zhuyin.
                 ucode '2-xxxx' = character outside Unicode 3.0 (char column empty).
  entries/{raw,clean}/NNNNN.tif   cropped entry (definition) image, by Main_idx
  pages/{raw,clean}/NNNN.tif      full book pages 1..1683
  glyphs/NNNNN_{old,new}.tif      96x96 headword glyph, old/new character form
  voice/*.wav    1942 Mandarin syllable recordings (e.g. SHI2.wav)
  relations.csv  关联代换: F 简繁, Y 异体, T 通假, G 古今, E 讹字, O 新旧/中日字形
  japanese.csv   on/kun readings for 20902 characters
"""
import argparse, csv, io, os, struct, sys

from Crypto.Cipher import CAST

SEC = 2048


# ---------------------------------------------------------------- ISO9660 ---
class ISO:
    def __init__(self, path):
        self.f = open(path, 'rb')
        pvd = jol = None
        s = 16
        while True:
            self.f.seek(s * SEC)
            vd = self.f.read(SEC)
            if vd[0] == 255:
                break
            if vd[0] == 1:
                pvd = vd
            if vd[0] == 2 and vd[88:91] in (b'%/@', b'%/C', b'%/E'):
                jol = vd
            s += 1
        vd = jol or pvd
        self.joliet = jol is not None
        root = vd[156:190]
        self.files = {}
        self._walk(struct.unpack('<I', root[2:6])[0], struct.unpack('<I', root[10:14])[0], '')

    def _walk(self, lba, size, path):
        self.f.seek(lba * SEC)
        data = self.f.read(size)
        i = 0
        while i < len(data):
            n = data[i]
            if n == 0:
                i = (i // SEC + 1) * SEC
                continue
            rec = data[i:i + n]
            i += n
            ext, ln = struct.unpack('<I', rec[2:6])[0], struct.unpack('<I', rec[10:14])[0]
            name = rec[33:33 + rec[32]]
            if name in (b'\0', b'\1'):
                continue
            name = (name.decode('utf-16-be') if self.joliet else name.decode('latin1')).split(';')[0]
            p = path + '/' + name
            if rec[25] & 2:
                self._walk(ext, ln, p)
            else:
                self.files[p.lower()] = (ext * SEC, ln)

    def open(self, name):
        off, ln = self.files[name.lower()]
        return SubFile(self.f, off, ln)


class SubFile:
    def __init__(self, f, off, ln):
        self.f, self.off, self.ln, self.pos = f, off, ln, 0

    def seek(self, p):
        self.pos = p

    def read(self, n):
        n = max(0, min(n, self.ln - self.pos))
        self.f.seek(self.off + self.pos)
        self.pos += n
        return self.f.read(n)


# -------------------------------------------------------------------- UDB ---
class Table:
    def __init__(self, f, name, off):
        self.f, self.name = f, name
        f.seek(off)
        self.hdrsize, self.nrec, self.tabsize, _, _, _, nfld = struct.unpack('<7I', f.read(28))
        self.fields = []
        for _ in range(nfld):
            nm = f.read(0x100).decode('utf-16le', 'replace').split('\0')[0]
            self.fields.append((nm,) + struct.unpack('<7I', f.read(28)))
        self.names = [x[0] for x in self.fields]
        self.rowbase = off + self.hdrsize
        self.database = off + self.tabsize
        self.fmt = '<' + ''.join('H' if x[1] == 1 else 'I' for x in self.fields)
        self.rw = struct.calcsize(self.fmt)

    def _row(self, i):
        self.f.seek(self.rowbase + self.rw * i)
        return struct.unpack(self.fmt, self.f.read(self.rw))

    def __iter__(self):
        a = self._row(0)
        for i in range(self.nrec):
            b = self._row(i + 1)
            rec = {}
            for k, (nm, typ, _flag, doff, *_r) in enumerate(self.fields):
                if typ == 0:
                    rec[nm] = a[k]
                elif typ == 1:
                    rec[nm] = chr(a[k])
                else:
                    self.f.seek(self.database + doff + a[k])
                    v = self.f.read(b[k] - a[k])
                    rec[nm] = v.decode('utf-16le') if typ == 2 else v
            yield rec
            a = b


def open_udb(f):
    f.seek(0)
    if f.read(12) != 'EPS1.0'.encode('utf-16le'):
        raise ValueError('not an EPS1.0 udb')
    f.seek(0x100)
    n = struct.unpack('<I', f.read(4))[0]
    tabs = {}
    for t in range(n):
        f.seek(0x104 + 0xfc * t)
        nm = f.read(0xf4).decode('utf-16le').split('\0')[0]
        off, _size = struct.unpack('<2I', f.read(8))
        tabs[nm] = Table(f, nm, off)
    return tabs


# ----------------------------------------------------------------- crypto ---
def _swap(b):
    return b''.join(b[i:i + 4][::-1] for i in range(0, len(b), 4))


_CAST = CAST.new(_swap(b'How old are you?'), CAST.MODE_ECB)


def decrypt_blob(blob):
    out, p = [], 0
    while p + 4 <= len(blob):
        n = struct.unpack('<I', blob[p:p + 4])[0]
        m = (n + 7) // 8 * 8
        p += 4
        out.append(_swap(_CAST.decrypt(_swap(blob[p:p + m])))[:n])
        p += m
    return out


# ------------------------------------------------------------------- main ---
def save_image(data, path, png):
    if png:
        from PIL import Image
        Image.open(io.BytesIO(data)).save(path + '.png', optimize=True)
    else:
        with open(path + '.tif', 'wb') as o:
            o.write(data)


def ucode_char(u):
    # '0-4E00' = Unicode BMP code point; '2-xxxx' = in-house code for characters
    # outside Unicode 3.0 (map these via kxi + Unihan kIRGKangXi).
    plane, hexv = u.split('-')
    return chr(int(hexv, 16)) if plane == '0' else ''


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('disc1')
    ap.add_argument('disc2')
    ap.add_argument('out')
    ap.add_argument('--png', action='store_true', help='convert TIFF G4 to PNG (needs Pillow)')
    ap.add_argument('--limit', type=int, default=0, help='only first N records per table (testing)')
    a = ap.parse_args()
    lim = a.limit or None
    d1, d2 = ISO(a.disc1), ISO(a.disc2)
    os.makedirs(a.out, exist_ok=True)
    sub = lambda *p: os.makedirs(os.path.join(a.out, *p), exist_ok=True) or os.path.join(a.out, *p)

    def take(it):
        for i, r in enumerate(it):
            if lim and i >= lim:
                return
            yield r

    # 1. character index (Test.udb) + headword glyph images
    t = open_udb(d1.open('/data/Test.ud_'))['kangxi']
    gdir = sub('glyphs')
    cols = [n for n in t.names if not n.startswith('Font_')]
    with open(os.path.join(a.out, 'index.csv'), 'w', newline='', encoding='utf-8-sig') as fo:
        w = csv.writer(fo)
        w.writerow(['char'] + cols)
        for n, r in enumerate(take(t), 1):
            w.writerow([ucode_char(r['ucode'])] + [r[c] for c in cols])
            for fld in ('Font_Old', 'Font_New'):
                for j, img in enumerate(decrypt_blob(r[fld])):
                    save_image(img, os.path.join(gdir, '%05d_%s%s' % (r['Main_idx'], fld[5:].lower(), '_%d' % j if j else '')), a.png)
            if n % 5000 == 0:
                print('index', n, file=sys.stderr)

    # 2. definition crops (small) and full pages (big); chunk 0 = raw scan, 1 = cleaned
    tag = ['raw', 'clean']
    for disc, fn in ((d1, '/First.udb'), (d2, '/Second.udb')):
        tabs = open_udb(disc.open(fn))
        for n, r in enumerate(take(tabs['small']), 1):
            for j, img in enumerate(decrypt_blob(r['kxi'])):
                save_image(img, os.path.join(sub('entries', tag[j] if j < 2 else str(j)), '%05d' % r['Main_idx']), a.png)
            if n % 2000 == 0:
                print(fn, 'entries', n, file=sys.stderr)
        for r in take(tabs['big']):
            for j, img in enumerate(decrypt_blob(r['FileName'])):
                save_image(img, os.path.join(sub('pages', tag[j] if j < 2 else str(j)), '%04d' % r['Page']), a.png)
        print(fn, 'pages done', file=sys.stderr)

    # 3. pronunciations (wav, not encrypted) + character relations
    v = open_udb(d1.open('/data/Voice.ud_'))
    vdir = sub('voice')
    for r in take(v['Pronounce']):
        with open(os.path.join(vdir, r['pronunciation'] + '.wav'), 'wb') as o:
            o.write(r['path'])
    with open(os.path.join(a.out, 'relations.csv'), 'w', newline='', encoding='utf-8-sig') as fo:
        w = csv.writer(fo)
        w.writerow(['char', 'relation'])
        for r in take(v['guanlian']):
            w.writerow([r['word'], r['relation']])

    # 4. Japanese readings
    j = open_udb(d1.open('/data/JVoice.ud_'))['JVoice']
    with open(os.path.join(a.out, 'japanese.csv'), 'w', newline='', encoding='utf-8-sig') as fo:
        w = csv.writer(fo)
        w.writerow(j.names)
        for r in take(j):
            w.writerow([r[n] for n in j.names])
    print('done', file=sys.stderr)


if __name__ == '__main__':
    main()
