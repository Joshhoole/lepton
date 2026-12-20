// Mentions: "@image 2" in a prompt points at one of the images connected to the node that will use that prompt.
// Tags follow connection order. Typing "@" in a prompt lists what is connected; the text stays plain and portable.
// An image can also be mentioned by its name ("@exterior castle gate"): the name its node was given, or the name
// of its file. The model is still told "image 2"; the name is for whoever reads the prompt.
import { state, bus, incoming, outgoing, isGen, isLLM, save, removeEdge, reorderEdges, nameOf, givenName, fileBase, renameNode } from './state.js';
import { nodeEl, renderEdges } from './canvas.js';
import { showPeek, hidePeek, peekSuppressed } from './peek.js';
import { picture, clip } from './thumbs.js';

const cap = (s) => s[0].toUpperCase() + s.slice(1);
const titleOf = (n) => nameOf(n);

// ---------- names that can be mentioned ----------
// One pattern finds both kinds of mention. Groups: 1 a name, 2 and 3 "image" and its number, 4 "start" or "end".
// Names come first and longest first, so a picture called "image 2 final" is not read as "@image 2".
const SP = '[ \\u00a0]';
const rx = (s) => s.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&');
const norm = (s) => String(s || '').replace(/[\s ]+/g, ' ').trim().toLowerCase();
function build(keys) {
  const alts = [...keys].sort((a, b) => b.length - a.length).map((k) => rx(k).replace(/ /g, `${SP}+`)).join('|');
  return new RegExp(`(?<![\\w@.])@(?:(${alts || '(?!)'})(?![\\p{L}\\p{N}_])|(image|video|audio)${SP}?(\\d{1,3}|\\?)(?!\\w)|(start|end)${SP}?frame\\b)`, 'giu');
}
// A name that would read as a tag ("image 2", "start frame") cannot be used as a mention, nor can one with an "@".
const RESERVED = /^(?:(?:image|video|audio)(?: ?(?:\d{1,3}|\?))?|(?:start|end) ?frame)$/;
const usable = (name) => { const k = norm(name); return k.length >= 2 && k.length <= 80 && !RESERVED.test(k) && !k.includes('@') && /[\p{L}\p{N}]/u.test(k); };
const NAMEABLE = new Set(['media', 'image', 'video', 'audio']);
// The name a picture, clip or sound can be mentioned by: the one it was given, or its file's. '' when it has none.
export function mentionName(src) {
  if (!src || !NAMEABLE.has(src.type)) return '';
  const name = givenName(src) || (src.type === 'media' ? fileBase(src.data.name) : '');
  return usable(name) ? name : '';
}
// Every such name on the board, connected here or not, so that a name which is not connected can be pointed out.
// Worked out once per burst of work, since a board is redrawn field by field.
let board = null;
function boardNames() {
  if (board) return board;
  const by = new Map();
  for (const n of Object.values(state.nodes)) { const name = mentionName(n); if (!name) continue; const k = norm(name); if (!by.has(k)) by.set(k, []); by.get(k).push(n.id); }
  board = { by, re: build(by.keys()) };
  queueMicrotask(() => { board = null; });
  return board;
}

// ---------- what a node has connected, in the order it is sent ----------
const kindOfSource = (src) => (src.type === 'media' ? (src.data.kind || 'image') : src.type);
function sourceInfo(src) {
  if (src.type === 'media') {
    const d = src.data;
    return { thumb: d.kind === 'audio' ? null : d.url, name: nameOf(src) };
  }
  const res = src.data.results || [];
  const sel = res[src.data.selected]?.status === 'completed' ? res[src.data.selected] : res.find((r) => r.status === 'completed' && r.url);
  return { thumb: sel ? (sel.thumb || sel.url) : null, name: titleOf(src), waiting: !sel };
}
export function targetsOf(node) {
  const out = []; const count = {};
  const push = (e, kind, role, fixed) => {
    const src = state.nodes[e.from]; if (!src) return;
    const n = fixed ? null : (count[kind] = (count[kind] || 0) + 1);
    const mention = mentionName(src);
    out.push({ key: `${e.from}:${e.fromPort}:${e.toPort}`, edge: e.id, src: src.id, port: e.toPort, kind, n, tag: fixed || `${kind} ${n}`, role, mention, mkey: mention ? norm(mention) : '', given: !!givenName(src), ...sourceInfo(src) });
  };
  if (!node) return out;
  if (node.type === 'image') for (const e of incoming(node.id, 'refs')) push(e, 'image', 'Reference');
  else if (node.type === 'video') {
    for (const e of incoming(node.id, 'start')) push(e, 'image', 'Start frame', 'start frame');
    for (const e of incoming(node.id, 'end')) push(e, 'image', 'End frame', 'end frame');
    for (const e of incoming(node.id, 'refs')) push(e, 'image', 'Reference');
    for (const e of incoming(node.id, 'vrefs')) push(e, 'video', 'Video reference');
    for (const e of incoming(node.id, 'arefs')) push(e, 'audio', 'Audio reference');
  } else if (node.type === 'llm') {
    for (const e of incoming(node.id, 'media')) { const src = state.nodes[e.from]; if (src) push(e, kindOfSource(src), cap(kindOfSource(src))); }
  } else if (node.type === 'template' && node.data.spec) {
    for (const sec of node.data.spec.sections) if (sec.type === 'images') for (const e of incoming(node.id, `i_${sec.key}`)) push(e, 'image', sec.label);
  }
  // A name works as a mention here when only one connected thing goes by it.
  for (const t of out) t.canName = !!t.mkey && !out.some((x) => x.mkey === t.mkey && x.src !== t.src);
  return out;
}
// What a mention found in a text means among what is connected: { t } one thing, { many } a name several things share.
function pick(m, targets) {
  if (!m.name) { const t = targets.find((x) => x.tag === m.tag); return t ? { t } : {}; }
  const hits = targets.filter((x) => x.mkey === m.name);
  if (!hits.length) return {};
  return hits[0].canName ? { t: hits[0] } : { many: hits };
}

