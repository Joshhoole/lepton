// The Slate: mark the results worth handing to the edit, see them all in one place, download them in folders.
//
//   A take      is a result, or a video brought onto the board (a Media node), that has been marked Good, Maybe or So-so. The mark says what you thought of it and nothing
//               more: all three are takes, all three are on the Slate and in the download. A result with no mark is
//               neither. The mark is kept on the result itself (`result.slate = { mark, v, at, scene?, o? }`), in the node's
//               current results or in its History, or on a Media node's own data, so it is saved with the board and comes back with ⌘Z.
//   A scene     is the folder a take sits in: the scene picked for it, else the name of the group its node is in, else
//               Unsorted. Grouping nodes, or renaming their group, files their takes by itself.
//   A version   is the take's number in its scene: V1, V2, V3… in the order they were marked. It stays with the take.
//   The order   is that of the numbers until takes are dragged about (slate-drag.js). A take that has been put somewhere
//               keeps its place as `o`, a number between its neighbours', so one drag changes one take. The order of the
//               scenes, once they have been dragged, is the board's (`state.slateOrder`, a list of their keys).

import { state, bus, save, select } from './state.js';
import { nodeEl, animateToRect, bringToFront } from './canvas.js';
import { groupOf, collapsedGroupOf, setCollapsed, renderGroups } from './groups.js';
import { picture, still, drop } from './thumbs.js';
import { api } from './api.js';
import { keepFocus } from './dialog.js';
import { slateDrag, dragging } from './slate-drag.js';

// The three marks: what they are called, here and in the names of downloaded files. Their colours are in styles.css.
export const MARKS = [{ id: 'good', label: 'Good' }, { id: 'maybe', label: 'Maybe' }, { id: 'soso', label: 'So-so' }];
const UNSORTED = 'Unsorted';
const markLabel = (id) => (MARKS.find((m) => m.id === id) || MARKS[0]).label;

const $ = (s) => document.querySelector(s);
const toast = (msg, kind) => bus.emit('toast', { msg, kind });
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const button = (cls, title, fn) => { const b = el('button', cls); b.type = 'button'; if (title) b.title = title; b.addEventListener('click', (e) => { e.stopPropagation(); fn(e); }); return b; };
const svg = (d, w = 1.8) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const ICON = {
  slate: svg('<path d="M4 10.5h16V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><path d="M4 10.5 3.3 7.6a1.4 1.4 0 0 1 1-1.7l13-3.3a1.4 1.4 0 0 1 1.7 1l.6 2.4z"/><path d="m8.2 5 2.1 3.9M13 3.8l2.1 3.9"/>', 1.9),
  folder: svg('<path d="M3.5 7.5A2.5 2.5 0 0 1 6 5h4l2 2.5h6a2.5 2.5 0 0 1 2.5 2.5v7A2.5 2.5 0 0 1 18 19.5H6A2.5 2.5 0 0 1 3.5 17z"/>'),
  next: svg('<path d="m9.5 6 6 6-6 6"/>', 2),
  back: svg('<path d="m14.5 6-6 6 6 6"/>', 2),
  pen: svg('<path d="m5 19 .9-3.9L16.4 4.6a1.6 1.6 0 0 1 2.3 0l.7.7a1.6 1.6 0 0 1 0 2.3L8.9 18.1z"/>'),
  expand: svg('<path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>', 2),
  download: svg('<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5"/><path d="M5 19.5h14"/>'),
  audio: svg('<path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 10.5v3"/>', 1.9),
};
const dot = (mark) => el('i', `sl-dot ${mark || ''}`.trim());

export const slateOn = () => true;
// What a node holds that can be marked: results of one kind, or for a Media node the video it is. (Uploaded pictures and
// sounds are mostly there to work from, so they are left out.)
export const canTake = (node) => !!node && (node.type === 'image' || node.type === 'video' || node.type === 'audio' || (node.type === 'media' && node.data.kind === 'video'));
const kindOf = (node) => (node.type === 'media' ? node.data.kind : node.type);

