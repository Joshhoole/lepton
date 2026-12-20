#!/usr/bin/env node
/*
 * Lepton — local server.
 * Serves the app and proxies to whichever AI providers the user has added keys for
 * (see providers/*.js). Zero dependencies: Node 18+ only.
 *
 *   node server.js                   → http://localhost:3141
 *   LEPTON_PORT=4000 node server.js  → custom port (falls forward to the next free port if busy)
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const { ROOT, UPLOADS, MIME, ApiError , promptLimit } = require('./providers/common.js');

const PROVIDERS = {};
for (const mod of ['higgsfield', 'google', 'openai', 'anthropic', 'kie', 'fal']) { const p = require(`./providers/${mod}.js`); PROVIDERS[p.id] = p; }

const PUBLIC = path.join(ROOT, 'public');
const CONFIG_PATH = path.join(ROOT, '.lepton.json');
// Earlier builds were called Strand: carry the saved keys and settings across the rename.
try { if (!fs.existsSync(CONFIG_PATH) && fs.existsSync(path.join(ROOT, '.strand.json'))) fs.renameSync(path.join(ROOT, '.strand.json'), CONFIG_PATH); } catch { /* ignore */ }
const PORT = Number(process.env.LEPTON_PORT || process.env.STRAND_PORT || 3141);

