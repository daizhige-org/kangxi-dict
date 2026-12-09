'use strict';
/* 康熙字典 —— 网页前端（数据由 build_web.py、make_fonts.py 生成）
   界面：顶栏（目录、位置、页码跳转、检索、原书页、设置）、左侧目录抽屉（部首／检索／页目）、
   正文（首页、字头、整页）、右侧原书页（跟着当前字头）。网址：#c=字头 id、#p=页、#q=检索、#r=部首序 */

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const STROKE = { 1: '一', 2: '丨', 3: '丿', 4: '丶', 5: '乛' };
const STROKE_KEYS = { '一': '1', '丨': '2', '丿': '3', '丶': '4', '乛': '5', '㇀': '1', '亅': '2', '乀': '4', '乙': '5', '𠃍': '5' };
const REL_NAMES = { F: '简繁', Y: '正异', O: '新旧·中日', G: '古今', T: '通假', E: '正讹' };
const ZHUYIN = 'ㄅㄆㄇㄈㄉㄊㄋㄌㄍㄎㄏㄐㄑㄒㄓㄔㄕㄖㄗㄘㄙㄧㄨㄩㄚㄛㄜㄝㄞㄟㄠㄡㄢㄣㄤㄥㄦ';
const ZY_TONES = 'ˊˇˋ˙';
const RES_STEP = 200;

const S = {
  recs: [], byId: new Map(), byChar: new Map(), byPage: new Map(), byKxi: new Map(),
  radicals: [], pages: 0, rel: {}, jp: {}, scans: {}, variants: {}, text: new Map(),
  view: 'home', cur: null, page: 0, scanPage: 0, scanZoom: false,
  results: null, resShown: 0, selRad: -1, firstBody: 75, lastBody: 1631,
  set: { theme: 'auto', size: 1, ed: 'zh', rel: 'FYO' },
};

/* ------------------------------------------------------------ helpers */
const pad = (n, w) => String(n).padStart(w, '0');
const glyphUrl = (r, form = 'old') => `img/glyphs/${pad(r.id, 5)}_${form}.png`;
const entryUrl = r => `img/entries/clean/${pad(r.id, 5)}.png`;
const pageOf = r => parseInt(r.kxi.slice(0, 4), 10);
const isVirtual = r => !r.kxi.endsWith('0');
const isExtB = r => !!r.ch && r.ch.codePointAt(0) > 0xffff;
const isPUA = c => { const o = c.codePointAt(0); return o >= 0xe000 && o <= 0xf8ff; };
const label = r => r.ch || `〔${r.uc}〕`;
const ucode = r => (r.ch ? `U+${r.ch.codePointAt(0).toString(16).toUpperCase()}` : `内码 ${r.uc}`);
// corrections to the disc's headword list (build_web.py, data/disc_fixes.json)
const FIX_NAMES = { add: '光盘未收，据校补入', move: '光盘误作虚位字，已移回原书位置', kxi: '光盘位置号有误，已更正', code: '光盘码位有误，已更正' };
const radOf = r => S.radicals[r.rad] || { ch: '?', strokes: 0, i: -1 };
const byBook = (a, b) => a.pos - b.pos;

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.append(k instanceof Node ? k : String(k));
  return e;
}
// the character as text, or (Ext B and uncoded headwords, which system fonts rarely have) the disc's glyph image
function charFace(r, size) {
  if (r.ch && !isExtB(r)) return r.ch;
  if (r.gly) return el('img', { class: 'ink-img', src: glyphUrl(r), alt: label(r), width: size, height: size, loading: 'lazy' });
  return label(r);
}
let toastTimer;
function toast(t) {
  const n = $('#toast');
  n.textContent = t; n.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => n.classList.remove('on'), 2200);
}

const TONE_MARK = { a: 'āáǎà', e: 'ēéěè', i: 'īíǐì', o: 'ōóǒò', u: 'ūúǔù', 'ü': 'ǖǘǚǜ' };
function prettySyl(s) {
  const m = /^([A-Z]+)([1-5]?)$/.exec(s);
  if (!m) return s.toLowerCase();
  const w = m[1].toLowerCase().replace(/v/g, 'ü'), t = +m[2];
  if (!t || t === 5) return w;
  let idx = w.search(/[ae]/);
  if (idx < 0) idx = w.indexOf('ou');
  if (idx < 0) { for (let i = w.length - 1; i >= 0; i--) if ('iouü'.includes(w[i])) { idx = i; break; } }
  if (idx < 0) return w;
  return w.slice(0, idx) + TONE_MARK[w[idx]][t - 1] + w.slice(idx + 1);
}
const prettyPy = py => py.split(' ').filter(Boolean).map(tok => (tok.match(/[A-Z]+[1-5]?/g) || [tok]).map(prettySyl).join('')).join(' ');
const ordStr = o => [...o].map(c => STROKE[c] || c).join('');

/* ------------------------------------------------------------ settings */
function loadSettings() {
  try { Object.assign(S.set, JSON.parse(localStorage.getItem('kx.settings') || '{}')); } catch (e) { /* defaults */ }
}
function saveSettings() { try { localStorage.setItem('kx.settings', JSON.stringify(S.set)); } catch (e) { /* private mode */ } }
function applySettings() {
  const root = document.documentElement;
  if (S.set.theme === 'auto') delete root.dataset.theme; else root.dataset.theme = S.set.theme;
  root.style.setProperty('--entry', S.set.size);
  const press = (sel, attr, v) => $$(sel).forEach(b => b.setAttribute('aria-pressed', String(b.dataset[attr] === String(v))));
  press('#theme-ctl button', 'theme', S.set.theme);
  press('#size-ctl button', 'size', S.set.size);
  press('#ed-ctl button', 'ed', S.set.ed);
  $$('#rel-opts input').forEach(i => { i.checked = S.set.rel.includes(i.value); });
}

