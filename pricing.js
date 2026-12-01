// What runs cost. Two halves:
//   an estimate before a node runs, worked out by its provider from that provider's published prices and the node's
//   settings (providers/*.js `price`), and
//   a record of what was spent, written when a run finishes: the estimate for images, video and audio, and the real
//   figure wherever the provider reports what a request used (every text model, and pictures from Google and OpenAI).
// Nothing here talks to a provider on the user's account: the price lists are public pages, apart from fal's, which
// wants a key. A run that fails or is stopped before it is sent is not recorded.
const fs = require('fs');
const path = require('path');
const { rateFor, tokenUsd, prices } = require('./providers/prices.js');

module.exports = ({ ROOT, PROVIDERS, keyFor, findModel, skillChars, send, fail, readJson }) => {
  const LEDGER = path.join(ROOT, '.cache', 'spend.json');
  const KEEP = 20000; // runs remembered; the oldest go first
  let ledger = null, timer = null;
  const book = () => { if (!ledger) { try { ledger = JSON.parse(fs.readFileSync(LEDGER, 'utf8')); } catch { ledger = null; } if (!ledger || !Array.isArray(ledger.entries)) ledger = { since: Date.now(), entries: [] }; } return ledger; };
  const write = () => { clearTimeout(timer); timer = setTimeout(() => { try { fs.mkdirSync(path.dirname(LEDGER), { recursive: true }); fs.writeFileSync(`${LEDGER}.tmp`, JSON.stringify(ledger)); fs.renameSync(`${LEDGER}.tmp`, LEDGER); } catch { /* next time */ } }, 200); };

  // ---------- before a run ----------
  // One node's run: { job_type, params, medias or roles, count, chars, inChars, outChars, skills } → the estimate, or
  // null when the provider's list has no price for this model.
  async function estimate(item) {
    const m = await findModel(String(item.job_type || ''));
    const p = PROVIDERS[m.provider];
    if (!p.price) return null;
    const roles = {};
    for (const x of Array.isArray(item.medias) ? item.medias : []) if (x && x.role) roles[x.role] = (roles[x.role] || 0) + 1;
    for (const [k, v] of Object.entries(item.roles || {})) if (Number(v) > 0) roles[k] = Number(v);
    const medias = Object.entries(roles).flatMap(([role, n]) => Array.from({ length: Math.min(n, 20) }, () => ({ role })));
    const params = item.params && typeof item.params === 'object' ? item.params : {};
    const chars = Number.isFinite(Number(item.chars)) ? Number(item.chars) : String(params.prompt || '').length;
    const inChars = (Number(item.inChars) || 0) + (Array.isArray(item.skills) && item.skills.length ? skillChars(item.skills) : 0);
    const one = await p.price(keyFor(m.provider), m, { params, roles, medias, chars, inChars, outChars: Number(item.outChars) || 0 });
    if (!one || !Number.isFinite(one.usd) || one.usd < 0) return null;
    const n = one.per ? 1 : Math.max(1, Math.min(400, Math.round(Number(item.count) || 1)));
    const x = (v) => (Number.isFinite(v) ? v * n : undefined);
    return {
      usd: x(one.usd), usdMax: x(one.usdMax), credits: x(one.credits), creditsMax: x(one.creditsMax),
      approx: !!one.approx, from: !!one.from, per: one.per || null, n, each: one.usd,
      basis: one.basis || '', rate: one.rate || '', provider: m.provider, providerName: p.name, name: m.display_name, type: m.type,
    };
  }
  // The same, as the one figure the record keeps (the middle of a range), never taking long and never throwing.
  async function quote(item) {
    try {
      const e = await Promise.race([estimate(item), new Promise((r) => setTimeout(() => r(null), 6000))]);
      if (!e || e.per) return null;
      const mid = (a, b) => (Number.isFinite(b) && b > a ? (a + b) / 2 : a);
      return { usd: mid(e.usd, e.usdMax), ...(Number.isFinite(e.credits) ? { credits: mid(e.credits, e.creditsMax) } : {}), exact: false, name: e.name, type: e.type };
    } catch { return null; }
  }
  // A text model's real cost, from the token counts that came back.
  function tokenCost(m, usage) {
    if (!usage) return null;
    const usd = tokenUsd(rateFor(m.provider, m.job_type.replace(/^[a-z]+:/, '')), usage);
    if (!Number.isFinite(usd)) return null;
    return { usd, exact: true, name: m.display_name, type: 'llm', tokens: { in: (usage.fresh || 0) + (usage.cacheRead || 0) + (usage.cacheWrite || 0), out: usage.out || 0 } };
  }

  // ---------- after a run ----------
  // Called whenever a job changes: a finished one with a cost is written down, once.
  function settle(j) {
    if (!j || j.charged) return;
    if (j.kind === 'generate' && j.status !== 'completed') return;
    let c = j.cost;
    if (Number.isFinite(j.usd)) c = { ...(c || {}), usd: j.usd, exact: true, credits: undefined }; // the provider said what it used
    if (!c || !Number.isFinite(c.usd)) return;
    j.charged = true;
    const b = book();
    b.entries.push({ at: Date.now(), provider: j.provider, model: j.model, name: c.name || j.model, type: c.type || (j.kind === 'complete' ? 'llm' : ''), usd: c.usd, ...(Number.isFinite(c.credits) ? { credits: c.credits } : {}), ...(c.exact ? { exact: true } : {}) });
    if (b.entries.length > KEEP) b.entries.splice(0, b.entries.length - KEEP);
    write();
  }

  function summary() {
    const b = book(); const now = new Date();
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const month = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    const week = day - 6 * 24 * 3600 * 1000;
    const t = { today: 0, week: 0, month: 0, all: 0, runs: b.entries.length, monthRuns: 0 };
    const byProvider = new Map(), byModel = new Map();
    const days = Array.from({ length: 30 }, (_, i) => ({ day: day - (29 - i) * 24 * 3600 * 1000, usd: 0 }));
    for (const e of b.entries) {
      t.all += e.usd;
      if (e.at >= day) t.today += e.usd;
      if (e.at >= week) t.week += e.usd;
      const d = days[29 - Math.floor((day + 24 * 3600 * 1000 - 1 - e.at) / (24 * 3600 * 1000))]; if (d) d.usd += e.usd;
      if (e.at < month) continue;
      t.month += e.usd; t.monthRuns++;
      const pv = byProvider.get(e.provider) || { id: e.provider, name: (PROVIDERS[e.provider] || {}).name || e.provider, usd: 0, credits: 0, runs: 0 };
      pv.usd += e.usd; pv.credits += e.credits || 0; pv.runs++; byProvider.set(e.provider, pv);
      const mk = `${e.provider}|${e.name}`; const mv = byModel.get(mk) || { provider: pv.name, name: e.name, type: e.type, usd: 0, runs: 0 };
      mv.usd += e.usd; mv.runs++; byModel.set(mk, mv);
    }
    const top = (m) => [...m.values()].sort((a, c) => c.usd - a.usd);
    return {
      since: b.since, totals: t, days, byProvider: top(byProvider), byModel: top(byModel).slice(0, 12),
      recent: b.entries.slice(-60).reverse().map((e) => ({ ...e, providerName: (PROVIDERS[e.provider] || {}).name || e.provider })),
      pricesAt: prices().at || 0,
    };
  }

  const routes = {
    // { items: [{ key, job_type, … }] } → { results: { key: estimate or null } }
    'POST /api/estimate': async (req, res) => {
      try {
        const { items = [] } = await readJson(req);
        const results = {};
        await Promise.all(items.slice(0, 200).map(async (it) => { try { results[it.key] = await estimate(it); } catch { results[it.key] = null; } }));
        send(res, 200, { results });
      } catch (e) { fail(res, e); }
    },
    'GET /api/spend': async (req, res) => { try { send(res, 200, summary()); } catch (e) { fail(res, e); } },
    'POST /api/spend/clear': async (req, res) => { try { ledger = { since: Date.now(), entries: [] }; write(); send(res, 200, summary()); } catch (e) { fail(res, e); } },
  };
  return { routes, estimate, quote, tokenCost, settle, summary };
};