const STATIC_MIME = { ...MIME, '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

// =====================================================================
// Config: one key per provider, in a local file next to the app
// =====================================================================
function readConfig() {
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')); } catch { /* none yet */ }
  cfg.keys ||= {};
  if (cfg.apiKey && !cfg.keys.higgsfield) { cfg.keys.higgsfield = cfg.apiKey; delete cfg.apiKey; writeConfig(cfg); }
  return cfg;
}
function writeConfig(cfg) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), { mode: 0o600 });
  try { fs.chmodSync(CONFIG_PATH, 0o600); } catch { /* ignore */ }
}
const ENV_KEYS = { higgsfield: ['HF_KEY', 'HF_CREDENTIALS'], google: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'], openai: ['OPENAI_API_KEY'], anthropic: ['ANTHROPIC_API_KEY'], kie: ['KIE_API_KEY'], fal: ['FAL_KEY', 'FAL_API_KEY'] };
function keyFor(pid) {
  const saved = (readConfig().keys[pid] || '').trim();
  if (saved) return saved;
  for (const n of ENV_KEYS[pid] || []) if (process.env[n]) return process.env[n].trim();
  return null;
}

// =====================================================================
// Model catalogue (merged across providers, cached per key)
// =====================================================================
const cache = {}; // pid → { key, at, models, error }
async function providerModels(pid, force = false) {
  const p = PROVIDERS[pid]; const key = keyFor(pid);
  if (!key) { delete cache[pid]; return null; }
  const c = cache[pid];
  // A good list is kept for ten minutes. A failed one for twenty seconds only: a provider that could not be reached as
  // Lepton started (the network still coming up) is asked again almost at once.
  if (!force && c && c.key === key && Date.now() - c.at < (c.error ? 20 * 1000 : 10 * 60 * 1000)) { if (c.error) throw c.error; return c.models; }
  try {
    const models = await p.listModels(key, force);
    cache[pid] = { key, at: Date.now(), models };
    return models;
  } catch (e) {
    cache[pid] = { key, at: Date.now(), models: null, error: e };
    throw e;
  }
}
async function allModels(force = false) {
  const out = []; const errors = {};
  for (const pid of Object.keys(PROVIDERS)) {
    try { const m = await providerModels(pid, force); if (m) out.push(...m); } catch (e) { errors[pid] = hideKeys(e.message); }
  }
  return { models: out, errors };
}
function providerOf(modelId) {
  const pid = String(modelId || '').split(':')[0];
  const alias = { hf: 'higgsfield' }[pid] || pid;
  return PROVIDERS[alias] ? alias : null;
}
// The prompt parameter carries the model's character cap when one is known, so the node can count against it.
function limitPrompt(m) {
  const p = m && Array.isArray(m.params) ? m.params.find((x) => x.name === 'prompt') : null;
  if (p && !p.maxLength) { const lim = promptLimit(m.slug || m.job_type); if (lim) p.maxLength = lim; }
  return m;
}
function checkPromptLength(m, params) {
  const p = m && Array.isArray(m.params) ? m.params.find((x) => x.name === 'prompt') : null;
  const lim = p && p.maxLength; const len = String((params && params.prompt) || '').length;
  if (lim && len > lim) throw new ApiError(`The prompt is ${len.toLocaleString()} characters, ${(len - lim).toLocaleString()} over the ${lim.toLocaleString()}-character limit for ${m.display_name}. Shorten it by ${(len - lim).toLocaleString()} characters.`, { code: 'PROMPT_TOO_LONG' });
}
async function findModel(modelId) {
  const pid = providerOf(modelId);
  if (!pid) throw new ApiError(`Unknown provider for model "${modelId}".`, { code: 'NO_MODEL' });
  const models = await providerModels(pid);
  const m = (models || []).find((x) => x.job_type === modelId);
  if (!m) throw new ApiError(`Model not available: ${modelId}. Check the provider's key in Settings.`, { code: 'NO_MODEL' });
  return m;
}

// A key is never shown, whole or in part. Some providers quote the key back when they refuse it, so anything that is
// one of the saved keys, is the key being tried, or looks like a key, is taken out of a message before it is sent.
function hideKeys(text, trying = '') {
  let out = String(text ?? '');
  const parts = (key) => { try { const j = JSON.parse(key); if (j && j.key) key = j.key; } catch { /* a plain key */ } return String(key || '').split(/[\s:]+/); }; // a saved key can carry model names beside it
  for (const key of [...Object.keys(PROVIDERS).map(keyFor), trying]) for (const part of parts(key)) if (part.length >= 12) out = out.split(part).join('[key hidden]');
  return out.replace(/\b(?:sk|rk|pk|xai)-[\w*•.…-]{6,}\w|\bAIza[\w*•.…-]{6,}/g, '[key hidden]');
}

async function providerStatus(pid) {
  const p = PROVIDERS[pid]; const key = keyFor(pid);
  const base = { id: pid, name: p.name, short: p.short, blurb: p.blurb, consoleUrl: p.consoleUrl, fields: p.fields, accepts: p.accepts, configured: !!key, fromEnv: !!key && !(readConfig().keys[pid] || '').trim() };
  if (!key) return { ...base, connected: false };
  try {
    const models = await providerModels(pid);
    const count = (t) => models.filter((m) => m.type === t).length;
    return { ...base, connected: true, models: models.length, counts: { image: count('image'), video: count('video'), audio: count('audio'), llm: count('llm') } };
  } catch (e) { return { ...base, connected: false, error: hideKeys(e.message), code: e.code }; }
}

// =====================================================================
// Job registry: every generation / completion gets a local id immediately and runs in the background,
// so a page refresh (or even a server restart) never loses a result the provider is still producing.
// =====================================================================
const JOBS_PATH = path.join(ROOT, '.cache', 'jobs.json');
const TERMINAL = new Set(['completed', 'failed', 'nsfw', 'cancelled', 'canceled', 'error']);
let jobs = {};
try { jobs = JSON.parse(fs.readFileSync(JOBS_PATH, 'utf8')); } catch { jobs = {}; }
for (const [id, j] of Object.entries(jobs)) {
  // A run still open is kept for two weeks, as long as a provider may keep its result; a finished one for one.
  if (Date.now() - (j.created || 0) > (TERMINAL.has(j.status) || !j.providerJobId ? 7 : 14) * 24 * 3600 * 1000) delete jobs[id];
  else if (!TERMINAL.has(j.status) && !j.providerJobId) { j.status = 'failed'; j.error = 'The app was restarted while this was running.'; }
}
let jobsTimer = null;
function saveJobs() {
  clearTimeout(jobsTimer);
  jobsTimer = setTimeout(writeJobs, 150);
}
// Written beside the old file and swapped in, so being closed halfway through never leaves a list that cannot be read.
function writeJobs() {
  clearTimeout(jobsTimer);
  try { fs.mkdirSync(path.dirname(JOBS_PATH), { recursive: true }); fs.writeFileSync(`${JOBS_PATH}.new`, JSON.stringify(jobs)); fs.renameSync(`${JOBS_PATH}.new`, JOBS_PATH); } catch { /* ignore */ }
}
function newJob(kind, provider, extra = {}) {
  const j = { id: `local:${crypto.randomUUID()}`, kind, provider, status: 'queued', created: Date.now(), ...extra };
  jobs[j.id] = j; saveJobs();
  return j;
}
const publicJob = (j) => ({ id: j.id, status: j.status, result_url: j.result_url || null, extra_urls: j.extra_urls || [], error: j.error || null, text: j.text, kind: j.kind, ...(j.note && !TERMINAL.has(j.status) ? { note: j.note } : {}), ...(j.lost ? { lost: true } : {}), ...(j.cost && Number.isFinite(j.cost.usd) ? { cost: { usd: Number.isFinite(j.usd) ? j.usd : j.cost.usd, exact: !!j.cost.exact || Number.isFinite(j.usd), tokens: j.cost.tokens } } : {}) });
// Writes a finished job's cost into the spending record (pricing.js sets this once it is loaded).
let settleJob = () => {};

// Run the provider call in the background and fan its outcome into the local records.
// Stop: one control object per submit, shared by its jobs and kept in memory only. Until the provider module marks
// it sent, a press of Stop flips `cancelled` and the request never leaves this computer.
const controls = new Map(); // local job id → { cancelled, sent }
function runGeneration(records, p, key, job_type, params, medias, n, m) {
  const ctl = { cancelled: false, sent: false };
  for (const rec of records) controls.set(rec.id, ctl);
  (async () => {
    try {
      const { jobs: out, errors } = await p.generate(key, job_type, params, medias, n, m, ctl);
      records.forEach((rec, i) => {
        const pj = out[i];
        if (!pj) { if (!TERMINAL.has(rec.status)) { rec.status = 'failed'; rec.error = errors[i] || errors[0] || 'Nothing was created'; } return; }
        if (TERMINAL.has(pj.status)) { Object.assign(rec, { status: pj.status, result_url: pj.result_url || null, extra_urls: pj.extra_urls || [], error: pj.error || null, ...(Number.isFinite(pj.usd) ? { usd: pj.usd } : {}) }); }
        else { rec.providerJobId = pj.id; rec.status = pj.status || 'in_progress'; }
      });
    } catch (e) {
      for (const rec of records) if (!TERMINAL.has(rec.status)) { rec.status = 'failed'; rec.error = e.message; }
    }
    for (const rec of records) { controls.delete(rec.id); settleJob(rec); }
    writeJobs(); // at once: the provider's id is what finds the result again if Lepton is closed now
  })();
}
// What a press of Stop achieved for one job. `outcome` is one of:
//   stopped    nothing had been sent to the provider yet, so nothing was spent
//   cancelled  the provider had it queued and agreed to drop it
//   abandoned  a text request already with the provider: the answer is ignored when it comes
//   too_late   the provider is generating (or cannot cancel at all): the result will arrive as usual
//   finished   it was already over
async function stopJob(j) {
  const p = PROVIDERS[j.provider]; const name = p ? p.name : 'The provider';
  const done = () => ({ id: j.id, outcome: 'finished', message: j.status === 'completed' ? 'It had already finished.' : 'It had already ended.' });
  if (TERMINAL.has(j.status)) return done();
  if (j.kind === 'complete') {
    j.status = 'cancelled'; j.error = 'Stopped.'; saveJobs();
    return { id: j.id, outcome: 'abandoned', message: `Stopped. ${name} had already received the request, so it may still be charged; the answer will be ignored.` };
  }
  const ctl = controls.get(j.id);
  if (!j.providerJobId && ctl && !ctl.sent) {
    ctl.cancelled = true; j.status = 'cancelled'; j.error = 'Stopped before it was sent.'; saveJobs();
    return { id: j.id, outcome: 'stopped', message: 'Stopped before it was sent. Nothing was spent.' };
  }
  // On its way to the provider this very moment: give the submit a few seconds to come back with an id to cancel.
  for (let i = 0; i < 24 && !j.providerJobId && !TERMINAL.has(j.status) && p && p.cancel; i++) await new Promise((r) => setTimeout(r, 250));
  if (TERMINAL.has(j.status)) return done();
  if (!p || !p.cancel || !j.providerJobId) return { id: j.id, outcome: 'too_late', message: `${name} already has this request and offers no way to stop it. The result will arrive as usual.` };
  try {
    const r = await p.cancel(keyFor(j.provider), j.providerJobId);
    if (r && r.cancelled) { j.status = 'cancelled'; j.error = 'Cancelled before it started.'; saveJobs(); return { id: j.id, outcome: 'cancelled', message: `Cancelled with ${name} before it started generating.` }; }
    return { id: j.id, outcome: 'too_late', message: (r && r.reason) || `${name} has already started generating. The result will arrive as usual.` };
  } catch (e) {
    return { id: j.id, outcome: 'too_late', message: `${name} did not confirm the stop (${e.message}). The result may still arrive.` };
  }
}
// One check at a time for each run, shared by the page and by the follower below, so a result is fetched only once.
const checking = new Map(); // local job id → the check under way
const checkAt = new Map();  // local job id → the earliest time to ask again, after a failed check
const checkedAt = new Map(); // local job id → when it was last asked about
function refreshJob(j) {
  if (TERMINAL.has(j.status) || !j.providerJobId) return Promise.resolve(j);
  if (checking.has(j.id)) return checking.get(j.id);
  if (Date.now() < (checkAt.get(j.id) || 0)) return Promise.resolve(j);
  const p = askProvider(j).finally(() => { checking.delete(j.id); checkedAt.set(j.id, Date.now()); });
  checking.set(j.id, p);
  return p;
}
// Every open run is followed here, whether or not a page is watching it: with the page closed, reloaded or on another
// project the result is still fetched, and after a restart the open runs are picked up where they were.
function followJobs() {
  for (const j of Object.values(jobs)) {
    if (TERMINAL.has(j.status) || !j.providerJobId || !keyFor(j.provider)) continue;
    const every = Date.now() - (j.created || 0) > 3600 * 1000 ? 60 * 1000 : 8 * 1000; // a page that is watching asks more often than this
    if (Date.now() - (checkedAt.get(j.id) || 0) >= every) refreshJob(j).catch(() => {});
  }
}
setInterval(followJobs, 4000).unref();
async function askProvider(j) {
  const pid = j.provider; const p = PROVIDERS[pid];
  try {
    const r = await p.job(keyFor(pid), j.providerJobId);
    j.status = r.status || j.status;
    if (r.result_url) j.result_url = r.result_url;
    if (r.extra_urls) j.extra_urls = r.extra_urls;
    if (r.error) j.error = r.error;
    delete j.failingSince; delete j.pollFails; delete j.lastError; delete j.note; checkAt.delete(j.id);
    settleJob(j);
    saveJobs();
  } catch (e) {
    // Usually passing (the network dropped, the provider hiccuped): keep asking, less and less often, since the result
    // is paid for. Failed checks are counted, not minutes: a computer that slept for an hour has not been trying for
    // one. It ends when the provider says several times running that it has no such run, or after about an hour of
    // nothing but errors, and then it is marked lost: opening the project again asks once more (see `again`).
    const name = (p && p.name) || pid;
    j.lastError = e.message;
    j.failingSince = j.failingSince || Date.now(); j.pollFails = (j.pollFails || 0) + 1;
    checkAt.set(j.id, Date.now() + Math.min(60, 3 * 2 ** (j.pollFails - 1)) * 1000);
    if (j.pollFails >= 2) j.note = hideKeys(['API_AUTH', 'NO_API_KEY'].includes(e.code) ? `${name} isn’t accepting the key. Connect it again in Settings and this run carries on.` : e.code === 'API_404' ? `${name} can’t find this run at the moment. Checking again shortly.` : `Can’t reach ${name} right now (${e.message}). Still trying: the run itself is not affected.`);
    const gone = e.code === 'API_404' && j.pollFails >= 5;
    if (gone || j.pollFails >= 65) {
      j.status = 'failed'; j.lost = true;
      j.error = hideKeys(gone ? `${name} no longer has this run (${e.message}).` : `${name} could not be reached for an hour (${e.message}). The result may still be there: reload Lepton to look for it again.`);
      settleJob(j);
    }
    saveJobs();
  }
  return j;
}

// =====================================================================
// Projects: a project is a folder holding project.json + media/ (copies of every file the board uses).
// Identified by its absolute path (base64url-encoded in URLs) so folders anywhere on disk can be opened.
// =====================================================================
const os = require('os');
const { execFile: execFileCb } = require('child_process');
const DEFAULT_PROJECTS_DIR = path.join(os.homedir(), 'Documents', 'Lepton Projects');
function projectsRoot() {
  const cfg = readConfig();
  const dir = (cfg.projectsDir || '').trim() || DEFAULT_PROJECTS_DIR;
  try { fs.mkdirSync(dir, { recursive: true }); } catch { /* reported by callers */ }
  return dir;
}
const encPath = (abs) => Buffer.from(abs, 'utf8').toString('base64url');
const decPath = (id) => { try { return path.resolve(Buffer.from(String(id), 'base64url').toString('utf8')); } catch { return null; } };
const safeName = (name) => String(name || 'Untitled project').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Untitled project';
function readProjectMeta(dir) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dir, 'project.json'), 'utf8'));
    const b = j.board || {};
    return { id: encPath(dir), path: dir, name: j.name || path.basename(dir), savedAt: j.savedAt || null, nodes: Object.keys(b.nodes || {}).length, groups: Object.keys(b.groups || {}).length };
  } catch { return null; }
}
function listProjects() {
  const root = projectsRoot(); const out = [];
  try { for (const f of fs.readdirSync(root)) { const dir = path.join(root, f); try { if (fs.statSync(dir).isDirectory()) { const m = readProjectMeta(dir); if (m) out.push(m); } } catch { /* skip */ } } } catch { /* root unreadable */ }
  const recent = (readConfig().recentProjects || []).filter((d) => !d.startsWith(root + path.sep));
  for (const d of recent) { const m = readProjectMeta(d); if (m) out.push({ ...m, external: true }); }
  out.sort((a, b) => String(b.savedAt || '').localeCompare(String(a.savedAt || '')));
  return { root, projects: out };
}
function rememberRecent(dir) {
  const cfg = readConfig();
  cfg.recentProjects = [dir, ...(cfg.recentProjects || []).filter((d) => d !== dir)].slice(0, 20);
  writeConfig(cfg);
}
// One board URL (an /uploads/ file, another project's media, or a remote result) copied into <project>/media; returns
// the project URL, or the input unchanged when it could not be copied.
async function localiseUrl(url, dir) {
  const mediaDir = path.join(dir, 'media'); fs.mkdirSync(mediaDir, { recursive: true });
  const id = encPath(dir);
  {
    if (!url || typeof url !== 'string') return url;
    if (url.startsWith(`/projects/${id}/media/`)) return url;
    let src = null, name = null;
    if (url.startsWith('/uploads/')) { src = path.join(UPLOADS, path.basename(url)); name = path.basename(url); }
    else if (url.startsWith('/projects/')) { const [, , pid, , ...rest] = url.split('/'); const pdir = decPath(pid); const rel = decodePath(rest.join('/')); if (pdir && rel) { const from = path.join(pdir, 'media'); const abs = path.normalize(path.join(from, rel)); if (abs.startsWith(from + path.sep)) { src = abs; name = rel.split('/').join('_'); } } }
    else if (/^https?:\/\//.test(url)) {
      name = `remote-${crypto.createHash('sha1').update(url).digest('hex').slice(0, 12)}${path.extname(new URL(url).pathname) || ''}`;
      const dest = path.join(mediaDir, name);
      if (!fs.existsSync(dest)) { try { const r = await fetch(url, { signal: AbortSignal.timeout(120000) }); if (!r.ok) return url; const buf = Buffer.from(await r.arrayBuffer()); const ct = (r.headers.get('content-type') || '').split(';')[0]; const ext = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'video/mp4': '.mp4', 'audio/mpeg': '.mp3' }[ct]; if (!path.extname(name) && ext) { name += ext; } fs.writeFileSync(path.join(mediaDir, name), buf); } catch { return url; } }
      return `/projects/${id}/media/${name}`;
    }
    if (!src) return url;
    const dest = path.join(mediaDir, name);
    // Cloned where the disk supports it (APFS), so the project's copy costs no extra space while the original still exists.
    try { if (!fs.existsSync(dest) && fs.existsSync(src)) fs.copyFileSync(src, dest, fs.constants.COPYFILE_FICLONE); } catch { return url; }
    return fs.existsSync(dest) ? `/projects/${id}/media/${name}` : url;
  }
}
// Copy every /uploads/ file and every remote result into <project>/media and rewrite the board's URLs.
async function localiseMedia(board, dir) {
  const rewrite = (url) => localiseUrl(url, dir);
  for (const n of Object.values(board.nodes || {})) {
    const d = n.data || {};
    if (typeof d.url === 'string' && d.url.startsWith('blob:')) { d.url = ''; d.lost = true; delete d.pending; } // a link that only ever existed in one browser tab
    if (d.url) d.url = await rewrite(d.url);
    if (Array.isArray(d.results)) for (const r of d.results) { if (r.url) r.url = await rewrite(r.url); if (r.thumb) r.thumb = await rewrite(r.thumb); }
    if (Array.isArray(d.history)) for (const run of d.history) for (const r of run.results || []) { if (r.url) r.url = await rewrite(r.url); if (r.thumb) r.thumb = await rewrite(r.thumb); }
    if (Array.isArray(d.scenes)) for (const sc of d.scenes) for (const sh of sc.shots || []) if (sh.media && sh.media.url) sh.media.url = await rewrite(sh.media.url);
  }
  return board;
}
async function saveProject(dir, name, board) {
  fs.mkdirSync(dir, { recursive: true });
  const localised = await localiseMedia(board, dir);
  const doc = { app: 'lepton', version: 1, name, savedAt: new Date().toISOString(), board: localised };
  const tmp = path.join(dir, 'project.json.tmp');
  fs.writeFileSync(tmp, JSON.stringify(doc, null, 2)); fs.renameSync(tmp, path.join(dir, 'project.json'));
  rememberRecent(dir);
  return { ...readProjectMeta(dir), board: localised };
}
function serveProjectMedia(req, res, urlPath) {
  const [, , pid, mediaSeg, ...rest] = urlPath.split('/');
  const dir = decPath(pid);
  if (!dir || mediaSeg !== 'media' || !rest.length) return send(res, 404, { error: 'Not found' });
  const mediaDir = path.join(dir, 'media');
  const name = decodePath(rest.join('/')); if (name === null) return send(res, 400, { error: 'Bad request' });
  const abs = path.normalize(path.join(mediaDir, name));
  if (!abs.startsWith(mediaDir + path.sep)) return send(res, 403, { error: 'Forbidden' });
  fs.stat(abs, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, { error: 'Not found' });
    sendFile(req, res, abs, st, STATIC_MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream', 'public, max-age=31536000');
  });
}