// ---------- finding takes ----------
// Every result of a node that can carry a mark: the current ones, then those in its History.
function* resultsOf(node) {
  if (node.type === 'media') { if (node.data.url && !node.data.pending) yield { r: node.data, run: null }; return; }
  for (const r of node.data.results || []) if (r && r.status === 'completed' && r.url) yield { r, run: null };
  for (const run of node.data.history || []) for (const r of run.results || []) if (r && r.url) yield { r, run };
}
// The stored results behind what is on screen (the viewer and the Preview node work on copies). Usually one; more when
// the same file is both a current result and in History. A file that has moved since is found by its job, if that job
// made only one.
function findResults(nodeId, it) {
  const node = state.nodes[nodeId]; if (!slateOn() || !canTake(node) || !it) return [];
  const all = [...resultsOf(node)].map((x) => x.r);
  const same = all.filter((r) => r === it || r.url === it.url); if (same.length) return same;
  const job = it.jobId ? all.filter((r) => r.jobId === it.jobId) : [];
  return job.length === 1 ? job : [];
}
const sceneOf = (node, take) => String(take.scene || groupOf(node.id)?.label || '').trim() || UNSORTED;
const keyOf = (name) => name.toLowerCase();
function allTakes() {
  const out = [];
  if (!slateOn()) return out;
  for (const node of Object.values(state.nodes)) {
    if (!canTake(node)) continue;
    const seen = new Set();
    for (const { r, run } of resultsOf(node)) {
      if (!r.slate || seen.has(r.url)) continue; seen.add(r.url);
      const scene = sceneOf(node, r.slate);
      out.push({ node, r, take: r.slate, scene, key: keyOf(scene), model: run?.model || node.data.model });
    }
  }
  return out;
}
const byNumber = (a, b) => (a.take.v - b.take.v) || (a.take.at - b.take.at);
const rank = (take) => take.o ?? take.v;
const byPlace = (a, b) => (rank(a.take) - rank(b.take)) || byNumber(a, b);
// Whether a scene's takes are in an order of your own, not that of their numbers.
const arranged = (s) => s.takes.some((t, i) => i && byNumber(s.takes[i - 1], t) > 0);
// The folders: as they were dragged, then any others in the order their first take was marked. Unsorted comes last.
function scenes() {
  const map = new Map();
  for (const t of allTakes()) { if (!map.has(t.key)) map.set(t.key, { key: t.key, name: t.scene, takes: [], first: Infinity }); const s = map.get(t.key); s.takes.push(t); s.first = Math.min(s.first, t.take.at); }
  const last = keyOf(UNSORTED);
  const at = (k) => { const i = state.slateOrder.indexOf(k); return i >= 0 ? i : k === last ? Infinity : 1e6; };
  const pos = new Map([...map.keys()].map((k) => [k, at(k)]));
  const out = [...map.values()].sort((a, b) => { const x = pos.get(a.key), y = pos.get(b.key); return x === y ? a.first - b.first : x - y; });
  for (const s of out) s.takes.sort(byPlace);
  return out;
}

// ---------- changing a take ----------
// A take without a number gets the next one in its scene. Two with the same number (scenes that were merged, nodes
// that moved into another group) are told apart: the older keeps it.
function number() {
  const byScene = new Map();
  for (const t of allTakes()) (byScene.get(t.key) || byScene.set(t.key, []).get(t.key)).push(t);
  for (const list of byScene.values()) {
    let top = Math.max(0, ...list.map((t) => t.take.v || 0));
    const used = new Set();
    for (const t of list.sort((a, b) => a.take.at - b.take.at)) {
      if (!t.take.v || used.has(t.take.v)) {
        t.take.v = ++top;
        // It goes to the end, past any that were dragged there.
        if (t.take.o === undefined) { const end = Math.max(0, ...list.filter((x) => x !== t && x.take.o !== undefined).map((x) => x.take.o)); if (end >= top) t.take.o = end + 1; }
      }
      used.add(t.take.v);
    }
  }
}
const write = (results, take) => { for (const r of results) { if (take) r.slate = { ...take }; else delete r.slate; } };
function changed() { number(); save(true); paintAll(); bus.emit('slate'); }