// Nodes that will use this node's text (looking through Prompt batch nodes).
function consumersOf(node) {
  const seen = new Set(); const out = [];
  const walk = (id) => {
    for (const e of outgoing(id)) {
      const t = state.nodes[e.to]; if (!t || seen.has(t.id)) continue;
      if (e.toPort !== 'prompt' && !String(e.toPort).startsWith('s_')) continue;
      seen.add(t.id);
      if (t.type === 'batch' || t.type === 'combine') walk(t.id); else if (isGen(t) || isLLM(t)) out.push(t);
    }
  };
  walk(node.id);
  return out;
}
// The node whose connections a text field's mentions refer to.
export function contextFor(node, mode) {
  if (!node) return null;
  if (mode === 'self') return node;
  const c = consumersOf(node);
  return c.find((n) => targetsOf(n).length) || c[0] || null;
}

export function parseMentions(text) {
  const out = []; const re = boardNames().re; re.lastIndex = 0; let m;
  while ((m = re.exec(String(text || '')))) {
    const at = { index: m.index, length: m[0].length, raw: m[0] };
    out.push(m[1] ? { ...at, name: norm(m[1]), shown: m[1] }
      : m[4] ? { ...at, tag: `${m[4].toLowerCase()} frame`, fixed: true }
        : { ...at, kind: m[2].toLowerCase(), n: m[3] === '?' ? null : Number(m[3]), tag: `${m[2].toLowerCase()} ${m[3]}` });
  }
  return out;
}

// ---------- run time: check every mention, then phrase it the way the model expects ----------
// Muse Video knows its references as "@Image1", one word.
const styleFor = (node) => (node.type === 'video' && /^(fal|kie):.*\bmuse-video/.test(String(node.data.model || '')) ? 'tag' : node.type === 'video' && String(node.data.model || '').startsWith('hf:') ? 'at' : node.type === 'image' || node.type === 'video' ? 'plain' : 'keep');
const labelOf = (t) => (t.n ? `${cap(t.kind)} ${t.n}` : cap(t.tag));
export function resolveMentions(node, text, { lenient = false } = {}) {
  const found = parseMentions(text);
  const targets = targetsOf(node);
  const labels = {}; for (const t of targets) labels[t.edge] = labelOf(t);
  if (!found.length || (lenient && !targets.length)) return { text, used: false, labels };
  const hits = [];
  for (const m of found) {
    const r = pick(m, targets);
    if (r.t) { hits.push(r.t); continue; }
    if (r.many) throw new Error(`More than one thing connected to "${titleOf(node)}" is called "${r.many[0].mention}", so @${m.shown} could mean either. Rename one of them, or use a number instead (@${r.many[0].tag}).`);
    if (m.name) throw new Error(`The prompt mentions @${m.shown}, but "${m.shown}" is not connected to "${titleOf(node)}". Connect it, or remove the mention.`);
    if (m.fixed) throw new Error(`The prompt mentions @${m.tag}, but nothing is connected to ${cap(m.tag)} on "${titleOf(node)}".`);
    if (m.n === null) throw new Error(`The prompt mentions an ${m.kind === 'image' ? 'image' : `${m.kind} clip`} that is no longer connected (@${m.kind} ?). Type @ to pick it again, or remove the mention.`);
    const have = targets.filter((t) => t.kind === m.kind && t.n).length;
    const noun = m.kind === 'image' ? 'image' : `${m.kind} clip`;
    throw new Error(`The prompt mentions @${m.tag}, but ${have ? `only ${have} ${noun}${have === 1 ? ' is' : 's are'}` : `no ${noun} is`} connected to "${titleOf(node)}".`);
  }
  // A name is for the reader: the model is told the number, the way it is for "@image 2".
  const style = styleFor(node); const src = String(text);
  let out = '', at = 0;
  found.forEach((m, i) => {
    const t = hits[i];
    out += src.slice(at, m.index) + (style === 'keep' ? (m.name ? `@${t.tag}` : m.raw) : !t.n ? `the ${t.tag}` : style === 'tag' ? `@${cap(t.kind)}${t.n}` : style === 'at' ? `@${cap(t.kind)} ${t.n}` : `${t.kind} ${t.n}`);
    at = m.index + m.length;
  });
  return { text: out + src.slice(at), used: true, labels };
}