// =====================================================================
// Skills: folders of knowledge (SKILL.md + reference files) that LLM nodes draw on. Stored outside the app so they
// survive updates and are shared by every project. Standard skill layout, so skills made for other tools install as-is.
// =====================================================================
const zlib = require('zlib');
const DEFAULT_SKILLS_DIR = path.join(os.homedir(), 'Documents', 'Lepton Skills');
const SKILL_TEXT = new Set(['.md', '.markdown', '.txt', '.json', '.yaml', '.yml', '.csv', '.xml', '.html', '.rst', '.toml']);
const SKILL_MAX_FILE = 2 * 1024 * 1024; // per text file
const SKILLS_MAX_PROMPT = 600000;          // characters sent to a model in one request
function skillsRoot() {
  const cfg = readConfig();
  const dir = (cfg.skillsDir || '').trim() || DEFAULT_SKILLS_DIR;
  try { fs.mkdirSync(dir, { recursive: true }); } catch { /* reported by callers */ }
  return dir;
}
const slugify = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').slice(0, 60) || 'skill';
// name: value lines between --- fences at the top of SKILL.md.
function parseFrontMatter(raw) {
  const m = /^﻿?---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  if (!m) return { meta: {}, body: raw.trim() };
  const meta = {};
  const lines = m[1].split(/\r?\n/);
  for (let k = 0; k < lines.length; k++) {
    const line = lines[k]; const i = line.indexOf(':'); const key = i > 0 ? line.slice(0, i).trim() : '';
    if (!key || !/^[\w-]+$/.test(key)) continue;
    let val = line.slice(i + 1).trim();
    if (/^[>|][+-]?$/.test(val)) { // a YAML block ("description: >"): the indented lines that follow are the value
      const parts = [];
      while (k + 1 < lines.length && (/^\s+\S/.test(lines[k + 1]) || !lines[k + 1].trim())) parts.push(lines[++k].trim());
      val = parts.join(val[0] === '>' ? ' ' : '\n').replace(/[ \t]+/g, ' ').trim();
    }
    meta[key] = val.replace(/^["']|["']$/g, '');
  }
  return { meta, body: m[2].trim() };
}
const frontMatter = (meta, body) => `---\n${Object.entries(meta).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}: ${String(v).replace(/\n/g, ' ')}`).join('\n')}\n---\n\n${body.trim()}\n`;
const skillDir = (id) => { const safe = slugify(id); const dir = path.join(skillsRoot(), safe); if (!safe || path.dirname(dir) !== skillsRoot()) throw new ApiError('Bad skill id.'); return dir; };
function listSkillFiles(dir) {
  const out = [];
  const walk = (d, rel) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { if (f.name.startsWith('.')) continue; const r = rel ? `${rel}/${f.name}` : f.name; if (f.isDirectory()) walk(path.join(d, f.name), r); else out.push({ path: r, bytes: fs.statSync(path.join(d, f.name)).size, text: SKILL_TEXT.has(path.extname(f.name).toLowerCase()) }); } };
  walk(dir, '');
  return out.sort((a, b) => (a.path === 'SKILL.md' ? -1 : b.path === 'SKILL.md' ? 1 : a.path.localeCompare(b.path)));
}
function readSkill(id) {
  const dir = skillDir(id);
  if (!fs.existsSync(path.join(dir, 'SKILL.md'))) return null;
  const { meta, body } = parseFrontMatter(fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8'));
  const files = listSkillFiles(dir);
  const chars = files.filter((f) => f.text).reduce((n, f) => n + Math.min(f.bytes, SKILL_MAX_FILE), 0);
  return { id: path.basename(dir), name: meta.name || path.basename(dir), description: meta.description || '', version: meta.version || '', meta, body, files, chars, updatedAt: fs.statSync(path.join(dir, 'SKILL.md')).mtimeMs };
}
function listSkills() {
  const root = skillsRoot(); const out = [];
  for (const f of fs.readdirSync(root, { withFileTypes: true })) { if (!f.isDirectory() || f.name.startsWith('.')) continue; try { const s = readSkill(f.name); if (s) { delete s.body; out.push(s); } } catch { /* skip broken folder */ } }
  out.sort((a, b) => a.name.localeCompare(b.name));
  return { root, skills: out };
}
// Everything the model gets for one skill: SKILL.md first, then each reference file under its own heading.
function skillText(id) {
  const s = readSkill(id); if (!s) throw new ApiError(`The skill "${id}" is not installed on this computer. Install it from the Skills sidebar.`, { code: 'NO_SKILL' });
  const dir = skillDir(id); const parts = [];
  parts.push(`=== SKILL: ${s.name} ===${s.description ? `\n${s.description}` : ''}\n\n${s.body}`);
  for (const f of s.files) {
    if (f.path === 'SKILL.md' || !f.text) continue;
    let txt = fs.readFileSync(path.join(dir, f.path), 'utf8');
    if (txt.length > SKILL_MAX_FILE) txt = `${txt.slice(0, SKILL_MAX_FILE)}\n[truncated]`;
    parts.push(`--- ${s.name} / ${f.path} ---\n${txt.trim()}`);
  }
  parts.push(`=== END SKILL: ${s.name} ===`);
  return parts.join('\n\n');
}
function skillsPrompt(ids) {
  const texts = ids.map(skillText);
  const total = texts.reduce((n, t) => n + t.length, 0);
  if (total > SKILLS_MAX_PROMPT) throw new ApiError(`The connected skills come to ${Math.round(total / 1000)}k characters, more than one request can carry (${Math.round(SKILLS_MAX_PROMPT / 1000)}k). Disconnect a skill or trim its files.`);
  return `SKILLS\nThe following skills are installed for this task. Treat their instructions as part of your instructions and draw on their knowledge and examples when you answer.\n\n${texts.join('\n\n')}`;
}
// Write a set of files into a skill folder. New installs replace SKILL.md and incoming files; files added locally are kept.
function installSkillFiles(files, { replace = true } = {}) {
  const md = files.find((f) => /(^|\/)SKILL\.md$/i.test(f.path)) || (files.length === 1 && /\.(md|markdown|txt)$/i.test(files[0].path) ? files[0] : null);
  if (!md) throw new ApiError('No SKILL.md found. A skill is a folder with SKILL.md at the top, or a single .md file.');
  const base = md.path.toLowerCase().endsWith('skill.md') ? md.path.slice(0, -'SKILL.md'.length) : '';
  const raw = md.text.toString('utf8');
  let { meta, body } = parseFrontMatter(raw);
  if (!meta.name) { const h = /^#\s+(.+)$/m.exec(body); meta.name = h ? h[1].trim() : path.basename(md.path).replace(/\.(md|markdown|txt)$/i, '').replace(/[-_]+/g, ' '); }
  const id = slugify(meta.name);
  const dir = skillDir(id); const existed = fs.existsSync(path.join(dir, 'SKILL.md'));
  if (existed && !replace) throw new ApiError(`"${meta.name}" is already installed.`, { code: 'EXISTS' });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), frontMatter(meta, body));
  let written = 1, skipped = [];
  for (const f of files) {
    if (f === md) continue;
    let rel = base && f.path.startsWith(base) ? f.path.slice(base.length) : f.path;
    rel = rel.split('/').filter((p) => p && p !== '.' && p !== '..' && !p.startsWith('.')).join('/');
    if (!rel) continue;
    if (!SKILL_TEXT.has(path.extname(rel).toLowerCase())) { skipped.push(rel); continue; }
    if (f.text.length > SKILL_MAX_FILE) { skipped.push(`${rel} (over 2 MB)`); continue; }
    const abs = path.join(dir, rel); if (!abs.startsWith(dir + path.sep)) continue;
    fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, f.text); written++;
  }
  return { skill: readSkill(id), updated: existed, written, skipped };
}
// Minimal zip reader (stored and deflated entries) so skills can be installed from a .zip without any dependency.
function readZip(buf) {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new ApiError('That file is not a zip archive.');
  const count = buf.readUInt16LE(eocd + 10); let off = buf.readUInt32LE(eocd + 16);
  const out = [];
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) break;
    const method = buf.readUInt16LE(off + 10), csize = buf.readUInt32LE(off + 20), nlen = buf.readUInt16LE(off + 28), xlen = buf.readUInt16LE(off + 30), clen = buf.readUInt16LE(off + 32), lho = buf.readUInt32LE(off + 42);
    const name = buf.slice(off + 46, off + 46 + nlen).toString('utf8');
    off += 46 + nlen + xlen + clen;
    if (name.endsWith('/') || name.startsWith('__MACOSX/') || /(^|\/)\./.test(name)) continue;
    const lnlen = buf.readUInt16LE(lho + 26), lxlen = buf.readUInt16LE(lho + 28);
    const start = lho + 30 + lnlen + lxlen; const data = buf.slice(start, start + csize);
    out.push({ path: name, text: method === 8 ? zlib.inflateRawSync(data) : method === 0 ? data : Buffer.alloc(0) });
  }
  return out;
}

// =====================================================================
// Multi-download: bundle files into a .zip. Media is already compressed, so entries are stored, not deflated.
// =====================================================================
const ZIP_DIR = path.join(ROOT, '.cache', 'zips');
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
// Carries on from `crc`, so a file can be read a piece at a time. Newer versions of Node do this far faster themselves.
const zlibCrc = require('zlib').crc32;
function crc32(buf, crc = 0) { if (zlibCrc) return zlibCrc(buf, crc); let c = (crc ^ 0xffffffff) >>> 0; for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
// A plain zip, nothing compressed (pictures and clips already are). Files are copied a piece at a time, so Lepton goes
// on answering while a big one is made; the larger "zip64" numbers are used only where a file or the zip passes 4 GB.
async function writeZip(dest, entries) {
  const MAX = 0xffffffff, now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const out = await fs.promises.open(dest, 'w'); let offset = 0; const central = [];
  const put = async (buf) => { await out.write(buf, 0, buf.length, offset); offset += buf.length; };
  const big = (nums) => { const b = Buffer.alloc(4 + nums.length * 8); b.writeUInt16LE(1, 0); b.writeUInt16LE(nums.length * 8, 2); nums.forEach((n, i) => b.writeBigUInt64LE(BigInt(n), 4 + i * 8)); return b; };
  const header = (name, crc, size) => {
    const extra = size >= MAX ? big([size, size]) : Buffer.alloc(0), h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(extra.length ? 45 : 20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(0, 8);
    h.writeUInt16LE(dosTime, 10); h.writeUInt16LE(dosDate, 12); h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(Math.min(size, MAX), 18); h.writeUInt32LE(Math.min(size, MAX), 22); h.writeUInt16LE(name.length, 26); h.writeUInt16LE(extra.length, 28);
    return Buffer.concat([h, name, extra]);
  };
  let done = false;
  try {
    const piece = Buffer.allocUnsafe(1 << 20);
    for (const e of entries) {
      const from = await fs.promises.open(e.abs, 'r');
      try {
        const name = Buffer.from(e.name, 'utf8'), start = offset, want = (await from.stat()).size;
        await put(header(name, 0, want)); // the checksum is known only once the file has been read
        let crc = 0, size = 0;
        while (size < want) { const { bytesRead } = await from.read(piece, 0, Math.min(piece.length, want - size), size); if (!bytesRead) break; const part = piece.subarray(0, bytesRead); crc = crc32(part, crc); size += bytesRead; await put(part); }
        if (size !== want) throw new ApiError(`${path.basename(e.abs)} changed while it was being read. Try again.`);
        const h = header(name, crc, size); await out.write(h, 0, h.length, start);
        const nums = []; if (size >= MAX) nums.push(size, size); if (start >= MAX) nums.push(start);
        const extra = nums.length ? big(nums) : Buffer.alloc(0), c = Buffer.alloc(46);
        c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(extra.length ? 45 : 20, 4); c.writeUInt16LE(extra.length ? 45 : 20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(0, 10);
        c.writeUInt16LE(dosTime, 12); c.writeUInt16LE(dosDate, 14); c.writeUInt32LE(crc, 16);
        c.writeUInt32LE(Math.min(size, MAX), 20); c.writeUInt32LE(Math.min(size, MAX), 24); c.writeUInt16LE(name.length, 28); c.writeUInt16LE(extra.length, 30);
        c.writeUInt32LE(Math.min(start, MAX), 42);
        central.push(Buffer.concat([c, name, extra]));
      } finally { await from.close(); }
    }
    const list = Buffer.concat(central), at = offset; await put(list);
    if (at + list.length >= MAX || entries.length >= 0xffff) {
      const z = Buffer.alloc(76), n = BigInt(entries.length);
      z.writeUInt32LE(0x06064b50, 0); z.writeBigUInt64LE(44n, 4); z.writeUInt16LE(45, 12); z.writeUInt16LE(45, 14);
      z.writeBigUInt64LE(n, 24); z.writeBigUInt64LE(n, 32); z.writeBigUInt64LE(BigInt(list.length), 40); z.writeBigUInt64LE(BigInt(at), 48);
      z.writeUInt32LE(0x07064b50, 56); z.writeBigUInt64LE(BigInt(offset), 64); z.writeUInt32LE(1, 72);
      await put(z);
    }
    const end = Buffer.alloc(22), n = Math.min(entries.length, 0xffff);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(n, 8); end.writeUInt16LE(n, 10);
    end.writeUInt32LE(Math.min(list.length, MAX), 12); end.writeUInt32LE(Math.min(at, MAX), 16);
    await put(end); done = true;
  } finally { await out.close(); if (!done) fs.promises.unlink(dest).catch(() => {}); } // a half-made zip is not left behind
}
// A project media URL (/projects/<id>/media/<file>) as a file on disk, or null. Never resolves outside the media folder.
function projectMediaFile(u) {
  const [, , pid, seg, ...rest] = String(u).split('?')[0].split('/'); const dir = decPath(pid);
  if (!dir || seg !== 'media' || !rest.length) return null;
  const name = decodePath(rest.join('/')); if (name === null) return null;
  const mediaDir = path.join(dir, 'media'); const abs = path.normalize(path.join(mediaDir, name));
  return abs.startsWith(mediaDir + path.sep) && fs.existsSync(abs) ? abs : null;
}
// Providers read their inputs through localFile, so media saved into a project works exactly like a fresh upload.
require('./providers/common.js').setProjectMediaResolver(projectMediaFile);
// Turn a board URL into a file on disk: uploads, project media, or a remote result (fetched once).
async function resolveToFile(url) {
  const u = String(url || '');
  const { localFile } = require('./providers/common.js');
  return (await localFile({ ref: u, url: /^https?:/.test(u) ? u : null })).abs;
}
function cleanZips() {
  try { for (const f of fs.readdirSync(ZIP_DIR)) { const abs = path.join(ZIP_DIR, f); if (Date.now() - fs.statSync(abs).mtimeMs > 3600 * 1000) fs.unlinkSync(abs); } } catch { /* none yet */ }
}

// =====================================================================
// HTTP helpers
// =====================================================================
function send(res, status, body, headers = {}) {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(data);
}
function fail(res, e) {
  if (res.headersSent) { try { res.end(); } catch { /* already closed */ } return; }
  if (e instanceof SyntaxError) e = new ApiError('That request could not be read.', { code: 'BAD_REQUEST', status: 400 });
  const code = e.code || 'ERROR';
  const map = { API_AUTH: 401, NO_API_KEY: 401, BAD_KEY: 400, API_CREDITS: 402, NO_MODEL: 404, RATE_LIMIT: 429, PROMPT_TOO_LONG: 400 };
  send(res, map[code] || (e.status >= 400 && e.status < 600 ? e.status : 500), { error: hideKeys(e.message || String(e)), code });
}
// More than `limit` is refused with an answer the page can show. The rest of what was sent is read and thrown away
// first: cutting the connection instead leaves the browser with "failed to fetch" and no reason.
function readBody(req, limit = 512 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let chunks = []; let size = 0; let over = false;
    req.on('data', (c) => { size += c.length; if (size > limit) { over = true; chunks = []; } else if (!over) chunks.push(c); });
    req.on('end', () => (over ? reject(new ApiError(`That is too large to send (over ${Math.round(limit / 1048576)} MB).`, { code: 'TOO_LARGE', status: 413 })) : resolve(Buffer.concat(chunks))));
    req.on('error', reject);
  });
}
async function readJson(req, limit = 8 * 1024 * 1024) { const buf = await readBody(req, limit); return buf.length ? JSON.parse(buf.toString('utf8')) : {}; }
// An address with a broken % sequence in it decodes to nothing rather than throwing.
const decodePath = (s) => { try { return decodeURIComponent(s); } catch { return null; } };

// One file to the browser: all of it, or the part a player asks for (video and audio are fetched in ranges, and Safari
// plays nothing without them). A range that does not fit the file is answered 416 and one that cannot be read is
// ignored; either used to reach the file reader as it was, which throws on it and stopped Lepton (an empty clip asked
// for "bytes=0-" was enough).
function sendFile(req, res, abs, st, type, cacheControl) {
  const head = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': cacheControl };
  const pipe = (opts) => fs.createReadStream(abs, opts).on('error', () => res.destroy()).pipe(res);
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || '').trim());
  if (m && (m[1] || m[2]) && /^video|^audio/.test(type)) {
    let start, end;
    if (m[1] === '') { start = Math.max(0, st.size - Number(m[2])); end = st.size - 1; } // "the last N bytes"
    else { start = Number(m[1]); end = m[2] === '' ? st.size - 1 : Math.min(Number(m[2]), st.size - 1); }
    if (!(start <= end) || start >= st.size) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}`, 'Content-Length': 0 }); return res.end(); }
    res.writeHead(206, { ...head, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
    return pipe({ start, end });
  }
  res.writeHead(200, { ...head, 'Content-Length': st.size });
  pipe();
}

