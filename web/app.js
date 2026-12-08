'use strict';
/* 康熙字典 网页版 — static front end. Data built by build_web.py. */

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const PAGE_SIZE = 240;
const STROKE = { 1: '一', 2: '丨', 3: '丿', 4: '丶', 5: '乛' };
const REL_NAMES = { F: '简繁', Y: '正异', O: '新旧·中日', G: '古今', T: '通假', E: '正讹' };
const ZHUYIN = 'ㄅㄆㄇㄈㄉㄊㄋㄌㄍㄎㄏㄐㄑㄒㄓㄔㄕㄖㄗㄘㄙㄧㄨㄩㄚㄛㄜㄝㄞㄟㄠㄡㄢㄣㄤㄥㄦ';
const ZY_TONES = 'ˊˇˋ˙';

const S = {
  recs: [], byId: new Map(), byChar: new Map(), byPage: new Map(), bookPos: new Map(),
  radicals: [], pages: 0, rel: {}, jp: {},
  results: { title: '', list: [], page: 0 },
  cur: null, ctx: null, ctxIdx: -1,
  page: 75, src: 'clean', psrc: 'clean', czoom: 'fit', pzoom: 'fit', commons: null,
  rad: -1, seq: '',
};

/* ------------------------------------------------------------ helpers */
const pad = (n, w) => String(n).padStart(w, '0');
const glyphUrl = (r, form = 'old') => `img/glyphs/${pad(r.id, 5)}_${form}.png`;
const entryUrl = (r, src = S.src) => `img/entries/${src}/${pad(r.id, 5)}.png`;
const pageUrl = (p, src) => `img/pages/${src}/${pad(p, 4)}.png`;
const PAGE_W = 1390;  // reference width of a book page (local scans) for zoom levels

/* Wikimedia Commons scan of the same 同文書局 lithograph (see commons_align.py) */
function commonsPage(p) {
  const m = S.commons && S.commons.pages[p];
  if (!m) return null;
  const f = S.commons.files[m[0] - 1], q = f.path.split('/')[2];
  const w = S.pzoom === 1 ? 1280 : 960;  // standard thumbnail widths; scans are 1424 px wide
  return {
    url: `https://thumb.wikimedia.org/wikipedia/commons/thumb/${f.path}/page${m[1]}-${w}px-${q}.jpg`,
    file: `https://commons.wikimedia.org/w/index.php?title=File:${q}&page=${m[1]}`,
    label: `${f.name} 第 ${m[1]} 页`,
  };
}
// load the first source that works: [{url, note}] in order of preference
function loadImage(img, sources, onUse) {
  let i = 0;
  const next = () => {
    if (i >= sources.length) { img.onerror = null; return; }
    const s = sources[i++];
    img.onerror = next;
    img.src = s.url;
    onUse(s);
  };
  next();
}
const pageOf = r => parseInt(r.kxi.slice(0, 4), 10);
const isVirtual = r => !r.kxi.endsWith('0');
const isExtB = r => !!r.ch && r.ch.codePointAt(0) > 0xffff;
const label = r => r.ch || `〔${r.uc}〕`;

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

const TONE_MARK = { a: 'āáǎà', e: 'ēéěè', i: 'īíǐì', o: 'ōóǒò', u: 'ūúǔù', 'ü': 'ǖǘǚǜ' };
function prettySyl(s) {
  const m = /^([A-Z]+)([1-5]?)$/.exec(s);
  if (!m) return s.toLowerCase();
  let w = m[1].toLowerCase().replace(/v/g, 'ü');
  const t = +m[2];
  if (!t || t === 5) return w;
  let idx = w.search(/[ae]/);
  if (idx < 0) idx = w.indexOf('ou');
  if (idx < 0) { for (let i = w.length - 1; i >= 0; i--) if ('iouü'.includes(w[i])) { idx = i; break; } }
  if (idx < 0) return w;
  return w.slice(0, idx) + TONE_MARK[w[idx]][t - 1] + w.slice(idx + 1);
}
const prettyPy = py => py.split(' ').filter(Boolean).map(tok => (tok.match(/[A-Z]+[1-5]?/g) || [tok]).map(prettySyl).join('')).join(' ');
const ordStr = o => [...o].map(c => STROKE[c] || c).join('');

function setStatus(t) { $('#status').textContent = t; }