/* ------------------------------------------------- page images (Wikimedia Commons) */
// Two scans of the book on Wikimedia Commons, both of the same 同文書局 lithograph:
// zh: 中华书局 1958 photo-reprint, one PDF, all 1683 pages (commons1958_align.py; PDF page = page + 5)
// tw: 6 volumes SSID-12848503…08, higher resolution but faded, 1603 pages (commons_align.py)
// The edition chosen in settings is tried first, then the other.
const EDITIONS = { zh: '中华书局 1958 年影印本', tw: '同文書局本 6 册' };
function commonsPage(ed, p, w) {
  const c = S.scans[ed], m = c && c.pages[p];
  if (!m) return null;
  const f = c.files[m[0] - 1], q = f.path.split('/')[2];
  return {
    url: `https://thumb.wikimedia.org/wikipedia/commons/thumb/${f.path}/page${m[1]}-${w}px-${q}.jpg`,
    file: `https://commons.wikimedia.org/w/index.php?title=File:${q}&page=${m[1]}`,
    label: `${f.name} 第 ${m[1]} 页`,
  };
}
function pageSources(p, big) {
  const eds = S.set.ed === 'tw' ? ['tw', 'zh'] : ['zh', 'tw'];
  const out = [];
  for (const ed of eds) {
    const cm = commonsPage(ed, p, big ? 1280 : 960);
    if (cm) out.push({ url: cm.url, note: () => el('span', {}, `${EDITIONS[ed]}（${ed === S.set.ed ? '' : '所选版本无此页；'}Wikimedia Commons `, el('a', { href: cm.file, target: '_blank', rel: 'noopener' }, cm.label), '，公有领域）') });
  }
  return out;
}
// load the first source that works into img; box gets a spinner while loading
function loadPage(img, box, p, big, onNote) {
  const sources = pageSources(p, big);
  let i = 0;
  box.classList.add('loading');
  img.onload = () => box.classList.remove('loading');
  const next = () => {
    if (i >= sources.length) { img.onerror = null; box.classList.remove('loading'); onNote('图像载入失败'); return; }
    const s = sources[i++];
    img.onerror = next;
    img.src = s.url;
    onNote(s.note());
  };
  next();
  img.alt = `《康熙字典》第 ${p} 页`;
}
function radicalAtPage(p) {
  let best = null;
  for (const r of S.radicals) if (r.start <= p) best = r;
  return p >= S.firstBody && p <= S.lastBody ? best : null;
}
const pageLabel = p => (p < S.firstBody ? '卷首' : p > S.lastBody ? '附录' : `${radicalAtPage(p)?.ch || ''}部`);

/* ------------------------------------------------- 释义: the Wikisource transcription */
// wikisource.py aligns zh.wikisource.org 康熙字典 with the disc's headwords and writes one file
// per radical: {src: [page titles], rev: [revision ids], e: {id: [src index, status, head, text]}}
function loadText(rad) {
  if (!S.text.has(rad)) {
    S.text.set(rad, fetch(`data/text/${String(rad).padStart(3, '0')}.json`)
      .then(res => (res.ok ? res.json() : null)).catch(() => null));
  }
  return S.text.get(rad);
}
const TEXT_LABEL = /^(考證|補遺|備考)：/;
async function showText(r, box) {
  const f = await loadText(r.rad);
  if (S.cur !== r) return;
  const e = f && f.e[r.id];
  if (!e) {
    if (f) box.replaceChildren(el('h3', {}, '释义'), el('p', { class: 'ws-none' }, '维基文库整理本中未能对上此条，请看字条图。'));
    return;
  }
  const [si, status, head, text] = e;
  const title = f.src[si];
  if (/[\u{20000}-\u{3FFFF}]/u.test(text)) loadJigmo();   // Ext B and later characters in the text
  // The text comes laid out as on Wikisource (wikisource.py app_text): a line per reading or
  // sense, 〖書名〗 for the print's boxed titles ({{圆角框}}), ⟦n⟧ for a 考證 note listed after
  // the entry as "考證：⟦n⟧…", then 備考/補遺 lines and the 考證 written as lines.
  const inline = s => s.split(/(〖[^〖〗]+〗|⟦\d+⟧|〔古文〕(?:〈[^〉]+〉|[^《〖〔（〈。，、；：\s])+)/u).map(x => {
    if (x.startsWith('〖')) return el('span', { class: 'kuang' }, x.slice(1, -1));
    if (x.startsWith('⟦')) return el('sup', { class: 'ws-ref' }, `[${x.slice(1, -1)}]`);
    // 古文: the print sets the label small and the forms at headword size
    if (x.startsWith('〔古文〕')) return el('span', { class: 'gw' }, el('small', {}, '古文'), el('span', {}, x.slice(4)));
    return x;
  }).filter(x => x !== '');
  const lines = text.split('\n');
  const kz = lines.filter(l => l.startsWith('考證：')).map(l => l.slice(3));
  const paras = lines.filter(l => !l.startsWith('考證：')).map(line => {
    const m = TEXT_LABEL.exec(line);
    if (m) return el('p', { class: 'ws-add' }, el('b', {}, m[1]), ...inline(line.slice(m[0].length)));
    return el('p', { class: /^〔古文〕/.test(line) ? 'ws-ln ws-gw' : 'ws-ln' }, ...inline(line));
  });
  if (kz.length) paras.push(el('div', { class: 'ws-kz' }, el('b', {}, '【考證】'),
    ...kz.map(l => {
      const n = /^⟦(\d+)⟧/.exec(l);
      return el('p', {}, n ? el('span', { class: 'ws-kz-n' }, `${n[1]}.`) : null, ...inline(n ? l.slice(n[0].length) : l));
    })));
  box.replaceChildren(...[
    el('h3', {}, '释义', el('small', {}, '维基文库整理本')),
    status === 'check' ? el('p', { class: 'ws-warn' }, '自动对齐可能有误：文字长短与字条图不相称，请对照字条图。') : null,
    status === 'noimg' ? el('p', { class: 'ws-warn' }, '光盘无此条字条图，未能核对。') : null,
    head !== r.ch ? el('p', { class: 'ws-warn' }, `维基文库字头作「${head}」。`) : null,
    el('div', { class: 'ws-body' }, paras),
    el('p', { class: 'ws-src' }, '文字录自维基文库 ',
      el('a', { href: `https://zh.wikisource.org/w/index.php?oldid=${f.rev[si]}`, target: '_blank', rel: 'noopener' }, title),
      '（CC BY-SA 4.0），标点、用字为整理者所加，与原书不尽相同。'),
  ].filter(Boolean));
}

