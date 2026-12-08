// Higgsfield API: Seedance, Kling, Wan, Soul and the rest of the Higgsfield catalogue.
const fs = require('fs');
const path = require('path');
const { ROOT, UPLOADS, fetchJson, localFile, ApiError, mimeOf } = require('./common.js');

const BASE = (process.env.HIGGSFIELD_API || 'https://api.higgsfield.ai').replace(/\/$/, '');
const CATALOG_PATH = path.join(ROOT, 'public', 'catalog-api.json');
const DOCS_CACHE = path.join(ROOT, '.cache', 'model-docs.json');
const URL_CACHE = path.join(UPLOADS, '.api-urls.json');
const hdr = (key) => ({ Authorization: `Key ${key}` });
const PREFIX = 'hf:';

// ---------- schema helpers ----------
function mediaRolesFor(params, type = 'image') {
  const roles = [];
  for (const p of params) {
    const n = p.name; const isArr = String(p.type).startsWith('array');
    if (/^(first_frame|start_image|start_frame|image_start|init_image|first_image)/.test(n)) roles.push({ role: 'start_image', param: n, multi: false, required: !!p.required });
    else if (/^(last_frame|end_image|end_frame|image_end|tail_image|last_image)/.test(n)) roles.push({ role: 'end_image', param: n, multi: false });
    else if (n === 'image_urls' || n === 'reference_image_urls' || n === 'reference_images' || n === 'images' || (isArr && /image/.test(n))) roles.push({ role: 'image', param: n, multi: true, max: p.maxItems, required: !!p.required });
    else if (n === 'image_url' || n === 'image' || n === 'reference_image_url' || n === 'input_image' || /image_url$/.test(n)) roles.push({ role: type === 'video' ? 'start_image' : 'image', param: n, multi: false, required: !!p.required });
    else if (n === 'video_urls' || (isArr && /video/.test(n))) roles.push({ role: 'video', param: n, multi: true, max: p.maxItems });
    else if (n === 'video_url' || n === 'video') roles.push({ role: 'video', param: n, multi: false, required: !!p.required });
    else if (n === 'audio_urls') roles.push({ role: 'audio', param: n, multi: true });
    else if (n === 'audio_url' || n === 'audio') roles.push({ role: 'audio', param: n, multi: false });
  }
  return roles;
}
function paramsFromJsonSchema(schema) {
  if (!schema || typeof schema !== 'object') return [];
  const required = new Set(schema.required || []);
  return Object.entries(schema.properties || {}).map(([name, p]) => {
    let type = p.type;
    if (!type && Array.isArray(p.anyOf)) type = p.anyOf.map((t) => t.type).filter(Boolean).join('|');
    if (Array.isArray(type)) type = type.join('|');
    if (type === 'array' && p.items && p.items.type) type = `array[${p.items.type}]`;
    const out = { name, type: type || 'string', required: required.has(name) };
    const en = p.enum || (p.anyOf || []).flatMap((t) => t.enum || []);
    if (en && en.length) out.enum = en;
    if (p.default !== undefined) out.default = p.default;
    if (p.minimum !== undefined) out.min = p.minimum;
    if (p.maximum !== undefined) out.max = p.maximum;
    if (p.maxItems !== undefined) out.maxItems = p.maxItems;
    return out;
  });
}
let bundled = null;
function bundledCatalogue() {
  if (bundled) return bundled;
  try { bundled = new Map((JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8')).models || []).map((m) => [m.endpoint, m])); } catch { bundled = new Map(); }
  return bundled;
}
let docsCache = null;
function readDocsCache() { if (docsCache) return docsCache; try { docsCache = JSON.parse(fs.readFileSync(DOCS_CACHE, 'utf8')); } catch { docsCache = {}; } return docsCache; }
function writeDocsCache() { try { fs.mkdirSync(path.dirname(DOCS_CACHE), { recursive: true }); fs.writeFileSync(DOCS_CACHE, JSON.stringify(docsCache)); } catch { /* ignore */ } }

// Parameter tables embedded in the public model pages.
function parseParamTable(text) {
  const t = text.replace(/\\u003c/g, '<').replace(/\\u003e/g, '>').replace(/\\u0026/g, '&').replace(/\\"/g, '"').replace(/\\n/g, '\n');
  // The required column says Yes/No, or Conditional for inputs a mode takes in some combinations (Kling 4.0's reference images).
  const re = /^\| `([a-z_0-9]+)` \| `([^`]+)` \| (Yes|No|Required|Optional|Conditional) \| (`[^`]*`|—|-|) ?\| ([^\n]*?) ?\|$/gm;
  const seen = new Set(); const params = [];
  let m;
  while ((m = re.exec(t))) {
    const [, name, type, req, def, notes] = m;
    if (seen.has(name)) continue; seen.add(name);
    const p = { name, type, required: req === 'Yes' || req === 'Required' };
    const d = def.replace(/`/g, '').trim();
    if (d && d !== '—' && d !== '-') { try { p.default = JSON.parse(d); } catch { p.default = d; } }
    const opt = /Options: ([^.|]+)/.exec(notes);
    if (opt) { let vals = opt[1].split(',').map((v) => v.trim()).filter(Boolean); if (/^(integer|number)/.test(type)) vals = vals.map((v) => (isNaN(Number(v)) ? v : Number(v))); p.enum = vals; }
    const mn = /Minimum: ([\-0-9.]+)/.exec(notes), mx = /Maximum: ([\-0-9.]+)/.exec(notes);
    if (mn) p.min = Number(mn[1]); if (mx) p.max = Number(mx[1]);
    const mi = /Maximum (?:length|items): (\d+)/.exec(notes);
    if (mi && type.startsWith('array')) p.maxItems = Number(mi[1]);
    const ml = /Maximum length: (\d+)/.exec(notes); if (ml && !type.startsWith('array')) p.maxLength = Number(ml[1]);
    params.push(p);
  }
  return params;
}
// The parameter table on some model pages leaves out the file inputs (Soul 2 image-to-image lists everything but
// image_url). The page's code sample does show them, so its input keys fill the gaps.
function parseSampleInputs(html) {
  const text = html.replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/\\u0022|\\"/g, '"');
  const i = text.indexOf('input:'); if (i < 0) return [];
  const block = text.slice(i, i + 4000);
  const end = block.search(/withPolling|\n\s*\}\s*,?\s*\n\s*\)/); const scope = end > 0 ? block.slice(0, end) : block;
  return [...new Set([...scope.matchAll(/"([a-z_][a-z0-9_]*)"\s*:/gi)].map((m) => m[1]))];
}
const MEDIA_KEY = /(image|video|audio|frame|mask)/i;
// Key/value pairs of the code sample, for pages that have no parameter table at all (Kling 4.0 at launch).
function parseSampleValues(html) {
  const text = html.replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/\\u0022|\\"/g, '"');
  const i = text.indexOf('input:'); if (i < 0) return {};
  const scope = text.slice(i, i + 4000).split(/withPolling/)[0];
  const out = {};
  for (const m of scope.matchAll(/"([a-z_][a-z0-9_]*)"\s*:\s*("([^"]*)"|true|false|null|-?\d+(?:\.\d+)?|\[)/gi)) {
    const [, k, raw, str] = m;
    out[k] = str !== undefined ? str : raw === 'true' ? true : raw === 'false' ? false : raw === 'null' ? null : raw === '[' ? [] : Number(raw);
  }
  return out;
}
const SAMPLE_ENUMS = {
  aspect_ratio: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'], resolution: ['480p', '720p', '1080p', '4k'], quality: ['basic', 'high'],
  mode: ['std', 'pro'], output_format: ['png', 'jpeg', 'webp'], image_size: ['1K', '2K', '4K'],
};
function paramsFromSample(kv) {
  const params = [];
  for (const [k, v] of Object.entries(kv)) {
    if (k === 'prompt') { params.push({ name: k, type: 'string', required: true }); continue; }
    if (MEDIA_KEY.test(k) && !/strength|weight|size|count|resolution|duration|ratio|fps|seed/i.test(k)) continue; // handled by addSampleMedia
    if (typeof v === 'boolean') params.push({ name: k, type: 'boolean', default: v });
    else if (typeof v === 'number') params.push({ name: k, type: Number.isInteger(v) ? 'integer' : 'number', default: v, ...(k === 'duration' ? { min: 1, max: 30 } : {}) });
    else if (typeof v === 'string' && SAMPLE_ENUMS[k]) params.push({ name: k, type: 'string', default: v, enum: [...new Set([...SAMPLE_ENUMS[k], v])] });
    else if (typeof v === 'string' && k === 'duration') params.push({ name: k, type: 'string', default: v, enum: [...new Set(['5', '10', v])] });
    else if (typeof v === 'string' && k !== 'negative_prompt') params.push({ name: k, type: 'string', default: v });
  }
  return params;
}
function addSampleMedia(params, sampleKeys, slug) {
  const names = new Set(params.map((p) => p.name));
  for (const k of sampleKeys) {
    if (names.has(k) || !MEDIA_KEY.test(k) || /strength|weight|size|count|resolution|duration|ratio|fps|seed/i.test(k)) continue;
    params.push({ name: k, type: /s$/.test(k) ? 'array[string]' : 'string', required: /image-to-|reference-to-|video-edit|video-extend|motion|-to-video|image2|edit$/.test(slug), fromSample: true });
  }
  return params;
}
// The page's own JSON schema ("Input JSON Schema"). Pages whose table has another layout (Happy Wan) are read from it,
// and it is the one place that says which settings an endpoint fixes to a single value.
function pageSchema(html) {
  const t = html.replace(/\\u003c/g, '<').replace(/\\u003e/g, '>').replace(/\\u0026/g, '&').replace(/\\\\/g, '\u0001').replace(/\\"/g, '"').replace(/\\n/g, '\n').replace(/\u0001/g, '\\');
  const i = t.indexOf('### Input JSON Schema'); if (i < 0) return null;
  const m = /```json\n([\s\S]*?)\n```/.exec(t.slice(i, i + 80000)); if (!m) return null;
  try { const s = JSON.parse(m[1]); return s && typeof s.properties === 'object' ? s : null; } catch { return null; }
}
// What the schema adds to the table: settings Lepton can show (text, numbers, switches, lists of links), not nested objects.
const SHOWABLE = /^(string|integer|number|boolean|array\[string\])(\|null)?$/;
function withPageSchema(params, sch, slug) {
  if (!sch) return { params, taken: new Set(params.map((x) => x.name)) };
  const fromTable = params.length > 0; // a page whose table was read keeps the table's word on what is required
  // Where both describe a setting, the schema's choices and limits win: it is what the endpoint checks a request against,
  // and the table's wording can be misread (Seedream 5 Pro's "1k, 1.5k, 2k" came out as "1k, 1").
  const closed = sch.additionalProperties === false;
  params = params.filter((x) => !closed || sch.properties[x.name] || x.name === 'prompt');
  for (const x of params) {
    const q = sch.properties[x.name]; if (!q) continue;
    const en = q.enum || (q.anyOf || []).flatMap((t) => t.enum || []);
    if (en.length) x.enum = en;
    if (q.minimum !== undefined) x.min = q.minimum;
    if (q.maximum !== undefined) x.max = q.maximum;
    if (q.maxItems !== undefined) x.maxItems = q.maxItems;
  }
  const taken = new Set(params.map((x) => x.name));
  for (const x of paramsFromJsonSchema(sch)) { if (!taken.has(x.name) && SHOWABLE.test(x.type)) params.push(x); taken.add(x.name); }
  // A setting with one accepted value ("mode": "i2v") is not a choice: it is left out, and the endpoint fills it in.
  const fixed = new Set(Object.entries(sch.properties).filter(([, q]) => q && q.const !== undefined).map(([k]) => k));
  params = params.filter((x) => !fixed.has(x.name));
  // "Give a start frame or an end frame" is written as a condition, not as a required field. Lepton asks for the start frame,
  // which also keeps reference images going to the reference endpoint of the same family.
  if (!fromTable && /image-to-video/.test(slug) && !params.some((x) => x.required && MEDIA_KEY.test(x.name))) {
    const start = params.find((x) => /^(image_url|image|start_image_url|first_frame_url)$/.test(x.name));
    if (start) start.required = true;
  }
  return { params, taken };
}
const DOCS_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
const DOCS_VERSION = 7; // bump when the way pages are read changes, so cached entries are refreshed
async function fetchModelDocs(slug) {
  const cache = readDocsCache();
  // A model's page is read again after a week, so a resolution or length Higgsfield adds shows up without a new Lepton.
  if (cache[slug] && cache[slug].v === DOCS_VERSION && Date.now() - (cache[slug].at || 0) < DOCS_MAX_AGE) return cache[slug].params;
  try {
    const r = await fetch(`https://open.higgsfield.ai/models/${slug}/playground`, { headers: { 'User-Agent': 'Mozilla/5.0 Lepton' }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) return cache[slug] ? cache[slug].params : null;
    const html = await r.text();
    // The table is the best source; what it leaves out comes from the page's schema, then from the code sample.
    const read = withPageSchema(parseParamTable(html), pageSchema(html), slug);
    let params = read.params;
    const have = read.taken;
    for (const x of paramsFromSample(parseSampleValues(html))) if (!have.has(x.name)) params.push(x);
    params = addSampleMedia(params, parseSampleInputs(html), slug);
    if (params.length) { cache[slug] = { params, at: Date.now(), v: DOCS_VERSION, price: parsePrice(html, slug), priceAt: Date.now(), pv: PRICE_V }; writeDocsCache(); return params; }
  } catch { /* offline or page changed */ }
  return cache[slug] ? cache[slug].params : null;
}
function genericParams(m) {
  const ops = m.operation_type || [];
  const params = [{ name: 'prompt', type: 'string', required: true }];
  if (ops.includes('image2video')) params.push({ name: 'image_url', type: 'string', required: true });
  if (ops.includes('image_edit')) params.push({ name: 'image_urls', type: 'array[string]', required: true });
  if (ops.includes('video2video')) params.push({ name: 'video_url', type: 'string', required: true });
  return params;
}
const guessType = (m) => { const t = String(m.output_type || m.type || '').toLowerCase(); return /video/.test(t) ? 'video' : /audio/.test(t) ? 'audio' : 'image'; };

function normalizeModel(m, paramsOverride) {
  const slug = m.slug || m.endpoint;
  const type = guessType(m);
  let params = paramsOverride || (Array.isArray(m.params) ? m.params : paramsFromJsonSchema(m.inputSchema || m.input_schema));
  let schemaSource = paramsOverride ? 'docs' : 'live';
  if (!params.length) {
    const b = bundledCatalogue().get(slug);
    if (b) { params = b.params; schemaSource = 'catalog'; } else { params = genericParams(m); schemaSource = 'generic'; }
  }
  return {
    job_type: PREFIX + slug, display_name: m.title || m.name || slug, description: m.description || '', type, provider: 'higgsfield',
    operation_type: m.operation_type || [], credits: Number(m.base_credits || 0) || 0, params, medias: mediaRolesFor(params, type), schemaSource, slug,
  };
}
// "finalize-draft" finishes an earlier draft by its id, which a node has no way to hold, so it is left out.
const isUsable = (m) => !m.is_workflow && !(m.operation_type || []).includes('character') && m.slug !== 'soul-id' && !/\/finalize-draft$/.test(m.slug || '');

const CURATED = [
  'bytedance/seedance-2.0', 'bytedance/seedance-2.5', 'kling-video/v3.0/std', 'kling-video/v3.0/pro', 'kling-video/o3', 'kling-video/omni',
  'higgsfield-ai/soul/v2/standard', 'xai/grok-imagine-image-2.0', 'ideogram/v4.0', 'alibaba/qwen-image-3',
];

// ---------- one entry per model: merge input-mode variants ----------
// Higgsfield publishes "Seedance 2.0" as text-to-video, image-to-video and reference-to-video endpoints.
// These differ only by which inputs they take, so they become one model whose ports are the union; the
// endpoint is chosen at run time from what is connected. Distinct tasks (motion control, edit, extend) stay separate.
const MODE_SEGMENTS = new Set(['text-to-video', 'image-to-video', 'reference-to-video', 'first-last-frame', 'image-reference', 'video-reference', 'text-to-image', 'edit']);
const familyOf = (slug) => slug.split('/').filter((seg) => !MODE_SEGMENTS.has(seg)).join('/');
const isModeVariant = (slug) => slug.split('/').some((seg) => MODE_SEGMENTS.has(seg));
const humanize = (s) => s.replace(/-/g, ' ').replace(/\b(std|pro|4k|v\d)\b/gi, (m) => ({ std: 'Standard', pro: 'Pro', '4k': '4K' }[m.toLowerCase()] || m.toUpperCase())).replace(/^\w/, (c) => c.toUpperCase());

// One model, several endpoints: a setting shows every choice any of its endpoints takes, and the widest range. The endpoint
// picked at run time is then held to its own list (see checkChoices), so a choice it lacks is named before anything is sent.
function unionOf(variants) {
  const params = []; const byName = new Map();
  for (const v of variants) for (const p of v.params) {
    const have = byName.get(p.name);
    if (!have) { const c = { ...p, ...(Array.isArray(p.enum) ? { enum: [...p.enum] } : {}) }; byName.set(p.name, c); params.push(c); continue; }
    if (Array.isArray(have.enum) && Array.isArray(p.enum)) {
      const extra = (a, b) => a.filter((x) => !b.some((y) => String(y) === String(x)));
      have.enum = p.enum.length > have.enum.length ? [...p.enum, ...extra(have.enum, p.enum)] : [...have.enum, ...extra(p.enum, have.enum)];
    }
    if (typeof have.min === 'number' && typeof p.min === 'number') have.min = Math.min(have.min, p.min);
    if (typeof have.max === 'number' && typeof p.max === 'number') have.max = Math.max(have.max, p.max);
  }
  // An input or setting is a must for the merged model only when every one of its endpoints insists on it: Seedance's
  // image-to-video needs a start frame, its text-to-video takes none, so the model as a whole runs without one. (The
  // endpoint that is picked for a run still checks what it needs itself.)
  for (const c of params) if (c.required) c.required = variants.every((v) => v.params.some((p) => p.name === c.name && p.required));
  const medias = []; const byRole = new Map();
  for (const v of variants) for (const m of v.medias) {
    const have = byRole.get(m.role);
    if (!have) { const c = { ...m }; byRole.set(m.role, c); medias.push(c); continue; }
    if (typeof have.max === 'number' && typeof m.max === 'number') have.max = Math.max(have.max, m.max);
  }
  for (const c of medias) if (c.required) c.required = variants.every((v) => v.medias.some((m) => m.role === c.role && m.required));
  return { params, medias };
}
function mergeFamilies(list) {
  const groups = new Map();
  for (const m of list) {
    const key = isModeVariant(m.slug) ? `${m.type}|${familyOf(m.slug)}` : `${m.type}|${m.slug}`;
    (groups.get(key) || groups.set(key, []).get(key)).push(m);
  }
  const out = [];
  for (const [key, ms] of groups) {
    if (ms.length === 1 && !isModeVariant(ms[0].slug)) { out.push(ms[0]); continue; }
    const family = key.split('|')[1];
    const u = unionOf(ms);
    const title = ms.map((m) => m.display_name.replace(/\s*(text|image|reference)[\s-]to[\s-](video|image)\s*$/i, '').trim()).sort((a, b) => a.length - b.length)[0];
    out.push({
      job_type: PREFIX + family, slug: family, display_name: title, description: ms[0].description, type: ms[0].type, provider: 'higgsfield',
      operation_type: [...new Set(ms.flatMap((m) => m.operation_type))], credits: Math.max(...ms.map((m) => m.credits)),
      params: u.params, medias: u.medias, schemaSource: 'merged', variants: ms,
    });
  }
  // Titles that still collide (different tasks) get the distinguishing part of their path appended.
  const byName = new Map();
  for (const m of out) { const k = `${m.type}|${m.display_name}`; (byName.get(k) || byName.set(k, []).get(k)).push(m); }
  for (const ms of byName.values()) {
    if (ms.length < 2) continue;
    const segs = ms.map((m) => m.slug.split('/'));
    const common = new Set(segs[0].filter((seg) => segs.every((x) => x.includes(seg))));
    const TASK = new Set(['motion-control', 'video-edit', 'video-extend', 'object-swap', 'motion-transfer']);
    for (const m of ms) {
      const distinct = m.slug.split('/').filter((seg) => (!common.has(seg) || TASK.has(seg)) && !/^v\d/.test(seg));
      if (distinct.length) m.display_name = `${m.display_name} · ${distinct.map(humanize).join(' ')}`;
    }
  }
  return out;
}

let docsFill = null;
async function listModels(key) {
  const r = await fetchJson(`${BASE}/models`, { headers: hdr(key), timeoutMs: 30000 });
  const arr = Array.isArray(r) ? r : (r && (r.items || r.models)) || [];
  const cache = readDocsCache();
  let raw;
  // Only current cache entries are trusted here; older ones are re-read from the model pages on first use.
  if (arr.length) raw = arr.filter(isUsable).map((m) => normalizeModel(m, m.slug && cache[m.slug] && cache[m.slug].v === DOCS_VERSION ? cache[m.slug].params : undefined));
  else raw = [...bundledCatalogue().values()].map((m) => normalizeModel(m));
  const list = mergeFamilies(raw);
  const rank = (m) => { const i = CURATED.indexOf(m.slug); return i >= 0 ? i : 100; };
  list.sort((a, b) => rank(a) - rank(b) || a.display_name.localeCompare(b.display_name));
  fillDocs(raw);
  return list;
}
function fillDocs(list) {
  if (docsFill) return docsFill;
  const queue = list.filter((m) => m.schemaSource !== 'live' && m.schemaSource !== 'docs');
  docsFill = (async () => {
    const worker = async () => { while (queue.length) { const m = queue.shift(); const p = await fetchModelDocs(m.slug); if (p && p.length) { m.params = p; m.medias = mediaRolesFor(p, m.type); m.schemaSource = 'docs'; } } };
    await Promise.all(Array.from({ length: 4 }, worker));
    docsFill = null;
  })();
  return docsFill;
}
async function ensureDocs(m) {
  if (m.schemaSource !== 'live' && m.schemaSource !== 'docs') {
    const p = await fetchModelDocs(m.slug);
    if (p && p.length) { m.params = p; m.medias = mediaRolesFor(p, m.type); m.schemaSource = 'docs'; }
  }
}
async function schema(key, model) {
  if (model.variants) {
    await Promise.all(model.variants.map(ensureDocs));
    const u = unionOf(model.variants);
    model.params = u.params; model.medias = u.medias;
    return { ...model, variants: model.variants.map((v) => ({ slug: v.slug, medias: v.medias })) };
  }
  await ensureDocs(model);
  return model;
}
// For a merged model, pick the endpoint that accepts every connected input, closest fit first.
function pickVariant(model, medias) {
  const supplied = new Set(medias.map((m) => m.role));
  const fits = model.variants.filter((v) => [...supplied].every((r) => v.medias.some((s) => s.role === r || (r === 'image' && s.role === 'start_image' && !supplied.has('start_image')))));
  if (!fits.length) {
    const accepted = [...new Set(model.variants.flatMap((v) => v.medias.map((s) => s.role.replace('_', ' '))))];
    throw new ApiError(`${model.display_name} has no mode that takes ${[...supplied].join(' + ').replace(/_/g, ' ')} together. It accepts: ${accepted.join(', ') || 'a prompt only'}.`);
  }
  const requiredMissing = (v) => v.medias.filter((s) => s.required && !supplied.has(s.role)).length;
  fits.sort((a, b) => requiredMissing(a) - requiredMissing(b) || (a.medias.length - supplied.size) - (b.medias.length - supplied.size));
  return fits[0];
}
async function verify(key) {
  try { await fetchJson(`${BASE}/models`, { headers: hdr(key), timeoutMs: 30000 }); return { ok: true }; }
  catch (e) {
    if (e.code === 'API_AUTH' || e.code === 'NETWORK') return { ok: false, error: e.message };
    try { await fetchJson(`${BASE}/requests/00000000-0000-0000-0000-000000000000/status`, { headers: hdr(key), timeoutMs: 30000 }); return { ok: true }; }
    catch (e2) { return e2.code === 'API_AUTH' || e2.code === 'NETWORK' ? { ok: false, error: e2.message } : { ok: true }; }
  }
}

// ---------- uploads → public URLs (presigned) ----------
function readUrlCache() { try { return JSON.parse(fs.readFileSync(URL_CACHE, 'utf8')); } catch { return {}; } }
async function publicUrl(key, m) {
  if (m.url && /^https?:\/\//.test(m.url) && !/localhost|127\.0\.0\.1/.test(m.url)) return m.url;
  const f = await localFile(m);
  const cache = readUrlCache();
  const ck = `${path.basename(f.abs)}:${fs.statSync(f.abs).size}`;
  // A link is trusted for a day (older entries, and the undated ones from before, are uploaded afresh): a link that
  // has gone at Higgsfield would otherwise be sent again on every run.
  if (cache[ck] && cache[ck].url && Date.now() - cache[ck].at < 20 * 60 * 60 * 1000) return cache[ck].url;
  const ct = mimeOf(f.abs);
  const slot = await fetchJson(`${BASE}/files/generate-upload-url`, { method: 'POST', headers: hdr(key), body: { content_type: ct } });
  if (!slot || !slot.upload_url || !slot.public_url) throw new ApiError('Higgsfield did not return an upload slot.');
  const put = await fetch(slot.upload_url, { method: 'PUT', body: fs.readFileSync(f.abs), headers: { 'Content-Type': ct, ...(slot.upload_headers || {}) } });
  if (!put.ok) throw new ApiError(`Upload to Higgsfield storage failed (HTTP ${put.status}).`);
  cache[ck] = { url: slot.public_url, at: Date.now() };
  try { fs.writeFileSync(URL_CACHE, JSON.stringify(cache, null, 1)); } catch { /* the upload worked; only the note of it was not kept */ }
  return slot.public_url;
}

// A choice or a number the endpoint about to be used does not take: said plainly, with what it does take, before any
// file is uploaded or anything is spent. (Kling O3 makes 4K from pictures but not from a reference clip.)
function checkChoices(m, params, family, connected = 0) {
  const name = (family && family.display_name) || m.display_name;
  const how = family ? (connected ? ' with these inputs' : ' from a prompt alone') : '';
  const label = (n) => n.replace(/_/g, ' ');
  for (const p of m.params) {
    const v = params[p.name];
    if (v === undefined || v === null || v === '') continue;
    if (Array.isArray(p.enum) && p.enum.length) {
      const same = p.enum.find((e) => String(e).toLowerCase() === String(v).toLowerCase());
      if (same === undefined) throw new ApiError(`${name} doesn't take ${label(p.name)} "${v}"${how}. It takes: ${p.enum.join(', ')}.`);
      if (String(same) !== String(v)) params[p.name] = same; // "4K" held by the node, "4k" on this endpoint: sent in the endpoint's spelling
    }
    const n = Number(v);
    if (!Array.isArray(p.enum) && /^(integer|number)/.test(String(p.type)) && Number.isFinite(n) && typeof p.min === 'number' && typeof p.max === 'number' && (n < p.min || n > p.max)) throw new ApiError(`${name} takes ${label(p.name)} from ${p.min} to ${p.max}${how}, not ${v}.`);
  }
}
async function generate(key, model, params, medias, count, schemaModel, ctl) {
  if (schemaModel && schemaModel.variants) {
    await Promise.all(schemaModel.variants.map(ensureDocs));
    const family = schemaModel;
    schemaModel = pickVariant(schemaModel, medias);
    checkChoices(schemaModel, params, family, medias.length);
  } else if (schemaModel) checkChoices(schemaModel, params);
  const slug = schemaModel ? schemaModel.slug : model.replace(PREFIX, '');
  const body = {};
  const known = schemaModel ? new Set(schemaModel.params.map((p) => p.name)) : null;
  for (const [k, v] of Object.entries(params)) if (!known || known.has(k)) body[k] = v;
  if (schemaModel) for (const r of schemaModel.medias) delete body[r.param];
  const byRole = {};
  for (const m of medias) (byRole[m.role] ||= []).push(m);
  for (const [role, items] of Object.entries(byRole)) {
    const slots = schemaModel ? schemaModel.medias.filter((r) => r.role === role) : [];
    if (!slots.length) {
      if (role === 'image' && schemaModel && schemaModel.medias.some((r) => r.role === 'start_image')) slots.push(schemaModel.medias.find((r) => r.role === 'start_image'));
      else throw new ApiError(`${schemaModel ? schemaModel.display_name : slug} doesn't accept a ${role.replace('_', ' ')} input.`);
    }
    const urls = [];
    for (const it of items) urls.push(await publicUrl(key, it));
    // An endpoint with a required single input and a list of the same kind (Kling 4.0 video edit: the clip to edit, plus
    // reference clips) gets the first connection as the required one and the rest in the list.
    const need = slots.find((s) => !s.multi && s.required), many = slots.find((s) => s.multi);
    if (need && many) {
      body[need.param] = urls[0];
      const rest = urls.slice(1);
      if (rest.length) body[many.param] = many.max ? rest.slice(0, many.max) : rest;
      continue;
    }
    const slot = many || slots[0];
    body[slot.param] = slot.multi ? (slot.max ? urls.slice(0, slot.max) : urls) : urls[0];
  }
  if (schemaModel) {
    // An image-to-video endpoint needs its start frame. When only reference images were connected, the first one is it.
    const start = schemaModel.medias.find((r) => r.role === 'start_image' && r.required && !body[r.param]);
    const refs = schemaModel.medias.find((r) => r.role === 'image' && Array.isArray(body[r.param]) && body[r.param].length);
    if (start && refs) { body[start.param] = body[refs.param][0]; body[refs.param] = body[refs.param].slice(1); if (!body[refs.param].length) delete body[refs.param]; }
    const missing = schemaModel.medias.filter((r) => r.required && !body[r.param]);
    if (missing.length) throw new ApiError(`${schemaModel.display_name} needs ${missing.map((r) => ({ start_image: 'a start frame', end_image: 'an end frame', image: 'an image', video: 'a video', audio: 'an audio clip' })[r.role] || r.param).join(' and ')}. Connect it to the matching port.`);
  }
  require('./common.js').aboutToSend(ctl);
  const runs = await Promise.allSettled(Array.from({ length: count }, () => fetchJson(`${BASE}/${slug}`, { method: 'POST', headers: hdr(key), body, timeoutMs: 120000 })));
  const jobs = [], errors = [];
  for (const r of runs) {
    if (r.status === 'fulfilled' && r.value && (r.value.request_id || r.value.id)) jobs.push({ id: PREFIX + (r.value.request_id || r.value.id), status: String(r.value.status || 'queued').toLowerCase() });
    else errors.push(r.status === 'rejected' ? r.reason.message : 'No request id returned');
  }
  return { jobs, errors };
}
const emptyDone = new Map(); // job id → polls that said "completed" with no file
async function job(key, id) {
  const rid = id.replace(PREFIX, '');
  const j = await fetchJson(`${BASE}/requests/${encodeURIComponent(rid)}/status`, { headers: hdr(key), timeoutMs: 30000 });
  const images = Array.isArray(j.images) ? j.images.map((x) => (typeof x === 'string' ? x : x && x.url)).filter(Boolean) : [];
  const video = j.video && (typeof j.video === 'string' ? j.video : j.video.url);
  const audio = j.audio && (typeof j.audio === 'string' ? j.audio : j.audio.url);
  const url = images[0] || video || audio || null;
  let status = String(j.status || 'queued').toLowerCase();
  // "Completed" with no file yet: the link can follow a moment later, so wait a little, but not for ever.
  if (status === 'completed' && !url) {
    const n = (emptyDone.get(id) || 0) + 1; emptyDone.set(id, n);
    if (n < 10) status = 'in_progress';
    else { emptyDone.delete(id); return { id, status: 'failed', result_url: null, extra_urls: [], error: 'Higgsfield finished this run but returned no file Lepton can read.' }; }
  } else emptyDone.delete(id);
  return { id, status, result_url: url, extra_urls: images.slice(1), error: j.error || null };
}

// Stop a request that is still waiting in Higgsfield's queue. 202 means it is cancelled; 400 means generation has
// already begun, which Higgsfield does not interrupt.
async function cancel(key, id) {
  const rid = id.replace(PREFIX, '');
  try { await fetchJson(`${BASE}/requests/${encodeURIComponent(rid)}/cancel`, { method: 'POST', headers: hdr(key), timeoutMs: 30000 }); return { cancelled: true }; }
  catch (e) { if (e.status === 400) return { cancelled: false, reason: 'Higgsfield has already started generating, and it does not stop a job once it has begun. The result will arrive as usual.' }; throw e; }
}

// ---------- what a run costs ----------
// Each model's page states its price in dollars: a starting figure with its unit (a second of video, an image), and
// for most video models a line of rates by size ("480p: $0.0804; 720p: $0.1735…"), sometimes one line for runs with a
// video handed in and one for runs without. The page is the same one the settings are read from, kept for a few days.
//
// Newer pages (Happy Wan, Kling 4.0 Flash, MiniMax H3…) leave that starting figure out. Two other places on the same
// page still say what the model costs, and they are read in this order when the first is missing:
//   the line of rates, when it is there ("480p $0.05; 720p $0.10; 1080p $0.20"), and
//   the model's own entry in the page's list of models, which carries its lowest and highest rate and the unit.
const PRICE_TTL = 3 * 24 * 3600 * 1000;
const NO_PRICE_TTL = 6 * 3600 * 1000; // a page with no price is looked at again sooner: prices are often added a little after a model
const PRICE_V = 2;                    // bump when the way prices are read changes, so kept answers are read again
const RATE = /(\d{3,4}p|\d(?:\.\d)?k)\s*(?:[:=—–-]\s*)?\$([\d.]*\d)/gi;
// This model's lowest and highest rate from the page's list of models: { min, max, currency, unit }, or null.
function rangeOn(html, slug) {
  const mark = `slug:"${slug}"`;
  for (let i = html.indexOf(mark); i >= 0; i = html.indexOf(mark, i + mark.length)) {
    const next = html.indexOf('slug:"', i + mark.length);
    const part = html.slice(i, next < 0 ? i + 4000 : Math.min(next, i + 4000));
    const r = /price_range:\$R\[\d+\]=\{min_amount:"([^"]+)",max_amount:"([^"]+)",currency:"([^"]+)",unit:"([^"]+)"/.exec(part);
    if (r && Number(r[1]) > 0) return { min: Number(r[1]), max: Math.max(Number(r[1]), Number(r[2]) || 0), currency: r[3], unit: r[4] };
  }
  return null;
}
function parsePrice(html, slug = '') {
  const n = /pricing_description:"((?:[^"\\]|\\.)*)"/.exec(html);
  let note = ''; if (n) { try { note = JSON.parse(`"${n[1]}"`); } catch { note = n[1]; } }
  const p = /overview:\$R\[\d+\]=\{[^}]*?price:\$R\[\d+\]=\{amount:"([^"]+)",currency:"([^"]+)",unit:"([^"]+)"/.exec(html);
  if (p && Number(p[1]) > 0) return { amount: Number(p[1]), currency: p[2], unit: p[3], note };
  const range = slug ? rangeOn(html, slug) : null;
  const listed = [...note.matchAll(RATE)].map((m) => Number(m[2])).filter((v) => v > 0);
  if (range) return { amount: range.min, max: range.max, currency: range.currency, unit: range.unit, note };
  if (listed.length && /\bUSD\b|\$/.test(note)) return { amount: Math.min(...listed), max: Math.max(...listed), currency: 'USD', unit: /second|\bsec\b/i.test(note) ? 'second' : 'image', note };
  return null;
}
async function pagePrice(slug) {
  const cache = readDocsCache(); const c = cache[slug];
  if (c && c.priceAt && c.pv === PRICE_V && Date.now() - c.priceAt < (c.price ? PRICE_TTL : NO_PRICE_TTL)) return c.price || null;
  try {
    const r = await fetch(`https://open.higgsfield.ai/models/${slug}/playground`, { headers: { 'User-Agent': 'Mozilla/5.0 Lepton' }, signal: AbortSignal.timeout(15000) });
    if (r.ok) { cache[slug] = { ...(c || {}), price: parsePrice(await r.text(), slug), priceAt: Date.now(), pv: PRICE_V }; writeDocsCache(); }
    else if (c) { c.priceAt = Date.now() - NO_PRICE_TTL + 20 * 60 * 1000; c.pv = PRICE_V; } // not there just now: ask again in twenty minutes, not on every change to the node
  } catch { /* offline: whatever was known before stands */ }
  return (cache[slug] && cache[slug].price) || null;
}
// The rates a note lists by size, for a run with or without a video handed in.
function ratesIn(note, withVideo) {
  let text = String(note || '');
  const lines = text.split(/\n\s*-\s*/);
  if (lines.length > 1) { const mine = lines.find((l) => (withVideo ? /^with video/i : /^without video/i).test(l.trim())); if (mine) text = mine; }
  const out = {};
  for (const m of text.matchAll(RATE)) out[m[1].toLowerCase()] = Number(m[2]);
  // Sizes named once and the rates given in the same order: "(480p / 720p / 1080p): input video $… / $… / $…; output video $0.068 / $0.14 / $0.28".
  if (!Object.keys(out).length) {
    const sizes = /\(\s*((?:\d{3,4}p|\d(?:\.\d)?k)(?:\s*\/\s*(?:\d{3,4}p|\d(?:\.\d)?k))+)\s*\)/i.exec(text);
    const row = /output[^$;.]*((?:\$[\d.]*\d\s*\/\s*)+\$[\d.]*\d)/i.exec(text) || /((?:\$[\d.]*\d\s*\/\s*)+\$[\d.]*\d)/.exec(text);
    if (sizes && row) {
      const ks = sizes[1].split('/').map((x) => x.trim().toLowerCase()), vs = row[1].split('/').map((x) => Number(x.replace(/[^\d.]/g, '')));
      if (ks.length === vs.length) ks.forEach((k, i) => { if (vs[i] > 0) out[k] = vs[i]; });
    }
  }
  return out;
}
async function price(key, model, ctx) {
  let m = model;
  if (model.variants && model.variants.length) { try { m = pickVariant(model, ctx.medias || []); } catch { m = model.variants[0]; } }
  const info = await pagePrice(m.slug);
  if (!info || info.currency !== 'USD') return null;
  const params = ctx.params || {}; const defs = Object.fromEntries((model.params || []).map((p) => [p.name, p.default]));
  const val = (name) => { const v = params[name]; return v === undefined || v === null || v === '' || v === '__auto__' ? defs[name] : v; };
  const rates = ratesIn(info.note, ((ctx.roles || {}).video || 0) > 0);
  const res = String(val('resolution') || '').toLowerCase();
  const listed = Object.values(rates);
  let lo = info.amount, hi = info.amount, approx = false; const said = [];
  if (rates[res] !== undefined) { lo = hi = rates[res]; said.push(/k$/.test(res) ? res.toUpperCase() : res); }
  else if (listed.length) { lo = Math.min(...listed); hi = Math.max(...listed); approx = hi > lo; }
  else if (info.max > info.amount) { hi = info.max; approx = true; } // only the lowest and highest rate are published
  else if (res || val('quality')) approx = true; // one starting figure for a model with sizes: the least it can cost
  if (/sec/i.test(info.unit)) {
    const secs = parseFloat(val('duration'));
    if (!(secs > 0)) return { usd: lo, per: 'second', approx: hi > lo, basis: said.join(', ') || 'by the second' };
    said.push(`${secs} s`);
    return { usd: lo * secs, ...(hi > lo ? { usdMax: hi * secs } : {}), ...(approx ? { approx: true } : {}), basis: said.join(', '), rate: `$${lo} a second${hi > lo ? ' and up' : ''}` };
  }
  return { usd: lo, ...(hi > lo ? { usdMax: hi } : {}), ...(approx ? { approx: true, from: hi === lo } : {}), basis: said.join(', ') || `one ${/image|generation/i.test(info.unit) ? 'picture' : info.unit}`, rate: `$${lo} per ${/generation/i.test(info.unit) ? 'run' : info.unit}${approx && hi === lo ? ' and up' : ''}` };
}

module.exports = {
  cancel, price,
  id: 'higgsfield', name: 'Higgsfield', short: 'Higgsfield',
  blurb: 'Seedance, Kling, Wan, Soul, Grok Imagine and the rest of the Higgsfield catalogue.',
  consoleUrl: 'https://console.higgsfield.ai',
  fields: [{ name: 'id', label: 'Key ID', placeholder: 'Add your Key ID' }, { name: 'secret', label: 'Secret', placeholder: 'Add your Secret', secret: true }],
  parseKey: (f) => {
    let id = (f.id || '').trim().replace(/^Key\s+/i, ''), secret = (f.secret || '').trim();
    if (!secret && id.includes(':')) [id, secret] = id.split(/:(.+)/);
    if (!id && secret.includes(':')) [id, secret] = secret.split(/:(.+)/);
    if (!id || !secret) throw new ApiError(!id && !secret ? 'Paste your Key ID and Secret from the Higgsfield console.' : !id ? 'The Key ID is missing.' : 'The Secret is missing. The console shows it next to the Key ID.', { code: 'BAD_KEY' });
    if (/[\s:]/.test(id) || /[\s:]/.test(secret)) throw new ApiError('The ID and Secret must not contain spaces or colons.', { code: 'BAD_KEY' });
    return `${id}:${secret}`;
  },
  keyHint: (k) => `${k.slice(0, 6)}…${k.slice(-4)}`,
  verify, listModels, schema, generate, job,
  accepts: { image: true, video: true, audio: true },
  _test: { mergeFamilies, pickVariant, familyOf, fetchModelDocs, parseSampleValues, paramsFromSample, parseParamTable, parsePrice, ratesIn, rangeOn, unionOf, checkChoices, pageSchema, withPageSchema, addSampleMedia, parseSampleInputs, mediaRolesFor },
};