/* ------------------------------------------------- regional glyph forms */
// The disc's own glyph images stay as they are; this adds renderings of the character in
// present-day fonts. BMP headwords: Source Han Serif subset (fonts/fonts.css, family
// "KX Han Serif") whose locl feature picks the regional form from the lang attribute, as
// opencc.js.org/glyphs does; regions sharing a form are merged (data/variants.json).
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
function regionalForms(r) {
  const fig = (attrs, cap) => el('figure', {}, el('span', { class: 'modern', ...attrs }, r.ch), el('figcaption', {}, cap));
  if (isExtB(r)) {
    loadJigmo();
    return el('div', { class: 'glyphs regional' },
      ...['Jigmo', 'Jigmo SC', 'Jigmo TC'].map(f => fig({ style: `font-family:"${f}"` }, f)),
      el('p', { class: 'src' }, 'Jigmo 字体（CC0），经 jigmo-webfonts CDN 加载'));
  }
  const groups = (S.variants[r.ch] || 'STHJK').split('|');
  return el('div', { class: 'glyphs regional' },
    ...groups.map(g => fig({ lang: REGIONS[g[0]][0] }, [...g].map(k => REGIONS[k][1]).join('·'))),
    el('p', { class: 'src' }, groups.length > 1 ? '思源宋体（Source Han Serif）各地区字形' : '思源宋体：各地区字形相同'));
}

/* ------------------------------------------------------------ load */
async function load() {
  const [idx, meta, commons, variants] = await Promise.all([
    fetch('data/index.json').then(r => r.json()),
    fetch('data/meta.json').then(r => r.json()),
    fetch('data/commons.json').then(r => (r.ok ? r.json() : null)).catch(() => null),
    fetch('data/variants.json').then(r => (r.ok ? r.json() : {})).catch(() => ({})),
  ]);
  S.commons = commons;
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
    if (r.ch) { if (!S.byChar.has(r.ch)) S.byChar.set(r.ch, []); S.byChar.get(r.ch).push(r); }
    const p = pageOf(r);
    if (!S.byPage.has(p)) S.byPage.set(p, []);
    S.byPage.get(p).push(r);
  }
  S.radicals = meta.radicals.map(([ch, strokes, start], i) => ({ ch, strokes, start, i }));
  S.pages = meta.pages; S.rel = meta.relations; S.jp = meta.japanese;
  setStatus(`共 ${S.recs.length.toLocaleString()} 字头 · ${S.pages} 页`);
}

/* ------------------------------------------------------------ views & modes */
function showMode(m) {
  $$('.modes button').forEach(b => b.classList.toggle('on', b.dataset.mode === m));
  $$('.panel').forEach(p => { p.hidden = p.id !== 'panel-' + m; });
  const f = { input: '#q-input', sound: '#q-sound' }[m];
  if (f) $(f).focus();
}
function showView(v) {
  $$('.views button').forEach(b => b.classList.toggle('on', b.dataset.view === v));
  $$('.view').forEach(s => { s.hidden = s.id !== 'v-' + v; });
  S.view = v;
}

/* ------------------------------------------------------------ results */
function setResults(title, list) {
  S.results = { title, list, page: 0 };
  if (list.length === 1) { openChar(list[0], list, 0); renderResults(); return; }
  renderResults();
  showView('results');
}
function renderResults() {
  const { title, list, page } = S.results;
  $('#res-title').textContent = list.length ? `${title} · ${list.length} 字` : `${title} · 无结果`;
  const grid = $('#res-grid');
  grid.replaceChildren();
  const start = page * PAGE_SIZE, slice = list.slice(start, start + PAGE_SIZE);
  const frag = document.createDocumentFragment();
  slice.forEach((r, k) => {
    frag.append(el('button', {
      class: 'cell' + (isVirtual(r) ? ' virtual' : ''), title: `${label(r)}  ${r.uc}  第${pageOf(r)}页`,
      onclick: () => openChar(r, list, start + k),
    },
    r.gly ? el('img', { src: glyphUrl(r), alt: r.ch || r.uc, loading: 'lazy', width: 56, height: 56 }) : el('span', { class: 'uni' }, label(r)),
    el('span', { class: 'py' }, prettyPy(r.py).split(' ')[0] || ' '),
    el('span', { class: 'pg' }, r.kxi)));
  });
  grid.append(frag);
  const pg = $('#res-pager');
  pg.replaceChildren();
  const n = Math.ceil(list.length / PAGE_SIZE);
  if (n > 1) {
    const go = p => { S.results.page = p; renderResults(); window.scrollTo(0, 0); };
    pg.append(el('button', { disabled: page === 0, onclick: () => go(page - 1) }, '‹ 上一屏'),
      el('span', {}, `${page + 1} / ${n}`),
      el('button', { disabled: page >= n - 1, onclick: () => go(page + 1) }, '下一屏 ›'));
  }
}
const byBook = (a, b) => a.pos - b.pos;

