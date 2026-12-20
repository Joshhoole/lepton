// Grab the frame a video is showing and keep it as a picture, for the viewer's "Grab frame" button (ui.js puts the
// picture on the board). The frame is taken at the video's own size, not the size it is shown at.
//
// A video from this app's own server is read as it plays. One still on a provider's server can't be read by the page
// (the browser forbids it), so a copy is fetched through this app's server, wound to the same moment and read there.
import { api } from './api.js';

const readable = (url) => (/^https?:\/\//.test(url) ? `/api/fetch?url=${encodeURIComponent(url)}` : url);

function still(video) {
  const c = document.createElement('canvas'); c.width = video.videoWidth; c.height = video.videoHeight;
  c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
  return new Promise((ok, no) => {
    try { c.toBlob(ok, 'image/jpeg', 0.95); } catch (e) { no(e); } // a video from elsewhere: SecurityError
  });
}
function wait(el, ok, no = 'error', ms = 60000) {
  return new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('The video took too long to load.')), ms);
    el.addEventListener(ok, () => { clearTimeout(t); res(); }, { once: true });
    el.addEventListener(no, () => { clearTimeout(t); rej(new Error('The video could not be read.')); }, { once: true });
  });
}
// The copy is fetched whole first: passed on through this app's server it can't be wound to a moment, only played.
async function stillAt(url, time) {
  const r = await fetch(readable(url)); if (!r.ok) throw new Error('The video could not be fetched.');
  const local = URL.createObjectURL(await r.blob());
  const v = document.createElement('video'); v.muted = true; v.preload = 'auto'; v.playsInline = true;
  try {
    const loaded = wait(v, 'loadeddata'); v.src = local; await loaded;
    const seeked = wait(v, 'seeked'); v.currentTime = time; await seeked;
    if (Math.abs(v.currentTime - time) > 0.1) throw new Error('That moment of the video could not be reached.');
    return await still(v);
  } finally { v.removeAttribute('src'); v.load(); URL.revokeObjectURL(local); }
}

// 0:03.12 for showing, 0m03.12s for a file name.
export const timeLabel = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;
const timeFile = (t) => `${Math.floor(t / 60)}m${(t % 60).toFixed(2).padStart(5, '0')}s`;

export async function grabFrame(video, { url, name = '' }) {
  if (!video || !video.videoWidth) throw new Error('The video has not loaded yet.');
  const time = video.currentTime, w = video.videoWidth, h = video.videoHeight;
  let blob;
  try { blob = await still(video); } catch { blob = await stillAt(url, time); }
  if (!blob) throw new Error('The frame could not be saved.');
  const base = String(name || '').replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[^\w.\- ]+/g, '_').trim().slice(0, 60) || 'video';
  const file = `${base} frame ${timeFile(time)}.jpg`;
  const up = await api.upload(new File([blob], file, { type: 'image/jpeg' }));
  return { url: up.url, name: file, w, h, time };
}