/* ------------------------------------------------- regional glyph forms */
// The disc's own glyph images stay as they are; 地区字形 adds renderings in present-day fonts.
// BMP headwords: Source Han Serif subset (fonts/fonts.css, family "KX Han Serif") whose locl
// feature picks the regional form from the lang attribute, as opencc.js.org/glyphs does;
// regions sharing a form are merged (data/variants.json).
// Ext B headwords: Jigmo, Jigmo SC and Jigmo TC from the jigmo-webfonts CDN.
const REGIONS = { S: ['zh-Hans', '简'], T: ['zh-Hant', '繁'], H: ['zh-HK', '港'], J: ['ja', '日'], K: ['ko', '韩'] };
const JIGMO_CDN = 'https://jigmo.digitalhumanities.dev/';
let jigmoLoaded = false;
function loadJigmo() {
  // loaded on demand: these style sheets also declare "Source Han Serif SC/TC" families
  if (jigmoLoaded) return;
  jigmoLoaded = true;
  for (const f of ['jigmo.css', 'jigmo-sc.css', 'jigmo-tc.css'])
    document.head.append(el('link', { rel: 'stylesheet', href: JIGMO_CDN + f }));
}
// Code points whose representative glyphs Unicode 18.0 corrected (IRG N2853, N2855; L2/26-099 §17):
// U+6287 抇 is 扌+曰 and U+22A8F 𢪏 is 扌+日, but fonts made from the Unicode 17 and earlier charts
// draw some regions the other way round. Show only the fonts that draw the code point's own form,
// say which were left out; never borrow another code point's glyph.
const STALE_GLYPHS = {
  '抇': { keep: ['H'], form: '曰', bad: '思源宋体简、繁、日、韩' },
  '𢪏': { keep: ['Jigmo', 'Jigmo SC'], form: '日', bad: 'Jigmo TC' },
};
const staleNote = (ch, what) => `Unicode 18.0 更正了此字字形：右旁从${STALE_GLYPHS[ch].form}。${what}`;
function regionalForms(r) {
  const fig = (attrs, cap) => el('figure', {}, el('span', { class: 'modern', ...attrs }, r.ch), el('figcaption', {}, cap));
  const fix = STALE_GLYPHS[r.ch];
  if (isExtB(r)) {
    loadJigmo();
    return el('div', { class: 'glyphs' },
      ...['Jigmo', 'Jigmo SC', 'Jigmo TC'].filter(f => !fix || fix.keep.includes(f)).map(f => fig({ style: `font-family:"${f}"` }, f)),
      el('p', { class: 'src' }, 'Jigmo 字体（CC0），经 jigmo-webfonts CDN 加载',
        fix ? el('br') : null, fix ? staleNote(r.ch, `${fix.bad} 仍按旧字表画作另一形，未列出。`) : null));
  }
  if (fix) {
    return el('div', { class: 'glyphs' },
      ...fix.keep.map(k => fig({ lang: REGIONS[k][0] }, REGIONS[k][1])),
      el('p', { class: 'src' }, '思源宋体（Source Han Serif）', el('br'), staleNote(r.ch, `${fix.bad}字形仍按旧字表，未列出。`)));
  }
  const groups = (S.variants[r.ch] || 'STHJK').split('|');
  return el('div', { class: 'glyphs' },
    ...groups.map(g => fig({ lang: REGIONS[g[0]][0] }, [...g].map(k => REGIONS[k][1]).join('·'))),
    el('p', { class: 'src' }, groups.length > 1 ? '思源宋体（Source Han Serif）各地区字形' : '思源宋体：各地区字形相同'));
}

/* ------------------------------------------------------------ load */
async function load() {
  const opt = (u, d) => fetch(u).then(r => (r.ok ? r.json() : d)).catch(() => d);
  const [idx, meta, zh, tw, variants] = await Promise.all([
    fetch('data/index.json').then(r => r.json()),
    fetch('data/meta.json').then(r => r.json()),
    opt('data/commons1958.json', null),
    opt('data/commons.json', null),
    opt('data/variants.json', {}),
  ]);
  S.scans = { zh, tw };
  S.variants = variants;
  const C = idx.cols;
  S.recs = idx.rows.map((row, i) => {
    const o = {};
    C.forEach((c, k) => { o[c] = row[k]; });
    o.pos = i;
    o.pyToks = o.py ? o.py.split(' ') : [];
    o.zyToks = o.zy ? o.zy.split(' ') : [];
    return o;
  });
  for (const r of S.recs) {
    S.byId.set(r.id, r);
    S.byKxi.set(r.kxi, r);
    if (r.ch) { if (!S.byChar.has(r.ch)) S.byChar.set(r.ch, []); S.byChar.get(r.ch).push(r); }
    const p = pageOf(r);
    if (!S.byPage.has(p)) S.byPage.set(p, []);
    S.byPage.get(p).push(r);
  }
  S.radicals = meta.radicals.map(([ch, strokes, start], i) => ({ ch, strokes, start, i, recs: [] }));
  for (const r of S.recs) S.radicals[r.rad]?.recs.push(r);
  S.pages = meta.pages; S.rel = meta.relations; S.jp = meta.japanese;
  S.firstBody = S.radicals[0].start;
  S.lastBody = Math.max(...S.recs.map(pageOf));
}