/* ------------------------------------------------------------ input search */
function parseRel(s) {
  const out = [];
  if (!s) return out;
  const cs = [...s];
  for (let i = 0; i + 1 < cs.length; i += 2) out.push([cs[i], cs[i + 1]]);
  return out;
}
function searchInput(q) {
  q = q.trim();
  if (!q) return;
  let chars = [];
  const um = q.match(/^(?:U\+|u\+|0x)?([0-9A-Fa-f]{4,5})$/);
  if (um && /^(U\+|u\+|0x)/.test(q)) chars = [String.fromCodePoint(parseInt(um[1], 16))];
  else chars = [...q].filter(c => /\S/.test(c));
  const types = new Set($$('#rel-opts input:checked').map(i => i.value));
  const seen = new Set(), list = [];
  const add = (c, via) => {
    for (const r of S.byChar.get(c) || []) if (!seen.has(r.id)) { seen.add(r.id); list.push(r); }
  };
  for (const c of chars) {
    add(c);
    for (const [t, d] of parseRel(S.rel[c])) if (types.has(t)) add(d);
  }
  setResults(`输入「${q}」`, list);
}

/* ------------------------------------------------------------ radical search */
function buildRadicals() {
  const grid = $('#rad-grid');
  let last = 0;
  for (const r of S.radicals) {
    if (r.strokes !== last) { grid.append(el('span', { class: 'sn' }, r.strokes + '画')); last = r.strokes; }
    grid.append(el('button', { 'data-r': r.i, title: `第${r.i + 1}部 ${r.ch}部（${r.strokes}画）`, onclick: () => pickRadical(r.i) }, r.ch));
  }
}
function pickRadical(i) {
  S.rad = i;
  $$('#rad-grid button').forEach(b => b.classList.toggle('on', +b.dataset.r === i));
  const recs = S.recs.filter(r => r.rad === i);
  const cnt = new Map();
  for (const r of recs) cnt.set(r.sc, (cnt.get(r.sc) || 0) + 1);
  const rest = $('#rad-rest');
  rest.hidden = false;
  rest.replaceChildren(el('span', { class: 'lbl' }, `${S.radicals[i].ch}部 余笔画`));
  const pick = (k, btn) => {
    $$('#rad-rest button').forEach(b => b.classList.toggle('on', b === btn));
    const list = recs.filter(r => k === null || r.sc === k).sort(byBook);
    setResults(`${S.radicals[i].ch}部${k === null ? '' : ' ' + k + '画'}`, list);
  };
  const all = el('button', { onclick: e => pick(null, e.currentTarget) }, '全部', el('small', {}, recs.length));
  rest.append(all);
  for (const k of [...cnt.keys()].sort((a, b) => a - b)) {
    rest.append(el('button', { onclick: e => pick(k, e.currentTarget) }, `${k}画`, el('small', {}, cnt.get(k))));
  }
  pick(null, all);
}
function searchTotal(n) {
  const list = S.recs.filter(r => r.tsc === n).sort((a, b) => a.rad - b.rad || a.sc - b.sc || a.pos - b.pos);
  setResults(`总笔画 ${n}`, list);
}

/* ------------------------------------------------------------ stroke search */
function renderSeq() { $('#seq').textContent = ordStr(S.seq) || ' '; }
function searchStroke() {
  const q = S.seq;
  if (!q) return;
  const list = S.recs.filter(r => r.ord.startsWith(q) || (r.ordo && r.ordo !== r.ord && r.ordo.startsWith(q)))
    .sort((a, b) => a.tsc - b.tsc || a.pos - b.pos);
  setResults(`笔顺「${ordStr(q)}」`, list);
}

