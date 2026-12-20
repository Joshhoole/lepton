// How long runs take: written down when a picture, video or sound arrives, so the Generate button can show how far
// along the next run of that model probably is (public/js/progress.js). Only the time is kept: no prompt, no file.
// A run is timed from when Lepton sent it to when Lepton saw the result, so a run that was out while Lepton was
// closed is not counted: its time says nothing about the model.
const fs = require('fs');
const path = require('path');

const KEEP = 30; // runs remembered for each model, and for each of its settings; the oldest go first

// The settings that change how long a run takes: its length and its resolution. The page works this out the same way.
function shapeOf(params = {}) {
  const dur = Number(String(params.duration ?? params.seconds ?? params.length ?? '').replace(/[^\d.]/g, '')) || '';
  const res = String(params.resolution ?? params.quality ?? params.mode ?? '').toLowerCase();
  return `${dur}|${res}`;
}

module.exports = ({ ROOT, send }) => {
  const FILE = path.join(ROOT, '.cache', 'timings.json');
  const started = Date.now();
  let book = null, timer = null;
  const load = () => {
    if (!book) { try { book = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { book = null; } if (!book || typeof book.models !== 'object') book = { models: {} }; }
    return book;
  };
  const write = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { try { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(book)); fs.renameSync(`${FILE}.tmp`, FILE); } catch { /* ignore */ } }, 300);
  };
  const push = (list, secs) => { list.push(secs); if (list.length > KEEP) list.splice(0, list.length - KEEP); };

  // Called whenever a job changes. A finished generation is timed once.
  function note(j) {
    if (!j || j.timed || j.kind !== 'generate' || j.status !== 'completed' || !j.model || !j.created) return;
    j.timed = true;
    if (j.created < started) return; // sent before this start of Lepton: it may have been closed while the run was out
    const secs = Math.round((Date.now() - j.created) / 1000);
    if (secs < 1 || secs > 6 * 3600) return;
    const m = (load().models[j.model] ||= { all: [], shapes: {} });
    push(m.all, secs);
    push((m.shapes[j.shape || '|'] ||= []), secs);
    write();
  }

  return {
    note, shapeOf,
    routes: {
      'GET /api/timings': async (req, res) => send(res, 200, load()),
    },
  };
};
