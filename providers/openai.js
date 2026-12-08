// OpenAI API: GPT Image models, Sora video, and GPT models for the LLM node.
const fs = require('fs');
const path = require('path');
const { fetchJson, saveResult, localFile, b64, ApiError, P } = require('./common.js');
const { prices, rateFor, llmPrice } = require('./prices.js');

const BASE = 'https://api.openai.com/v1';
const hdr = (key) => ({ Authorization: `Bearer ${key}` });

const IMAGE_SIZES = ['auto', '1024x1024', '1536x1024', '1024x1536'];
const LLM_ORDER = ['gpt-6-astra', 'gpt-5.6-sol', 'gpt-5.6', 'gpt-5.6-terra', 'gpt-5.6-luna', 'gpt-5.5', 'gpt-5.4', 'gpt-5.4-mini', 'gpt-5.1', 'gpt-5', 'gpt-5-mini', 'gpt-4.1', 'gpt-4o'];

function classify(id) {
  if (/^gpt-image/.test(id)) return 'image';
  if (/^sora/.test(id)) return 'video';
  if (/^(gpt-6|gpt-5|gpt-4\.1|gpt-4o|o3|o4)/.test(id) && !/realtime|audio|transcribe|tts|search|deep-research|image|embedding|codex|instruct|moderation|preview-\d{4}/.test(id)) return 'llm'; // deep research needs tools a plain request does not carry
  return null;
}
const nice = (id) => id.replace(/^gpt-image-/, 'GPT Image ').replace(/^sora-/, 'Sora ').replace(/^gpt-/, 'GPT-').replace(/-(\w)/g, (m, c) => ' ' + c.toUpperCase());

// What OpenAI documents (developers.openai.com/api/docs/guides/image-generation, read 2026-12-08): Sunburst and Flare
// (GPT Image 2.5 and 2.6) add the "xhigh" and "max" qualities; GPT Image 2 stops at "high".
const imageQualities = (id) => (/^gpt-image-2\.\d/.test(id) ? ['auto', 'low', 'medium', 'high', 'xhigh', 'max'] : ['auto', 'low', 'medium', 'high']);
// Reasoning models (the o series, GPT-5 and later) take no temperature, so they have no Temperature control and none is sent.
const takesTemperature = (id) => /^gpt-4/.test(id);
function toModel(id) {
  const type = classify(id);
  if (!type) return null;
  const base = { job_type: `openai:${id}`, display_name: nice(id), type, provider: 'openai' };
  if (type === 'image') {
    return { ...base, params: [
      P('prompt', 'string', null, null, { required: true }),
      P('size', 'string', 'auto', IMAGE_SIZES),
      P('quality', 'string', 'auto', imageQualities(id), { labels: { xhigh: 'Extra high', max: 'Max' } }),
      P('background', 'string', 'auto', ['auto', 'opaque', 'transparent']),
      P('output_format', 'string', 'png', ['png', 'jpeg', 'webp']),
      P('image_urls', 'array[string]', null, null, { maxItems: 16 }),
    ], medias: [{ role: 'image', param: 'image_urls', multi: true, max: 16 }] };
  }
  if (type === 'video') {
    return { ...base, params: [
      P('prompt', 'string', null, null, { required: true }),
      P('size', 'string', '1280x720', ['1280x720', '720x1280', '1920x1080', '1080x1920']),
      P('duration', 'integer', 8, [4, 8, 12]),
      P('image_url', 'string', null),
    ], medias: [{ role: 'start_image', param: 'image_url', multi: false }] };
  }
  return { ...base, params: [
    P('prompt', 'string', null, null, { required: true }),
    ...(takesTemperature(id) ? [P('temperature', 'number', 1, null, { min: 0, max: 2 })] : []),
    P('image_urls', 'array[string]', null), P('audio_urls', 'array[string]', null),
  ], medias: [{ role: 'image', param: 'image_urls', multi: true }, { role: 'audio', param: 'audio_urls', multi: true }] };
}

