// Projects sidebar: open, save, save-as, rename, reveal. A project is a folder with project.json + media/.
import { state, bus, save, exportBoard, applyBoard, boardHash, removeNodes, blankNotes } from './state.js';
import { applyView, fitToView } from './canvas.js';
import { mountAll } from './nodes.js';
import { api } from './api.js';
import { askSave } from './dialog.js';
import { isRunning, resumeAll } from './run.js';

const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const toast = (msg, kind) => bus.emit('toast', { msg, kind });

const panel = $('#projects-panel'), list = $('#projects-list'), btn = $('#btn-projects');
let listing = { root: '', projects: [] };
let busy = false;

export function togglePanel(force) {
  const open = force === undefined ? panel.hidden : force;
  if (open) bus.emit('sidebars:close', 'projects');
  panel.hidden = !open; btn.classList.toggle('on', open);
  if (open) refresh();
}
bus.on('sidebars:close', (except) => { if (except !== 'projects' && !panel.hidden) { panel.hidden = true; btn.classList.remove('on'); } });

export async function refresh() {
  try { listing = await api.projects(); } catch (e) { listing = { root: '', projects: [], error: e.message }; }
  render();
}

function fmtWhen(iso) {
  if (!iso) return '';
  const d = new Date(iso); const diff = (Date.now() - d) / 1000;
  if (diff < 60) return 'just now'; if (diff < 3600) return `${Math.round(diff / 60)} min ago`; if (diff < 86400) return `${Math.round(diff / 3600)} h ago`;
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

function render() {
  list.innerHTML = '';
  const cur = state.project;
  // Current project header
  const head = el('div', 'proj-current');
  head.appendChild(el('div', 'proj-label', cur ? 'Current project' : 'No project open'));
  const name = el('div', 'proj-name', cur ? cur.name : state.name);
  head.appendChild(name);
  head.appendChild(el('div', 'proj-meta', cur ? `${state.dirty ? 'Unsaved changes' : 'Saved'} · ${fmtWhen(cur.savedAt)}` : 'The board lives in this browser until you save it to a folder.'));
  const acts = el('div', 'proj-actions');
  const saveBtn = el('button', 'btn primary', cur ? 'Save' : 'Save as…'); saveBtn.title = '⌘S';
  saveBtn.addEventListener('click', () => (cur ? saveCurrent() : promptSaveAs()));
  acts.appendChild(saveBtn);
  if (cur) {
    const asBtn = el('button', 'btn', 'Save as…'); asBtn.addEventListener('click', promptSaveAs); acts.appendChild(asBtn);
    const rev = el('button', 'btn', 'Reveal'); rev.title = 'Show the folder'; rev.addEventListener('click', () => api.projectReveal(cur.id).catch((e) => toast(e.message, 'err'))); acts.appendChild(rev);
    const close = el('button', 'btn', 'Close'); close.title = 'Detach from the folder (board stays as it is)'; close.addEventListener('click', () => { state.project = null; state.dirty = false; save(true); bus.emit('project'); render(); }); acts.appendChild(close);
  }
  head.appendChild(acts);
  const form = el('div', 'proj-form'); form.hidden = true;
  const input = el('input', 'text-input'); input.placeholder = 'Project name'; input.spellcheck = false;
  const go = el('button', 'btn primary', 'Save'); const cancel = el('button', 'btn', 'Cancel');
  form.append(input, go, cancel); head.appendChild(form);
  head._form = { form, input, go, cancel };
  list.appendChild(head);

  const newBtn = el('button', 'sidebar-item proj-new');
  newBtn.innerHTML = `<span class="sidebar-dot" style="background:var(--surface-3)"></span><span class="sidebar-name">New empty project…</span>`;
  newBtn.addEventListener('click', promptNew);
  list.appendChild(newBtn);

  list.appendChild(el('div', 'sidebar-section', 'Projects folder'));
  if (listing.error) list.appendChild(el('div', 'sidebar-empty', listing.error));
  const ps = listing.projects || [];
  if (!ps.length) list.appendChild(el('div', 'sidebar-empty', 'No saved projects yet.'));
  for (const p of ps) {
    const row = el('button', `sidebar-item proj ${cur && cur.id === p.id ? 'on' : ''}`);
    row.innerHTML = `<span class="preset-body"><span class="sidebar-name">${escapeHtml(p.name)}${p.external ? ' <small>(outside folder)</small>' : ''}</span><span class="preset-desc">${p.nodes} node${p.nodes === 1 ? '' : 's'}${p.groups ? ` · ${p.groups} group${p.groups === 1 ? '' : 's'}` : ''} · ${fmtWhen(p.savedAt)}</span></span>`;
    row.title = p.path;
    row.addEventListener('click', () => openProject({ id: p.id }));
    list.appendChild(row);
  }

  const foot = el('div', 'proj-foot');
  const pathIn = el('input', 'text-input'); pathIn.placeholder = 'Open a project folder by path…'; pathIn.spellcheck = false;
  pathIn.addEventListener('keydown', (e) => { if (e.key === 'Enter' && pathIn.value.trim()) openProject({ path: pathIn.value.trim() }); });
  const rootBtn = el('button', 'btn small', 'Show folder'); rootBtn.addEventListener('click', () => api.projectReveal().catch((e) => toast(e.message, 'err')));
  foot.append(pathIn, rootBtn);
  list.appendChild(foot);
  if (listing.root) list.appendChild(el('div', 'proj-root', listing.root));
  const st = el('button', 'btn small proj-storage', 'Manage storage…'); st.title = 'See what takes up space and clean it up';
  st.addEventListener('click', () => bus.emit('open:storage'));
  list.appendChild(st);
}
const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function showForm(label, initial, onGo) {
  const head = list.querySelector('.proj-current'); if (!head) return;
  const { form, input, go, cancel } = head._form;
  form.hidden = false; input.value = initial; go.textContent = label; input.focus(); input.select();
  const submit = () => { const v = input.value.trim(); if (!v) { input.focus(); return; } form.hidden = true; onGo(v); };
  go.onclick = submit; cancel.onclick = () => { form.hidden = true; };
  input.onkeydown = (e) => { if (e.key === 'Enter') submit(); if (e.key === 'Escape') form.hidden = true; e.stopPropagation(); };
}
function promptSaveAs() { showForm('Save', state.project ? `${state.project.name} copy` : state.name, (name) => saveAs(name)); }
async function promptNew() {
  if (!(await settleUnsaved())) return;
  showForm('Create', 'Untitled project', async (name) => {
    removeNodes(Object.keys(state.nodes)); state.groups = {}; state.strokes = []; bus.emit('strokes'); state.notes = blankNotes(); bus.emit('notes'); state.slateOrder = []; state.selGroup = null; bus.emit('groups:render');
    state.view = { x: 0, y: 0, z: 1 }; applyView(); state.name = name;
    bus.emit('history:reset'); // a new project: ⌘Z does not reach back into the last one
    $('#board-name').textContent = name; $('#empty').hidden = false;
    await saveAs(name);
  });
}

// A file still on its way up has only a temporary link. Saving waits for the real one, so a project never records a
// file that is not there.
async function uploadsDone() {
  const waiting = () => Object.values(state.nodes).some((n) => n.data && n.data.pending);
  if (!waiting()) return;
  toast('Finishing uploads before saving…');
  const t0 = Date.now(); while (waiting() && Date.now() - t0 < 180000) await new Promise((r) => setTimeout(r, 150));
}
async function withBusy(fn) {
  if (busy) return; busy = true; document.body.classList.add('proj-busy');
  try { await fn(); } catch (e) { toast(e.message, 'err'); } finally { busy = false; document.body.classList.remove('proj-busy'); render(); }
}
export function saveCurrent() {
  if (!state.project) return promptSaveAs();
  return withBusy(async () => {
    await uploadsDone();
    const live = running();
    const r = await api.projectSave({ id: state.project.id, name: state.name, board: exportBoard() });
    adopt(r, 'Saved.', { live });
  });
}
export function saveAs(name) {
  return withBusy(async () => {
    state.name = name; $('#board-name').textContent = name;
    await uploadsDone();
    const live = running();
    const r = await api.projectSave({ name, board: exportBoard() });
    adopt(r, `Saved to "${r.name}".`, { live });
  });
}
// The nodes with a run in flight right now.
const running = () => Object.keys(state.nodes).filter((id) => isRunning(id));
// Take the server's rewritten board (media now inside the project folder) and mark clean.
// A run in flight is written into the node it was started on. The board that comes back from a save is a copy made
// when the save began, with new nodes in place of every old one, so a node that was generating used to be swapped for
// a copy that looked idle while its job carried on unseen: the result never showed, and pressing Generate again paid
// for it twice. Now a node that is running (or was when the save began, `live`) is kept as it is, run and all, and
// anything else left with a job still open is picked up again.
function adopt(r, msg, { announce = true, live = [] } = {}) {
  const view = { ...state.view };
  const keep = [...new Set([...live, ...running()])].map((id) => state.nodes[id]).filter(Boolean);
  bus.emit('history:adopting'); // the same board coming back: undo carries on across a save
  const { notes, slateOrder } = state; // the board's notes and the Slate's order go on as they are: something may have been written or moved since the save began
  applyBoard({ ...r.board, view, name: r.name });
  const saved = { notes: state.notes, slateOrder: state.slateOrder }; Object.assign(state, { notes, slateOrder });
  for (const n of keep) if (state.nodes[n.id]) state.nodes[n.id] = n;
  state.project = { id: r.id, path: r.path, name: r.name, savedAt: r.savedAt };
  mountAll(); bus.emit('groups:render'); bus.emit('models');
  Object.assign(state, saved); state.project.savedHash = boardHash(); Object.assign(state, { notes, slateOrder }); state.dirty = false;
  save(true); bus.emit('project');
  if (msg) toast(msg, 'ok');
  refresh();
  resumeAll(); // a job that is still open on a node nobody is watching gets watched again
  if (announce) bus.emit('project:saved', r.id);
}

// ---------- hooks for storage clean-up (storage.js) ----------
// Run fn with saving held off, after any save already under way has finished. A clean-up rewrites project.json on
// disk, so a save must never cross it.
export async function exclusive(fn) {
  while (busy) await new Promise((r) => setTimeout(r, 60));
  busy = true;
  try { return await fn(); } finally { busy = false; }
}
// Write the open project to its folder without the toast. Call inside exclusive().
export async function saveQuietly() {
  if (!state.project) return;
  await uploadsDone();
  const live = running();
  adopt(await api.projectSave({ id: state.project.id, name: state.name, board: exportBoard() }), null, { announce: false, live });
}
// The open project's board was changed on disk by a clean-up: show that version.
export function adoptBoard(board) {
  if (!state.project) return;
  const p = state.project;
  adopt({ id: p.id, path: p.path, name: p.name, savedAt: p.savedAt, board }, null, { announce: false });
}
// The open project was archived: its folder is gone, so start from an empty board.
export function closeArchived() {
  removeNodes(Object.keys(state.nodes)); state.groups = {}; state.strokes = []; bus.emit('strokes'); state.notes = blankNotes(); bus.emit('notes'); state.slateOrder = []; state.selGroup = null; bus.emit('groups:render');
  state.project = null; state.dirty = false; state.name = 'Untitled board'; $('#board-name').textContent = state.name; $('#empty').hidden = false;
  bus.emit('history:reset');
  save(true); bus.emit('project');
}
export async function openProject(ref) {
  if (state.project && ref.id === state.project.id && !state.dirty) { toast('That project is already open.'); return; }
  if (!(await settleUnsaved())) return;
  return withBusy(async () => {
    const r = await api.projectOpen(ref);
    applyBoard({ ...r.board, name: r.name });
    state.project = { id: r.id, path: r.path, name: r.name, savedAt: r.savedAt };
    $('#board-name').textContent = r.name;
    mountAll(); applyView(); bus.emit('groups:render'); bus.emit('models');
    $('#empty').hidden = Object.keys(state.nodes).length > 0;
    state.project.savedHash = boardHash(); state.dirty = false;
    save(true); bus.emit('project');
    resumeAll(); // a run that was still going when the project was last open is picked up again
    requestAnimationFrame(() => setTimeout(() => fitToView(120), 60));
    toast(`Opened "${r.name}".`, 'ok');
  });
}
// Unsaved project changes: ask before anything replaces the board. Resolves true when it is fine to go on.
export async function settleUnsaved() {
  if (!state.project || !state.dirty) return true;
  const r = await askSave(state.project.name);
  if (r === 'cancel') return false;
  if (r === 'save') { await saveCurrent(); if (state.dirty) return false; } // the save failed; stay put
  return true;
}
// Closing the tab or window with unsaved project changes brings up the browser's own "leave?" question.
window.addEventListener('beforeunload', (e) => { if (state.project && state.dirty) { e.preventDefault(); e.returnValue = ''; } });

// ---------- wiring ----------
btn.addEventListener('click', () => togglePanel());
$('#projects-close').addEventListener('click', () => togglePanel(false));
bus.on('project', () => {
  const b = $('#board-name'); const dot = $('#proj-dot');
  if (dot) { dot.hidden = !(state.project && state.dirty); dot.title = 'Unsaved changes'; }
  if (b && state.project) b.textContent = state.project.name;
  if (!panel.hidden) render();
});
$('#projects-root-btn')?.addEventListener('click', async () => {
  const v = $('#projects-root').value.trim(); if (!v) return;
  try { listing = await api.projectsRoot(v); toast('Projects folder updated.', 'ok'); render(); } catch (e) { toast(e.message, 'err'); }
});
export function initProjects() {
  api.projects().then((l) => { listing = l; const inp = $('#projects-root'); if (inp) inp.value = l.root || ''; }).catch(() => {});
  if (state.project) { state.project.savedHash ||= boardHash(); bus.emit('project'); }
}