/* ------------------------------------------------------------ search */
function parseRel(s) {
  const out = [];
  if (!s) return out;
  const cs = [...s];
  for (let i = 0; i + 1 < cs.length; i += 2) out.push([cs[i], cs[i + 1]]);
  return out;
}
function normPinyin(q) {
  // {base, tone}: accepts zhong / zhong1 / zhōng / lv / lü / lu:
  let s = q.trim().toLowerCase().normalize('NFD');
  let tone = 0;
  const marks = { '\u0304': 1, '\u0301': 2, '\u030c': 3, '\u0300': 4 };
  s = s.replace(/[\u0304\u0301\u030c\u0300]/g, m => { tone = marks[m]; return ''; });
  s = s.normalize('NFC').replace(/ü|u:/g, 'v');
  const m = s.match(/^([a-z]+)([1-5])?$/);
  return m ? { base: m[1].toUpperCase(), tone: m[2] ? +m[2] : tone } : null;
}
// what the search box will do with q: {kind, label, run}
function classify(q) {
  q = q.trim().replace(/\s+/g, '');
  if (!q) return null;
  const um = q.match(/^(?:U\+|0x)([0-9A-F]{4,5})$/i);
  if (um) return { kind: 'code', label: `编码 U+${um[1].toUpperCase()}`, chars: [String.fromCodePoint(parseInt(um[1], 16))] };
  if ([...q].every(c => STROKE_KEYS[c] || /[1-5]/.test(c))) {
    const seq = [...q].map(c => STROKE_KEYS[c] || c).join('');
    return { kind: 'stroke', label: `笔顺 ${ordStr(seq)}（按书写顺序的前缀）`, seq };
  }
  const tm = q.match(/^(\d{1,2})画$/);
  if (tm) return { kind: 'total', label: `总笔画 ${tm[1]} 画`, n: +tm[1] };
  if (/^[ㄅ-ㄩˊˇˋ˙ˉ]+$/.test(q)) return { kind: 'zhuyin', label: `注音 ${q}`, q };
  const py = normPinyin(q);
  if (py && /^[a-zA-Zāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜü:1-5]+$/.test(q)) return { kind: 'pinyin', label: `拼音 ${q}${py.tone ? '' : '（不限声调）'}`, py };
  return { kind: 'chars', label: `汉字 ${q}（含关联代换：${[...S.set.rel].map(t => REL_NAMES[t]).join('、') || '无'}）`, chars: [...q] };
}
function runSearch(q, push = true) {
  const c = classify(q);
  if (!c) return;
  let list = [];
  if (c.kind === 'code' || c.kind === 'chars') {
    const seen = new Set();
    const add = ch => { for (const r of S.byChar.get(ch) || []) if (!seen.has(r.id)) { seen.add(r.id); list.push(r); } };
    for (const ch of c.chars) {
      add(ch);
      if (c.kind === 'chars') for (const [t, d] of parseRel(S.rel[ch])) if (S.set.rel.includes(t)) add(d);
    }
  } else if (c.kind === 'stroke') {
    list = S.recs.filter(r => r.ord.startsWith(c.seq) || (r.ordo && r.ordo !== r.ord && r.ordo.startsWith(c.seq)))
      .sort((a, b) => a.tsc - b.tsc || a.pos - b.pos);
  } else if (c.kind === 'total') {
    list = S.recs.filter(r => r.tsc === c.n).sort((a, b) => a.rad - b.rad || a.sc - b.sc || a.pos - b.pos);
  } else if (c.kind === 'zhuyin') {
    const tone = [...c.q].find(ch => ZY_TONES.includes(ch));
    const strip = t => t.replace(/[ˊˇˋ˙ˉ]/g, '');
    const base = strip(c.q);
    const match = t => (tone ? t === c.q : strip(t) === base);
    const first = r => match(r.zyToks[0] || '');
    list = S.recs.filter(r => r.zyToks.some(match)).sort((a, b) => (first(b) - first(a)) || a.pos - b.pos);
  } else if (c.kind === 'pinyin') {
    const want = c.py.tone ? c.py.base + c.py.tone : null;
    const match = t => (want ? t === want : t.replace(/\d/g, '') === c.py.base);
    const first = r => match(r.pyToks[0] || '');
    list = S.recs.filter(r => r.pyToks.some(match)).sort((a, b) => (first(b) - first(a)) || a.pos - b.pos);
  }
  S.results = { q, title: c.label.replace(/（.*$/, ''), list };
  S.resShown = 0;
  renderResults();
  if (push) setHash(`q=${encodeURIComponent(q)}`, true);
  if (list.length === 1) { openChar(list[0]); return; }
  showTab('res');
  openSide(true);
  if (!list.length) toast('没有找到');
}
function renderResults() {
  const R = S.results, box = $('#resList');
  $('#tab-res').replaceChildren('检索', R ? el('span', { class: 'n' }, R.list.length) : '');
  if (!R) {
    $('#resTitle').textContent = '尚未检索';
    box.replaceChildren(el('p', { class: 'none' }, '在顶栏检索框输入汉字、拼音、注音、笔顺或 U+ 码。'));
    return;
  }
  $('#resTitle').textContent = `${R.title} · ${R.list.length} 字`;
  if (!R.list.length) { box.replaceChildren(el('p', { class: 'none' }, '没有找到。')); return; }
  if (!S.resShown) box.replaceChildren();
  box.querySelector('.more')?.remove();
  const end = Math.min(R.list.length, S.resShown + RES_STEP);
  for (const r of R.list.slice(S.resShown, end)) {
    const rad = radOf(r);
    box.append(el('a', {
      class: 'hit' + (isVirtual(r) ? ' virtual' : '') + (S.cur === r ? ' cur' : ''), href: `#c=${r.id}`, 'data-id': r.id,
      onclick: e => { e.preventDefault(); openChar(r); },
    },
    el('span', { class: 'c' }, charFace(r, 32)),
    el('span', {}, el('span', { class: 'py' }, prettyPy(r.py) || '—'), el('span', { class: 'rs' }, `${rad.ch}部 ${r.sc} 画${isVirtual(r) ? ' · 虚位' : ''}`)),
    el('span', { class: 'pg' }, pageOf(r))));
  }
  S.resShown = end;
  if (end < R.list.length) box.append(el('button', { class: 'more', onclick: renderResults }, `再显示 ${Math.min(RES_STEP, R.list.length - end)} 个（共 ${R.list.length}）`));
}