async function listModels(key) {
  const r = await fetchJson(`${BASE}/models`, { headers: hdr(key), timeoutMs: 30000 });
  const ids = (r.data || []).map((m) => m.id);
  const out = ids.map(toModel).filter(Boolean);
  const rank = (m) => { const id = m.job_type.slice(7); const i = LLM_ORDER.indexOf(id); return i >= 0 ? i : 100; };
  out.sort((a, b) => rank(a) - rank(b) || b.job_type.localeCompare(a.job_type, undefined, { numeric: true }));
  return out;
}
async function verify(key) {
  try { await fetchJson(`${BASE}/models`, { headers: hdr(key), timeoutMs: 20000 }); return { ok: true }; }
  catch (e) { return { ok: false, error: e.message }; }
}

async function generate(key, model, params, medias, count, _schema, ctl) {
  const id = model.replace(/^openai:/, '');
  if (/^sora/.test(id)) return generateVideo(key, id, params, medias, count, ctl);
  const refs = medias.filter((m) => m.role === 'image');
  const common = { model: id, prompt: params.prompt || '', n: 1 };
  for (const k of ['size', 'quality', 'background', 'output_format']) if (params[k] && params[k] !== 'auto') common[k] = params[k];
  if (params.size === 'auto' || !params.size) delete common.size;
  // A quality left on the node from a model that has more of them: this model's own choice is used instead.
  if (common.quality && !imageQualities(id).includes(common.quality)) delete common.quality;
  if (common.background === 'transparent' && common.output_format === 'jpeg') throw new ApiError('A transparent background needs PNG or WebP. Change Format, or set Background to Auto.');
  const call = async () => {
    if (refs.length) {
      const form = new FormData();
      for (const [k, v] of Object.entries(common)) form.append(k, String(v));
      for (const m of refs) { const f = await localFile(m); form.append('image[]', new Blob([fs.readFileSync(f.abs)], { type: f.mime }), path.basename(f.abs)); }
      return fetchJson(`${BASE}/images/edits`, { method: 'POST', headers: hdr(key), form, timeoutMs: 300000 });
    }
    return fetchJson(`${BASE}/images/generations`, { method: 'POST', headers: hdr(key), body: common, timeoutMs: 300000 });
  };
  require('./common.js').aboutToSend(ctl);
  const runs = await Promise.allSettled(Array.from({ length: count }, call));
  const jobs = [], errors = [];
  for (const r of runs) {
    if (r.status === 'rejected') { errors.push(r.reason.message); continue; }
    for (const d of r.value.data || []) {
      if (!d.b64_json) continue;
      const fmt = params.output_format || 'png';
      const url = saveResult(Buffer.from(d.b64_json, 'base64'), fmt === 'jpeg' ? 'image/jpeg' : fmt === 'webp' ? 'image/webp' : 'image/png', 'gptimage');
      const usd = imageUsd(id, r.value.usage);
      jobs.push({ id: `openai:done:${url}`, status: 'completed', result_url: url, ...(usd !== null ? { usd } : {}) });
    }
  }
  if (!jobs.length && !errors.length) errors.push('No image returned');
  return { jobs, errors };
}

async function generateVideo(key, id, params, medias, count, ctl) {
  const start = medias.find((m) => m.role === 'start_image' || m.role === 'image');
  const call = async () => {
    const form = new FormData();
    form.append('model', id); form.append('prompt', params.prompt || '');
    if (params.size) form.append('size', params.size);
    if (params.duration) form.append('seconds', String(params.duration));
    if (start) { const f = await localFile(start); form.append('input_reference', new Blob([fs.readFileSync(f.abs)], { type: f.mime }), path.basename(f.abs)); }
    return fetchJson(`${BASE}/videos`, { method: 'POST', headers: hdr(key), form, timeoutMs: 60000 });
  };
  require('./common.js').aboutToSend(ctl);
  const runs = await Promise.allSettled(Array.from({ length: count }, call));
  const jobs = [], errors = [];
  for (const r of runs) {
    if (r.status === 'rejected') errors.push(r.reason.message);
    else if (r.value && r.value.id) jobs.push({ id: `openai:${r.value.id}`, status: String(r.value.status || 'queued') });
    else errors.push('No video job returned');
  }
  return { jobs, errors };
}

