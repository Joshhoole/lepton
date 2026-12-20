// The Settings window: opening it, closing it, and which of its sections is showing. What is inside each section
// belongs to the file that looks after it (ui.js, spend.js, storage.js, projects.js, skills.js, tips.js); a section
// that has something to load listens for `settings:tab`.
import { bus } from './state.js';
import { keepFocus } from './dialog.js';

const $ = (s) => document.querySelector(s);
const win = $('#settings'), panel = win.querySelector('.settings-panel'), body = $('#settings-body');
const tabs = [...win.querySelectorAll('[role="tab"]')];
let tab = 'connections', opener = null;

export const settingsShown = () => !win.hidden;
export const settingsTab = () => (win.hidden ? null : tab);

function show(name) {
  tab = name;
  for (const t of tabs) {
    const on = t.dataset.tab === name;
    t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1;
    $(`#settings-${t.dataset.tab}`).hidden = !on;
    if (on) { $('#settings-heading').textContent = t.textContent.trim(); t.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
  }
  $('#clear-confirm').hidden = true;
  body.scrollTop = 0;
  bus.emit('settings:tab', name);
}
export function openSettings(name) {
  if (win.hidden) { opener = document.activeElement; win.hidden = false; panel.focus({ preventScroll: true }); }
  show(tabs.some((t) => t.dataset.tab === name) ? name : tab);
}
export function closeSettings() {
  if (win.hidden || $('#storage-body').classList.contains('busy')) return; // a clean-up is under way: let it finish first
  win.hidden = true;
  if (opener && opener !== document.body && opener.isConnected) opener.focus({ preventScroll: true });
  opener = null;
}

for (const t of tabs) t.addEventListener('click', () => show(t.dataset.tab));
// The arrow keys move along the list of sections.
win.querySelector('[role="tablist"]').addEventListener('keydown', (e) => {
  const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]; if (!step) return;
  e.preventDefault(); e.stopPropagation();
  const next = tabs[(tabs.findIndex((t) => t.dataset.tab === tab) + step + tabs.length) % tabs.length];
  show(next.dataset.tab); next.focus();
});
keepFocus(panel);
win.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', closeSettings));
$('#btn-settings').addEventListener('click', () => openSettings());
// "Add an API key" wherever it appears on the board.
$('#status-pill').addEventListener('click', () => openSettings('connections'));
bus.on('open:settings', () => openSettings('connections'));