// `mark` is one of MARKS, or null to take the result off the Slate.
export function setMark(nodeId, it, mark) {
  const results = findResults(nodeId, it); if (!results.length) return;
  const had = results.find((r) => r.slate)?.slate || null;
  if ((had?.mark || null) === mark) return;
  bus.emit('history:run-edit', nodeId); // ⌘Z puts the mark back as it was
  if (!mark) write(results, null);
  else if (had) write(results, { ...had, mark });
  else {
    // A node whose last take was filed under a scene by hand goes on in that scene.
    const before = allTakes().filter((t) => t.node.id === nodeId).sort((a, b) => b.take.at - a.take.at)[0];
    write(results, { mark, v: 0, at: Date.now(), ...(before?.take.scene ? { scene: before.take.scene } : {}) });
  }
  changed();
}
export const toggleMark = (nodeId, it, mark) => setMark(nodeId, it, takeOf(nodeId, it)?.mark === mark ? null : mark);
export const takeOf = (nodeId, it) => findResults(nodeId, it).find((r) => r.slate)?.slate || null;
// File one take under another scene, where it gets that scene's next number.
function moveTo(nodeId, it, name) {
  const results = findResults(nodeId, it), take = takeOf(nodeId, it), node = state.nodes[nodeId]; if (!take) return;
  const next = String(name || '').trim().slice(0, 60); if (keyOf(sceneOf(node, take)) === keyOf(next || UNSORTED)) return;
  bus.emit('history:run-edit', nodeId);
  write(results, filed(nodeId, take, next));
  changed();
}
// The same take in another scene: no number yet, and no place.
function filed(nodeId, { scene, o, ...rest }, next) {
  const own = groupOf(nodeId)?.label; // the group's own folder needs no name of its own
  return { ...rest, v: 0, ...(next && keyOf(next) !== keyOf(own || UNSORTED) ? { scene: next } : {}) };
}
// Put a take between two others (either may be missing), in their scene. Its place is the number half-way between
// theirs; if there is no room left between them, the scene's places are handed out afresh.
function placeTake(t, name, prev, next) {
  const id = t.node.id, node = state.nodes[id], take = takeOf(id, t.r); if (!node || !take) return;
  const of = (x) => { const k = x && takeOf(x.node.id, x.r); return k ? rank(k) : null; };
  const same = keyOf(sceneOf(node, take)) === keyOf(name);
  let lo = of(prev), hi = of(next), others = [];
  if (lo !== null && hi !== null && !(hi - lo > 1e-6)) {
    others = (scenes().find((s) => s.key === keyOf(name))?.takes || []).filter((x) => x.r !== t.r);
    const i = others.findIndex((x) => x.node.id === next.node.id && x.r.url === next.r.url); lo = i; hi = i + 1; // places 1, 2, 3…: it goes in after the i-th
  }
  const o = lo !== null && hi !== null ? (lo + hi) / 2 : lo !== null ? lo + 1 : hi !== null ? hi - 1 : undefined;
  bus.emit('history:run-edit', [id, ...others.map((x) => x.node.id)]);
  others.forEach((x, i) => write(findResults(x.node.id, x.r), { ...x.take, o: i + 1 }));
  const now = same ? { ...take } : filed(id, take, name);
  if (o !== undefined) now.o = o;
  write(findResults(id, t.r), now);
  changed();
}
// Put a scene before another, or last.
function placeScene(key, before) {
  const keys = scenes().map((s) => s.key).filter((k) => k !== key);
  const i = before === null ? -1 : keys.indexOf(before); keys.splice(i < 0 ? keys.length : i, 0, key);
  if (keys.at(-1) === keyOf(UNSORTED)) keys.pop(); // it is last anyway, and goes on being last when there are more
  bus.emit('history:user');
  state.slateOrder = [...keys, ...state.slateOrder.filter((k) => !keys.includes(k) && k !== keyOf(UNSORTED))]; // one with no takes just now may have some again
  changed();
}
// Rename a folder. A folder that is a group's renames the group, so the board and the Slate always agree.
function renameScene(key, name) {
  const next = String(name || '').trim().slice(0, 60); if (!next) return;
  const takes = allTakes().filter((t) => t.key === key); if (!takes.length) return;
  bus.emit('history:user');
  bus.emit('history:run-edit', [...new Set(takes.map((t) => t.node.id))]);
  const groups = new Set();
  for (const t of takes) {
    const g = t.take.scene ? null : groupOf(t.node.id);
    if (g) groups.add(g); else for (const r of findResults(t.node.id, t.r)) r.slate = { ...r.slate, scene: next };
  }
  for (const g of groups) g.label = next;
  if (groups.size) { renderGroups(); bus.emit('groups:list'); }
  if (openKey === key) openKey = keyOf(next);
  if (state.slateOrder.includes(key)) state.slateOrder = [...new Set(state.slateOrder.map((k) => (k === key ? keyOf(next) : k)))];
  changed();
}

// ---------- the mark on a result ----------
function paint(b, take, node) {
  const shows = take ? `${sceneOf(node, take)} · V${take.v} · ${markLabel(take.mark)}` : '-';
  if (b.dataset.shows === shows) return; b.dataset.shows = shows;
  b.classList.toggle('on', !!take);
  if (take) { b.innerHTML = ''; b.append(dot(take.mark), `V${take.v}`); b.title = shows; }
  else { b.innerHTML = ICON.slate; b.title = 'Mark this take'; }
}
// Every mark on the board. A node's takes are looked up once for all of its buttons, and a button that already shows
// the right thing is left alone.
function paintAll() {
  const found = new Map();
  for (const b of document.querySelectorAll('.take-btn')) {
    const node = state.nodes[b.dataset.node]; if (!node) continue;
    let of = found.get(node.id);
    if (!of) {
      found.set(node.id, of = { url: new Map(), job: new Map() });
      if (canTake(node)) for (const { r } of resultsOf(node)) {
        of.url.set(r.url, of.url.get(r.url) || r.slate || null);
        if (r.jobId) (of.job.get(r.jobId) || of.job.set(r.jobId, []).get(r.jobId)).push(r);
      }
    }
    const job = of.job.get(b.dataset.job);
    paint(b, of.url.has(b.dataset.url) ? of.url.get(b.dataset.url) : job?.length === 1 ? job[0].slate : null, node);
  }
}
// The button in a result's corner: shown while the pointer is over the picture, and for good once it is marked.
export function takeButton(node, it, cls = '') {
  if (!slateOn() || !canTake(node) || !it || !it.url) return null;
  const b = button(`take-btn ${cls}`.trim(), '', () => openCard(b, node.id, it));
  b.dataset.node = node.id; b.dataset.url = it.url; if (it.jobId) b.dataset.job = it.jobId;
  b.addEventListener('dblclick', (e) => e.stopPropagation());
  paint(b, takeOf(node.id, it), node);
  return b;
}