async function job(key, id) {
  const vid = id.replace(/^openai:/, '');
  if (vid.startsWith('done:')) return { id, status: 'completed', result_url: vid.slice(5) };
  const r = await fetchJson(`${BASE}/videos/${vid}`, { headers: hdr(key), timeoutMs: 30000 });
  const status = String(r.status || 'queued');
  if (status === 'failed') return { id, status: 'failed', error: r.error?.message || 'Video generation failed' };
  if (status !== 'completed') return { id, status: status === 'in_progress' ? 'in_progress' : 'queued' };
  const res = await fetchJson(`${BASE}/videos/${vid}/content`, { headers: hdr(key), raw: true, timeoutMs: 300000 });
  const url = saveResult(Buffer.from(await res.arrayBuffer()), 'video/mp4', 'sora');
  return { id, status: 'completed', result_url: url, extra_urls: [] };
}

async function transcribe(key, f) {
  const form = new FormData();
  form.append('model', 'gpt-4o-transcribe');
  form.append('file', new Blob([fs.readFileSync(f.abs)], { type: f.mime }), path.basename(f.abs));
  const r = await fetchJson(`${BASE}/audio/transcriptions`, { method: 'POST', headers: hdr(key), form, timeoutMs: 300000 });
  return r.text || '';
}

// `history` makes it a conversation (the Chat node): the turns so far, oldest first, as { role, text }. What is attached
// rides on the first thing the user said, so the opening of the request is the same on every turn (OpenAI bills a
// repeated opening at a lower rate).
async function complete(key, model, { system, instructions, prompt, medias = [], params = {}, history = null }) {
  const id = model.replace(/^openai:/, '');
  const attached = [];
  for (const m of medias) {
    const f = await localFile(m);
    if (m.label && f.mime.startsWith('image/')) attached.push({ type: 'input_text', text: `${m.label}:` });
    if (f.mime.startsWith('image/')) attached.push({ type: 'input_image', image_url: `data:${f.mime};base64,${b64(f.abs)}`, detail: 'auto' });
    else if (f.mime.startsWith('audio/')) attached.push({ type: 'input_text', text: `[${m.label ? `${m.label}: transcript` : 'Transcript'} of ${path.basename(f.abs)}]\n${await transcribe(key, f)}` });
    else throw new ApiError('OpenAI text models cannot read video. Use a Gemini model for video input, or connect an image.');
  }
  const past = Array.isArray(history) ? history.filter((h) => h && h.text).map((h) => (h.role === 'assistant'
    ? { role: 'assistant', content: [{ type: 'output_text', text: String(h.text) }] }
    : { role: 'user', content: [{ type: 'input_text', text: String(h.text) }] })) : [];
  const first = past.findIndex((m) => m.role === 'user');
  if (first >= 0) past[first].content = [...attached, ...past[first].content];
  const content = [];
  const chat = Array.isArray(history); // in a conversation what is attached always comes first, so every turn opens alike
  if (chat && first < 0) content.push(...attached);
  if (prompt) content.push({ type: 'input_text', text: prompt });
  if (!chat) content.push(...attached);
  if (instructions) content.push({ type: 'input_text', text: instructions });
  if (!content.length) content.push({ type: 'input_text', text: 'Describe the input.' });
  const body = { model: id, input: [...past, { role: 'user', content }] };
  if (system) body.instructions = system;
  if (params.temperature !== undefined && params.temperature !== '' && takesTemperature(id)) body.temperature = Number(params.temperature);
  const r = await fetchJson(`${BASE}/responses`, { method: 'POST', headers: hdr(key), body, timeoutMs: 300000 });
  let text = r.output_text;
  if (!text) text = (r.output || []).flatMap((o) => o.content || []).filter((c) => c.type === 'output_text').map((c) => c.text).join('').trim();
  if (!text) throw new ApiError('The model returned nothing.');
  // What it used, for the cost. OpenAI's input count includes what it read from its cache.
  const u = r.usage || {}; const cached = (u.input_tokens_details && u.input_tokens_details.cached_tokens) || 0;
  return { text, usage: { fresh: Math.max(0, (u.input_tokens || 0) - cached), cacheRead: cached, out: u.output_tokens || 0 } };
}