// ---------- text fields ----------
const fields = new Set();
const liveFields = () => { for (const f of fields) if (!f.ta.isConnected) fields.delete(f); return [...fields]; };
const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const METRICS = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight', 'letterSpacing', 'wordSpacing', 'textAlign', 'tabSize', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'];
function copyMetrics(ta, layer) {
  const cs = getComputedStyle(ta);
  for (const p of METRICS) layer.style[p] = cs[p];
  const bw = parseFloat(cs.borderLeftWidth) || 0;
  layer.style.borderWidth = `${bw}px`;
  layer.style.right = `${Math.max(0, ta.offsetWidth - ta.clientWidth - bw * 2)}px`; // leave room for a scrollbar
}
// Mark mentions as connected (ok), not connected (bad) or not yet attached to anything (idle).
function markup(text, node, mode) {
  const found = parseMentions(text); if (!found.length) return null;
  const ctx = contextFor(node, mode);
  const targets = targetsOf(ctx);
  let html = '', at = 0;
  for (const m of found) {
    const t = pick(m, targets).t;
    html += esc(text.slice(at, m.index)) + `<span class="mention ${t ? 'ok' : ctx ? 'bad' : 'idle'}"${t ? ` data-src="${t.src}"` : ''}>${esc(m.raw)}</span>`;
    at = m.index + m.length;
  }
  return html + esc(text.slice(at));
}
function renderField(f) {
  const text = f.ta.value;
  const html = text.includes('@') ? markup(text, state.nodes[f.nodeId], f.mode) : null;
  if (!html) { if (f.layer.firstChild) f.layer.textContent = ''; return; }
  copyMetrics(f.ta, f.layer);
  f.layer.innerHTML = html + '​';
  f.layer.scrollTop = f.ta.scrollTop;
}
// Wrap a textarea so mentions are highlighted and "@" opens the picker. Returns the element to insert.
const EXPAND_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7"/></svg>';
export function mentionField(ta, node, mode, field, { expand = true } = {}) {
  const wrap = document.createElement('div'); wrap.className = 'mention-wrap';
  const layer = document.createElement('div'); layer.className = 'mention-layer'; layer.setAttribute('aria-hidden', 'true');
  wrap.append(ta, layer);
  if (expand) {
    // Shown while the pointer is over the box: opens the same text in the large editor.
    const b = document.createElement('button'); b.type = 'button'; b.className = 'tx-expand'; b.title = 'Open in the large editor'; b.setAttribute('aria-label', 'Open in the large editor'); b.innerHTML = EXPAND_ICON;
    b.addEventListener('click', (e) => { e.stopPropagation(); bus.emit('editor:open', { nodeId: node.id, field, mode }); });
    wrap.appendChild(b);
  }
  const f = { ta, layer, wrap, nodeId: node.id, mode, field, caret: null, focused: 0, skip: false };
  fields.add(f);
  ta.addEventListener('input', () => { renderField(f); f.caret = ta.selectionStart; if (f.skip) { f.skip = false; return; } detect(f); });
  ta.addEventListener('scroll', () => { layer.scrollTop = ta.scrollTop; if (menu.field === f) closeMenu(); });
  ta.addEventListener('keydown', (e) => onKey(f, e));
  ta.addEventListener('keyup', (e) => { f.caret = ta.selectionStart; if (menu.field === f && /^(Arrow(Left|Right)|Home|End)$/.test(e.key)) detect(f); });
  ta.addEventListener('click', () => { f.caret = ta.selectionStart; if (menu.field === f) detect(f); });
  ta.addEventListener('focus', () => { f.focused = Date.now(); });
  ta.addEventListener('blur', () => { f.caret = ta.selectionStart; setTimeout(() => { if (menu.field === f && document.activeElement !== ta) closeMenu(); }, 120); });
  requestAnimationFrame(() => renderField(f));
  return wrap;
}
// Read-only text (a linked prompt shown inside another node) with its mentions marked.
export function highlightInto(el, text, node) {
  const html = String(text).includes('@') ? markup(String(text), node, 'self') : null;
  if (html) el.innerHTML = html; else el.textContent = text;
}
// For the large editor, which mirrors the box it was opened from.
const fieldOf = (ta) => { for (const f of fields) if (f.ta === ta) return f; return null; };
export function boxFor(nodeId, field, except = null) { const f = liveFields().find((x) => x.nodeId === nodeId && x.field === field && x.ta !== except); return f ? f.ta : null; }
// Set a box's text from code and let everything that listens to typing react, without opening the "@" picker on it.
export function writeField(ta, value) {
  const f = fieldOf(ta); if (f) f.skip = true;
  ta.value = value; ta.dispatchEvent(new Event('input', { bubbles: true }));
  if (f) f.skip = false;
}
export function refreshField(ta) { const f = fieldOf(ta); if (f) renderField(f); }
function refreshFields(nodeId) { for (const f of liveFields()) if (!nodeId || f.nodeId === nodeId) renderField(f); }