/* ------------------------------------------------------------ sound search */
function normPinyin(q) {
  // returns {base, tone} ; accepts zhong1 / zhōng / lv / lü / lu:
  let s = q.trim().toLowerCase().normalize('NFD');
  let tone = 0;
  const marks = { '̄': 1, '́': 2, '̌': 3, '̀': 4 };
  s = s.replace(/[̄́̌̀]/g, m => { tone = marks[m]; return ''; });
  s = s.replace(/ü|u:|ü/g, 'v').normalize('NFC').replace(/ü/g, 'v');
  const m = s.match(/^([a-z]+)([1-5])?$/);
  if (!m) return null;
  return { base: m[1].toUpperCase(), tone: m[2] ? +m[2] : tone };
}
function searchSound(q) {
  q = q.trim().replace(/\s+/g, '');
  if (!q) return;
  let list;
  if (/[ㄅ-ㄩ]/.test(q)) {
    const tone = [...q].find(c => ZY_TONES.includes(c));
    const base = q.replace(/[ˊˇˋ˙ˉ]/g, '');
    const strip = t => t.replace(/[ˊˇˋ˙ˉ]/g, '');
    const hit = r => r.zyToks.some(t => tone ? t === q : strip(t) === base);
    const first = r => tone ? r.zyToks[0] === q : strip(r.zyToks[0] || '') === base;
    list = S.recs.filter(hit).sort((a, b) => (first(b) - first(a)) || a.pos - b.pos);
  } else {
    const p = normPinyin(q);
    if (!p) { setResults(`音读「${q}」（无法识别的拼音）`, []); return; }
    const want = p.tone ? p.base + p.tone : null;
    const match = t => want ? t === want : t.replace(/\d/g, '') === p.base;
    const first = r => match(r.pyToks[0] || '');
    list = S.recs.filter(r => r.pyToks.some(match)).sort((a, b) => (first(b) - first(a)) || a.pos - b.pos);
  }
  setResults(`音读「${q}」`, list);
}
function buildZhuyin() {
  const box = $('#zy-keys');
  for (const c of ZHUYIN + ZY_TONES) box.append(el('button', { type: 'button', onclick: () => { const i = $('#q-sound'); i.value += c; i.focus(); } }, c));
  box.append(el('button', { type: 'button', onclick: () => { $('#q-sound').value = ''; } }, '清'));
}

