// Thin client for the local server, which proxies to the Higgsfield API with the user's own key.

async function req(method, path, body, raw) {
  const opts = { method, headers: {} };
  if (body !== undefined) {
    if (raw) { opts.body = body; }
    else { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  }
  let r;
  try { r = await fetch(path, opts); }
  catch { // the browser's own words here ("NetworkError when attempting to fetch resource") do not say what is wrong
    const e = new Error('Lepton itself isn’t running, so this page can’t reach it. Start it again and it reconnects by itself.');
    e.code = 'OFFLINE'; throw e;
  }
  let data = null;
  try { data = await r.json(); } catch { /* ignore */ }
  if (!r.ok) {
    // The page is read fresh from disk on every reload, but the server keeps running the code it started with. After
    // an update the page can ask for something the running server has never heard of.
    const stale = r.status === 404 && data && data.error === 'Unknown endpoint';
    const e = new Error(stale ? 'Lepton needs restarting: it was updated while it was running, and this needs the new version. Quit Lepton and open it again.' : (data && data.error) || `${r.status} ${r.statusText}`);
    e.code = data && data.code; e.status = r.status;
    throw e;
  }
  return data;
}

export const api = {
  status: () => req('GET', '/api/status'),
  models: (refresh = false) => req('GET', `/api/models${refresh ? '?refresh=1' : ''}`),
  schema: (model) => req('GET', `/api/schema?model=${encodeURIComponent(model)}`),
  generate: (job_type, params, medias, count) => req('POST', '/api/generate', { job_type, params, medias, count }),
  job: (id, again) => req('GET', `/api/job?id=${encodeURIComponent(id)}${again ? '&again=1' : ''}`), // again: ask afresh about a run that was given up on
  stopJobs: (ids) => req('POST', '/api/job/stop', { ids }),
  saveKey: (provider, fields) => req('POST', '/api/providers/key', { provider, fields }),
  removeKey: (provider) => req('DELETE', '/api/providers/key', { provider }),
  complete: (job_type, body) => req('POST', '/api/complete', { job_type, ...body }),
  estimate: (items) => req('POST', '/api/estimate', { items }),
  spend: () => req('GET', '/api/spend'),
  timings: () => req('GET', '/api/timings'),
  spendClear: () => req('POST', '/api/spend/clear', {}),
  skills: () => req('GET', '/api/skills'),
  skillRead: (id) => req('GET', `/api/skills/read?id=${encodeURIComponent(id)}`),
  skillInstall: (files, replace = true) => req('POST', '/api/skills/install', { files, replace }),
  skillInstallZip: (buf, replace = true) => req('POST', `/api/skills/install-zip?replace=${replace ? 1 : 0}`, buf, true),
  skillUpdate: (body) => req('POST', '/api/skills/update', body),
  skillFile: (body) => req('POST', '/api/skills/file', body),
  skillRemove: (id) => req('POST', '/api/skills/remove', { id }),
  skillsRoot: (dir) => req('POST', '/api/skills/root', { dir }),
  skillReveal: (id) => req('POST', '/api/skills/reveal', { id }),
  projects: () => req('GET', '/api/projects'),
  projectsRoot: (dir) => req('POST', '/api/projects/root', { dir }),
  projectSave: (body) => req('POST', '/api/projects/save', body),
  projectOpen: (idOrPath) => req('GET', `/api/projects/open?${idOrPath.id ? `id=${encodeURIComponent(idOrPath.id)}` : `path=${encodeURIComponent(idOrPath.path)}`}`),
  projectRename: (id, name) => req('POST', '/api/projects/rename', { id, name }),
  projectForget: (id) => req('POST', '/api/projects/forget', { id }),
  projectReveal: (id) => req('POST', '/api/projects/reveal', { id }),
  reveal: (url, project) => req('POST', '/api/reveal', { url, project }),
  storage: () => req('GET', '/api/storage'),
  storageSettings: (patch) => (patch ? req('POST', '/api/storage/settings', patch) : req('GET', '/api/storage/settings')),
  storageInUse: (client, refs) => req('POST', '/api/storage/in-use', { client, refs }),
  storageCleanUploads: (client, refs) => req('POST', '/api/storage/uploads/clean', { client, refs }),
  storageUnused: (id) => req('POST', '/api/storage/project/unused', { id }),
  storageTrim: (id, mode) => req('POST', '/api/storage/project/trim', { id, mode }),
  storagePngs: (id) => req('GET', `/api/storage/project/pngs?id=${encodeURIComponent(id)}`),
  storageStage: (id, name, blob) => req('POST', `/api/storage/project/stage?id=${encodeURIComponent(id)}&name=${encodeURIComponent(name)}`, blob, true),
  storageKeepPng: (id, names) => req('POST', '/api/storage/project/keep-png', { id, names }),
  storageConvert: (id, map) => req('POST', '/api/storage/project/convert', { id, map }),
  storageArchive: (id, finals) => req('POST', '/api/storage/project/archive', { id, finals }),
  storageArchiveRestore: (file) => req('POST', '/api/storage/archive/restore', { file }),
  storageArchiveReveal: () => req('POST', '/api/storage/archive/reveal', {}),
  storageTrashRestore: (scope, batch) => req('POST', '/api/storage/trash/restore', { scope, batch }),
  storageTrashEmpty: () => req('POST', '/api/storage/trash/empty', {}),
  zip: (files, name) => req('POST', '/api/zip', { files, name }),
  upload: (file) => req('POST', `/api/upload?name=${encodeURIComponent(file.name)}`, file, true),
  downloadUrl: (url, name) => `/api/fetch?url=${encodeURIComponent(url)}&download=${encodeURIComponent(name)}`,
};