// ---------- the "@" picker ----------
const menu = { el: null, field: null, items: [], index: 0, trig: null };
function trigger(ta) {
  const pos = ta.selectionStart; if (pos !== ta.selectionEnd) return null;
  const before = ta.value.slice(Math.max(0, pos - 84), pos); // long enough for a name
  const at = before.lastIndexOf('@'); if (at < 0) return null;
  const q = before.slice(at + 1);
  if (!/^[\p{L}\p{N} _\-.'’()&,+#!]*$/u.test(q) || /^ | {2}/.test(q)) return null;
  const start = pos - before.length + at;
  if (start > 0 && /[\w@.]/.test(ta.value[start - 1])) return null; // part of a word or an address, not a mention
  return { start, end: pos, q };
}
const squash = (s) => String(s || '').toLowerCase().replace(/\s+/g, '');
function detect(f) {
  const trig = trigger(f.ta);
  if (!trig) return closeMenu();
  if (state.nodes[f.nodeId]?.type === 'audio') return closeMenu(); // a script for a voice has nothing to mention
  const ctx = contextFor(state.nodes[f.nodeId], f.mode);
  const targets = targetsOf(ctx);
  const q = squash(trig.q);
  // Each row says how it will be written. Typing a name asks for the name; typing "image" or a number asks for the
  // number; with nothing typed yet, something that was given a name goes by it and everything else by its number.
  const items = [];
  for (const t of targets) {
    const byTag = !q || squash(t.tag).startsWith(q) || (t.n && String(t.n) === q);
    const byName = !!q && (squash(t.name).includes(q) || squash(t.mention).includes(q));
    if (!byTag && !byName) continue;
    items.push({ ...t, form: !t.canName ? 'tag' : q ? (byTag ? 'tag' : 'name') : (t.given ? 'name' : 'tag') });
  }
  if (q && !items.length) return closeMenu();
  if (/\s$/.test(trig.q) && items.some((t) => squash(t.tag) === q || (t.canName && squash(t.mention) === q))) return closeMenu(); // already written out in full
  openMenu(f, trig, items, ctx);
}
function caretRect(f, index) {
  const probe = document.createElement('div'); probe.className = 'mention-layer'; probe.style.visibility = 'hidden';
  copyMetrics(f.ta, probe);
  const mark = document.createElement('span'); mark.textContent = '@';
  probe.append(document.createTextNode(f.ta.value.slice(0, index)), mark, document.createTextNode(f.ta.value.slice(index + 1) + '​'));
  f.wrap.appendChild(probe); probe.scrollTop = f.ta.scrollTop;
  const r = mark.getBoundingClientRect(); probe.remove();
  return r;
}
const ICONS_X = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>';
const KIND_ICON = {
  image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="4.5" width="17" height="15" rx="3"/><circle cx="9" cy="10" r="1.6"/><path d="M20.5 15.5 15.5 11l-7 8"/></svg>',
  video: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="6" width="12.5" height="12" rx="3"/><path d="M16 10.5 20.5 8v8L16 13.5"/></svg>',
  audio: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V6l11-2v12"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg>',
};
function thumbEl(t) {
  const box = document.createElement('span'); box.className = `mention-thumb ${t.kind}`;
  if (t.thumb && t.kind === 'video') box.appendChild(clip(t.thumb));
  else if (t.thumb && t.kind === 'image') box.appendChild(picture(t.thumb));
  else box.innerHTML = KIND_ICON[t.kind] || KIND_ICON.image;
  return box;
}
function openMenu(f, trig, items, ctx) {
  if (!menu.el) {
    menu.el = document.createElement('div'); menu.el.className = 'mention-menu';
    menu.el.addEventListener('pointerdown', (e) => e.preventDefault()); // keep the caret in the text field
    document.body.appendChild(menu.el);
  }
  const keep = menu.field === f && menu.items[menu.index] ? menu.items[menu.index].key : null;
  Object.assign(menu, { field: f, trig, items, index: Math.max(0, items.findIndex((t) => t.key === keep)) });
  const el = menu.el; el.innerHTML = ''; el.hidden = false;
  const head = document.createElement('div'); head.className = 'mention-head';
  head.textContent = ctx ? `Connected to ${titleOf(ctx)}` : 'Mentions';
  el.appendChild(head);
  if (!items.length) {
    const note = document.createElement('div'); note.className = 'mention-empty';
    note.textContent = !ctx ? 'Connect this prompt to an Image, Video or LLM node. The images connected to that node can then be mentioned here.'
      : ctx.type === 'llm' ? 'Nothing is connected yet. Connect an image, video or audio clip to this node to mention it.'
        : 'No image is connected yet. Connect one to this node to mention it.';
    el.appendChild(note);
  } else {
    items.forEach((t, i) => {
      const row = document.createElement('button'); row.className = `mention-row ${i === menu.index ? 'on' : ''}`; row.type = 'button';
      const text = document.createElement('span'); text.className = 'mention-text';
      const tag = document.createElement('span'); tag.className = 'mention-tag'; tag.textContent = `@${written(t, t.form)}`;
      const sub = document.createElement('span'); sub.className = 'mention-sub'; sub.textContent = (t.form === 'name' ? [t.tag, t.n ? t.role : ''] : [t.n ? t.role : '', t.name]).concat(t.waiting ? 'not generated yet' : '').filter(Boolean).join(' · ');
      text.append(tag, sub);
      row.append(thumbEl(t), text);
      row.addEventListener('pointerenter', () => { setIndex(i); });
      row.addEventListener('click', () => choose(i));
      el.appendChild(row);
    });
    const foot = document.createElement('div'); foot.className = 'mention-foot'; foot.textContent = footFor(items[menu.index]);
    el.appendChild(foot);
    spotlight(items[menu.index].src);
  }
  const r = caretRect(f, trig.start);
  const w = el.offsetWidth, hgt = el.offsetHeight;
  let top = r.bottom + 6; if (top + hgt > window.innerHeight - 8) top = Math.max(8, r.top - hgt - 6);
  el.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 8))}px`;
  el.style.top = `${top}px`;
}
// A mention as it is written: by number ("image 2") or by name.
const written = (t, form) => (form === 'name' && t.canName ? t.mention : t.tag);
const otherForm = (t) => (t.form === 'name' ? 'tag' : 'name');
const footFor = (t) => (t.canName ? `↵ insert · ⇥ by ${t.form === 'name' ? 'number' : 'name'} · esc close` : '↑↓ choose · ↵ insert · esc close');
function setIndex(i) {
  if (!menu.items.length) return;
  menu.index = (i + menu.items.length) % menu.items.length;
  menu.el.querySelectorAll('.mention-row').forEach((r, j) => { r.classList.toggle('on', j === menu.index); if (j === menu.index) r.scrollIntoView({ block: 'nearest' }); });
  const foot = menu.el.querySelector('.mention-foot'); if (foot) foot.textContent = footFor(menu.items[menu.index]);
  spotlight(menu.items[menu.index].src);
}
function closeMenu() {
  if (!menu.field) return;
  menu.field = null; menu.items = []; menu.trig = null;
  if (menu.el) menu.el.hidden = true;
  spotlight(null);
}
function insertAt(f, start, end, tag) {
  const ta = f.ta; const next = ta.value[end] || ''; const prev = start > 0 ? ta.value[start - 1] : '';
  const text = `${prev && !/\s|[(\[“"']/.test(prev) ? ' ' : ''}@${tag}${next && /[\s.,;:!?)\]]/.test(next) ? '' : ' '}`;
  ta.focus(); ta.setRangeText(text, start, end, 'end');
  f.skip = true; ta.dispatchEvent(new Event('input', { bubbles: true }));
}
function choose(i, other = false) {
  const t = menu.items[i], f = menu.field, trig = menu.trig; if (!t || !f) return;
  closeMenu();
  insertAt(f, trig.start, trig.end, written(t, other ? otherForm(t) : t.form));
}
function onKey(f, e) {
  if (menu.field !== f) return;
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(); return; }
  if (!menu.items.length || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); setIndex(menu.index + (e.key === 'ArrowDown' ? 1 : -1)); }
  else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); choose(menu.index, e.key === 'Tab'); } // Tab writes it the other way
}
bus.on('view', closeMenu);
window.addEventListener('resize', closeMenu);