// ---------- what a run costs ----------
// A picture's real cost, from the token counts that come back with it: text and image tokens in, image tokens out.
function imageUsd(id, usage) {
  const rate = rateFor('openai', id);
  if (!rate || !usage || typeof rate.oi !== 'number') return null;
  const d = usage.input_tokens_details || {};
  const textIn = d.text_tokens !== undefined ? d.text_tokens : usage.input_tokens || 0;
  return textIn * (rate.i || 0) + (d.image_tokens || 0) * (rate.ii || rate.i || 0) + (usage.output_tokens || 0) * rate.oi;
}
// Before it runs. OpenAI prices pictures by the token and does not say ahead of time how many a picture will take, so
// the guide is a price per quality and size: its own list for GPT Image 1 and 1.5, and for GPT Image 2 onwards the
// list of a reseller that passes OpenAI's rate on. "Auto" could land on any quality, so it gives the range.
function imageGuide(id, quality, size) {
  const t = prices().models; const base = id.replace(/-\d{4}-\d{2}-\d{2}$/, '');
  const dims = size === '1536x1024' ? '1024-x-1536' : size.replace('x', '-x-');
  const row = /^gpt-image-2/.test(base) ? t[`fal_ai/${quality}/${dims}/gpt-image-2`] : t[`${quality}/${size.replace('x', '-x-')}/${base}`];
  return row && typeof row.img === 'number' ? row.img : null;
}
async function price(key, model, ctx) {
  const id = model.job_type.replace(/^openai:/, ''); const params = ctx.params || {};
  if (model.type === 'llm') return llmPrice('openai', id, ctx);
  if (model.type === 'video') {
    const rate = rateFor('openai', id); if (!rate || typeof rate.sec !== 'number') return null;
    const secs = Number(params.duration) || 8;
    return { usd: rate.sec * secs, basis: `${secs} s at $${rate.sec} a second` };
  }
  // The two qualities above "high" have no published figure; they cost at least what "high" does, so that is shown as "from".
  const over = params.quality === 'xhigh' || params.quality === 'max';
  const qs = !params.quality || params.quality === 'auto' ? ['low', 'medium', 'high'] : over ? ['high'] : [params.quality];
  const ss = !params.size || params.size === 'auto' ? ['1024x1024', '1024x1536'] : [params.size];
  const found = []; for (const q of qs) for (const s of ss) { const v = imageGuide(id, q, s); if (v !== null) found.push(v); }
  if (!found.length) return null;
  const lo = Math.min(...found), hi = Math.max(...found);
  const said = [over ? `${params.quality === 'max' ? 'max' : 'extra high'} quality` : qs.length === 1 ? `${qs[0]} quality` : 'any quality', ss.length === 1 ? ss[0].replace('x', ' × ') : 'any size'].join(', ');
  return { usd: lo, ...(hi > lo && !over ? { usdMax: hi } : {}), approx: true, ...(over ? { from: true } : {}), basis: said, rate: 'Billed by the token, so this is a guide. The real figure is recorded when the picture arrives.' };
}

module.exports = {
  id: 'openai', name: 'OpenAI', short: 'OpenAI',
  blurb: 'GPT Image models, Sora video and GPT models for the LLM node (audio is transcribed; video input not supported).',
  consoleUrl: 'https://platform.openai.com/api-keys',
  fields: [{ name: 'key', label: 'API key', placeholder: 'Add your API key', secret: true }],
  parseKey: (f) => (f.key || '').trim(),
  keyHint: (k) => `${k.slice(0, 7)}…${k.slice(-4)}`,
  verify, listModels, generate, job, complete, price,
  accepts: { image: true, video: false, audio: true },
};