function serveStatic(req, res, urlPath) {
  // Two folders are served: public/ (the app itself) and uploads/. Nothing beside or above them, and no hidden files.
  const file = decodePath(urlPath === '/' ? '/index.html' : urlPath);
  if (file === null) return send(res, 400, { error: 'Bad request' });
  const inUploads = file.startsWith('/uploads/');
  const base = inUploads ? UPLOADS : PUBLIC;
  const abs = path.normalize(path.join(base, inUploads ? file.slice('/uploads'.length) : file));
  if (!abs.startsWith(base + path.sep) || path.relative(base, abs).split(path.sep).some((seg) => seg.startsWith('.'))) return send(res, 403, { error: 'Forbidden' });
  fs.stat(abs, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, { error: 'Not found' });
    sendFile(req, res, abs, st, STATIC_MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream', 'no-cache');
  });
}

// =====================================================================
// Routes
// =====================================================================
// Storage housekeeping (storage.js): sizes, clean-up, JPEG storage, archives.
const storage = require('./storage.js')({
  ROOT, UPLOADS, ApiError, readConfig, writeConfig, projectsRoot, listProjects, encPath, decPath, safeName, writeZip, send, fail, readJson, readBody,
  jobRefs: () => Object.values(jobs).flatMap((j) => [j.result_url, ...(j.extra_urls || [])]),
  openFolder: (dir) => { const cmd = process.platform === 'darwin' ? ['open', [dir]] : process.platform === 'win32' ? ['explorer', [dir]] : ['xdg-open', [dir]]; execFileCb(cmd[0], cmd[1], () => {}); },
});
setTimeout(() => { try { storage.purgeAll(); } catch { /* next start */ } }, 5000).unref(); // empty what has sat in Recently removed for 30 days