// Point out the node a tag refers to.
let lit = null;
function spotlight(id) {
  if (lit === id) return;
  if (lit) nodeEl(lit)?.classList.remove('mention-hl');
  lit = id || null;
  if (lit) nodeEl(lit)?.classList.add('mention-hl');
}

// ---------- the numbered strip inside a node ----------
const badgeOf = (t) => (t.n ? (t.kind === 'image' ? String(t.n) : `${t.kind[0].toUpperCase()}${t.n}`) : t.tag === 'start frame' ? 'Start' : 'End');
// The text field a tag should be typed into when its chip is clicked.
function fieldFor(node) {
  const live = liveFields();
  const own = live.filter((f) => f.nodeId === node.id && f.mode === 'self');
  const upstream = live.filter((f) => f.mode === 'downstream' && contextFor(state.nodes[f.nodeId], 'downstream') === node);
  const pool = own.length ? own : upstream;
  if (!pool.length) return null;
  const recent = [...pool].sort((a, b) => b.focused - a.focused)[0];
  if (recent.focused) return recent;
  return pool.find((f) => ['prompt', 'instructions', 'text'].includes(f.field)) || (pool.length === 1 ? pool[0] : null);
}
export function renderRefStrip(node, root) {
  const el = root || nodeEl(node.id); if (!el) return;
  const all = targetsOf(node);
  el.querySelectorAll('.ref-strip').forEach((strip) => {
    const items = strip.dataset.port ? all.filter((t) => t.port === strip.dataset.port) : all;
    strip.innerHTML = '';
    strip.hidden = !items.length && !strip.dataset.empty;
    if (!items.length) { if (strip.dataset.empty) { const c = document.createElement('div'); c.className = 'tpl-chip'; c.textContent = strip.dataset.empty; strip.appendChild(c); } return; }
    for (const t of items) {
      const chip = document.createElement('div'); chip.className = 'ref-chip'; chip.dataset.edge = t.edge; chip.dataset.port = t.port;
      const linked = String(t.edge).includes('~'); chip.classList.toggle('linked', linked); // it arrives through a Link out
      const samePort = items.filter((x) => x.port === t.port).length;
      const byName = t.canName && t.given; // something that was given a name is mentioned by it
      const hint = `Click to mention it in the prompt · right-click to rename${samePort > 1 ? ' · drag to change its number' : ''}`;
      chip.addEventListener('pointerenter', () => showPeek(chip, { title: `@${byName ? t.mention : t.tag}`, subtitle: `${t.role} · ${t.name}${t.waiting ? ' (not generated yet)' : ''}`, kind: t.kind, url: t.thumb, text: t.thumb ? undefined : 'Nothing generated yet', hint }));
      chip.addEventListener('pointerleave', hidePeek);
      if (samePort > 1) chip.addEventListener('pointerdown', (e) => { if (e.button === 0 && !e.target.closest('.ref-x')) startSort(e, strip, chip, node); });
      const badge = document.createElement('span'); badge.className = 'ref-badge'; badge.textContent = badgeOf(t);
      // × disconnects this one image without hunting for its strand.
      const x = document.createElement('button'); x.type = 'button'; x.className = 'ref-x'; x.title = `Disconnect ${t.name}`; x.innerHTML = ICONS_X;
      x.addEventListener('pointerdown', (e) => e.stopPropagation());
      x.addEventListener('click', (e) => { e.stopPropagation(); spotlight(null); removeEdge(t.edge); });
      chip.append(thumbEl(t), badge); if (!linked) chip.append(x); // a linked item is unplugged at its Link in, or by removing the Link out's strand
      chip.addEventListener('pointerenter', () => spotlight(t.src));
      chip.addEventListener('pointerleave', () => spotlight(null));
      const mention = (form) => {
        const f = fieldFor(node); const text = written(t, form);
        if (!f) { bus.emit('toast', { msg: `Type @${text} in the prompt to refer to this ${t.kind}.` }); return; }
        const at = f.caret === null ? f.ta.value.length : Math.min(f.caret, f.ta.value.length);
        insertAt(f, at, at, text);
      };
      // ⌥-click writes it the other way: the name for something that goes by its number, and the reverse.
      chip.addEventListener('click', (e) => {
        if (chip.dataset.sorted) { delete chip.dataset.sorted; return; }
        mention(byName !== (e.altKey && t.canName) ? 'name' : 'tag');
      });
      chip.addEventListener('contextmenu', (e) => {
        e.preventDefault(); e.stopPropagation(); hidePeek();
        bus.emit('ctx:show', { x: e.clientX, y: e.clientY, items: [
          { label: `Mention as @${t.tag}`, run: () => mention('tag') },
          ...(t.canName ? [{ label: `Mention as @${clipName(t.mention)}`, run: () => mention('name') }] : []),
          '-',
          { label: 'Rename…', run: () => renameBox(chip, t.src) },
          ...(linked ? [] : [{ label: 'Disconnect', danger: true, run: () => { spotlight(null); removeEdge(t.edge); } }]),
        ] });
      });
      strip.appendChild(chip);
    }
  });
}