/* ------------------------------------------------------------ single character */
function openChar(r, ctx = null, idx = -1, push = true) {
  S.cur = r;
  if (ctx) { S.ctx = ctx; S.ctxIdx = idx; }
  else if (!S.ctx || S.ctx[S.ctxIdx] !== r) { S.ctx = S.recs; S.ctxIdx = r.pos; }
  renderChar();
  showView('char');
  if (push) setHash(`c=${r.id}`);
}
function renderChar() {
  const r = S.cur;
  $('#char-empty').hidden = true;
  $('#char-wrap').hidden = false;
  const v = $('#c-viewer');
  v.querySelector('.none')?.remove();
  const img = $('#c-img');
  if (r.img) {
    img.hidden = false;
    img.src = entryUrl(r);
    img.alt = `《康熙字典》${label(r)} 字条`;
    $('#c-copy').disabled = false;
  } else {
    img.hidden = true; img.removeAttribute('src');
    $('#c-copy').disabled = true;
    v.append(el('div', { class: 'none' }, '此字为“虚位字”：原书未收，', el('br'),
      `按康熙字典第 ${pageOf(r)} 页的虚拟位置编入（${r.kxi}）。`, el('br'),
      el('button', { onclick: () => openPage(pageOf(r)) }, '查看该页')));
  }
  applyZoom('c');
  $('#c-prev').disabled = !(S.ctxIdx > 0);
  $('#c-next').disabled = !(S.ctx && S.ctxIdx < S.ctx.length - 1);
  renderInfo(r);
}
function renderInfo(r) {
  const info = $('#c-info');
  const rad = S.radicals[r.rad] || { ch: '?', strokes: 0 };
  const rows = [];
  const add = (k, ...v) => rows.push(el('dt', {}, k), el('dd', {}, ...v));
  add('Unicode', /^[02]-/.test(r.uc) ? `U+${r.uc[0] === '2' ? '2' : ''}${r.uc.slice(2)}` : `未编码（内码 ${r.uc}）`);
  if (r.gbk) add('GBK', r.gbk);
  if (r.big5) add('Big5', r.big5);
  add('康熙页码', el('a', { href: `#p=${pageOf(r)}`, onclick: e => { e.preventDefault(); openPage(pageOf(r)); } }, `第 ${pageOf(r)} 页`), ` · ${r.kxi}`);
  add('部首', `${rad.ch}部（第${r.rad + 1}部）· 余 ${r.sc} 画 · 共 ${r.tsc} 画`);
  if (r.radn && (r.radn !== rad.ch || r.tscn !== r.tsc)) add('新字形', `${r.radn}部 · 余 ${r.scn} 画 · 共 ${r.tscn} 画`);
  if (r.py) add('拼音', prettyPy(r.py));
  if (r.zy) add('注音', r.zy);
  add('笔顺', el('span', { class: 'ord' }, ordStr(r.ord)));
  if (r.ordo && r.ordo !== r.ord) add('笔顺(旧)', el('span', { class: 'ord' }, ordStr(r.ordo)));

  const parts = [];
  if (isVirtual(r)) parts.push(el('div', { class: 'note' }, '虚位字：原书未收此字。'));
  parts.push(el('div', { class: 'head' },
    el('div', { class: 'glyphs' },
      // the character in the reader's own fonts (no web font), then the disc's two glyph images
      r.ch ? el('figure', {}, el('span', { class: 'sys' }, r.ch), el('figcaption', {}, '系统字形')) : null,
      r.gly ? el('figure', {}, el('img', { src: glyphUrl(r, 'old'), alt: '' }), el('figcaption', {}, 'CD旧字形')) : null,
      r.gly ? el('figure', {}, el('img', { src: glyphUrl(r, 'new'), alt: '' }), el('figcaption', {}, 'CD新字形')) : null)));
  parts.push(el('dl', {}, rows));
  if (r.ch) parts.push(el('h3', {}, '地区字形'), regionalForms(r));

  const rel = parseRel(r.ch && S.rel[r.ch]);
  if (rel.length) {
    const groups = {};
    for (const [t, c] of rel) (groups[t] = groups[t] || []).push(c);
    const dl = el('dl');
    for (const t of Object.keys(REL_NAMES)) if (groups[t]) {
      dl.append(el('dt', {}, REL_NAMES[t]), el('dd', {}, groups[t].map(c => el('a', { class: 'ch', href: '#', onclick: e => { e.preventDefault(); jumpChar(c); } }, c))));
    }
    parts.push(el('h3', {}, '关联字'), dl);
  }
  const jp = r.ch && S.jp[r.ch];
  if (jp) {
    const dl = el('dl');
    ['音读', '音读（其他）', '训读', '名乘'].forEach((k, i) => { if (jp[i]) dl.append(el('dt', {}, k), el('dd', {}, jp[i])); });
    parts.push(el('h3', {}, '日文读音'), dl);
  }
  info.replaceChildren(...parts);
}
function jumpChar(c) {
  const list = (S.byChar.get(c) || []).slice();
  if (list.length) setResults(`「${c}」`, list);
}
function stepChar(d) {
  if (!S.ctx) return;
  const i = S.ctxIdx + d;
  if (i < 0 || i >= S.ctx.length) return;
  openChar(S.ctx[i], S.ctx, i);
}