/* ------------------------------------------------------------ side */
const sideOverlay = () => innerWidth < 1000 || (document.body.classList.contains('scan-open') && innerWidth < 1500);
function openSide(on) {
  document.body.classList.toggle('side-open', on);
  $('#btn-side').setAttribute('aria-expanded', String(on));
  $('#scrim').hidden = !(on && sideOverlay());
}
function showTab(t) {
  for (const k of ['rad', 'res', 'toc']) {
    $(`#tab-${k}`).setAttribute('aria-selected', String(k === t));
    $(`#pane-${k}`).hidden = k !== t;
  }
  if (t === 'rad') renderRadPane();
  if (t === 'toc') renderToc();
}
function renderRadPane() {
  const pane = $('#pane-rad');
  if (S.selRad < 0) {
    if (pane.dataset.mode === 'all') return markRadGrid();
    pane.dataset.mode = 'all';
    pane.replaceChildren();
    let last = 0, grid = null;
    for (const r of S.radicals) {
      if (r.strokes !== last) { pane.append(el('h4', {}, `${r.strokes} 画`)); grid = el('div', { class: 'radgrid' }); pane.append(grid); last = r.strokes; }
      grid.append(el('button', { 'data-r': r.i, title: `第 ${r.i + 1} 部 · ${r.ch}部 · ${r.recs.length} 字`, onclick: () => pickRadical(r.i) }, r.ch));
    }
    return markRadGrid();
  }
  const rad = S.radicals[S.selRad];
  if (pane.dataset.mode !== 'r' + rad.i) {
    pane.dataset.mode = 'r' + rad.i;
    pane.replaceChildren(el('div', { class: 'rad-head' },
      el('b', {}, rad.ch), el('span', {}, `第 ${rad.i + 1} 部 · ${rad.strokes} 画 · ${rad.recs.length} 字`),
      el('button', { onclick: () => { S.selRad = -1; renderRadPane(); } }, '全部部首')));
    const groups = new Map();
    for (const r of rad.recs) { if (!groups.has(r.sc)) groups.set(r.sc, []); groups.get(r.sc).push(r); }
    for (const k of [...groups.keys()].sort((a, b) => a - b)) {
      pane.append(el('h4', {}, `余 ${k} 画`), el('div', { class: 'chargrid' }, groups.get(k).map(r => el('a', {
        href: `#c=${r.id}`, 'data-id': r.id, class: isVirtual(r) ? 'virtual' : '',
        title: `${label(r)} ${prettyPy(r.py).split(' ')[0] || ''} · 第 ${pageOf(r)} 页${isVirtual(r) ? ' · 虚位字' : ''}`,
        onclick: e => { e.preventDefault(); openChar(r); if (sideOverlay()) openSide(false); },
      }, charFace(r, 26)))));
    }
  }
  markCur(pane);
}
function markRadGrid() {
  const cur = S.cur ? S.cur.rad : -1;
  $$('#pane-rad .radgrid button').forEach(b => b.classList.toggle('cur', +b.dataset.r === cur));
}
function markCur(box) {
  let hit = null;
  $$('[data-id]', box).forEach(a => { const on = S.cur && +a.dataset.id === S.cur.id; a.classList.toggle('cur', on); if (on) hit = a; });
  if (hit) hit.scrollIntoView({ block: 'nearest' });
}
function pickRadical(i) {
  S.selRad = i;
  renderRadPane();
  setHash(`r=${i}`, true);
}
function renderToc() {
  const pane = $('#pane-toc');
  if (!pane.childElementCount) {
    const chip = p => el('a', { href: `#p=${p}`, 'data-p': p }, p);
    const range = (a, b) => Array.from({ length: b - a + 1 }, (_, k) => a + k);
    pane.append(el('h4', {}, `卷首 · 序、凡例、等韵、总目（1–${S.firstBody - 1}）`),
      el('div', { class: 'pagegrid' }, range(1, S.firstBody - 1).map(chip)));
    let last = 0, grid = null;
    for (const r of S.radicals) {
      if (r.strokes !== last) { pane.append(el('h4', {}, `${r.strokes} 画部首`)); grid = el('div', { class: 'toc-rad' }); pane.append(grid); last = r.strokes; }
      grid.append(el('a', { href: `#p=${r.start}`, 'data-p': r.start, 'data-r': r.i, title: `${r.ch}部 起于第 ${r.start} 页` }, el('b', {}, r.ch), r.start));
    }
    pane.append(el('h4', {}, `附录 · 补遗、备考、检字（${S.lastBody + 1}–${S.pages}）`),
      el('div', { class: 'pagegrid' }, range(S.lastBody + 1, S.pages).map(chip)));
  }
  // current: the page chip, or the radical the current page belongs to
  const p = S.view === 'page' ? S.page : S.cur ? pageOf(S.cur) : 0;
  const rad = S.cur && S.view !== 'page' ? S.cur.rad : radicalAtPage(p)?.i;
  let hit = null;
  $$('#pane-toc a').forEach(a => {
    const on = a.dataset.r !== undefined ? +a.dataset.r === rad : +a.dataset.p === p;
    a.classList.toggle('cur', on);
    if (on) hit = a;
  });
  if (hit) hit.scrollIntoView({ block: 'nearest' });
}

/* ------------------------------------------------------------ views */
function setView(v) {
  S.view = v;
  document.body.classList.toggle('is-home', v === 'home');
  document.body.classList.toggle('is-page', v === 'page');
  updateScan();
  window.scrollTo(0, 0);
}
function setWhere(...kids) { $('#where').replaceChildren(...kids); }
function setJump(p) { const j = $('#jump'); j.value = p ? String(p) : ''; }

function renderHome() {
  setView('home');
  setWhere();
  setJump('');
  const last = S.byId.get(+localStorage.getItem('kx.last'));
  let lastStroke = 0, row = null;
  const table = el('div', { class: 'radtable' });
  for (const r of S.radicals) {
    if (r.strokes !== lastStroke) { row = el('div', { class: 'rs' }); table.append(el('span', { class: 'sn' }, `${r.strokes} 画`), row); lastStroke = r.strokes; }
    row.append(el('a', { href: `#r=${r.i}`, title: `${r.ch}部 · ${r.recs.length} 字` }, r.ch));
  }
  const way = (t, ex, d) => el('li', {}, el('b', {}, t), d, ' ', ex.map(q => el('a', { href: `#q=${encodeURIComponent(q)}` }, el('code', {}, q))).reduce((a, x) => (a.length ? [...a, '　', x] : [x]), []));
  $('#main').replaceChildren(el('div', { class: 'home' },
    el('h1', { class: 'slip' }, '康熙字典', el('small', {}, '同文書局石印本')),
    el('div', { class: 'home-body' },
      el('p', { class: 'lede' }, '《康熙字典》清张玉书、陈廷敬等奉敕编，康熙五十五年（1716）成书，收字四万七千余，按二百一十四部排列。',
        '此本据 UniHan《康熙字典》电子版（2000）所收同文書局石印本，', `共 ${S.recs.length.toLocaleString()} 字头、${S.pages} 页；`,
        '字条图像与原书整页对照，原书页取自 Wikimedia Commons（中华书局 1958 年影印本）。'),
      last ? el('a', { class: 'resume', href: `#c=${last.id}` }, '接着读', el('b', {}, charFace(last, 22)), el('span', {}, `${radOf(last).ch}部 · 第 ${pageOf(last)} 页`)) : null,
      el('h2', {}, '查字', el('small', {}, '顶栏检索框一框通用，按 / 聚焦')),
      el('ul', { class: 'ways' },
        way('汉字', ['龜', '说'], '可输入多字；按设置里的关联代换一并查出繁简、异体等。'),
        way('拼音 · 注音', ['zhong1', 'lǜ', 'ㄓㄨㄥ'], '不带声调则不限声调。'),
        way('笔顺', ['31', '一丨丿'], '按书写顺序输入笔画（1 横 2 竖 3 撇 4 点 5 折），前缀匹配。'),
        way('笔画 · 编码', ['9画', 'U+20000'], '总笔画，或 Unicode 码位。')),
      el('h2', {}, '部首', el('small', {}, '二百一十四部')),
      table,
      el('div', { class: 'about' },
        el('h2', {}, '关于'),
        el('p', {}, '数据由光盘 UniHan KANGXI 1.0（2000-10-1）解密导出：字头索引、读音、笔顺、关联字、日文读音，字条与整页图像。',
          '光盘未编码的扩展 B 字，其内码 2-XXXX 即 U+2XXXX。原书页用 Wikimedia Commons 上的两种扫描：中华书局 1958 年影印本（SSID-10035931，全 1683 页，默认）与同文書局本 6 册（SSID-12848503…08，缺 80 页），可在设置里切换。',
          '“地区字形”用思源宋体（Source Han Serif）与 Jigmo 字体显示，与光盘字形图并列，不替代原图。')))));
}