// ---------- the little card that button opens ----------
let card = null; // { box, nodeId, it, at, marked }
function closeCard() { if (!card) return; card.box.remove(); card = null; }
function openCard(from, nodeId, it) {
  const again = card && card.from === from; closeCard(); if (again) return;
  const box = el('div', 'slate-card'); box.setAttribute('role', 'dialog');
  card = { box, from, nodeId, it, at: from.getBoundingClientRect(), marked: false };
  document.body.appendChild(box);
  // Once a mark has been given the card puts itself away as the pointer leaves it.
  box.addEventListener('pointerleave', () => { if (card?.marked && !box.querySelector('input')) closeCard(); });
  drawCard();
}
function drawCard() {
  if (!card) return;
  const { box, nodeId, it, at } = card; const node = state.nodes[nodeId]; const take = takeOf(nodeId, it);
  if (!node || !findResults(nodeId, it).length) { closeCard(); return; }
  box.innerHTML = '';
  const marks = el('div', 'slate-marks');
  for (const m of MARKS) {
    const b = button(take?.mark === m.id ? 'on' : '', take?.mark === m.id ? 'Click again to take it off the Slate' : '', () => { if (card) card.marked = true; toggleMark(nodeId, it, m.id); drawCard(); });
    b.append(dot(m.id), m.label); b.setAttribute('aria-pressed', String(take?.mark === m.id)); marks.appendChild(b);
  }
  box.appendChild(marks);
  if (take) {
    const here = sceneOf(node, take);
    const names = new Map([[keyOf(here), here]]);
    const own = groupOf(nodeId)?.label?.trim(); if (own) names.set(keyOf(own), own);
    for (const s of scenes()) names.set(s.key, s.name);
    const row = el('div', 'slate-where');
    for (const [k, name] of names) {
      if (k === keyOf(UNSORTED) && k !== keyOf(here) && own) continue; // a node in a group always has a folder
      const b = button(k === keyOf(here) ? 'on' : '', '', () => { moveTo(nodeId, it, k === keyOf(UNSORTED) ? '' : name); drawCard(); });
      b.textContent = name; row.appendChild(b);
    }
    const add = button('add', 'File it under a new scene', () => {
      const input = el('input', 'text-input'); input.placeholder = 'Scene name'; input.maxLength = 60; input.spellcheck = false;
      let keep = true;
      input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); input.blur(); } else if (e.key === 'Escape') { e.preventDefault(); keep = false; input.blur(); } });
      input.addEventListener('blur', () => { if (keep && input.value.trim()) moveTo(nodeId, it, input.value); drawCard(); });
      add.replaceWith(input); input.focus(); place();
    });
    add.textContent = '+ New scene'; row.appendChild(add);
    box.append(el('div', 'slate-k', 'Scene'), row);
  }
  place();
  function place() {
    const r = box.getBoundingClientRect();
    box.style.left = `${Math.max(8, Math.min(at.left + at.width / 2 - r.width / 2, innerWidth - r.width - 8))}px`;
    const below = at.bottom + 6; box.style.top = `${below + r.height > innerHeight - 8 ? Math.max(8, at.top - r.height - 6) : below}px`;
  }
}
window.addEventListener('pointerdown', (e) => { if (card && !card.box.contains(e.target) && !card.from.contains(e.target)) closeCard(); }, true);
window.addEventListener('wheel', (e) => { if (card && !card.box.contains(e.target)) closeCard(); }, { capture: true, passive: true });
window.addEventListener('keydown', (e) => { if (card && e.key === 'Escape' && !card.box.contains(document.activeElement)) { e.preventDefault(); e.stopImmediatePropagation(); closeCard(); } }, true);