/* ------------------------------------------------------------ page view */
function buildToc() {
  const toc = $('#toc');
  const firstRad = S.radicals[0].start;
  const link = (txt, p, cls) => el('a', {
    class: cls, 'data-p': p, title: `第 ${p} 页`,
    onclick: e => { S.tocPick = e.currentTarget; openPage(p); },
  }, txt);
  toc.append(el('h4', {}, '卷首'),
    el('div', { class: 'tl' }, link('首页', 1), link(`序·凡例·等韵·总目 (1–${firstRad - 1})`, 1)));
  let last = 0, box = null;
  for (const r of S.radicals) {
    if (r.strokes !== last) { toc.append(el('h4', {}, `${r.strokes} 画部首`)); box = el('div', { class: 'tl' }); toc.append(box); last = r.strokes; }
    box.append(link(r.ch, r.start, 'rad'));
  }
  const lastBody = Math.max(...S.recs.map(pageOf));
  if (S.pages > lastBody) toc.append(el('h4', {}, '附录'), el('div', { class: 'tl' }, link(`补遗·备考 (${lastBody + 1}–${S.pages})`, lastBody + 1)));
}
function openPage(p, push = true) {
  p = Math.max(1, Math.min(S.pages, p | 0));
  S.page = p;
  renderPage();
  showView('page');
  if (push) setHash(`p=${p}`);
}
function renderPage() {
  const p = S.page;
  const img = $('#p-img');
  const cm = commonsPage(p);
  const commonsSrc = cm && { url: cm.url, note: () => el('span', {}, '图像来源：Wikimedia Commons ', el('a', { href: cm.file, target: '_blank', rel: 'noopener' }, cm.label), '（公有领域）') };
  const localSrc = src => ({ url: pageUrl(p, src), note: () => (cm ? '图像来源：本地扫描（Commons 加载失败）' : '图像来源：本地扫描（Commons 无此页）') });
  // pages on Commons are served from there (local copies exist only in a --full build);
  // the other pages are local, in a cleaned and a raw version
  const sources = cm ? [commonsSrc, localSrc('clean')] : [localSrc(S.psrc)];
  $('#p-src').hidden = !!cm;
  loadImage(img, sources.filter(Boolean), s => $('#p-source').replaceChildren(s.note()));
  img.alt = `《康熙字典》第 ${p} 页`;
  $('#p-num').value = p;
  $('#p-num').max = S.pages;
  $('#p-total').textContent = `/ ${S.pages}`;
  $('#p-prev').disabled = p <= 1; $('#p-next').disabled = p >= S.pages;
  applyZoom('p');
  // characters on this page
  const box = $('#p-chars');
  const recs = (S.byPage.get(p) || []).filter(r => !isVirtual(r));
  box.replaceChildren();
  if (recs.length) {
    box.append(el('span', { class: 'lbl' }, '本页字头'));
    for (const r of recs) box.append(el('a', {
      class: S.cur === r ? 'on' : '', title: `${label(r)} ${r.kxi}`,
      onclick: () => openChar(r, recs, recs.indexOf(r)),
    }, r.ch && !isExtB(r) ? r.ch : (r.gly ? el('img', { src: glyphUrl(r), alt: r.uc }) : r.uc)));
  }
  // highlight toc: the entry just clicked, otherwise every entry starting on the latest page <= p
  // (several radicals can start on the same page, e.g. 龜 and 龠 on 1538)
  const links = $$('#toc a');
  links.forEach(a => a.classList.remove('on'));
  if (S.tocPick && +S.tocPick.dataset.p === p) S.tocPick.classList.add('on');
  else {
    S.tocPick = null;
    const start = Math.max(0, ...links.map(a => +a.dataset.p).filter(q => q <= p));
    links.filter(a => +a.dataset.p === start).forEach(a => a.classList.add('on'));
  }
}

/* ------------------------------------------------------------ zoom / drag / src */
function applyZoom(w) {
  const v = $(`#${w}-viewer`), img = $(`#${w}-img`), z = S[w + 'zoom'];
  v.classList.toggle('fit', z === 'fit');
  const set = () => {
    if (z === 'fit') { img.style.width = ''; img.style.height = ''; }
    else if (w === 'p') { img.style.width = PAGE_W * z + 'px'; img.style.height = 'auto'; }  // same size whatever the source
    else if (img.naturalWidth) { img.style.width = img.naturalWidth * z + 'px'; img.style.height = img.naturalHeight * z + 'px'; }
  };
  set();
  img.addEventListener('load', set, { once: true });
  $$(`#${w}-zoom button`).forEach(b => b.classList.toggle('on', b.dataset.z === String(z)));
  $$(`#${w}-src button`).forEach(b => b.classList.toggle('on', b.dataset.src === (w === 'p' ? S.psrc : S.src)));
}
function dragScroll(v) {
  let sx, sy, sl, st, on = false;
  v.addEventListener('mousedown', e => { if (e.button) return; on = true; sx = e.clientX; sy = e.clientY; sl = v.scrollLeft; st = v.scrollTop; v.classList.add('drag'); e.preventDefault(); });
  window.addEventListener('mousemove', e => { if (on) { v.scrollLeft = sl - (e.clientX - sx); v.scrollTop = st - (e.clientY - sy); } });
  window.addEventListener('mouseup', () => { on = false; v.classList.remove('drag'); });
}
async function copyImage() {
  const img = $('#c-img');
  try {
    const blob = await fetch(img.src).then(r => r.blob());
    await navigator.clipboard.write([new ClipboardItem({ [blob.type || 'image/png']: blob })]);
    setStatus('已复制图像到剪贴板');
  } catch (e) {
    setStatus('浏览器不允许复制图像，请右键图像选择复制');
  }
}