function openChar(r, push = true) {
  S.cur = r;
  S.scanPage = pageOf(r);
  S.scanZoom = false;
  try { localStorage.setItem('kx.last', r.id); } catch (e) { /* private mode */ }
  setView('entry');
  renderEntry(r);
  if (push) setHash(`c=${r.id}`);
  if (!$('#pane-rad').hidden) { if (S.selRad !== r.rad) S.selRad = r.rad; renderRadPane(); }
  if (!$('#pane-toc').hidden) renderToc();
  markCur($('#resList'));
}
// the next (d = 1) or previous (d = -1) headword in book order, skipping virtual ones
// (they are not in the book); S.recs is sorted by position
function bookNeighbour(r, d) {
  for (let i = r.pos + d; i >= 0 && i < S.recs.length; i += d) if (!isVirtual(S.recs[i])) return S.recs[i];
  return null;
}
function step(d) {
  if (S.view === 'page') return openPage(S.page + d);
  if (S.view !== 'entry') return;
  const q = bookNeighbour(S.cur, d);
  if (q) openChar(q);
}
function renderEntry(r) {
  const rad = radOf(r);
  const py = prettyPy(r.py);
  setWhere(el('b', {}, charFace(r, 18)), `${rad.ch}部 · 余 ${r.sc} 画${py ? ' · ' + py.split(' ')[0] : ''}`);
  setJump(r.kxi);

  // info column
  const rows = [];
  const add = (k, ...v) => rows.push(el('dt', {}, k), el('dd', {}, ...v));
  add('Unicode', ucode(r));
  if (r.gbk) add('GBK', r.gbk);
  if (r.big5) add('Big5', r.big5);
  add('康熙页码', el('a', { href: `#p=${pageOf(r)}` }, `第 ${pageOf(r)} 页`), ` · ${r.kxi}`);
  if (r.fix) add('校正', el('span', { class: 'fix' }, FIX_NAMES[r.fix]), el('br'), el('small', { class: 'fixn' }, r.fixn));
  add('部首', `${rad.ch}部（第 ${r.rad + 1} 部）· 余 ${r.sc} 画 · 共 ${r.tsc} 画`);
  if (r.radn && (r.radn !== rad.ch || r.tscn !== r.tsc)) add('新字形', `${r.radn}部 · 余 ${r.scn} 画 · 共 ${r.tscn} 画`);
  if (r.py) add('拼音', py);
  if (r.zy) add('注音', r.zy);
  if (r.ord) add('笔顺', el('span', { class: 'ord' }, ordStr(r.ord)));
  if (r.ordo && r.ordo !== r.ord) add('笔顺（旧）', el('span', { class: 'ord' }, ordStr(r.ordo)));

  const wstext = el('section', { class: 'wstext' });
  if (!isVirtual(r)) showText(r, wstext);
  const info = [
    wstext,
    el('h3', {}, '字形'),
    el('div', { class: 'glyphs' },
      // the character in the reader's own fonts (no web font), then the disc's two glyph images
      r.ch ? el('figure', {}, el('span', { class: 'sys' }, r.ch), el('figcaption', {}, '系统字形')) : null,
      r.gly ? el('figure', {}, el('img', { class: 'ink-img', src: glyphUrl(r, 'old'), alt: '' }), el('figcaption', {}, 'CD旧字形')) : null,
      r.gly ? el('figure', {}, el('img', { class: 'ink-img', src: glyphUrl(r, 'new'), alt: '' }), el('figcaption', {}, 'CD新字形')) : null,
      STALE_GLYPHS[r.ch] ? el('p', { class: 'src' }, staleNote(r.ch, '系统字体若按旧字表制作，系统字形可能画作另一形。')) : null),
    el('h3', {}, '信息'), el('dl', {}, rows),
  ];
  if (r.ch) info.push(el('h3', {}, '地区字形'), regionalForms(r));
  const rel = parseRel(r.ch && S.rel[r.ch]);
  if (rel.length) {
    const groups = {};
    for (const [t, c] of rel) (groups[t] = groups[t] || []).push(c);
    const dl = el('dl');
    for (const t of Object.keys(REL_NAMES)) if (groups[t]) {
      dl.append(el('dt', {}, REL_NAMES[t]), el('dd', {}, groups[t].map(c => (isPUA(c)
        ? el('span', { class: 'pua', title: `光盘私用区字符 U+${c.codePointAt(0).toString(16).toUpperCase()}，无字形可显示` }, '〔私用区〕')
        : el('a', { class: 'ch', href: `#q=${encodeURIComponent(c)}`, title: `查「${c}」` }, c)))));
    }
    info.push(el('h3', {}, '关联字'), dl);
  }
  const jp = r.ch && S.jp[r.ch];
  if (jp) {
    const dl = el('dl');
    ['音读', '音读（其他）', '训读', '名乘'].forEach((k, i) => { if (jp[i]) dl.append(el('dt', {}, k), el('dd', {}, jp[i])); });
    info.push(el('h3', {}, '日文读音'), dl);
  }

  // the entry slip
  let slip;
  if (r.img) {
    const img = el('img', { class: 'ink-img', src: entryUrl(r), alt: `《康熙字典》${label(r)} 字条` });
    img.addEventListener('load', () => img.style.setProperty('--w', img.naturalWidth));
    slip = el('figure', { class: 'slipcard' }, img, el('figcaption', { class: 'cap' }, `第 ${pageOf(r)} 页 · ${r.kxi}（修版）`));
  } else if (isVirtual(r)) {
    slip = el('div', { class: 'slipcard none' }, '虚位字：原书未收此字，', el('br'),
      `按第 ${pageOf(r)} 页的虚拟位置（${r.kxi}）编入。`);
  } else {
    // a headword the book has but the disc lacked or filed as virtual: no entry image
    slip = el('div', { class: 'slipcard none' }, '光盘无此条字条图像。', el('br'),
      `原书在第 ${pageOf(r)} 页（${r.kxi}），`, el('a', { href: `#p=${pageOf(r)}` }, '看整页'), '。');
  }

  // neighbours in book order, whichever list the headword was opened from
  const nb = (q, cls, tag) => q && el('a', { class: cls, href: `#c=${q.id}`, onclick: e => { e.preventDefault(); openChar(q); } },
    el('small', {}, tag), el('b', {}, charFace(q, 26)), ' ', el('small', {}, `${radOf(q).ch}部 ${q.sc} 画 · 第 ${pageOf(q)} 页`));

  $('#main').replaceChildren(el('article', { class: 'entry' },
    el('header', { class: 'e-head' },
      el('h1', {}, r.ch && !isExtB(r) ? r.ch : charFace(r, 52)),
      el('div', { class: 'sum' }, el('b', {}, py || '—'), `${rad.ch}部 · 余 ${r.sc} 画 · 共 ${r.tsc} 画 · 第 ${pageOf(r)} 页`,
        isVirtual(r) ? el('span', { class: 'vt' }, '虚位') : null),
      el('div', { class: 'tools' },
        r.img ? el('button', { class: 'btn', onclick: copyImage, title: '复制字条图像' }, '复制字条') : null,
        r.ch ? el('button', { class: 'btn', onclick: () => copyText(r.ch), title: '复制这个字' }, '复制字') : null,
        el('a', { class: 'btn', href: `#p=${pageOf(r)}`, title: '在正文中看整页' }, '整页'))),
    el('nav', { class: 'pagestrip', 'aria-label': '本页字头' },
      el('a', { class: 'pg', href: `#p=${pageOf(r)}`, title: '看整页（P）' }, `第 ${pageOf(r)} 页`), pageChars(pageOf(r))),
    el('div', { class: 'e-body' }, slip, el('div', { class: 'info' }, info)),
    el('nav', { class: 'e-foot' },
      nb(bookNeighbour(r, 1), 'next', '下一字 ←'),
      nb(bookNeighbour(r, -1), 'prev', '→ 上一字'))));
}
async function copyImage() {
  const img = $('.slipcard img');
  try {
    const blob = await fetch(img.src).then(r => r.blob());
    await navigator.clipboard.write([new ClipboardItem({ [blob.type || 'image/png']: blob })]);
    toast('已复制字条图像');
  } catch (e) { toast('浏览器不允许复制图像，请右键图像复制'); }
}
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); toast(`已复制「${t}」`); } catch (e) { toast('无法复制'); }
}