// ---------- in the full-screen viewer ----------
// The three marks in its bottom bar. `item` is what the viewer is showing, or null when it closes.
let viewing = null;
export function viewerMarks(nodeId, item) {
  const host = $('#lb-take'); if (!host) return;
  viewing = item && findResults(nodeId, item).length ? { nodeId, item } : null;
  host.hidden = !viewing; host.innerHTML = '';
  if (!item) closeCard();
  if (!viewing) return;
  const take = takeOf(nodeId, item), node = state.nodes[nodeId];
  const seg = el('div', 'slate-marks');
  MARKS.forEach((m, i) => { const b = button(take?.mark === m.id ? 'on' : '', `${m.label} (${i + 1})`, () => toggleMark(nodeId, item, m.id)); b.append(dot(m.id), m.label); b.setAttribute('aria-pressed', String(take?.mark === m.id)); seg.appendChild(b); });
  host.appendChild(seg);
  if (take) { const where = button('slate-label', 'Change the scene', () => openCard(where, nodeId, item)); where.textContent = `${sceneOf(node, take)} · V${take.v}`; host.appendChild(where); }
}
// 1, 2 and 3 mark what the viewer is showing.
export function viewerKey(key) { const m = MARKS[Number(key) - 1]; if (!m || !viewing) return false; toggleMark(viewing.nodeId, viewing.item, m.id); return true; }
bus.on('slate', () => { if (viewing) viewerMarks(viewing.nodeId, viewing.item); });

// ---------- keeping takes when History is trimmed or cleared ----------
// "Clear history" leaves the takes: each run that holds some is cut down to them. Returns how many stayed.
export function clearHistory(node) {
  const kept = [];
  if (slateOn()) for (const run of node.data.history || []) { const results = (run.results || []).filter((r) => r && r.slate); if (results.length) kept.push({ ...run, results }); }
  node.data.history = kept;
  return kept.reduce((n, run) => n + run.results.length, 0);
}

// ---------- the Slate itself ----------
// Made to stay quick with hundreds of clips on it:
//   - a tile out of view is an empty box of the right size, filled in as it comes near and emptied as it goes;
//   - a clip is its still picture until the pointer rests on it (thumbs.js);
//   - a change touches only the tiles and headings it is about, and nothing is done while the Slate is closed.
const sheet = $('#slate'), body = $('#slate-body'), head = $('#slate-head'), panel = sheet?.querySelector('.slate-panel');
let openKey = null;  // the folder being looked into, or null for all of them
let shown = null;    // what the body holds now: 'all', 'none' or 'in:<folder>'
let headSig = '';
const cells = new Map();    // a take → its tile
const cellOf = new WeakMap();
const sections = new Map(); // a folder → its row of tiles
const along = new Map();    // how far along each row was scrolled
let back = 0, opener = null;

export const slateShown = () => !!sheet && !sheet.hidden;
export function toggleSlate(force) {
  if (!slateOn() || !sheet) return;
  const show = force === undefined ? sheet.hidden : force;
  if (show === !sheet.hidden) return;
  closeCard();
  sheet.hidden = !show; $('#btn-slate')?.classList.toggle('on', show);
  if (!show) {
    wipe(); along.clear(); head.innerHTML = ''; headSig = '';
    if (opener && opener !== document.body && opener.isConnected) opener.focus({ preventScroll: true });
    opener = null; return;
  }
  opener = document.activeElement; openKey = null; back = 0;
  number(); draw(); panel.focus({ preventScroll: true });
}
// Escape: out of a folder first, then out of the Slate.
export function slateEscape() { if (openKey) look(null); else toggleSlate(false); }
function look(key) {
  if (key && !openKey) back = body.scrollTop;
  openKey = key; draw(); body.scrollTop = key ? 0 : back;
}

// Go to a take on the board.
function goTo(t) {
  toggleSlate(false);
  const folded = collapsedGroupOf(t.node.id); if (folded) setCollapsed(folded.id, false);
  const e = nodeEl(t.node.id); if (!e) return;
  if (![...(t.node.data.results || [])].some((r) => r.url === t.r.url)) e.querySelector('.history-disc')?.classList.add('open'); // it is in an earlier run
  select([t.node.id]); bringToFront(t.node.id);
  animateToRect({ x: t.node.x, y: t.node.y, w: e.offsetWidth, h: e.offsetHeight }, 110, 1);
  const on = [...e.querySelectorAll('.take-btn')].find((b) => b.dataset.url === t.r.url)?.closest('.thumb, .audio-result, .media-frame');
  if (on) { on.classList.add('take-flash'); setTimeout(() => on.classList.remove('take-flash'), 2200); }
}

