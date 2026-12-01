// What Anthropic, Google and OpenAI charge: per token for text, per image token or per image for pictures, per second
// for video. The figures are the ones each company publishes, as gathered in the open LiteLLM price table. A copy
// from the day this was written ships with the app (prices-snapshot.json), and a fresh one is read once a day, so a
// new model or a price change shows up without an update. Kie, Higgsfield and fal publish their own lists, which their
// own modules read.
const fs = require('fs');
const path = require('path');
const { ROOT } = require('./common.js');

const SNAPSHOT = path.join(__dirname, 'prices-snapshot.json');
const CACHE = path.join(ROOT, '.cache', 'model-prices.json');
const SOURCE = process.env.LEPTON_PRICES || 'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json';
const TTL = 24 * 3600 * 1000;

// The fields kept from the source, under short names: i/o per text token in and out, cr/cw a cached token read or
// written, ii/oi per image token in and out, img per picture, sec per second of video (sec4k at 4K), and the dearer
// rates past 200k or 272k tokens of input.
const FIELDS = [
  ['input_cost_per_token', 'i'], ['output_cost_per_token', 'o'], ['cache_read_input_token_cost', 'cr'], ['cache_creation_input_token_cost', 'cw'],
  ['input_cost_per_image_token', 'ii'], ['output_cost_per_image_token', 'oi'], ['output_cost_per_image', 'img'], ['input_cost_per_image', 'img'],
  ['output_cost_per_second', 'sec'], ['output_cost_per_video_per_second', 'sec'], ['output_cost_per_second_4k', 'sec4k'],
  ['input_cost_per_token_above_200k_tokens', 'i200'], ['output_cost_per_token_above_200k_tokens', 'o200'],
  ['input_cost_per_token_above_272k_tokens', 'i272'], ['output_cost_per_token_above_272k_tokens', 'o272'],
];
function compact(all) {
  const models = {};
  for (const [k, v] of Object.entries(all || {})) {
    if (!v || typeof v !== 'object' || k.startsWith('ft:')) continue;
    // GPT Image 2 is priced by the token, and how many tokens a picture takes is not published per size. fal resells
    // it at OpenAI's rate with a price per size and quality, so those rows are kept as the guide for an estimate.
    const guide = /^fal_ai\/(low|medium|high)\/\d+-x-\d+\/gpt-image-2$/.test(k);
    if (!guide && !['anthropic', 'openai', 'gemini'].includes(v.litellm_provider)) continue;
    if (!['chat', 'responses', 'image_generation', 'video_generation'].includes(v.mode)) continue;
    const e = {};
    for (const [from, to] of FIELDS) if (typeof v[from] === 'number' && !(to in e)) e[to] = v[from];
    if (Object.keys(e).length) models[k] = e;
  }
  return models;
}

let table = null, refreshing = null;
const readJson = (file) => { try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return j && j.models && Object.keys(j.models).length ? j : null; } catch { return null; } };
async function refresh() {
  const r = await fetch(SOURCE, { signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const models = compact(await r.json());
  if (Object.keys(models).length < 50) throw new Error('The price table came back nearly empty');
  table = { at: Date.now(), models };
  try { fs.mkdirSync(path.dirname(CACHE), { recursive: true }); fs.writeFileSync(CACHE, JSON.stringify(table)); } catch { /* kept in memory */ }
}
// The newest table to hand: today's, else the last one read, else the copy that ships with the app.
function prices() {
  if (!table) {
    const cached = readJson(CACHE); const shipped = readJson(SNAPSHOT);
    table = cached || (shipped ? { at: 0, models: shipped.models, shipped: shipped.at } : { at: 0, models: {} });
  }
  if (Date.now() - (table.at || 0) > TTL && !refreshing && process.env.LEPTON_PRICES !== 'off') {
    table.at = table.at || 1; // one try per start when the source cannot be reached; the day-old check takes over once it can
    refreshing = refresh().catch(() => { table.at = Date.now() - TTL + 3600 * 1000; }).finally(() => { refreshing = null; });
  }
  return table;
}

// The rates for one model, or null when the table has never heard of it. A dated id ("gpt-5-2025-08-07") is priced as
// its plain name, and a variant of a known model ("gpt-6-sol-healthcare") as that model. A "-latest" id points at
// whichever model is newest, so it is left unpriced rather than guessed.
function rateFor(provider, id) {
  const t = prices().models; const pre = provider === 'google' ? 'gemini/' : '';
  const tries = [id, id.replace(/-\d{4}-\d{2}-\d{2}$/, ''), id.replace(/-\d{8}$/, ''), id.replace(/-preview(-[\w-]+)?$/, '')];
  for (const k of tries) if (t[pre + k]) return t[pre + k];
  if (/-latest$/.test(id)) return null;
  let best = '';
  for (const k of Object.keys(t)) {
    if (!k.startsWith(pre)) continue;
    const name = k.slice(pre.length);
    if (!name || name.includes('/') || name.length <= best.length) continue;
    if (id.startsWith(name) && /^-[a-z]/.test(id.slice(name.length))) best = name;
  }
  return best ? t[pre + best] : null;
}

// What a request cost, from the token counts the provider reports. `fresh` is input read at the full rate.
function tokenUsd(rate, { fresh = 0, cacheRead = 0, cacheWrite = 0, out = 0 } = {}) {
  if (!rate || typeof rate.i !== 'number') return null;
  const all = fresh + cacheRead + cacheWrite;
  const big = rate.i272 !== undefined && all > 272000 ? [rate.i272, rate.o272] : rate.i200 !== undefined && all > 200000 ? [rate.i200, rate.o200] : null;
  const i = big ? big[0] : rate.i; const o = big && big[1] !== undefined ? big[1] : rate.o || 0;
  return fresh * i + cacheRead * (rate.cr !== undefined ? rate.cr : i) + cacheWrite * (rate.cw !== undefined ? rate.cw : i) + out * o;
}

const k = (n) => (n >= 10000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k` : String(n));
// A text model before it runs. What goes in can be counted (about four characters to a token, and a rough size for
// each attachment); what comes back cannot, so it is taken to be as long as the node's last answer, or a short page.
function llmPrice(provider, id, ctx) {
  const rate = rateFor(provider, id); if (!rate || typeof rate.i !== 'number') return null;
  const r = ctx.roles || {};
  const inTok = Math.round((ctx.inChars || 0) / 4) + (r.image || 0) * 1200 + (r.video || 0) * 6000 + (r.audio || 0) * 2000;
  const outTok = ctx.outChars ? Math.max(50, Math.round(ctx.outChars / 4)) : 700;
  const dollars = (x) => `$${Number((x * 1e6).toFixed(3))}`;
  return {
    usd: tokenUsd(rate, { fresh: inTok, out: outTok }), approx: true,
    basis: `about ${k(inTok)} tokens in and ${k(outTok)} out`,
    rate: `${dollars(rate.i)} in, ${dollars(rate.o || 0)} out per million tokens`,
  };
}

module.exports = { prices, rateFor, tokenUsd, llmPrice, compact };
