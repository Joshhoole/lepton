// What a node's next run is expected to cost: a small figure at the top right of every node that spends money, kept
// up to date as its model, settings, connections and text change. The sums are done by the server from each provider's
// published prices (pricing.js); this file gathers what a node would send, asks, and shows the answer.
import { api } from './api.js';
import { state, bus, incoming, kindOf, isRunnable } from './state.js';
import { nodeEl } from './canvas.js';
import { AUTO } from './models.js';

const PORT_ROLE = { refs: 'image', start: 'start_image', end: 'end_image', vrefs: 'video', arefs: 'audio' };
const textOf = (e) => { const s = state.nodes[e.from]; if (!s) return ''; const d = s.data || {}; return s.type === 'batch' ? (d.items || []).join('\n') : String(d.text ?? d.output ?? d.prompt ?? ''); };
const linkedChars = (node, port = 'prompt') => incoming(node.id, port).reduce((n, e) => n + textOf(e).length, 0);
const len = (s) => String(s || '').length;
// What kind of thing a node hands on, for a text model's attachments.
const kindOfSource = (s) => (s.type === 'media' ? s.data.kind || 'image' : s.type === 'video' || s.type === 'audio' ? s.type : 'image');

// Everything about a node that changes its price, as the request the server answers.
function requestFor(node) {
  const d = node.data || {}; if (!d.model || !isRunnable(node)) return null;
  const params = {};
  for (const [k, v] of Object.entries(d.params || {})) if (v !== undefined && v !== null && v !== '' && v !== AUTO) params[k] = v;
  const roles = {};
  if (kindOf(node) === 'llm') {
    for (const e of incoming(node.id, 'media')) { const s = state.nodes[e.from]; if (s) { const k = kindOfSource(s); roles[k] = (roles[k] || 0) + 1; } }
    const skills = incoming(node.id, 'skills').map((e) => state.nodes[e.from]).filter((s) => s && s.type === 'skill' && s.data.skill).map((s) => s.data.skill);
    let inChars = len(d.system) + linkedChars(node), outChars = len(d.output);
    if (node.type === 'template') inChars += len(JSON.stringify(d.values || {})) + len(d.spec && d.spec.system) + 400;
    else inChars += len(d.instructions);
    return { job_type: d.model, params, roles, skills, inChars, outChars, count: 1 };
  }
  for (const [port, role] of Object.entries(PORT_ROLE)) { const n = incoming(node.id, port).length; if (n) roles[role] = n; }
  let prompts = 0;
  for (const e of incoming(node.id, 'prompt')) { const s = state.nodes[e.from]; if (s && s.type === 'batch' && e.fromPort === 'all') prompts += (s.data.items || []).length; }
  prompts = prompts || 1;
  const count = (node.type === 'image' ? Math.max(1, Math.min(4, d.batch || 1)) : 1) * prompts;
  const chars = incoming(node.id, 'prompt').length ? Math.round(linkedChars(node) / prompts) : len(d.prompt);
  return { job_type: d.model, params, roles, count, chars };
}

// ---------- asking ----------
const answers = new Map(); // what was asked → the answer (or null: no price known)
const want = new Map();    // node id → what it is waiting on
let timer = null;
const MAX_KEPT = 600;
async function flush() {
  timer = null;
  const items = []; const asked = new Set();
  for (const [id, sig] of want) { const node = state.nodes[id]; if (!node || answers.has(sig) || asked.has(sig)) continue; asked.add(sig); items.push({ key: sig, ...JSON.parse(sig) }); }
  if (items.length) {
    try {
      const sent = items.slice(0, 200); // the most the server takes in one go; the rest are asked for next
      const r = await api.estimate(sent);
      for (const it of sent) answers.set(it.key, (r.results && r.results[it.key]) || null);
      if (items.length > sent.length && !timer) timer = setTimeout(flush, 300);
      if (answers.size > MAX_KEPT) for (const k of [...answers.keys()].slice(0, answers.size - MAX_KEPT)) answers.delete(k);
    } catch { /* the server is busy or out of date: the figure stays as it was and is asked for again on the next change */ }
  }
  for (const [id, sig] of [...want]) { if (!answers.has(sig)) continue; want.delete(id); const node = state.nodes[id]; if (node) paint(node, answers.get(sig)); }
}
// Look again at what a node will cost. Cheap to call often: nothing is asked while the answer is already known.
export function refreshCost(node) {
  if (!node || !isRunnable(node)) return;
  const req = requestFor(node);
  if (!req) { want.delete(node.id); paint(node, null); return; }
  const sig = JSON.stringify(req);
  if (answers.has(sig)) { want.delete(node.id); paint(node, answers.get(sig)); return; }
  want.set(node.id, sig);
  clearTimeout(timer); timer = setTimeout(flush, 300);
}
export const refreshAllCosts = () => { for (const n of Object.values(state.nodes)) if (isRunnable(n)) refreshCost(n); };
// Prices were read again (Refresh models): forget the answers and ask afresh.
export const forgetCosts = () => { answers.clear(); refreshAllCosts(); };