// ---------- tiles ----------
const watch = sheet && window.IntersectionObserver ? new IntersectionObserver((list) => {
  for (const e of list) { const c = cellOf.get(e.target); if (c) { if (e.isIntersecting) fill(c); else empty(c); } }
}, { root: body, rootMargin: '500px 0px', scrollMargin: '0px 500px' }) : null;
const itemsOf = (takes) => takes.map((t) => ({ ...t.r, kind: kindOf(t.node), model: t.model, nodeId: t.node.id }));
const count = (n) => `${n} take${n === 1 ? '' : 's'}`;

// The tile for a take: the one it already has, or a new empty one.
function cell(t, key) {
  const id = `${t.node.id} ${t.r.url}`; let c = cells.get(id);
  if (!c) { c = { id, box: el('div', 'sl-take'), cap: null }; cells.set(id, c); cellOf.set(c.box, c); if (watch) watch.observe(c.box); }
  c.t = t; c.key = key;
  if (c.cap) caption(c); else if (!watch) fill(c);
  return c;
}
function fill(c) {
  if (c.cap) return;
  const { node, r } = c.t;
  const pic = button('sl-pic', '', () => goTo(c.t)); pic.setAttribute('aria-label', 'Go to this take on the board'); // no hint: it would lie over the take's own label
  const big = button('sl-big', 'Enlarge', () => {
    const items = itemsOf(scenes().find((s) => s.key === c.key)?.takes || [c.t]);
    bus.emit('lightbox', { items, index: Math.max(0, items.findIndex((x) => x.url === c.t.r.url && x.nodeId === c.t.node.id)), source: c.t.node.id });
  });
  big.innerHTML = ICON.expand;
  c.cap = el('div', 'sl-cap'); c.num = el('b');
  c.mark = button('sl-mark', 'Change the mark or the scene', () => openCard(c.mark, c.t.node.id, c.t.r));
  c.cap.append(c.num, c.mark); c.sig = ''; caption(c);
  c.box.append(pic, big, c.cap);
  if (kindOf(node) === 'video') still(r.url, pic);
  else if (kindOf(node) === 'audio') { pic.classList.add('audio'); pic.innerHTML = ICON.audio; }
  else pic.appendChild(picture(r.thumb || r.url, { decoding: 'async', alt: '' }));
}
function caption(c) {
  const { v, mark } = c.t.take, sig = `${v} ${mark}`; if (c.sig === sig) return; c.sig = sig;
  c.num.textContent = `V${v}`; c.mark.replaceChildren(dot(mark), markLabel(mark));
}
function empty(c) {
  if (!c.cap || c.box.contains(document.activeElement) || (card && c.box.contains(card.from))) return;
  for (const v of c.box.querySelectorAll('video')) drop(v);
  c.box.replaceChildren(); c.cap = c.num = c.mark = null;
}
function discard(c) { watch?.unobserve(c.box); for (const v of c.box.querySelectorAll('video')) drop(v); c.box.remove(); cells.delete(c.id); }
function wipe() {
  for (const c of [...cells.values()]) discard(c);
  for (const [k, x] of sections) along.set(k, x.row.scrollLeft);
  sections.clear(); body.innerHTML = ''; shown = null;
}
// Put these elements in this order, moving only what is out of place.
function arrange(parent, list) {
  list.forEach((e, i) => { if (parent.children[i] !== e) parent.insertBefore(e, parent.children[i] || null); });
  while (parent.children.length > list.length) parent.lastElementChild.remove();
}

// ---------- headings ----------
const stale = () => { headSig = ''; for (const x of sections.values()) x.sig = ''; };
// A folder's name, which turns into a text box to rename it.
function renamer(s, name) {
  const pen = button('sl-tool', 'Rename this scene', () => {
    const input = el('input', 'text-input sl-rename'); input.maxLength = 60; input.spellcheck = false; input.value = s.name === UNSORTED ? '' : s.name; input.placeholder = 'Scene name';
    let keep = true;
    input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); input.blur(); } else if (e.key === 'Escape') { e.preventDefault(); keep = false; input.blur(); } });
    input.addEventListener('blur', () => { stale(); if (keep && input.value.trim() && input.value.trim() !== s.name) renameScene(s.key, input.value); setTimeout(draw, 0); });
    name.replaceWith(input); pen.hidden = true; input.focus(); input.select();
  });
  pen.innerHTML = ICON.pen;
  return pen;
}
function saver(key, name) { const b = button('sl-tool', `Download ${name}`, () => download(scenes().filter((s) => s.key === key))); b.innerHTML = ICON.download; return b; }

