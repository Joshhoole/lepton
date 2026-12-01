// Settings → Spending: what has been spent, from the record the server keeps of every finished run (pricing.js).
import { api } from './api.js';
import { money } from './cost.js';
import { toast } from './ui.js';

const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const settings = $('#settings'), box = $('#spend');
const KIND = { image: 'Image', video: 'Video', audio: 'Audio', llm: 'Text' };
const when = (at) => {
  const d = new Date(at), now = new Date();
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return time;
  return `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${time}`;
};
const runs = (n) => `${n.toLocaleString()} run${n === 1 ? '' : 's'}`;

function draw(s) {
  box.innerHTML = '';
  const t = s.totals;
  const totals = el('div', 'spend-totals');
  for (const [name, v] of [['Today', t.today], ['Last 7 days', t.week], ['This month', t.month], ['All time', t.all]]) {
    const cell = el('div', 'spend-total'); cell.append(el('span', '', name), el('b', '', money(v) || '$0')); totals.appendChild(cell);
  }
  box.appendChild(totals);
  if (!t.runs) { box.appendChild(el('p', 'hint', 'Nothing recorded yet. Each run that finishes is added here with what it cost.')); return; }

  if (s.byProvider.length) {
    box.appendChild(el('div', 'spend-label', 'This month by service'));
    const list = el('div', 'spend-list');
    for (const p of s.byProvider) {
      const row = el('div', 'spend-row');
      row.append(el('span', 'spend-name', p.name), el('span', 'spend-note', `${runs(p.runs)}${p.credits ? ` · ${Math.round(p.credits).toLocaleString()} credits` : ''}`), el('span', 'spend-usd', money(p.usd)));
      list.appendChild(row);
    }
    box.appendChild(list);
  }
  if (s.byModel.length) {
    box.appendChild(el('div', 'spend-label', 'This month by model'));
    const list = el('div', 'spend-list');
    for (const m of s.byModel) {
      const row = el('div', 'spend-row');
      row.append(el('span', 'spend-name', m.name), el('span', 'spend-note', `${m.provider} · ${runs(m.runs)}`), el('span', 'spend-usd', money(m.usd)));
      list.appendChild(row);
    }
    box.appendChild(list);
  }
  const disc = el('button', 'disclosure spend-disc'); disc.type = 'button';
  disc.innerHTML = '<span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg></span>';
  disc.appendChild(el('span', '', 'Recent runs'));
  const body = el('div', 'disclosure-body spend-list spend-recent');
  for (const e of s.recent) {
    const row = el('div', 'spend-row');
    const usd = el('span', 'spend-usd', `${e.exact ? '' : '~'}${money(e.usd)}`);
    usd.title = e.exact ? 'Worked out from what the provider reported for this run.' : 'The estimate made when this run was sent.';
    row.append(el('span', 'spend-name', e.name), el('span', 'spend-note', `${e.providerName}${KIND[e.type] ? ` · ${KIND[e.type]}` : ''} · ${when(e.at)}`), usd);
    body.appendChild(row);
  }
  disc.addEventListener('click', () => disc.classList.toggle('open'));
  box.append(disc, body);

  const foot = el('div', 'row-btns');
  const clear = el('button', 'btn', 'Clear history'); clear.type = 'button';
  clear.addEventListener('click', async () => {
    if (clear.dataset.sure !== '1') { clear.dataset.sure = '1'; clear.textContent = 'Clear all of it?'; clear.classList.add('danger'); setTimeout(() => { clear.dataset.sure = ''; clear.textContent = 'Clear history'; clear.classList.remove('danger'); }, 4000); return; }
    try { draw(await api.spendClear()); toast('Spending history cleared', 'ok'); } catch (e) { toast(e.message, 'err'); }
  });
  foot.appendChild(clear); box.appendChild(foot);
  const since = new Date(s.since).toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' });
  box.appendChild(el('p', 'hint', `Counted since ${since}, on this computer. Text models, and pictures from Google and OpenAI, are recorded at what the provider reported; everything else at the estimate shown on the node (marked ~). A run that failed is not counted. Your provider's own billing page is the final word.`));
}

async function load() {
  if (!box) return;
  try { draw(await api.spend()); }
  catch (e) { box.innerHTML = ''; box.appendChild(el('p', 'hint', e.message)); }
}
if (settings && box) new MutationObserver(() => { if (!settings.hidden) load(); }).observe(settings, { attributes: true, attributeFilter: ['hidden'] });
