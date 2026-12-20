// Dragging on the Slate (slate.js): a take to another place, another scene or another mark; a scene to another place
// among the scenes. This file is the gesture only. What a drop means is slate.js's business, which it is told once, at
// the end: nothing is saved, and no more than a few tiles are looked at, while the pointer is moving.
//
//   Where it will land   is shown by the tile itself: it goes there at once, faded, and its neighbours make way. Tiles
//                        are all one size, so the place under the pointer is worked out, not searched for, and a tile
//                        still sliding cannot confuse it.
//   The tray             along the bottom, while a take is held: the marks, and the scenes that are not on screen.
//   Letting go elsewhere or pressing Escape puts everything back as it was.
const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
const el = (tag, cls) => { const e = document.createElement(tag); e.className = cls; return e; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const START = 6, EDGE = 56, GAP = 16; // px: how far before a press is a drag; how near an edge scrolls; between tiles

let d = null; // what is held, from the press until it is let go
export const dragging = () => !!d?.live;

// `chips()`       what the tray offers for a take: [{ box: <element>, … }]
// `onTake`        (tile, { key, prev, next } or { chip })  — key is the scene's, prev and next the tiles on either side
// `onScene`       (key, beforeKey or null)
// `onEnd`         always, last
export function slateDrag({ panel, body, chips, onLift, onTake, onScene, onEnd }) {
  body.addEventListener('pointerdown', (e) => {
    if (d || e.button !== 0 || e.pointerType === 'touch' || e.ctrlKey || e.metaKey) return;
    const tile = e.target.closest('.sl-take'), name = e.target.closest('.sl-name');
    if (tile ? e.target.closest('.sl-big, .sl-mark') : !name || body.querySelectorAll(':scope > .sl-scene').length < 2) return;
    d = { tile, sec: tile ? null : name.closest('.sl-scene'), name, id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, live: false, frame: 0, target: null };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', keys, true); window.addEventListener('blur', cancel);
  });

  function move(e) {
    if (e.pointerId !== d.id) return;
    if (!e.buttons) { cancel(); return; } // let go where the page could not hear it
    d.x = e.clientX; d.y = e.clientY;
    if (!d.live) { if (Math.hypot(d.x - d.x0, d.y - d.y0) < START) return; lift(); if (!d) return; }
    d.frame ||= requestAnimationFrame(tick);
  }
  function up(e) { if (e.pointerId !== d.id) return; if (d.live) { d.x = e.clientX; d.y = e.clientY; tick(); } finish(true); }
  function cancel() { if (d) finish(false); }
  function keys(e) { if (!d.live) return; e.preventDefault(); e.stopImmediatePropagation(); if (e.key === 'Escape') cancel(); }

  // ---------- picked up ----------
  function lift() {
    const held = d.tile || d.sec; if (!held.isConnected) { cancel(); return; }
    d.live = true; onLift();
    const g = d.ghost = el('div', 'sl-ghost'), from = d.tile ? d.tile.getBoundingClientRect() : d.name.getBoundingClientRect();
    if (d.tile) {
      const pic = d.tile.querySelector('.sl-pic'), see = pic?.querySelector('img, svg');
      const p = el('div', `sl-pic ${pic?.classList.contains('audio') ? 'audio' : ''}`); if (see) p.append(see.cloneNode(true));
      const n = el('b', ''); n.textContent = d.tile.querySelector('.sl-cap b')?.textContent || ''; g.append(p, n);
      const w = d.gw = Math.min(from.width, 224); g.style.width = `${w}px`;
      d.gx = (d.x0 - from.left) / from.width * w; d.gy = Math.min((d.y0 - from.top) / from.width * w, w * 9 / 16);
      d.home = { parent: d.tile.parentElement, slot: [...d.tile.parentElement.children].indexOf(d.tile) };
      d.at = { ...d.home };
      d.grid = d.home.parent.classList.contains('sl-grid');
      d.cols = d.grid ? getComputedStyle(d.home.parent).gridTemplateColumns.split(' ').length : 0;
      d.w = d.tile.offsetWidth + GAP; d.h = d.tile.offsetHeight + GAP;
      tray();
    } else {
      g.classList.add('scene'); g.append(...[...d.name.childNodes].slice(0, 2).map((n) => n.cloneNode(true)));
      d.gx = d.x0 - from.left; d.gy = d.y0 - from.top;
      d.line = el('div', 'sl-line'); d.line.hidden = true; body.append(d.line);
    }
    held.classList.add('sl-held'); panel.classList.add('dragging'); panel.parentElement.append(g);
    body.setPointerCapture?.(d.id);
    d.view = body.getBoundingClientRect();
    d.floor = d.tray ? d.tray.getBoundingClientRect().top : d.view.bottom;
  }
  function tray() {
    d.tray = el('div', 'sl-tray'); d.chips = chips(d.tile);
    d.tray.append(...d.chips.map((c) => c.box)); panel.append(d.tray);
    for (const c of d.chips) c.rect = c.box.getBoundingClientRect();
  }

  // ---------- on the move ----------
  function tick() {
    if (d.frame) cancelAnimationFrame(d.frame); d.frame = 0;
    if (d.tile) overTake(); else overScene();
    // Over the tray it shrinks and stands clear, above the pointer, so that the tray can be read.
    const small = d.tray && d.y >= d.floor - 8 && inside(d.view, d.x, d.y);
    d.gl = small ? d.x - d.gw * 0.2 : d.x - d.gx; d.gt = small ? d.y - d.gw * 0.225 - 32 : d.y - d.gy;
    d.ghost.style.transform = `translate3d(${d.gl}px, ${d.gt}px, 0)${small ? ' scale(0.4)' : ''}`;
    if (scroll()) d.frame = requestAnimationFrame(tick);
  }
  const inside = (r, x, y, pad = 0) => x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad;
  function overTake() {
    const chip = d.chips.find((c) => inside(c.rect, d.x, d.y, 2)) || null;
    if (chip !== d.chip) { d.chip?.box.classList.remove('over'); chip?.box.classList.add('over'); d.chip = chip; }
    if (chip) { d.target = { chip }; settle(d.home.parent, d.home.slot); return; }
    if (!inside(d.view, d.x, d.y)) { d.target = null; settle(d.home.parent, d.home.slot); return; }
    if (d.target?.chip) d.target = null;
    if (d.y >= d.floor) return; // between two chips
    const where = d.grid ? d.home.parent : document.elementFromPoint(d.x, d.y)?.closest('.sl-scene')?.querySelector('.sl-row');
    if (!where) return;         // between two scenes: it stays as it was
    const r = where.getBoundingClientRect(), n = where.children.length - (d.at.parent === where ? 1 : 0);
    const col = (x) => Math.floor((x + GAP / 2) / d.w);
    const slot = d.grid
      ? Math.max(0, Math.floor((d.y - r.top - GAP / 2) / d.h)) * d.cols + clamp(col(d.x - r.left), 0, d.cols - 1)
      : col(d.x - r.left + where.scrollLeft - 24);
    d.target = { where }; settle(where, clamp(slot, 0, n));
  }
  // Put the tile in this place, and let the ones around it slide to theirs.
  function settle(parent, slot) {
    if (d.at.parent === parent && d.at.slot === slot) return;
    const others = calm.matches ? [] : [...new Set([d.at.parent, parent])].flatMap((p) => [...p.children]).filter((t) => t !== d.tile && t.firstChild); // a tile with nothing in it is out of sight
    const was = others.map((t) => t.getBoundingClientRect());
    for (const t of others) for (const a of t.getAnimations()) a.cancel();
    const i = d.at.parent === parent && slot > d.at.slot ? slot + 1 : slot;
    parent.insertBefore(d.tile, parent.children[i] || null);
    d.at = { parent, slot };
    const now = others.map((t) => t.getBoundingClientRect());
    others.forEach((t, k) => { const x = was[k].left - now[k].left, y = was[k].top - now[k].top; if (x || y) t.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }], { duration: 180, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }); });
  }
  function overScene() {
    if (!inside(d.view, d.x, d.y)) { d.target = null; d.line.hidden = true; return; }
    const secs = [...body.querySelectorAll(':scope > .sl-scene')], own = secs.indexOf(d.sec);
    const rects = secs.map((s) => s.getBoundingClientRect());
    let i = rects.findIndex((r) => d.y < r.top + r.height / 2); if (i < 0) i = secs.length;
    const idle = i === own || i === own + 1; d.line.hidden = idle;
    d.target = idle ? null : { before: secs[i]?.dataset.key ?? null };
    if (!idle) d.line.style.top = `${Math.max(4, (i < secs.length ? rects[i].top - 8 : rects.at(-1).bottom + 4) - d.view.top + body.scrollTop)}px`;
  }
  // Near an edge the list, or the row under the pointer, scrolls by itself. True while it is doing so.
  function scroll() {
    const { view, x, y } = d; if (!inside(view, x, y) || d.chip || (d.tray && y >= d.floor)) return false;
    const push = (at, lo, hi) => (at < lo + EDGE ? -(lo + EDGE - at) : at > hi - EDGE ? at - (hi - EDGE) : 0) * 0.3;
    const t = body.scrollTop, row = d.tile && !d.grid ? d.target?.where : null, l = row?.scrollLeft;
    const down = push(y, view.top, d.floor), side = row ? push(x, view.left, view.right) : 0;
    if (down) body.scrollTop = t + down;
    if (side) row.scrollLeft = l + side;
    return body.scrollTop !== t || (!!row && row.scrollLeft !== l);
  }

  // ---------- let go ----------
  function finish(kept) {
    const it = d, { live, tile, target } = it;
    window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('keydown', keys, true); window.removeEventListener('blur', cancel);
    if (!live) { d = null; return; }
    cancelAnimationFrame(it.frame);
    if (tile && (!kept || !target)) settle(it.home.parent, it.home.slot);
    const moved = tile && (it.at.parent !== it.home.parent || it.at.slot !== it.home.slot);
    // The click that ends a drag is not a click on what happens to be there.
    const stop = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
    window.addEventListener('click', stop, true); setTimeout(() => window.removeEventListener('click', stop, true), 0);
    if (body.hasPointerCapture?.(it.id)) body.releasePointerCapture(it.id);
    panel.classList.remove('dragging'); (tile || it.sec).classList.remove('sl-held'); it.tray?.remove(); it.line?.remove();
    const to = kept && target?.chip ? null : (tile || it.name).getBoundingClientRect(), g = it.ghost, x = it.gl, y = it.gt;
    if (calm.matches || it.sec) g.remove();
    else g.animate(to ? [{ transform: `translate(${x}px, ${y}px)` }, { transform: `translate(${to.left}px, ${to.top}px)` }] : [{ opacity: 1 }, { opacity: 0 }], { duration: to ? 140 : 100, easing: 'ease-out', fill: 'forwards' }).finished.finally(() => g.remove());
    d = null;
    try {
      if (kept && target) {
        if (it.sec) onScene(it.sec.dataset.key, target.before);
        else if (target.chip) onTake(tile, { chip: target.chip });
        else if (moved) onTake(tile, { key: it.at.parent.closest('.sl-scene')?.dataset.key ?? null, prev: tile.previousElementSibling, next: tile.nextElementSibling });
      }
    } finally { onEnd(); }
  }
}