// ---------- showing ----------
export function money(v) {
  if (!Number.isFinite(v)) return '';
  if (v === 0) return '$0';
  if (v < 0.0005) return '<$0.001';
  if (v < 0.1) return `$${v.toFixed(3).replace(/0$/, '')}`;
  if (v < 100) return `$${v.toFixed(2)}`;
  return `$${Math.round(v).toLocaleString()}`;
}
const credits = (c) => `${Number(c.toFixed(c < 10 ? 2 : 1)).toLocaleString()} credit${c === 1 ? '' : 's'}`;
function label(e) {
  if (e.per) return `${money(e.usd)}/${e.per === 'second' ? 's' : e.per}`;
  if (Number.isFinite(e.usdMax) && e.usdMax > e.usd) return `${money(e.usd)}–${money(e.usdMax).slice(1)}`;
  if (e.from) return `from ${money(e.usd)}`;
  return `${e.approx ? '~' : ''}${money(e.usd)}`;
}
function explain(e, node) {
  const lines = [`${e.name} on ${e.providerName}`];
  const range = Number.isFinite(e.usdMax) && e.usdMax > e.usd;
  let sum = range ? `${money(e.usd)} to ${money(e.usdMax)}` : money(e.usd);
  if (Number.isFinite(e.credits)) sum = `${range && Number.isFinite(e.creditsMax) ? `${credits(e.credits).replace(/ credits?$/, '')} to ${credits(e.creditsMax)}` : credits(e.credits)} (${sum})`;
  if (e.per) sum += ` per ${e.per}`;
  lines.push(`${e.basis ? `${e.basis[0].toUpperCase()}${e.basis.slice(1)}: ` : ''}${sum}${e.n > 1 ? ` for ${e.n} results` : ''}`);
  if (e.rate) lines.push(/[.!]$/.test(e.rate) ? e.rate : `${e.rate[0].toUpperCase()}${e.rate.slice(1)}.`);
  if (e.type === 'llm') lines.push('The length of the reply decides the rest. The real cost of each run is recorded in Settings.');
  else if (e.per) lines.push('The total depends on the length of what is connected.');
  else lines.push(`${e.approx || range || e.from ? 'A guide' : 'An estimate'} from ${e.providerName}'s published prices.`);
  const last = node.data.lastCost;
  if (last && Number.isFinite(last.usd)) lines.push(`Last run: ${money(last.usd)}${last.exact ? '' : ' (estimated)'}.`);
  return lines.join('\n');
}
function paint(node, e) {
  const chip = nodeEl(node.id)?.querySelector('.node-head .node-cost'); if (!chip) return;
  if (!e || !Number.isFinite(e.usd) || e.usd === 0) { chip.hidden = true; chip.textContent = ''; chip.removeAttribute('title'); return; }
  chip.hidden = false; chip.textContent = label(e); chip.title = explain(e, node);
}

// ---------- when to look again ----------
const later = new Map();
const soon = (id, ms = 250) => { clearTimeout(later.get(id)); later.set(id, setTimeout(() => { later.delete(id); refreshCost(state.nodes[id]); }, ms)); };
// Anything typed or chosen inside a node: its text, a setting, the model.
for (const evt of ['input', 'change']) document.addEventListener(evt, (ev) => { const id = ev.target && ev.target.closest ? ev.target.closest('.node')?.dataset.id : null; if (id && state.nodes[id] && isRunnable(state.nodes[id])) soon(id); }, true);
// Text further up changed: everything it feeds is looked at again.
bus.on('prompt:change', (id) => { for (const e of Object.values(state.edges)) if (e.from === id) soon(e.to, 400); });
for (const evt of ['edge:add', 'edge:remove', 'edge:refresh']) bus.on(evt, (e) => { if (e && e.to) soon(e.to, 50); });
bus.on('edges:reorder', ({ id }) => soon(id, 50));
bus.on('llm:output', (id) => soon(id, 50));
bus.on('status', (id) => { const n = state.nodes[id]; if (n && n.data.status !== 'running') soon(id, 50); });
bus.on('board:mounted', () => setTimeout(refreshAllCosts, 0));
bus.on('node:add', (n) => soon(n.id, 50));
bus.on('costs:forget', forgetCosts);