// the headwords printed on page p (no virtual ones), as chips; the current one marked
function pageChars(p) {
  const recs = (S.byPage.get(p) || []).filter(r => !isVirtual(r));
  return recs.length ? el('div', { class: 'pagechars' }, recs.map(r => el('a', {
    href: `#c=${r.id}`, title: `${label(r)} ${r.kxi}`, class: S.cur === r ? 'cur' : '',
    onclick: e => { e.preventDefault(); openChar(r); },
  }, charFace(r, 22)))) : null;
}
function openPage(p, push = true) {
  p = Math.max(1, Math.min(S.pages, p | 0));
  S.page = p;
  setView('page');
  setWhere(el('b', {}, `第 ${p} 页`), pageLabel(p));
  setJump(p);
  const box = el('div', { class: 'pageimg' }), img = el('img');
  const note = el('span', { class: 'src' });
  loadPage(img, box, p, true, n => note.replaceChildren('图像：', n));
  box.append(img);
  img.addEventListener('click', () => box.classList.toggle('zoom'));
  const nav = (q, t) => el('button', { class: 'btn', disabled: q < 1 || q > S.pages, onclick: () => openPage(q) }, t);
  $('#main').replaceChildren(el('section', { class: 'pageview' },
    el('header', { class: 'pv-head' }, el('h1', {}, `第 ${p} 页`), el('span', {}, pageLabel(p)), el('span', { class: 'sp' }),
      nav(p + 1, '‹ 下一页'), nav(p - 1, '上一页 ›'), note),
    pageChars(p),
    box,
    el('nav', { class: 'pv-nav' }, nav(p + 1, '‹ 下一页'), nav(p - 1, '上一页 ›'))));
  if (push) setHash(`p=${p}`);
  if (!$('#pane-toc').hidden) renderToc();
}

/* ------------------------------------------------------------ 原书页 panel */
function scanWanted() { return S.view === 'entry' && S.set.scan !== false; }
function updateScan() {
  const on = scanWanted();
  $('#scan').hidden = !on;
  document.body.classList.toggle('scan-open', on);
  $('#btn-scan').setAttribute('aria-pressed', String(S.set.scan !== false));
  $('#btn-scan').disabled = S.view !== 'entry';
  if (on) renderScan();
  if (document.body.classList.contains('side-open')) $('#scrim').hidden = !sideOverlay();
}
function renderScan() {
  const p = S.scanPage;
  if (!p) return;
  $('#scan-title').textContent = `第 ${p} 页 · ${pageLabel(p)}`;
  $('#scan-prev').disabled = p >= S.pages;
  $('#scan-next').disabled = p <= 1;
  const box = $('#scan-img-box'), img = $('#scanImg');
  box.classList.toggle('zoom', S.scanZoom);
  const key = `${p}/${S.scanZoom}/${S.set.ed}`;
  if (img.dataset.key !== key) {
    img.dataset.key = key;
    loadPage(img, box, p, S.scanZoom, n => $('#scan-links').replaceChildren(n, el('a', { href: `#p=${p}` }, '在正文看整页')));
  }
  const chips = pageChars(p);
  $('#scan-meta').replaceChildren(...(chips ? [el('div', { class: 'lab' }, '本页字头'), chips] : []));
}

/* ------------------------------------------------------------ routing */
let hashLock = false;
function setHash(h, replace = false) {
  if (location.hash.slice(1) === h) return;
  hashLock = true;
  if (replace) history.replaceState(null, '', '#' + h); else location.hash = h;
  if (replace) hashLock = false;
}
function route() {
  if (hashLock) { hashLock = false; return; }
  const h = new URLSearchParams(location.hash.slice(1));
  if (h.has('c')) { const r = S.byId.get(+h.get('c')); if (r) return openChar(r, false); }
  if (h.has('p')) return openPage(+h.get('p'), false);
  if (h.has('q')) { $('#q').value = h.get('q'); runSearch(h.get('q'), false); if (S.view === 'home') renderHome(); return; }
  if (h.has('r')) {
    S.selRad = Math.max(0, Math.min(213, +h.get('r')));
    showTab('rad'); openSide(true);
    const rad = S.radicals[S.selRad];
    if (rad.recs.length) return openChar(rad.recs.find(r => !isVirtual(r)) || rad.recs[0], false);
  }
  renderHome();
}