// ---------- give a connected picture a name without going to find its node ----------
const clipName = (s) => (s.length > 34 ? `${s.slice(0, 32)}…` : s);
let renaming = null;
function renameBox(anchor, srcId) {
  const src = state.nodes[srcId]; if (!src) return;
  if (renaming) renaming(false);
  const r = (anchor.isConnected ? anchor : nodeEl(srcId) || document.body).getBoundingClientRect();
  const box = document.createElement('div'); box.className = 'mention-rename';
  const label = document.createElement('span'); label.textContent = 'Name';
  const input = document.createElement('input'); input.type = 'text'; input.className = 'text-input'; input.spellcheck = false; input.maxLength = 80;
  input.value = nameOf(src); input.placeholder = src.type === 'media' ? fileBase(src.data.name) || 'Name' : 'Name';
  box.append(label, input); document.body.appendChild(box);
  box.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - box.offsetWidth - 8))}px`;
  box.style.top = `${Math.min(r.bottom + 6, window.innerHeight - box.offsetHeight - 8)}px`;
  let done = false;
  const finish = (keep) => {
    if (done) return; done = true; renaming = null; box.remove();
    if (keep && state.nodes[srcId]) { bus.emit('history:user'); renameNode(srcId, input.value); }
  };
  renaming = finish;
  input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); finish(true); } else if (e.key === 'Escape') { e.preventDefault(); finish(false); } });
  input.addEventListener('blur', () => finish(true));
  box.addEventListener('pointerdown', (e) => e.stopPropagation());
  input.focus(); input.select();
}
bus.on('view', () => { if (renaming) renaming(true); });

// ---------- drag a chip along its strip to change which image is 1, 2, 3… ----------
// The chip moves live among the chips of the same port; on release the strands take that order and the @ tags in
// the prompt are retagged so they still point at the same images.
function startSort(e, strip, chip, node) {
  const x0 = e.clientX, y0 = e.clientY; let active = false, ghost = null;
  const peers = () => [...strip.querySelectorAll(`.ref-chip[data-port="${chip.dataset.port}"]`)].filter((c) => c !== chip);
  const move = (ev) => {
    if (!active) { if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return; active = true; peekSuppressed(true); spotlight(null); strip.classList.add('sorting'); chip.classList.add('sorting'); ghost = chip.querySelector('.mention-thumb').cloneNode(true); ghost.className = 'ref-ghost'; document.body.appendChild(ghost); }
    ghost.style.left = `${ev.clientX}px`; ghost.style.top = `${ev.clientY}px`;
    // Land before the first same-port chip whose centre is past the pointer (row by row), else after the last one.
    const others = peers(); let before = null;
    for (const c of others) { const r = c.getBoundingClientRect(); if (ev.clientY < r.top - 4) { before = c; break; } if (ev.clientY <= r.bottom + 4 && ev.clientX < r.left + r.width / 2) { before = c; break; } }
    if (before) { if (before !== chip.nextElementSibling) strip.insertBefore(chip, before); }
    else if (others.length) { const last = others[others.length - 1]; if (chip !== last.nextElementSibling) last.after(chip); }
  };
  const up = () => {
    window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
    if (!active) return;
    strip.classList.remove('sorting'); chip.classList.remove('sorting'); if (ghost) ghost.remove(); peekSuppressed(false);
    chip.dataset.sorted = '1'; setTimeout(() => delete chip.dataset.sorted, 0);
    const ids = [...strip.querySelectorAll(`.ref-chip[data-port="${chip.dataset.port}"]`)].map((c) => c.dataset.edge);
    if (!reorderEdges(node.id, chip.dataset.port, ids)) renderRefStrip(node);
  };
  window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
}

// ---------- keeping tags pointing at the same image when connections change ----------
const snapshots = new Map(); // nodeId → [{ key, tag }]
const snap = (node) => targetsOf(node).map((t) => ({ key: t.key, tag: t.tag, fixed: !t.n, kind: t.kind, src: t.src, name: t.mention, mkey: t.mkey }));
export function snapshotAll() {
  snapshots.clear();
  for (const n of Object.values(state.nodes)) if (isGen(n) || isLLM(n)) snapshots.set(n.id, snap(n));
}
// `map`: tag before → tag now (null: gone). `renamed`: name before → what to write now.
function retag(text, map, renamed) {
  if (!text || !text.includes('@')) return text;
  const re = renamed.size ? build(new Set([...boardNames().by.keys(), ...renamed.keys()])) : boardNames().re; re.lastIndex = 0;
  return text.replace(re, (raw, name, kind, n, se) => {
    if (name) return renamed.get(norm(name)) ?? raw;
    if (se) return raw;
    const from = `${kind.toLowerCase()} ${n}`;
    if (!(from in map)) return raw;
    return map[from] ? `@${kind} ${map[from].split(' ')[1]}` : `@${kind} ?`;
  });
}
function setText(node, field, value) {
  if (field.startsWith('values.')) (node.data.values ||= {})[field.slice(7)] = value; else node.data[field] = value;
  for (const f of liveFields()) if (f.nodeId === node.id && f.field === field) { f.ta.value = value; renderField(f); }
}
function reconcile(id) {
  const node = state.nodes[id];
  const before = snapshots.get(id) || [];
  if (!node) { snapshots.delete(id); return; }
  const now = snap(node); snapshots.set(id, now);
  const map = {}; const renamed = new Map(); let moved = false, gone = false;
  for (const o of before) {
    const n = now.find((x) => x.key === o.key);
    if (!o.fixed) { map[o.tag] = n ? n.tag : null; if (!n || n.tag !== o.tag) moved = true; }
    // Mentions by name: a new name is written in; a name that is no longer one falls back to the number. Something
    // that was only unplugged keeps its mention (it shows red until it is plugged back in), but once its node is
    // deleted there is nothing left to name.
    if (!o.mkey || (n && n.mkey === o.mkey) || now.some((x) => x.mkey === o.mkey)) continue;
    if (n) renamed.set(o.mkey, `@${n.mkey ? n.name : n.tag}`);
    else if (!state.nodes[o.src]) { renamed.set(o.mkey, `@${o.kind} ?`); gone = true; }
    else continue;
    moved = true;
  }
  if (!moved) return;
  let changed = 0;
  const apply = (n, field, text) => { const next = retag(text, map, renamed); if (next !== text) { setText(n, field, next); changed++; return true; } return false; };
  if (isGen(node)) apply(node, 'prompt', node.data.prompt);
  else if (node.type === 'llm') { apply(node, 'instructions', node.data.instructions); apply(node, 'system', node.data.system); }
  else if (node.type === 'template') for (const [k, v] of Object.entries(node.data.values || {})) apply(node, `values.${k}`, v);
  // Text nodes feeding this node, when this is the node their mentions refer to.
  const seen = new Set();
  const up = (nid) => {
    for (const e of incoming(nid)) {
      if (e.toPort !== 'prompt' && !String(e.toPort).startsWith('s_')) continue;
      const src = state.nodes[e.from]; if (!src || seen.has(src.id)) continue; seen.add(src.id);
      if (src.type === 'batch' || src.type === 'combine') { up(src.id); continue; }
      if (contextFor(src, 'downstream') !== node) continue;
      const field = src.type === 'prompt' ? 'text' : isLLM(src) ? 'output' : null;
      if (field && apply(src, field, src.data[field])) bus.emit('prompt:change', src.id);
    }
  };
  up(id);
  if (changed) {
    save();
    const lost = gone || Object.values(map).some((v) => v === null);
    const sameOrder = Object.entries(map).every(([from, to]) => from === to);
    bus.emit('toast', { msg: lost ? 'A mentioned image was disconnected. Its tag now reads "@image ?" in your prompt; the other tags still point at the same images.'
      : renamed.size && sameOrder ? 'The @ mentions in your prompt now use the new name.'
        : 'Image order changed, so the @ tags in your prompt were updated to keep pointing at the same images.' });
  }
}
const pending = new Set(); let timer = null;
function flush(ids) {
  for (const nid of ids) reconcile(nid);
  for (const nid of ids) { const n = state.nodes[nid]; if (n) renderRefStrip(n); }
  refreshFields(); renderEdges();
  // Linked prompt previews show mention state too.
  for (const nid of ids) if (state.nodes[nid]) bus.emit('mentions:change', nid);
}
function schedule(id) {
  pending.add(id);
  if (timer) return;
  timer = setTimeout(() => { timer = null; const ids = [...pending]; pending.clear(); flush(ids); }, 0);
}
// The nodes a picture, clip or sound is plugged into.
const usersOf = (id) => [...new Set(outgoing(id).filter((e) => e.toPort !== 'in' && !isTextPort(e.toPort)).map((e) => e.to))].filter((nid) => state.nodes[nid]);
const isTextPort = (p) => p === 'prompt' || String(p).startsWith('s_');
bus.on('edge:add', (e) => { if (isTextPort(e.toPort)) { setTimeout(() => refreshFields(e.from), 0); return; } if (e.toPort !== 'in') schedule(e.to); });
// What a Link out stands for changed (links.js): the strand is the same, what arrives along it is not.
bus.on('edge:refresh', (e) => { if (isTextPort(e.toPort)) { setTimeout(() => refreshFields(), 0); return; } if (e.toPort !== 'in') schedule(e.to); });
bus.on('edge:remove', (e) => { if (isTextPort(e.toPort)) { setTimeout(() => refreshFields(e.from), 0); return; } if (e.toPort !== 'in') schedule(e.to); });
bus.on('node:add', (n) => { if (isGen(n) || isLLM(n)) snapshots.set(n.id, snap(n)); });
bus.on('node:remove', (n) => { snapshots.delete(n.id); if (lit === n.id) lit = null; });
// A source's picture changed (new result, another result selected): refresh the strips that show it.
// A Media node that got another file goes by that file's name, so mentions by name are looked at again as well.
bus.on('results', (id) => {
  if (state.nodes[id]?.type === 'media') { board = null; flush(usersOf(id)); return; }
  for (const nid of usersOf(id)) renderRefStrip(state.nodes[nid]);
});
bus.on('llm:output', (id) => setTimeout(() => refreshFields(id), 0));

bus.on('edges:reorder', ({ id }) => schedule(id));
// A node was given a new name: mentions that used the old one are rewritten at once (so the rename and what it
// changed are one step to undo), and the chips and strips that show the name are redrawn. Undo and redo announce a
// rename without saying whose: the texts are already as they were, so only the picture of who is called what is
// taken again.
bus.on('node:renamed', ({ id }) => {
  board = null;
  if (id) { flush(usersOf(id)); return; }
  snapshotAll();
  for (const n of Object.values(state.nodes)) if (isGen(n) || isLLM(n)) renderRefStrip(n);
  refreshFields();
});