function drawHead(all, s, total) {
  const sig = JSON.stringify([s?.key, s?.name, s?.takes.length, total, all.length, busy]); if (sig === headSig) return; headSig = sig;
  head.innerHTML = '';
  const title = el('h2', '', s ? s.name : 'Slate'); title.id = 'slate-title';
  if (s) { const out = button('icon-btn', 'All scenes (Esc)', () => look(null)); out.innerHTML = ICON.back; head.appendChild(out); }
  head.append(title);
  if (s) head.append(renamer(s, title));
  head.append(el('span', 'sl-count', s ? count(s.takes.length) : total ? `${count(total)} in ${all.length} scene${all.length === 1 ? '' : 's'}` : ''), el('span', 'sl-gap'));
  if (total) {
    const dl = button('btn primary', 'One folder, with a folder inside it for each scene', () => download(openKey ? scenes().filter((x) => x.key === openKey) : scenes()));
    dl.innerHTML = `${ICON.download}<span>${busy ? 'Preparing…' : s ? 'Download scene' : 'Download all'}</span>`; dl.disabled = busy; head.appendChild(dl);
  }
  const x = button('icon-btn', 'Close (Esc)', () => toggleSlate(false)); x.innerHTML = svg('<path d="M6 6l12 12M18 6 6 18"/>'); head.appendChild(x);
}
// One folder among the others: its heading, and its takes in a row.
function section(one) {
  let x = sections.get(one.key); const fresh = !x;
  if (fresh) { x = { sec: el('section', 'sl-scene'), bar: el('header', 'sl-bar'), row: el('div', 'sl-row'), sig: '' }; x.sec.dataset.key = one.key; x.sec.append(x.bar, x.row); sections.set(one.key, x); }
  const sig = `${one.takes.length} ${one.name}`;
  if (x.sig !== sig) {
    x.sig = sig;
    const name = button('sl-name', 'Open this scene', () => look(one.key)); name.innerHTML = ICON.folder;
    name.append(el('b', '', one.name), el('span', 'sl-count', count(one.takes.length))); name.insertAdjacentHTML('beforeend', ICON.next);
    x.pen = renamer(one, name); x.name = one.name;
    x.bar.replaceChildren(name, x.pen, saver(one.key, one.name));
  }
  return x;
}

function draw() {
  if (!slateShown() || dragging()) return; // a drag that ends draws
  if (document.activeElement?.matches?.('input') && sheet.contains(document.activeElement)) return; // a name is being typed
  const all = scenes();
  if (openKey && !all.some((s) => s.key === openKey)) openKey = null;
  const total = all.reduce((n, s) => n + s.takes.length, 0), s = openKey ? all.find((x) => x.key === openKey) : null;
  drawHead(all, s, total);
  const view = !total ? 'none' : s ? 'in' : 'all';
  if (view !== shown) {
    wipe(); shown = view;
    if (view === 'none') {
      const none = el('div', 'sl-none'); none.innerHTML = ICON.slate;
      none.append(el('b', '', 'No takes yet'), el('p', '', 'Rest the pointer on a result, or on a video you uploaded, and press the slate button in its corner. Mark it Good, Maybe or So-so and it turns up here.'));
      body.appendChild(none);
    } else if (view === 'in') body.appendChild(el('div', 'sl-grid'));
  }
  const used = new Set(), boxes = (one) => one.takes.map((t) => { const c = cell(t, one.key); used.add(c); return c.box; });
  if (view === 'in') arrange(body.firstElementChild, boxes(s));
  if (view === 'all') {
    const rows = all.map((one) => { const x = section(one); arrange(x.row, boxes(one)); return x; }), secs = rows.map((x) => x.sec);
    if (secs.some((e, i) => body.children[i] !== e)) for (const [k, x] of sections) if (x.row.scrollLeft) along.set(k, x.row.scrollLeft); // a row that is moved forgets how far along it was
    arrange(body, secs);
    for (const [k, x] of [...sections]) if (!rows.includes(x)) sections.delete(k);
    for (const [k, x] of sections) if (along.has(k)) { x.row.scrollLeft = along.get(k); along.delete(k); }
  }
  for (const c of [...cells.values()]) if (!used.has(c)) discard(c);
}