/* ------------------------------------------------------------ wire up */
function updateAssist() {
  const c = classify($('#q').value);
  $('#as-hint').replaceChildren(...(c ? ['按 ', el('b', {}, c.label), ' 检索，Enter 执行'] : ['输入汉字、拼音（zhong1）、注音、笔顺（12345 或 一丨丿丶乛）、“9画”或 U+4E00']));
}
function insertQ(t) {
  const q = $('#q');
  q.value = t === '⌫' ? [...q.value].slice(0, -1).join('') : q.value + t;
  q.focus();
  updateAssist();
}
function wire() {
  // search box and its keypads
  const q = $('#q'), assist = $('#assist');
  $('#as-strokes').append(...Object.entries(STROKE).map(([d, c]) => el('button', { type: 'button', title: `${d}`, onmousedown: e => e.preventDefault(), onclick: () => insertQ(c) }, c)));
  $('#as-zy').append(...[...ZHUYIN + ZY_TONES].map(c => el('button', { type: 'button', onmousedown: e => e.preventDefault(), onclick: () => insertQ(c) }, c)));
  $('#assist .mini').addEventListener('mousedown', e => e.preventDefault());
  $('#assist .mini').addEventListener('click', () => insertQ('⌫'));
  q.addEventListener('focus', () => { assist.hidden = false; updateAssist(); });
  q.addEventListener('blur', () => { assist.hidden = true; });
  q.addEventListener('input', updateAssist);
  $('#searchForm').addEventListener('submit', e => { e.preventDefault(); if (q.value.trim()) { runSearch(q.value); q.blur(); } });

  // page / position jump
  const jump = $('#jump');
  jump.addEventListener('focus', () => jump.select());
  jump.addEventListener('keydown', e => {
    if (e.key === 'Escape') { jump.blur(); return; }
    if (e.key !== 'Enter') return;
    const v = jump.value.trim();
    let ok = false;
    if (/^\d{1,4}$/.test(v) && +v >= 1 && +v <= S.pages) { openPage(+v); ok = true; }
    else if (/^\d{1,4}\.\d{3}$/.test(v)) { const r = S.byKxi.get(v.padStart(8, '0')); if (r) { openChar(r); ok = true; } }
    if (ok) jump.blur();
    else { jump.classList.remove('bad'); void jump.offsetWidth; jump.classList.add('bad'); toast('页码 1–' + S.pages + '，或位置号如 1447.250'); }
  });

  // side
  $('#btn-side').addEventListener('click', () => openSide(!document.body.classList.contains('side-open')));
  $('#scrim').addEventListener('click', () => openSide(false));
  for (const k of ['rad', 'res', 'toc']) $(`#tab-${k}`).addEventListener('click', () => showTab(k));
  $('#resClose').addEventListener('click', () => { S.results = null; renderResults(); });

  // 原书页 panel
  $('#btn-scan').addEventListener('click', () => { S.set.scan = S.set.scan === false; saveSettings(); updateScan(); });
  $('#scan-close').addEventListener('click', () => { S.set.scan = false; saveSettings(); updateScan(); });
  // a Chinese book turns right-to-left: ‹ is the next page
  $('#scan-prev').addEventListener('click', () => { S.scanPage = Math.min(S.pages, S.scanPage + 1); renderScan(); });
  $('#scan-next').addEventListener('click', () => { S.scanPage = Math.max(1, S.scanPage - 1); renderScan(); });
  $('#scanImg').addEventListener('click', () => { S.scanZoom = !S.scanZoom; renderScan(); });

  // settings
  const pop = $('#settings');
  $('#btn-set').addEventListener('click', e => { e.stopPropagation(); pop.hidden = !pop.hidden; $('#btn-set').setAttribute('aria-expanded', String(!pop.hidden)); });
  document.addEventListener('click', e => { if (!pop.hidden && !pop.contains(e.target)) { pop.hidden = true; $('#btn-set').setAttribute('aria-expanded', 'false'); } });
  $$('#theme-ctl button').forEach(b => b.addEventListener('click', () => { S.set.theme = b.dataset.theme; saveSettings(); applySettings(); }));
  $$('#size-ctl button').forEach(b => b.addEventListener('click', () => { S.set.size = +b.dataset.size; saveSettings(); applySettings(); }));
  $$('#ed-ctl button').forEach(b => b.addEventListener('click', () => {
    S.set.ed = b.dataset.ed;
    saveSettings(); applySettings();
    if (S.view === 'page') openPage(S.page, false); else if (S.view === 'entry') renderScan();
  }));
  $$('#rel-opts input').forEach(i => i.addEventListener('change', () => {
    S.set.rel = $$('#rel-opts input').filter(x => x.checked).map(x => x.value).join(''); saveSettings();
  }));

  // keyboard: / search, T side, I panel; ← next, → previous (a Chinese book turns right-to-left)
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { pop.hidden = true; if (sideOverlay()) openSide(false); }
    if (e.target.matches('input, textarea') || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === '/') { e.preventDefault(); q.focus(); }
    else if (e.key === 't' || e.key === 'T') openSide(!document.body.classList.contains('side-open'));
    else if ((e.key === 'i' || e.key === 'I') && S.view === 'entry') $('#btn-scan').click();
    else if ((e.key === 'p' || e.key === 'P') && S.view === 'entry') openPage(pageOf(S.cur));
    else if (e.key === 'ArrowLeft') { e.preventDefault(); step(1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); step(-1); }
  });
  window.addEventListener('hashchange', route);
  window.addEventListener('resize', () => { if (document.body.classList.contains('side-open')) $('#scrim').hidden = !sideOverlay(); });
}

(async function main() {
  loadSettings();
  applySettings();
  wire();
  try {
    await load();
  } catch (e) {
    $('#main').replaceChildren(el('p', { class: 'msg' }, '数据载入失败：请用 python3 -m http.server -d web 启动后访问。'));
    console.error(e);
    return;
  }
  showTab('rad');
  if (innerWidth >= 1500) openSide(true);
  route();
})();
