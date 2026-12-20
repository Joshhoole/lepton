// How far along a running picture, video or sound probably is. No provider reports this, so it is paced from how
// long this model has taken here before (timings.js on the server keeps the times): it jumps ahead early, reaches 90%
// about when this model usually finishes, then creeps through the 90s and never stops dead. When the result arrives
// the bar sweeps to 100%. The percentage is for feel; the time beside it is the honest part.
import { state, isGen } from './state.js';
import { api } from './api.js';

const DEFAULT = { image: 40, video: 360, audio: 60 }; // seconds, until a model has run here a few times
const LEARN = 3; // runs before a model's own times are used
let book = { models: {} };

export async function loadTimings() {
  try { const b = await api.timings(); if (b && b.models) book = b; } catch { /* keep what we have */ }
}

// The settings that change how long a run takes. Worked out the same way as on the server (timings.js).
function shapeOf(params = {}) {
  const dur = Number(String(params.duration ?? params.seconds ?? params.length ?? '').replace(/[^\d.]/g, '')) || '';
  const res = String(params.resolution ?? params.quality ?? params.mode ?? '').toLowerCase();
  return `${dur}|${res}`;
}
const sorted = (a) => [...a].sort((x, y) => x - y);
const at = (s, q) => s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))];

// What this run is expected to take: { mid, late, low, high, runs } in seconds. `runs` is 0 while it is a guess.
export function expected(node) {
  const meta = node.data.runMeta || {};
  const m = book.models[meta.model || node.data.model];
  let list = m && m.shapes && m.shapes[shapeOf(meta.params)];
  if (!list || list.length < LEARN) list = m && m.all;
  if (!list || list.length < LEARN) { const mid = DEFAULT[node.type] || 60; return { mid, late: mid * 2.5, runs: 0 }; }
  const s = sorted(list); const mid = Math.max(3, at(s, 0.5));
  return { mid, late: Math.max(at(s, 0.9), mid * 1.4), low: s[0], high: s[s.length - 1], runs: s.length };
}

// The curve: a quick 30% in the first sixth of the usual time, steady to 90% at the usual time, then ever slower.
function curve(x) {
  if (x <= 0) return 0;
  if (x < 0.15) { const u = x / 0.15; return 30 * (1 - (1 - u) * (1 - u)); }
  if (x < 1) { const u = (x - 0.15) / 0.85; return 30 + 60 * (1 - Math.pow(1 - u, 1.4)); }
  return 90 + 9 * (1 - Math.exp(-(x - 1) / 1.2));
}

const clock = (secs) => {
  secs = Math.max(0, Math.round(secs));
  if (secs >= 3600) return `${Math.floor(secs / 3600)} h ${Math.round((secs % 3600) / 60)} min`;
  if (secs >= 600) return `${Math.round(secs / 60)} min`;
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
};
const span = (secs) => (secs >= 90 ? `${Math.round(secs / 60)} min` : `${Math.round(secs)} s`);

// Where a running node is: { pct, status, tip }.
export function progressOf(node) {
  const res = node.data.results || [];
  const done = res.filter((r) => r.status === 'completed').length;
  const elapsed = (Date.now() - ((node.data.runMeta && node.data.runMeta.at) || Date.now())) / 1000;
  const e = expected(node);
  let pct = curve(elapsed / e.mid);
  if (res.length > 1) pct = Math.max(pct, (99 * done) / res.length);
  pct = Math.min(99, Math.max(1, Math.floor(pct))); // never a dead 0% at the start of a long video
  const count = res.length > 1 ? `${done}/${res.length} · ` : '';
  const late = elapsed > e.late;
  const usual = e.runs && e.mid >= 90 ? ` of ~${span(e.mid)}` : ''; // long runs say what is usual: "8:12 of ~11 min"
  const status = late ? `Longer than usual · ${clock(elapsed)}` : `${count}${clock(elapsed)}${usual}`;
  const tip = e.runs
    ? `This model has taken ${e.low === e.high ? span(e.low) : `${span(e.low)} to ${span(e.high)}`} here (last ${e.runs} run${e.runs === 1 ? '' : 's'}). The percentage is an estimate from those times.`
    : 'The percentage is an estimate until this model has run here a few times.';
  return { pct, status, tip };
}

// The running look of one node's button and status line.
export function paintProgress(node, btn, st) {
  const p = progressOf(node);
  const fill = btn && btn.querySelector('.gen-fill'); if (fill) fill.style.width = `${p.pct}%`;
  const num = btn && btn.querySelector('.gen-pct'); if (num) num.textContent = `${p.pct}%`;
  if (btn) btn.title = btn.title ? `${btn.title}\n\n${p.tip}` : p.tip; // the button sets its own title first on every repaint
  if (st) { st.textContent = p.status; st.title = p.tip; }
}

// Keeps every running node moving between the checks with the server.
let repaint = () => {};
export function startProgress(paint) {
  repaint = paint;
  setInterval(() => {
    for (const n of Object.values(state.nodes)) if (n.data.status === 'running' && isGen(n)) repaint(n);
  }, 500);
}