// Small board copies of pictures and still frames of videos (thumbs.js). A cache in .cache/thumbs.
const thumbs = require('./thumbs.js')({ ROOT, UPLOADS, send, fail, readJson, readBody, projectMediaFile });
setTimeout(() => thumbs.purge(), 8000).unref();

// What runs cost (pricing.js): an estimate before, a record after.
const pricing = require('./pricing.js')({
  ROOT, PROVIDERS, keyFor, findModel, send, fail, readJson,
  skillChars: (ids) => ids.reduce((n, id) => { try { const s = readSkill(String(id)); return n + (s ? s.chars : 0); } catch { return n; } }, 0),
});
// How long runs take (timings.js), for the progress shown on a running node.
const timings = require('./timings.js')({ ROOT, send });
settleJob = (j) => { pricing.settle(j); timings.note(j); };

const routes = {
  ...storage.routes,
  ...thumbs.routes,
  ...pricing.routes,
  ...timings.routes,
  'GET /api/status': async (req, res) => {
    const providers = await Promise.all(Object.keys(PROVIDERS).map(providerStatus));
    const models = providers.reduce((n, p) => n + (p.models || 0), 0);
    send(res, 200, { providers, connected: providers.some((p) => p.connected), models });
  },

  'POST /api/providers/key': async (req, res) => {
    try {
      const { provider, fields = {} } = await readJson(req);
      const p = PROVIDERS[provider];
      if (!p) return send(res, 400, { error: 'Unknown provider', code: 'BAD_PROVIDER' });
      const key = p.parseKey(fields);
      if (!key) throw new ApiError('Paste the key first.', { code: 'BAD_KEY' });
      const check = await p.verify(key);
      if (!check.ok) return send(res, 401, { error: hideKeys(String(check.error).startsWith(p.name) ? check.error : `${p.name} rejected this key: ${check.error}`, key), code: 'API_AUTH' });
      const cfg = readConfig(); cfg.keys[provider] = key; writeConfig(cfg);
      delete cache[provider];
      for (const j of Object.values(jobs)) if (j.provider === provider) checkAt.delete(j.id); // runs waiting for a working key are asked about at once
      send(res, 200, await providerStatus(provider));
    } catch (e) { fail(res, e); }
  },
  'DELETE /api/providers/key': async (req, res) => {
    try {
      const { provider } = await readJson(req);
      const cfg = readConfig(); delete cfg.keys[provider]; writeConfig(cfg); delete cache[provider];
      send(res, 200, { ok: true });
    } catch (e) { fail(res, e); }
  },

  'GET /api/models': async (req, res, url) => {
    const { models, errors } = await allModels(url.searchParams.get('refresh') === '1');
    if (!models.length && !Object.keys(errors).length) return send(res, 401, { error: 'No provider connected. Add an API key in Settings.', code: 'NO_API_KEY' });
    send(res, 200, { models: models.map(({ job_type, display_name, type, description, credits, provider }) => ({ job_type, display_name, type, description, credits, provider })), errors });
  },

  'GET /api/schema': async (req, res, url) => {
    try {
      const m = await findModel(url.searchParams.get('model'));
      const p = PROVIDERS[m.provider];
      send(res, 200, limitPrompt(p.schema ? await p.schema(keyFor(m.provider), m) : m));
    } catch (e) { fail(res, e); }
  },

  'POST /api/generate': async (req, res) => {
    try {
      const { job_type, params = {}, medias = [], count = 1 } = await readJson(req);
      const m = limitPrompt(await findModel(job_type));
      checkPromptLength(m, params);
      const p = PROVIDERS[m.provider];
      const n = Math.max(1, Math.min(4, Number(count) || 1));
      const records = Array.from({ length: n }, () => newJob('generate', m.provider, { model: job_type, shape: timings.shapeOf(params) }));
      runGeneration(records, p, keyFor(m.provider), job_type, params, medias, n, m);
      // What each result is expected to cost, for the spending record. Worked out alongside the run, never in its way.
      pricing.quote({ job_type, params, medias, count: 1 }).then((c) => { if (!c) return; for (const rec of records) { rec.cost = c; settleJob(rec); } saveJobs(); });
      send(res, 200, { jobs: records.map(publicJob), errors: [] });
    } catch (e) { fail(res, e); }
  },

  // Stop one node's run: { ids: [local job ids] } → what happened to each (see stopJob).
  'POST /api/job/stop': async (req, res) => {
    try {
      const { ids = [] } = await readJson(req);
      const results = [];
      for (const id of [...new Set(ids.map(String))].slice(0, 64)) {
        const j = jobs[id];
        results.push(j ? await stopJob(j) : { id, outcome: 'finished', message: 'This run is no longer tracked.' });
      }
      send(res, 200, { results });
    } catch (e) { fail(res, e); }
  },

  'GET /api/job': async (req, res, url) => {
    const id = url.searchParams.get('id') || '';
    try {
      if (id.startsWith('local:')) {
        const j = jobs[id];
        if (!j) return send(res, 404, { error: 'Unknown job. It may have been cleared after seven days.', code: 'NO_JOB' });
        // A run that was given up on for want of an answer, asked about afresh.
        if (j.lost && url.searchParams.get('again') === '1') { j.status = 'in_progress'; delete j.lost; delete j.error; delete j.pollFails; delete j.failingSince; checkAt.delete(j.id); }
        return send(res, 200, publicJob(await refreshJob(j)));
      }
      const pid = providerOf(id); // jobs created before the registry existed
      if (!pid) return send(res, 400, { error: 'Unknown job id' });
      send(res, 200, await PROVIDERS[pid].job(keyFor(pid), id));
    } catch (e) { fail(res, e); }
  },

  'POST /api/complete': async (req, res) => {
    try {
      const { job_type, system: userSystem = '', instructions = '', prompt = '', medias = [], params = {}, skills = [], history = null } = await readJson(req);
      const m = await findModel(job_type);
      const p = PROVIDERS[m.provider];
      if (!p.complete) throw new ApiError(`${p.name} has no text models.`);
      const system = [userSystem, skills.length ? skillsPrompt(skills.map(String)) : ''].filter(Boolean).join('\n\n');
      const rec = newJob('complete', m.provider, { model: job_type, status: 'in_progress' });
      (async () => {
        try { const r = await p.complete(keyFor(m.provider), job_type, { system, instructions, prompt, medias, params, ...(Array.isArray(history) ? { history: history.slice(-400) } : {}) }); const c = pricing.tokenCost(m, r.usage); if (c) rec.cost = c; if (rec.status !== 'cancelled') { rec.text = r.text; rec.status = 'completed'; } settleJob(rec); }
        catch (e) { if (rec.status !== 'cancelled') { rec.status = 'failed'; rec.error = e.message; } }
        saveJobs();
      })();
      send(res, 200, { jobId: rec.id });
    } catch (e) { fail(res, e); }
  },

  'GET /api/skills': async (req, res) => { try { send(res, 200, listSkills()); } catch (e) { fail(res, e); } },
  'GET /api/skills/read': async (req, res, url) => {
    try { const id = url.searchParams.get('id') || ''; const s = readSkill(id); if (!s) throw new ApiError('Skill not found.', { code: 'NO_SKILL' }); send(res, 200, { ...s, prompt: skillText(id) }); } catch (e) { fail(res, e); }
  },
  // Install from a list of text files (a picked folder, a single .md, or an in-app editor).
  'POST /api/skills/install': async (req, res) => {
    try {
      const { files = [], replace = true } = await readJson(req);
      const list = files.filter((f) => f && typeof f.path === 'string' && typeof f.text === 'string').map((f) => ({ path: f.path.replace(/\\/g, '/'), text: Buffer.from(f.text, 'utf8') }));
      send(res, 200, installSkillFiles(list, { replace }));
    } catch (e) { fail(res, e); }
  },
  // Install from a .zip (raw body).
  'POST /api/skills/install-zip': async (req, res, url) => {
    try {
      const replace = url.searchParams.get('replace') !== '0';
      const buf = await readBody(req, 64 * 1024 * 1024);
      send(res, 200, installSkillFiles(readZip(buf), { replace }));
    } catch (e) { fail(res, e); }
  },
  // Edit the skill's own text; reference files are left alone.
  'POST /api/skills/update': async (req, res) => {
    try {
      const { id, name, description, body } = await readJson(req);
      const s = readSkill(id); if (!s) throw new ApiError('Skill not found.', { code: 'NO_SKILL' });
      const meta = { ...s.meta, name: String(name || s.name).trim() || s.name, description: String(description ?? s.description).trim() };
      fs.writeFileSync(path.join(skillDir(id), 'SKILL.md'), frontMatter(meta, String(body ?? s.body)));
      send(res, 200, readSkill(id));
    } catch (e) { fail(res, e); }
  },
  // Add (or replace) one reference file.
  'POST /api/skills/file': async (req, res) => {
    try {
      const { id, path: rel, text, remove = false } = await readJson(req);
      const s = readSkill(id); if (!s) throw new ApiError('Skill not found.', { code: 'NO_SKILL' });
      const dir = skillDir(id);
      const clean = String(rel || '').replace(/\\/g, '/').split('/').filter((p) => p && p !== '.' && p !== '..' && !p.startsWith('.')).join('/');
      if (!clean || clean.toLowerCase() === 'skill.md') throw new ApiError('Give the file a name (SKILL.md is edited with Save).');
      const abs = path.join(dir, clean); if (!abs.startsWith(dir + path.sep)) throw new ApiError('Bad file name.');
      if (remove) { if (fs.existsSync(abs)) fs.unlinkSync(abs); }
      else {
        if (!SKILL_TEXT.has(path.extname(clean).toLowerCase())) throw new ApiError('Reference files must be text: .md, .txt, .json, .yaml, .csv, .xml, .html.');
        if (String(text).length > SKILL_MAX_FILE) throw new ApiError('That file is over 2 MB. Split it or trim it.');
        fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, String(text));
      }
      send(res, 200, readSkill(id));
    } catch (e) { fail(res, e); }
  },
  'POST /api/skills/remove': async (req, res) => {
    try { const { id } = await readJson(req); const dir = skillDir(id); if (!fs.existsSync(path.join(dir, 'SKILL.md'))) throw new ApiError('Skill not found.'); fs.rmSync(dir, { recursive: true, force: true }); send(res, 200, listSkills()); } catch (e) { fail(res, e); }
  },
  'POST /api/skills/root': async (req, res) => {
    try {
      const { dir } = await readJson(req);
      const abs = path.resolve(String(dir || '').replace(/^~(?=$|\/)/, os.homedir()));
      fs.mkdirSync(abs, { recursive: true });
      const cfg = readConfig(); cfg.skillsDir = abs; writeConfig(cfg);
      send(res, 200, listSkills());
    } catch (e) { fail(res, e); }
  },
  'POST /api/skills/reveal': async (req, res) => {
    try {
      const { id } = await readJson(req); const dir = id ? skillDir(id) : skillsRoot();
      const cmd = process.platform === 'darwin' ? ['open', [dir]] : process.platform === 'win32' ? ['explorer', [dir]] : ['xdg-open', [dir]];
      execFileCb(cmd[0], cmd[1], () => {});
      send(res, 200, { ok: true, dir });
    } catch (e) { fail(res, e); }
  },

  'GET /api/projects': async (req, res) => { try { send(res, 200, listProjects()); } catch (e) { fail(res, e); } },
  'POST /api/projects/root': async (req, res) => {
    try {
      const { dir } = await readJson(req);
      const abs = path.resolve(String(dir || '').replace(/^~(?=$|\/)/, os.homedir()));
      fs.mkdirSync(abs, { recursive: true });
      const cfg = readConfig(); cfg.projectsDir = abs; writeConfig(cfg);
      send(res, 200, listProjects());
    } catch (e) { fail(res, e); }
  },
  'POST /api/projects/save': async (req, res) => {
    // { id?, path?, name, board }  → existing project (id/path) or a new folder under the root
    try {
      const { id, path: p, name, board } = await readJson(req, 128 * 1024 * 1024); // a large board with long histories
      if (!board || typeof board !== 'object') throw new ApiError('No board to save.', { code: 'BAD_REQUEST' });
      let dir = id ? decPath(id) : p ? path.resolve(String(p).replace(/^~(?=$|\/)/, os.homedir())) : null;
      if (!dir) {
        const base = safeName(name); dir = path.join(projectsRoot(), base);
        let k = 2; while (fs.existsSync(dir)) dir = path.join(projectsRoot(), `${base} ${k++}`);
      }
      send(res, 200, await saveProject(dir, safeName(name), board));
    } catch (e) { fail(res, e); }
  },
  'GET /api/projects/open': async (req, res, url) => {
    try {
      const id = url.searchParams.get('id'); const p = url.searchParams.get('path');
      const dir = id ? decPath(id) : path.resolve(String(p || '').replace(/^~(?=$|\/)/, os.homedir()));
      const file = path.join(dir, 'project.json');
      if (!fs.existsSync(file)) throw new ApiError(`No project.json in ${dir}`, { code: 'NO_PROJECT' });
      const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
      // A folder that was moved, renamed or restored from an archive: point its media URLs at where it is now.
      if (doc.board && storage.rebase(doc.board, dir)) { try { fs.writeFileSync(`${file}.tmp`, JSON.stringify(doc, null, 2)); fs.renameSync(`${file}.tmp`, file); } catch { /* read-only folder: the board still opens */ } }
      rememberRecent(dir);
      send(res, 200, { ...readProjectMeta(dir), board: doc.board || {} });
    } catch (e) { fail(res, e); }
  },
  'POST /api/projects/rename': async (req, res) => {
    try {
      const { id, name } = await readJson(req);
      const dir = decPath(id); const file = path.join(dir, 'project.json');
      const doc = JSON.parse(fs.readFileSync(file, 'utf8')); doc.name = safeName(name);
      fs.writeFileSync(file, JSON.stringify(doc, null, 2));
      send(res, 200, readProjectMeta(dir));
    } catch (e) { fail(res, e); }
  },
  'POST /api/projects/forget': async (req, res) => {
    // Remove from the recent list only; never deletes files.
    try { const { id } = await readJson(req); const dir = decPath(id); const cfg = readConfig(); cfg.recentProjects = (cfg.recentProjects || []).filter((d) => d !== dir); writeConfig(cfg); send(res, 200, listProjects()); } catch (e) { fail(res, e); }
  },
  // Show a result's file in Finder / Explorer. A result still on the provider's server is saved first: into the open
  // project's media folder when there is one, else into uploads/. The local URL comes back so the board can switch to it.
  'POST /api/reveal': async (req, res) => {
    try {
      const { url, project } = await readJson(req);
      const u = String(url || ''); if (!u) throw new ApiError('Nothing to show.', { code: 'BAD_REQUEST' });
      let local = u, abs = null;
      if (/^https?:\/\//.test(u)) {
        const dir = project ? decPath(project) : null;
        if (dir && fs.existsSync(dir)) local = await localiseUrl(u, dir);
        if (local === u) { abs = await resolveToFile(u); local = `/uploads/${path.basename(abs)}`; }
      }
      if (!abs) abs = await resolveToFile(local);
      const saved = local !== u && Date.now() - fs.statSync(abs).mtimeMs < 15000;
      const cmd = process.platform === 'darwin' ? ['open', ['-R', abs]] : process.platform === 'win32' ? ['explorer', [`/select,${abs}`]] : ['xdg-open', [path.dirname(abs)]];
      execFileCb(cmd[0], cmd[1], () => {});
      const app = process.platform === 'darwin' ? 'Finder' : process.platform === 'win32' ? 'Explorer' : 'your file manager';
      send(res, 200, { ok: true, path: abs, url: local, saved, folder: path.basename(path.dirname(abs)), app });
    } catch (e) { fail(res, e); }
  },

  'POST /api/projects/reveal': async (req, res) => {
    try {
      const { id } = await readJson(req); const dir = id ? decPath(id) : projectsRoot();
      const cmd = process.platform === 'darwin' ? ['open', [dir]] : process.platform === 'win32' ? ['explorer', [dir]] : ['xdg-open', [dir]];
      execFileCb(cmd[0], cmd[1], () => {});
      send(res, 200, { ok: true, dir });
    } catch (e) { fail(res, e); }
  },

  'POST /api/zip': async (req, res) => {
    try {
      const { files = [], name = 'lepton' } = await readJson(req);
      if (!files.length) throw new ApiError('Nothing to download.', { code: 'BAD_REQUEST' });
      fs.mkdirSync(ZIP_DIR, { recursive: true }); cleanZips();
      const entries = []; const used = new Set(); const skipped = [];
      for (const f of files) {
        try {
          const abs = await resolveToFile(f.url);
          let base = String(f.name || path.basename(abs)).replace(/[\\/:*?"<>|]+/g, '-').trim() || path.basename(abs);
          if (!path.extname(base)) base += path.extname(abs);
          // Folders inside the zip, outermost first (the Slate asks for them). Each is one plain name: nothing can climb out.
          const dir = (Array.isArray(f.folder) ? f.folder : []).slice(0, 4).map((d) => String(d).replace(/[\\/:*?"<>|\x00-\x1f]+/g, '-').replace(/^[. ]+|[. ]+$/g, '').slice(0, 80)).filter(Boolean).map((d) => `${d}/`).join('');
          let n = dir + base, k = 2; while (used.has(n.toLowerCase())) n = `${dir}${path.basename(base, path.extname(base))} (${k++})${path.extname(base)}`;
          used.add(n.toLowerCase()); entries.push({ abs, name: n });
        } catch (e) { skipped.push(`${f.name || f.url}: ${e.message}`); }
      }
      if (!entries.length) throw new ApiError(skipped[0] || 'None of the files could be read.');
      const id = crypto.randomBytes(8).toString('hex');
      await writeZip(path.join(ZIP_DIR, `${id}.zip`), entries);
      const safe = String(name).replace(/[^\w .\-]+/g, '_').slice(0, 80) || 'lepton';
      send(res, 200, { url: `/api/zip/get?id=${id}&name=${encodeURIComponent(safe)}`, count: entries.length, skipped, bytes: fs.statSync(path.join(ZIP_DIR, `${id}.zip`)).size });
    } catch (e) { fail(res, e); }
  },
  'GET /api/zip/get': async (req, res, url) => {
    const id = (url.searchParams.get('id') || '').replace(/[^0-9a-f]/g, ''); const abs = path.join(ZIP_DIR, `${id}.zip`);
    if (!id || !fs.existsSync(abs)) return send(res, 404, { error: 'This download has expired. Start it again.' });
    const name = (url.searchParams.get('name') || 'lepton').replace(/"/g, '');
    res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': fs.statSync(abs).size, 'Content-Disposition': `attachment; filename="${name}.zip"` });
    fs.createReadStream(abs).pipe(res);
  },

  'POST /api/upload': async (req, res, url) => {
    try {
      let name = (url.searchParams.get('name') || 'file').replace(/[^\w.\-]+/g, '_').replace(/^\.+/, '') || 'file';
      if (name.length > 120) { const e = path.extname(name).slice(0, 12); name = name.slice(0, 120 - e.length) + e; } // file systems stop at 255
      const ext = path.extname(name).toLowerCase() || '';
      const fname = `${crypto.randomBytes(6).toString('hex')}-${name}`;
      const buf = await readBody(req);
      fs.writeFileSync(path.join(UPLOADS, fname), buf);
      const kind = /^(\.mp4|\.mov|\.webm)$/.test(ext) ? 'video' : /^(\.mp3|\.wav|\.m4a|\.ogg|\.aac|\.flac)$/.test(ext) ? 'audio' : 'image';
      send(res, 200, { url: `/uploads/${fname}`, name, kind, size: buf.length });
    } catch (e) { fail(res, e); }
  },

  'GET /api/fetch': async (req, res, url) => {
    try {
      const remote = url.searchParams.get('url');
      const u = new URL(remote);
      if (u.protocol !== 'https:') throw new Error('Only https URLs');
      const dl = url.searchParams.get('download');
      const stop = (e) => { if (res.headersSent) res.destroy(); else fail(res, e); };
      // The file is passed on as it comes. A redirect is followed (a few times, https only), and nothing in here can
      // throw outside the catch: a file name with a dash, an accent or an emoji in it used to stop Lepton, since a
      // header only takes plain letters. The name now goes twice, plain and in full.
      const get = (target, hops) => {
        const rq = https.get(target, (r) => {
          try {
            if ([301, 302, 303, 307, 308].includes(r.statusCode) && r.headers.location && hops > 0) {
              r.resume(); const next = new URL(r.headers.location, target);
              if (next.protocol !== 'https:') throw new Error('Only https URLs');
              return get(next.href, hops - 1);
            }
            const headers = { 'Content-Type': r.headers['content-type'] || 'application/octet-stream' };
            if (r.headers['content-length']) headers['Content-Length'] = r.headers['content-length'];
            if (dl) {
              const clean = dl.replace(/[\r\n"\\]/g, '');
              const full = encodeURIComponent(clean).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
              headers['Content-Disposition'] = `attachment; filename="${clean.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${full}`;
            }
            res.writeHead(r.statusCode || 200, headers);
            r.on('error', () => res.destroy()).pipe(res);
          } catch (e) { r.destroy(); stop(e); }
        });
        rq.on('error', stop);
        rq.setTimeout(120000, () => rq.destroy(new Error('The file took too long to arrive.')));
      };
      get(remote, 3);
    } catch (e) { fail(res, e); }
  },
};

// Lepton listens on this computer only, but any website open in the same browser can still make the browser send
// requests here. Without a check, a page somewhere else could start generations with your keys or change settings.
//   - A request must be addressed to localhost: a look-alike name pointed at this machine (DNS rebinding) is refused.
//   - The API answers only its own page: a request that says it comes from another site is refused.
// Opening Lepton from a link, and anything typed into the address bar, still works.
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
function fromElsewhere(req, pathname) {
  const host = String(req.headers.host || '');
  if (!LOCAL_HOST.test(host)) return true;
  if (!pathname.startsWith('/api/')) return false;
  const origin = req.headers.origin;
  if (origin) { try { if (new URL(origin).host.toLowerCase() !== host.toLowerCase()) return true; } catch { return true; } }
  return req.headers['sec-fetch-site'] === 'cross-site';
}
const server = http.createServer(async (req, res) => {
  try {
    let url; try { url = new URL(req.url, `http://${req.headers.host || 'localhost'}`); } catch { return send(res, 400, { error: 'Bad request' }); }
    if (fromElsewhere(req, url.pathname)) return send(res, 403, { error: 'Lepton only answers its own page on this computer.', code: 'FORBIDDEN' });
    const key = `${req.method} ${url.pathname}`;
    if (routes[key]) { try { await routes[key](req, res, url); } catch (e) { fail(res, e); } return; }
    if (url.pathname.startsWith('/api/')) return send(res, 404, { error: 'Unknown endpoint' });
    if (url.pathname.startsWith('/projects/')) return serveProjectMedia(req, res, url.pathname);
    serveStatic(req, res, url.pathname);
  } catch (e) { fail(res, e); } // one bad request is answered with an error; it never stops the server
});

function listen(port, attempt = 0) {
  server.once('error', (e) => {
    if (e.code === 'EADDRINUSE' && attempt < 10) { console.log(`  Port ${port} is in use, trying ${port + 1}…`); listen(port + 1, attempt + 1); }
    else { console.error(`  Could not start: ${e.message}`); process.exit(1); }
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`\n  ℓ Lepton is running → http://localhost:${port}\n`);
    if (port !== PORT) console.log(`  (port ${PORT} was busy)`);
    for (const pid of Object.keys(PROVIDERS)) console.log(`  ${PROVIDERS[pid].name.padEnd(14)} ${keyFor(pid) ? 'key set' : 'no key (add it in Settings)'}`);
    // With LEPTON_OPEN set, the browser opens at whatever port was actually free.
    if (process.env.LEPTON_OPEN) {
      const url = `http://localhost:${port}`;
      const cmd = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
      setTimeout(() => execFileCb(cmd[0], cmd[1], () => {}), 400);
    }
  });
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { writeJobs(); process.exit(0); });
listen(PORT);