/* ------------------------------------------------------------ routing */
let hashLock = false;
function setHash(h) { if (location.hash.slice(1) !== h) { hashLock = true; location.hash = h; } }
function route() {
  if (hashLock) { hashLock = false; return; }
  const h = new URLSearchParams(location.hash.slice(1));
  if (h.has('c')) { const r = S.byId.get(+h.get('c')); if (r) openChar(r, null, -1, false); }
  else if (h.has('p')) openPage(+h.get('p'), false);
  else if (h.has('q')) { $('#q-input').value = h.get('q'); searchInput(h.get('q')); }
}

/* ------------------------------------------------------------ wire up */
function wire() {
  $$('.modes button').forEach(b => b.addEventListener('click', () => showMode(b.dataset.mode)));
  $$('.views button').forEach(b => b.addEventListener('click', () => {
    const v = b.dataset.view;
    if (v === 'page') openPage(S.cur && S.view === 'char' ? pageOf(S.cur) : S.page);
    else if (v === 'char' && S.cur) openChar(S.cur, S.ctx, S.ctxIdx);
    else showView(v);
  }));
  $('#f-input').addEventListener('submit', e => { e.preventDefault(); searchInput($('#q-input').value); });
  $('#f-total').addEventListener('submit', e => { e.preventDefault(); const n = +$('#q-total').value; if (n > 0) searchTotal(n); });
  $$('.strokes button').forEach(b => b.addEventListener('click', () => { S.seq += b.dataset.s; renderSeq(); }));
  $('#s-back').addEventListener('click', () => { S.seq = S.seq.slice(0, -1); renderSeq(); });
  $('#s-clear').addEventListener('click', () => { S.seq = ''; renderSeq(); });
  $('#s-go').addEventListener('click', searchStroke);
  $('#f-sound').addEventListener('submit', e => { e.preventDefault(); searchSound($('#q-sound').value); });
  $('#zy-toggle').addEventListener('click', () => { const z = $('#zy-keys'); z.hidden = !z.hidden; });

  $('#c-prev').addEventListener('click', () => stepChar(-1));
  $('#c-next').addEventListener('click', () => stepChar(1));
  $('#c-page').addEventListener('click', () => S.cur && openPage(pageOf(S.cur)));
  $('#c-copy').addEventListener('click', copyImage);
  $('#p-prev').addEventListener('click', () => openPage(S.page - 1));
  $('#p-next').addEventListener('click', () => openPage(S.page + 1));
  $('#f-page').addEventListener('submit', e => { e.preventDefault(); openPage(+$('#p-num').value); });
  for (const w of ['c', 'p']) {
    $$(`#${w}-zoom button`).forEach(b => b.addEventListener('click', () => {
      const before = w === 'p' && commonsPage(S.page)?.url;
      S[w + 'zoom'] = b.dataset.z === 'fit' ? 'fit' : +b.dataset.z;
      if (before && before !== commonsPage(S.page).url) renderPage();  // needs a larger Commons thumbnail
      else applyZoom(w);
    }));
    $$(`#${w}-src button`).forEach(b => b.addEventListener('click', () => {
      if (w === 'p') { S.psrc = b.dataset.src; renderPage(); }
      else { S.src = b.dataset.src; if (S.cur) renderChar(); }
    }));
    dragScroll($(`#${w}-viewer`));
  }
  document.addEventListener('keydown', e => {
    if (e.target.matches('input, textarea') || e.altKey || e.ctrlKey || e.metaKey) return;
    if (S.view === 'char') { if (e.key === 'ArrowLeft') stepChar(-1); if (e.key === 'ArrowRight') stepChar(1); }
    if (S.view === 'page') {
      // the book reads right-to-left: ← goes to the next page, like turning a Chinese book
      if (e.key === 'ArrowLeft' || e.key === 'PageDown') openPage(S.page + 1);
      if (e.key === 'ArrowRight' || e.key === 'PageUp') openPage(S.page - 1);
    }
  });
  window.addEventListener('hashchange', route);
}

(async function main() {
  wire();
  showView('results');
  try {
    await load();
  } catch (e) {
    setStatus('数据载入失败：请用 python3 -m http.server -d web 启动后访问');
    console.error(e);
    return;
  }
  buildRadicals();
  buildZhuyin();
  buildToc();
  renderSeq();
  if (location.hash.length > 1) route();
})();