// ---------- dragging ----------
// What the tray offers for a take: the marks it has not got, and the scenes that cannot be seen from here.
function chips(box) {
  const t = cellOf.get(box).t, out = [];
  const add = (what, ...inside) => { const b = el('span', 'sl-chip'); b.append(...inside); out.push({ box: b, ...what }); };
  const icon = (name) => { const s = el('i', ''); s.innerHTML = ICON[name]; return s; };
  for (const m of MARKS) if (m.id !== t.take.mark) add({ mark: m.id }, dot(m.id), m.label);
  if (openKey) for (const s of scenes()) if (s.key !== openKey) add({ scene: s.name }, icon('folder'), el('b', '', s.name));
  add({ fresh: true }, icon('plus'), 'New scene');
  return out;
}
function droppedTake(box, { key, prev, next, chip }) {
  const t = cellOf.get(box)?.t; if (!t) return;
  if (chip?.mark) { setMark(t.node.id, t.r, chip.mark); return; }
  let name = chip?.scene || sections.get(key)?.name || t.scene;
  if (chip?.fresh) { const taken = new Set(scenes().map((s) => s.key)); let n = 1; while (taken.has(`scene ${n}`)) n++; name = `Scene ${n}`; }
  placeTake(t, name, prev && cellOf.get(prev)?.t, next && cellOf.get(next)?.t);
  if (chip?.fresh && !openKey) naming = keyOf(name);
  else if (chip) toast(`Moved to ${name}.`, 'ok');
}
let naming = null; // a scene just made by a drop, about to be given its name
function dropped() {
  draw();
  const x = naming && sections.get(naming); naming = null;
  if (x) setTimeout(() => { x.sec.scrollIntoView({ block: 'nearest' }); x.pen.click(); }, 0); // after the drag's own click has been let go by
}
// The same from the keyboard: ⌥← and ⌥→ on a take.
function nudge(e) {
  const by = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0, box = by && e.altKey && !e.metaKey && !e.ctrlKey && e.target.closest?.('.sl-take'); if (!box) return;
  e.preventDefault();
  const c = cellOf.get(box), takes = scenes().find((s) => s.key === c.key)?.takes || [], i = takes.findIndex((t) => t.r.url === c.t.r.url && t.node.id === c.t.node.id), to = i + by;
  if (i < 0 || !takes[to]) return;
  const rest = takes.filter((_, k) => k !== i);
  placeTake(c.t, c.t.scene, rest[to - 1], rest[to]);
  draw(); box.querySelector('.sl-pic')?.focus();
}

// ---------- download ----------
const extOf = (url, kind) => { const m = /\.([a-z0-9]{2,5})$/i.exec(String(url).split('?')[0]); return m ? m[1].toLowerCase() : kind === 'video' ? 'mp4' : kind === 'audio' ? 'mp3' : 'png'; };
const tidy = (s) => String(s || '').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').replace(/^\.+/, '').trim();
let busy = false;
async function download(list) {
  if (busy) return;
  const root = `${tidy(state.project?.name || state.name) || 'Lepton'} slate`;
  const files = [];
  // What you put in order keeps it as files: a number in front, since a folder sorts by name.
  const numbered = (i, n, name) => `${String(i + 1).padStart(String(Math.max(n, 10)).length, '0')} ${name}`;
  const order = scenes(), ordered = order.some((s) => state.slateOrder.includes(s.key)) && order.length > 1;
  for (const s of list) {
    const scene = tidy(s.name) || UNSORTED, own = arranged(s), at = order.findIndex((x) => x.key === s.key);
    for (const [i, t] of s.takes.entries()) files.push({ url: t.r.url, folder: [root, ordered ? numbered(at, order.length, scene) : scene], name: `${own ? numbered(i, s.takes.length, scene) : scene} V${t.take.v} - ${markLabel(t.take.mark)}.${extOf(t.r.url, kindOf(t.node))}` });
  }
  if (!files.length) return;
  busy = true; draw();
  try {
    const r = await api.zip(files, list.length === 1 && scenes().length > 1 ? `${root} - ${tidy(list[0].name)}` : root);
    const a = document.createElement('a'); a.href = r.url; a.download = ''; document.body.appendChild(a); a.click(); a.remove();
    const missed = (r.skipped || []).length;
    toast(`Downloading ${count(r.count)}.${missed ? ` ${missed} could not be read.` : ''}`, missed ? 'err' : 'ok');
  } catch (e) { toast(e.message, 'err'); }
  finally { busy = false; draw(); }
}

// ---------- keeping up ----------
let queued = false, refile = false;
const later = () => {
  if (queued || !(refile || card || slateShown())) return; queued = true;
  requestAnimationFrame(() => {
    queued = false;
    if (refile) { refile = false; number(); paintAll(); }
    // The card is redrawn only while nothing is being typed in it.
    if (card && !(card.box.contains(document.activeElement) && document.activeElement.matches('input'))) drawCard();
    draw();
  });
};

if (slateOn() && sheet) {
  $('#btn-slate')?.addEventListener('click', () => toggleSlate());
  sheet.querySelector('.slate-backdrop').addEventListener('click', () => toggleSlate(false));
  keepFocus(panel);
  slateDrag({ panel, body, chips, onLift: closeCard, onTake: droppedTake, onScene: placeScene, onEnd: dropped });
  body.addEventListener('keydown', nudge);
  // Anything that can change what is on the Slate: a mark, a run, a delete, an undo, a group, another board.
  for (const evt of ['slate', 'results', 'history', 'node:remove']) bus.on(evt, later);
  bus.on('groups:list', () => { refile = true; later(); });
  bus.on('board:mounted', () => { closeCard(); later(); });
}
