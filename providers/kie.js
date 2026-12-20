// Kie.ai: one key for many models (Nano Banana, Seedream, GPT Image, Flux, Seedance, Kling, Grok Imagine, Wan, Hailuo,
// Topaz upscalers, ElevenLabs speech…). Every model goes through the same createTask / recordInfo pair; only the input
// fields differ, so the models below carry their own field map. Ids not in the table still work with a generic set of fields.
const fs = require('fs');
const path = require('path');
const { ROOT, fetchJson, localFile, ApiError, mimeOf, P, promptLimit } = require('./common.js');

// KIE_API and KIE_UPLOAD point these at a stand-in server when testing without spending credits.
const BASE = (process.env.KIE_API || 'https://api.kie.ai/api/v1').replace(/\/$/, '');
const UPLOAD = process.env.KIE_UPLOAD || 'https://kieai.redpandaai.co/api/file-stream-upload';
const PREFIX = 'kie:';
const URL_CACHE = path.join(ROOT, 'uploads', '.kie-urls.json');
const UPLOAD_TTL = 20 * 3600 * 1000; // Kie keeps uploads for 24 h

const AR_IMG = ['auto', '1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '5:4', '4:5', '21:9'];
const AR_VID = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'];

// ---- speech: ElevenLabs through Kie ----
// The voices Kie offers for ElevenLabs (docs.kie.ai/market/elevenlabs, read 2026-11-11): "id|Name - character".
// Each has a sample at static.aiquickdraw.com/elevenlabs/voice/<id>.mp3, which the Voice control plays.
const VOICES = [
  "EkK5I93UQWFDigLMpZcX|James - Husky, Engaging and Bold",
  "Z3R5wn05IrDiVCyEkUrK|Arabella - Mysterious and Emotive",
  "NNl6r8mD7vthiJatiJt1|Bradford - Expressive and Articulate",
  "YOq2y2Up4RgXP2HyXjE5|Xavier - Dominating, Metallic Announcer",
  "B8gJV1IhpuegLxdpXFOE|Kuon - Cheerful, Clear and Steady",
  "2zRM7PkgwBPiau2jvVXc|Monika Sogam - Deep and Natural",
  "1SM7GgM6IMuvQlz2BwM3|Mark - Casual, Relaxed and Light",
  "5l5f8iK3YPeGga21rQIX|Adeline - Feminine and Conversational",
  "scOwDtmlUjD3prqpp97I|Sam - Support Agent",
  "NOpBlnGInO9m6vDvFkFC|Spuds Oxley - Wise and Approachable",
  "BZgkqPqms7Kj9ulSkVzn|Eve - Authentic, Energetic and Happy",
  "wo6udizrrtpIxWGp2qJk|Northern Terry",
  "gU0LNdkMOQCOrPrwtbee|British Football Announcer",
  "DGzg6RaUqxGRTHSBjfgF|Brock - Commanding and Loud Sergeant",
  "x70vRnQBMBu4FAYhjJbO|Nathan - Virtual Radio Host",
  "Sm1seazb4gs7RSlUVw7c|Anika - Animated, Friendly and Engaging",
  "P1bg08DkjqiVEzOn76yG|Viraj - Rich and Soft",
  "qDuRKMlYmrm8trt5QyBn|Taksh - Calm, Serious and Smooth",
  "qXpMhyvQqiRxWQs4qSSB|Horatius - Energetic Character Voice",
  "TX3LPaxmHKxFdv7VOQHJ|Liam - Energetic, Social Media Creator",
  "N2lVS1w4EtoT3dr4eOWO|Callum - Husky Trickster",
  "FGY2WhTYpPnrIDTdsKH5|Laura - Enthusiast, Quirky Attitude",
  "kPzsL2i3teMYv0FxEYQ6|Brittney - Social Media Voice - Fun, Youthful & Informative",
  "UgBBYS2sOqTuMpoF3BR0|Mark - Natural Conversations",
  "hpp4J3VqNfWAUOO0d1Us|Bella - Professional, Bright, Warm",
  "nPczCjzI2devNBz1zQrb|Brian - Deep, Resonant and Comforting",
  "uYXf8XasLslADfZ2MB4u|Hope - Bubbly, Gossipy and Girly",
  "gs0tAILXbY5DNrJrsM6F|Jeff - Classy, Resonating and Strong",
  "DTKMou8ccj1ZaWGBiotd|Jamahal - Young, Vibrant, and Natural",
  "vBKc2FfBKJfcZNyEt1n6|Finn - Youthful, Eager and Energetic",
  "DYkrAHD8iwork3YSUBbs|Tom - Conversations & Books",
  "56AoDkrOh6qfVPDXZ7Pt|Cassidy - Crisp, Direct and Clear",
  "eR40ATw9ArzDf9h3v7t7|Addison 2.0 - Australian Audiobook & Podcast",
  "g6xIsTj2HwM6VR4iXFCw|Jessica Anne Bogart - Chatty and Friendly",
  "lcMyyd2HUfFzxdCaC4Ta|Lucy - Fresh & Casual",
  "6aDn1KB0hjpdcocrUkmq|Tiffany - Natural and Welcoming",
  "Sq93GQT4X1lKDXsQcixO|Felix - Warm, Positive & Contemporary RP",
  "flHkNRp1BlvT73UL6gyz|Jessica Anne Bogart - Eloquent Villain",
  "9yzdeviXkFddZ4Oz8Mok|Lutz - Chuckling, Giggly and Cheerful",
  "pPdl9cQBQq4p6mRkZy2Z|Emma - Adorable and Upbeat",
  "zYcjlYFOd3taleS0gkk3|Edward - Loud, Confident and Cocky",
  "nzeAacJi50IvxcyDnMXa|Marshal - Friendly, Funny Professor",
  "ruirxsoakN0GWmGNIo04|John Morgan - Gritty, Rugged Cowboy",
  "TC0Zp7WVFzhA8zpTlRqV|Aria - Sultry Villain",
  "ljo9gAlSqKOvF6D8sOsX|Viking Bjorn - Epic Medieval Raider",
  "PPzYpIqttlTYA83688JI|Pirate Marshal",
  "8JVbfL6oEdmuxKn5DK2C|Johnny Kid - Serious and Calm Narrator",
  "iCrDUkL56s3C8sCRl7wb|Hope - Poetic, Romantic and Captivating",
  "wJqPPQ618aTW29mptyoc|Ana Rita - Smooth, Expressive and Bright",
  "EiNlNiXeDU1pqqOPrYMO|John Doe - Deep",
  "4YYIPFl9wE5c4L2eu2Gb|Burt Reynolds™ - Deep, Smooth and Clear",
  "6F5Zhi321D3Oq7v1oNT4|Hank - Deep and Engaging Narrator",
  "YXpFCvM1S3JbWEJhoskW|Wyatt - Wise Rustic Cowboy",
  "LG95yZDEHg6fCZdQjLqj|Phil - Explosive, Passionate Announcer",
  "CeNX9CMwmxDxUF5Q2Inm|Johnny Dynamite - Vintage Radio DJ",
  "aD6riP1btT197c6dACmy|Rachel M - Pro British Radio Presenter",
  "mtrellq69YZsNwzUSyXh|Rex Thunder - Deep N Tough",
  "dHd5gvgSOzSfduK4CvEg|Ed - Late Night Announcer",
  "eVItLK1UvXctxuaRV2Oq|Jean - Alluring and Playful Femme Fatale",
  "esy0r39YPLQjOczyOib8|Britney - Calm and Calculative Villain",
  "Tsns2HvNFKfGiNjllgqo|Sven - Emotional and Nice",
  "1U02n4nD6AdIZ9CjF053|Viraj - Smooth and Gentle",
  "AeRdCCKzvd23BpJoofzx|Nathaniel - Engaging, British and Calm",
  "LruHrtVF6PSyGItzMNHS|Benjamin - Deep, Warm, Calming",
  "1wGbFxmAM3Fgw63G1zZJ|Allison - Calm, Soothing and Meditative",
  "hqfrgApggtO1785R4Fsn|Theodore HQ - Serene and Grounded",
  "MJ0RnG71ty4LH3dvNfSd|Leon - Soothing and Grounded",
].map((v) => { const [id, label] = v.split('|'); const [name, ...rest] = label.split(' - '); return { id, name: name.trim(), about: rest.join(' - ').trim() }; });
const VOICE_PREVIEW = 'https://static.aiquickdraw.com/elevenlabs/voice/{value}.mp3';
const voiceParam = () => P('voice', 'string', VOICES[0].id, VOICES.map((v) => v.id), {
  labels: Object.fromEntries(VOICES.map((v) => [v.id, v.about ? `${v.name} · ${v.about}` : v.name])), preview: VOICE_PREVIEW,
});
// Gemini's speech voices on Kie (docs.kie.ai/market/google/gemini-3-8-flash-tts, read 2026-11-13), by what each suits.
const GEMINI_VOICES = [
  ['Tutor', 'Bodi Lumi Sadaltager Sola Sulafat Varo Zephyr'],
  ['Commercial voiceover', 'Koda Kore Nika Tavi Zeno'],
  ['Instructional', 'Algenib Despina Erinome Kira Ludo Mako Rasalgethi Rina'],
  ['Podcast', 'Alnilam Brio Jori Laomedeia Rami Veda'],
  ['Storyteller', 'Achird Enzo Riko Sami Zali Zubenelgenubi'],
  ['Digital assistant', 'Algieba Aoede Autonoe Callirrhoe Enceladus Gero Iapetus Neno Olin Tari Umbriel'],
  ['Call centre', 'Achernar Charon Daro Fola Hali Milo Puck'],
  ['Concierge', 'Arlo Cleo Fenrir Finn Leda Lora Orus'],
  ['Tech support', 'Enya Jett Knox Nyla Sadachbia Vindemiatrix'],
  ['Professional', 'Cruz Elio Gacrux Pulcherrima Schedar Tova Zuri'],
].flatMap(([about, names]) => names.split(' ').map((name) => ({ id: name, name, about })));
const geminiVoiceParam = () => P('voice', 'string', 'Fola', GEMINI_VOICES.map((v) => v.id).sort(), { labels: Object.fromEntries(GEMINI_VOICES.map((v) => [v.id, `${v.name} · ${v.about}`])) });
const unit = (name, def, min = 0, max = 1) => P(name, 'number', def, null, { min, max, step: 0.01 });
const LANG_NAMES = {
  af: 'Afrikaans', ar: 'Arabic', hy: 'Armenian', as: 'Assamese', az: 'Azerbaijani', be: 'Belarusian', bn: 'Bengali', bs: 'Bosnian', bg: 'Bulgarian', ca: 'Catalan',
  ceb: 'Cebuano', ny: 'Chichewa', hr: 'Croatian', cs: 'Czech', da: 'Danish', nl: 'Dutch', en: 'English', et: 'Estonian', fil: 'Filipino', fi: 'Finnish', fr: 'French',
  gl: 'Galician', ka: 'Georgian', de: 'German', el: 'Greek', gu: 'Gujarati', ha: 'Hausa', he: 'Hebrew', hi: 'Hindi', hu: 'Hungarian', is: 'Icelandic', id: 'Indonesian',
  ga: 'Irish', it: 'Italian', ja: 'Japanese', jv: 'Javanese', kn: 'Kannada', kk: 'Kazakh', ky: 'Kyrgyz', ko: 'Korean', lv: 'Latvian', ln: 'Lingala', lt: 'Lithuanian',
  lb: 'Luxembourgish', mk: 'Macedonian', ms: 'Malay', ml: 'Malayalam', zh: 'Chinese', mr: 'Marathi', ne: 'Nepali', no: 'Norwegian', ps: 'Pashto', fa: 'Persian',
  pl: 'Polish', pt: 'Portuguese', pa: 'Punjabi', ro: 'Romanian', ru: 'Russian', sr: 'Serbian', sd: 'Sindhi', sk: 'Slovak', sl: 'Slovenian', so: 'Somali', es: 'Spanish',
  sw: 'Swahili', sv: 'Swedish', ta: 'Tamil', te: 'Telugu', th: 'Thai', tr: 'Turkish', uk: 'Ukrainian', ur: 'Urdu', vi: 'Vietnamese', cy: 'Welsh',
};
// The languages Turbo v2.5 can be held to (ElevenLabs' list for that model); v3 takes every code above.
const TURBO_LANGS = ['en', 'ja', 'zh', 'de', 'hi', 'fr', 'ko', 'pt', 'it', 'es', 'id', 'nl', 'tr', 'fil', 'pl', 'sv', 'bg', 'ro', 'ar', 'cs', 'el', 'fi', 'hr', 'ms', 'sk', 'da', 'ta', 'uk', 'ru', 'hu', 'no', 'vi'];
const langParam = (codes) => { const sorted = [...codes].sort((a, b) => LANG_NAMES[a].localeCompare(LANG_NAMES[b])); return P('language_code', 'string', '', ['', ...sorted], { labels: { '': 'Auto', ...Object.fromEntries(sorted.map((c) => [c, LANG_NAMES[c]])) } }); };
const SPEECH_MAX = 5000; // characters per request, every ElevenLabs model on Kie
// A script for several voices. "James: Good evening." starts James speaking; a line with no name carries on in the
// voice before it, and the first lines use the voice chosen on the node. A name is a voice's name, first name or id.
function dialogueOf(text, fallback, voices = VOICES) {
  const byName = new Map();
  for (const v of voices) for (const k of [v.id, v.name, v.name.split(' ')[0]]) { const key = k.toLowerCase(); if (!byName.has(key)) byName.set(key, v.id); }
  const out = []; let voice = fallback || voices[0].id;
  for (const raw of String(text || '').split(/\n+/)) {
    let line = raw.trim(); if (!line) continue;
    const m = /^([A-Za-z0-9][^:\n]{0,40}?)\s*:\s*(.*)$/.exec(line);
    const id = m && byName.get(m[1].trim().toLowerCase());
    if (id) { voice = id; line = m[2].trim(); if (!line) continue; out.push({ text: line, voice }); continue; }
    const last = out[out.length - 1];
    if (last && last.voice === voice) last.text += `\n${line}`; else out.push({ text: line, voice });
  }
  return out;
}

// HappyWan and HappyWan Prime take the same request. What Kie turns away is caught here first, so nothing is spent on it:
// a start or end frame cannot go with references; "edit" and "extend" need a clip, and keep the clip's own shape; an
// edit is as long as the clip it edits. References are named Image1, Video1, Audio1 in the prompt, in the order connected.
function happywanCheck(params, medias) {
  const has = (...roles) => medias.some((m) => roles.includes(m.role));
  const how = params.reference_task_type;
  if (has('start_image', 'end_image') && has('image', 'video', 'audio')) throw new ApiError('HappyWan takes a start or end frame, or references, but not both in one run. Disconnect the frames or the references.');
  if ((how === 'edit' || how === 'extend') && !has('video')) throw new ApiError(`Connect the video to ${how} first, or set Connected video back to Auto.`);
}
function happywan(input) {
  const refs = ['reference_image_urls', 'reference_video_urls', 'reference_audio_urls'].some((k) => Array.isArray(input[k]) && input[k].length);
  const how = input.reference_task_type;
  if (how === 'edit' || how === 'extend') input.aspect_ratio = 'adaptive';
  if (how === 'edit') input.duration = -1;
  if (!refs) delete input.reference_task_type;
  // "image 2" is how a mention arrives; only numbers that point at something connected are rewritten, so "a video 12
  // metres wide" stays as written.
  const have = (kind) => (input[`reference_${kind}_urls`] || []).length;
  if (input.prompt) input.prompt = String(input.prompt).replace(/\b(image|video|audio) (\d+)\b/g, (m, kind, n) => (Number(n) >= 1 && Number(n) <= have(kind) ? `${kind[0].toUpperCase()}${kind.slice(1)}${Number(n)}` : m));
}
function happywanSpec() {
  return {
    type: 'video', check: happywanCheck, shape: happywan, billsInputVideo: true, promptMax: 20000,
    in: { start: ['first_frame_url', 1], end: ['last_frame_url', 1], image: ['reference_image_urls', 50], video: ['reference_video_urls', 10], audio: ['reference_audio_urls', 10] },
    extra: () => [
      P('aspect_ratio', 'string', 'adaptive', ['adaptive', '21:9', '16:9', '4:3', '1:1', '3:4', '9:16'], { labels: { adaptive: 'Adaptive' } }),
      P('resolution', 'string', '720P', ['480P', '720P', '1080P']),
      P('duration', 'integer', 5, null, { min: 2, max: 45 }),
      P('audio', 'boolean', true),
      P('reference_task_type', 'string', 'auto', ['auto', 'reference', 'edit', 'extend'], { labels: { auto: 'Auto', reference: 'Use as a reference', edit: 'Edit it', extend: 'Extend it' } }),
    ],
  };
}

// in: our port roles → the model's field; multi fields take arrays. extra: parameters beyond the prompt.
// fixed: fields the API insists on receiving even though the node has no control for them. asString: numbers the API wants quoted.
// check: a model's own rules, looked at before any file is uploaded. shape: its last word on the request, run once
// everything is filled in and before anything is sent.
const M = {
  // ---- images ----
  'nano-banana-pro': { name: 'Nano Banana Pro', type: 'image', in: { image: ['image_input', 8] }, extra: () => [P('aspect_ratio', 'string', 'auto', AR_IMG), P('resolution', 'string', '1K', ['1K', '2K', '4K']), P('output_format', 'string', 'png', ['png', 'jpg'])] },
  'nano-banana-2': { name: 'Nano Banana 2', type: 'image', in: { image: ['image_input', 8] }, extra: () => [P('aspect_ratio', 'string', 'auto', AR_IMG), P('resolution', 'string', '1K', ['1K', '2K', '4K']), P('output_format', 'string', 'png', ['png', 'jpg'])] },
  'nano-banana-2-1': { name: 'Nano Banana 2.1', type: 'image', in: { image: ['image_input', 8] }, extra: () => [P('aspect_ratio', 'string', 'auto', AR_IMG), P('resolution', 'string', '1K', ['1K', '2K', '4K']), P('output_format', 'string', 'png', ['png', 'jpg'])] },
  'seedream/4.5-text-to-image': { name: 'Seedream 4.5 · Text to image', type: 'image', in: {}, extra: () => [P('aspect_ratio', 'string', '1:1', AR_IMG.slice(1)), P('quality', 'string', 'basic', ['basic', 'high'])] },
  'seedream/4.5-edit': { name: 'Seedream 4.5 · Edit', type: 'image', in: { image: ['image_urls', 10] }, extra: () => [P('aspect_ratio', 'string', '1:1', AR_IMG.slice(1)), P('quality', 'string', 'basic', ['basic', 'high'])] },
  'seedream/5-pro-text-to-image': { name: 'Seedream 5 Pro · Text to image', type: 'image', in: {}, extra: () => [P('aspect_ratio', 'string', '1:1', AR_IMG.slice(1)), P('quality', 'string', 'basic', ['basic', 'high']), P('output_format', 'string', 'png', ['png', 'jpg'])] },
  'seedream/5-pro-image-to-image': { name: 'Seedream 5 Pro · Image to image', type: 'image', in: { image: ['image_urls', 10] }, extra: () => [P('aspect_ratio', 'string', '1:1', AR_IMG.slice(1)), P('quality', 'string', 'basic', ['basic', 'high']), P('output_format', 'string', 'png', ['png', 'jpg'])] },
  'gpt-image-2-text-to-image': { name: 'GPT Image 2 · Text to image', type: 'image', in: {}, extra: () => [P('aspect_ratio', 'string', 'auto', ['auto', '1:1', '16:9', '9:16', '3:2', '2:3'])] },
  'gpt-image-2-image-to-image': { name: 'GPT Image 2 · Image to image', type: 'image', in: { image: ['input_urls', 8] }, extra: () => [P('aspect_ratio', 'string', 'auto', ['auto', '1:1', '16:9', '9:16', '3:2', '2:3'])] },
  'flux-2/pro-text-to-image': { name: 'Flux 2 Pro · Text to image', type: 'image', in: {}, extra: () => [P('aspect_ratio', 'string', '1:1', AR_IMG.slice(1)), P('resolution', 'string', '1K', ['1K', '2K'])] },
  'flux-2/pro-image-to-image': { name: 'Flux 2 Pro · Image to image', type: 'image', in: { image: ['input_urls', 8] }, extra: () => [P('aspect_ratio', 'string', '1:1', AR_IMG.slice(1)), P('resolution', 'string', '1K', ['1K', '2K'])] },
  'topaz/image-upscale': { name: 'Topaz · Image upscale', type: 'image', noPrompt: true, in: { image: ['image_url', 1] }, extra: () => [P('upscale_factor', 'string', '2', ['2', '4'])] },
  // ---- video ----
  // Lengths and sizes as Kie documents them (docs.kie.ai/market/bytedance, read 2026-11-12): Seedance 2.0 and 2.0 Fast make
  // 4 to 15 seconds, Seedance 2.5 makes 4 to 30. Fast stops at 720p.
  'bytedance/seedance-2': { name: 'Seedance 2.0', type: 'video', in: { image: ['reference_image_urls', 9], video: ['reference_video_urls', 3], audio: ['reference_audio_urls', 3] }, fixed: { return_last_frame: false, web_search: false }, extra: () => [P('aspect_ratio', 'string', '16:9', [...AR_VID, 'adaptive']), P('resolution', 'string', '720p', ['480p', '720p', '1080p']), P('duration', 'integer', 5, null, { min: 4, max: 15 }), P('generate_audio', 'boolean', false)] },
  'bytedance/seedance-2-5': { name: 'Seedance 2.5', type: 'video', in: { image: ['reference_image_urls', 9], video: ['reference_video_urls', 3], audio: ['reference_audio_urls', 3] }, fixed: { return_last_frame: false, web_search: false }, extra: () => [P('aspect_ratio', 'string', '16:9', [...AR_VID, 'adaptive']), P('resolution', 'string', '720p', ['480p', '720p', '1080p']), P('duration', 'integer', 5, null, { min: 4, max: 30 }), P('generate_audio', 'boolean', false)] },
  'bytedance/seedance-2-fast': { name: 'Seedance 2.0 Fast', type: 'video', in: { image: ['reference_image_urls', 9], video: ['reference_video_urls', 3], audio: ['reference_audio_urls', 3] }, fixed: { return_last_frame: false, web_search: false }, extra: () => [P('aspect_ratio', 'string', '16:9', [...AR_VID, 'adaptive']), P('resolution', 'string', '720p', ['480p', '720p']), P('duration', 'integer', 5, null, { min: 4, max: 15 }), P('generate_audio', 'boolean', false)] },
  'kling-3.0/video': { name: 'Kling 3.0', type: 'video', in: { frames: ['image_urls', 2] }, fixed: { multi_shots: false }, asString: ['duration'], extra: () => [P('aspect_ratio', 'string', '16:9', ['16:9', '9:16', '1:1']), P('mode', 'string', 'std', ['std', 'pro', '4K']), P('duration', 'integer', 5, null, { min: 3, max: 15 }), P('sound', 'boolean', false)] },
  // Kling as Kie documents it (docs.kie.ai/market/kling, read 2026-11-17). Omni spells its largest size "4k", lower case.
  // Omni image to video takes no shape of its own outside multi-shot: aspect_ratio has to be "auto" and the clip follows
  // the first frame, so it is sent fixed and the node has no Aspect control. It also needs a first frame.
  'kling-3.0-omni/text-to-video': { name: 'Kling 3.0 Omni · Text to video', type: 'video', in: {}, fixed: { customize_multi_shots: false }, extra: () => [P('aspect_ratio', 'string', '16:9', ['16:9', '9:16', '1:1']), P('resolution', 'string', '720p', ['720p', '1080p', '4k'], { labels: { '4k': '4K' } }), P('duration', 'integer', 5, null, { min: 3, max: 15 }), P('audio', 'boolean', false)] },
  'kling-3.0-omni/image-to-video': { name: 'Kling 3.0 Omni · Image to video', type: 'video', in: { start: ['image_urls', 1, true] }, requires: ['start'], fixed: { customize_multi_shots: false, aspect_ratio: 'auto' }, extra: () => [P('resolution', 'string', '720p', ['720p', '1080p', '4k'], { labels: { '4k': '4K' } }), P('duration', 'integer', 5, null, { min: 3, max: 15 }), P('audio', 'boolean', false)] },
  // Grok Imagine as Kie documents it (docs.kie.ai/market/grok-imagine, read 2026-12-08): 6 to 30 seconds, up to 1080p. Image to video takes its length quoted.
  'grok-imagine/text-to-video': { name: 'Grok Imagine · Text to video', type: 'video', in: {}, extra: () => [P('aspect_ratio', 'string', '16:9', ['16:9', '9:16', '1:1', '3:2', '2:3']), P('resolution', 'string', '480p', ['480p', '720p', '1080p']), P('duration', 'integer', 6, null, { min: 6, max: 30 }), P('mode', 'string', 'normal', ['normal', 'fun', 'spicy'])] },
  'grok-imagine/image-to-video': { name: 'Grok Imagine · Image to video', type: 'video', in: { start: ['image_urls', 1, true] }, asString: ['duration'], extra: () => [P('aspect_ratio', 'string', '16:9', ['16:9', '9:16', '1:1', '3:2', '2:3']), P('resolution', 'string', '480p', ['480p', '720p', '1080p']), P('duration', 'integer', 6, null, { min: 6, max: 30 }), P('mode', 'string', 'normal', ['normal', 'fun', 'spicy'])] },
  'wan/2-7-text-to-video': { name: 'Wan 2.7 · Text to video', type: 'video', in: {}, extra: () => [P('ratio', 'string', '16:9', ['16:9', '9:16', '1:1']), P('resolution', 'string', '720p', ['720p', '1080p']), P('duration', 'integer', 5, null, { min: 2, max: 15 }), P('negative_prompt', 'string', null), P('seed', 'integer', null)] },
  'wan/2-7-image-to-video': { name: 'Wan 2.7 · Image to video', type: 'video', in: { start: ['first_frame_url', 1], end: ['last_frame_url', 1] }, extra: () => [P('resolution', 'string', '720p', ['720p', '1080p']), P('duration', 'integer', 5, null, { min: 2, max: 15 }), P('negative_prompt', 'string', null), P('seed', 'integer', null)] },
  'hailuo/2-3-image-to-video-pro': { name: 'Hailuo 2.3 Pro · Image to video', type: 'video', in: { start: ['image_url', 1] }, extra: () => [P('duration', 'string', '6', ['6', '10']), P('resolution', 'string', '768P', ['768P', '1080P'])] },
  'hailuo/2-3-image-to-video-standard': { name: 'Hailuo 2.3 Standard · Image to video', type: 'video', in: { start: ['image_url', 1] }, extra: () => [P('duration', 'string', '6', ['6', '10']), P('resolution', 'string', '768P', ['768P', '1080P'])] },
  'topaz/video-upscale': { name: 'Topaz · Video upscale', type: 'video', noPrompt: true, in: { video: ['video_url', 1] }, extra: () => [P('upscale_factor', 'string', '2', ['2', '4'])] },
  // HappyWan as Kie documents it (docs.kie.ai/market/happywan, read 2026-12-08). One model does text to video, start and
  // end frames, references (pictures, clips and sound), editing a clip and extending one. See happywan() for its rules.
  'happywan/video': { name: 'HappyWan', ...happywanSpec() },
  'happywan/video-prime': { name: 'HappyWan Prime', ...happywanSpec() },
  // ---- audio ----
  // promptField: where the node's text goes. promptMax: the model's own cap. note: shown on the node under the model.
  'elevenlabs/text-to-speech-multilingual-v2': { name: 'ElevenLabs · Multilingual v2', type: 'audio', promptField: 'text', promptMax: SPEECH_MAX, in: {},
    note: 'Speaks the text in the chosen voice. The most natural of the two speech models; it works out the language from the text.',
    extra: () => [voiceParam(), unit('stability', 0.5), unit('similarity_boost', 0.75), unit('style', 0), unit('speed', 1, 0.7, 1.2)] },
  'elevenlabs/text-to-speech-turbo-2-5': { name: 'ElevenLabs · Turbo v2.5', type: 'audio', promptField: 'text', promptMax: SPEECH_MAX, in: {},
    note: 'Speaks the text in the chosen voice. Faster and cheaper than Multilingual v2, and it can be held to one language.',
    extra: () => [voiceParam(), unit('stability', 0.5), unit('similarity_boost', 0.75), unit('style', 0), unit('speed', 1, 0.7, 1.2), langParam(TURBO_LANGS)] },
  'elevenlabs/text-to-dialogue-v3': { name: 'ElevenLabs · Dialogue v3', type: 'audio', dialogue: true, promptMax: SPEECH_MAX, in: {},
    note: 'A conversation in one take. Start a line with a voice name and a colon to change speaker, like "James: Good evening." Other lines keep the last voice, starting with the one chosen here. [whispers] and [laughs] are acted.',
    extra: () => [voiceParam(), P('stability', 'number', 0.5, [0, 0.5, 1], { labels: { 0: 'Creative', 0.5: 'Natural', 1: 'Robust' } }), langParam(Object.keys(LANG_NAMES))] },
  // Gemini speech: one voice, or two in conversation. The request is a list of speakers and a list of turns.
  'google/gemini-3-8-flash-tts': { name: 'Gemini 3.8 Flash · Speech', type: 'audio', turns: true, promptMax: SPEECH_MAX, in: {},
    note: 'Speaks the text in the chosen voice. For two voices, start a line with a voice name and a colon, like "Zephyr: Good evening." Sounds in angle brackets are acted: <laugh>, <sigh>, <whispers>, <short pause>.',
    extra: () => [geminiVoiceParam(), P('temperature', 'number', 1, null, { min: 0, max: 2, step: 0.05 })] },
  'google/gemini-3-8-flash-lite-tts': { name: 'Gemini 3.8 Flash Lite · Speech', type: 'audio', turns: true, promptMax: SPEECH_MAX, in: {},
    note: 'The quicker, cheaper Gemini voice. For two voices, start a line with a voice name and a colon, like "Zephyr: Good evening." Sounds in angle brackets are acted: <laugh>, <sigh>, <whispers>, <short pause>.',
    extra: () => [geminiVoiceParam(), P('temperature', 'number', 1, null, { min: 0, max: 2, step: 0.05 })] },
  'elevenlabs/audio-isolation': { name: 'ElevenLabs · Voice isolation', type: 'audio', noPrompt: true, in: { audio: ['audio_url', 1] }, requires: ['audio'],
    note: 'Takes a recording and gives back the voice on its own, with music and background noise removed. Connect an audio file of up to 10 MB.',
    extra: () => [] },
};
// Anything else the user lists: prompt, references, and the common fields; the API says what it does not accept.
const generic = (id) => ({
  name: id.replace(/[-_/]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()), type: /video|v2v|i2v|t2v|animate|motion/i.test(id) ? 'video' : 'image',
  in: { image: ['image_urls', 8] }, extra: () => (/video|v2v|i2v|t2v/i.test(id) ? [P('aspect_ratio', 'string', '16:9', AR_VID), P('resolution', 'string', '720p', ['480p', '720p', '1080p']), P('duration', 'integer', 5, null, { min: 2, max: 15 })] : [P('aspect_ratio', 'string', '1:1', AR_IMG.slice(1))]),
});


// ---------- the whole Kie.ai catalogue, read from its documentation ----------
// Kie publishes one page per model with an example request. Those pages are read once a day and turned into models,
// so everything Kie offers appears in the dropdowns, not just the curated table above. Text and music models are left
// out, and speech is not read from the pages: the ElevenLabs models are in the table above, with their voices.
const DOCS = 'https://docs.kie.ai';
const CATALOG_CACHE = path.join(ROOT, '.cache', 'kie-catalog.json');
const CATALOG_TTL = 24 * 3600 * 1000;
const CATALOG_V = 5; // 2: each model keeps the description of its request. 3: and how long its prompt may be. 4: and limits its page gives only in words. An older catalogue is read again at once.
const SKIP_CATEGORY = /^(quickstart|common|chat|claude|gemini|grok|codex|kimi|deepseek[-\w]*|elevenlabs|gemini-omni-audio|gemini-omni-character)$/;
const SKIP_PATH = /-tts$|text-to-speech|text-to-dialogue|audio-isolation|-openai$|human-identification|subject-detection|segment-map|layer-decomposition|video-to-video-lip-sync/;
const VIDEO_HINT = /video|animate|motion|extend|transition|omnihuman|infinitalk|lip-sync|avatar|r2v|i2v|t2v|v2v|seedance|kling|hailuo|happyhorse|pixverse|vidu|minimax-h3|wan\/|ltx/i;
const ENUMS = {
  aspect_ratio: AR_IMG, ratio: AR_VID, resolution: ['480p', '720p', '1080p', '2K', '4K'], quality: ['basic', 'high'],
  mode: ['std', 'pro', 'normal', 'fun', 'spicy'], output_format: ['png', 'jpg', 'jpeg', 'webp'], upscale_factor: ['2', '4'],
};
const FIXED_FALSE = new Set(['multi_shots', 'customize_multi_shots', 'return_last_frame', 'web_search', 'nsfw_checker']);
const ROLE_OF = {
  image_urls: ['image', true], image_input: ['image', true], input_urls: ['image', true], reference_image_urls: ['image', true], images: ['image', true],
  keyframe_urls: ['image', true], image_url: ['image', false], input_image_url: ['image', false], first_frame_url: ['start', false], start_image_url: ['start', false],
  last_frame_url: ['end', false], end_image_url: ['end', false], tail_image_url: ['end', false],
  video_url: ['video', false], input_video_url: ['video', false], video_urls: ['video', true], reference_video_urls: ['video', true],
  audio_url: ['audio', false], audio_urls: ['audio', true], reference_audio_urls: ['audio', true], element_input_audio_urls: ['audio', true],
  // Spellings a few models use on their own (Recraft: "image"; PixVerse transition: "first_frame_image_url"; Wan 2.7 and HappyHorse: "reference_image").
  image: ['image', false], reference_image: ['image', true], reference_video: ['video', true], first_frame_image_url: ['start', false], last_frame_image_url: ['end', false],
  // The other plain spellings, so that a new family (Meta's Muse, not on Kie when this was written) arrives with its inputs whatever Kie calls them.
  reference_images: ['image', true], reference_videos: ['video', true], reference_audio: ['audio', true], reference_audios: ['audio', true],
  start_frame_url: ['start', false], end_frame_url: ['end', false], source_video_url: ['video', false],
};
// A few of Kie's pages print their example spaced out (" image_url ": " 16 : 9 "). Names and short values are closed up again,
// or the field is not recognised and the model shows without its inputs.
function tidyExample(input) {
  const out = {};
  const close = (x) => (typeof x !== 'string' ? x : /^\s*https?:/.test(x) || x.trim().length <= 24 ? x.replace(/\s+/g, '') : x.trim());
  for (const [k0, v0] of Object.entries(input || {})) {
    const k = k0.trim();
    out[k] = k === k0 ? v0 : Array.isArray(v0) ? v0.map(close) : close(v0);
  }
  return out;
}
// "Seedream4.5 - Text to Image" → "Seedream 4.5 · Text to image"; "Flux-2 - Pro Image to Image" → "Flux 2 · Pro image to image".
const tidyName = (t) => {
  let n = t.replace(/\s+/g, ' ').trim();
  n = n.replace(/([A-Za-z])-(\d)/g, '$1 $2').replace(/([A-Za-z]{3,})(\d+(?:\.\d+)?)/g, '$1 $2').replace(/(\s\d+)-(\d+)\b/g, '$1.$2');
  n = n.replace(/\s+-\s+/g, ' · ');
  // task phrases read better in sentence case
  n = n.replace(/\b(Text|Image|Video|Reference|Keyframe|Audio|Speech)\s+[Tt]o\s+(Image|Video|Audio)\b/g, (m, a, b) => `${a} to ${b.toLowerCase()}`);
  n = n.replace(/·\s*([a-z])/g, (m, c) => `· ${c.toUpperCase()}`).replace(/\s+/g, ' ').trim();
  return n;
};
let catalog = null, scraping = null;
function readCatalog() { if (catalog) return catalog; try { catalog = JSON.parse(fs.readFileSync(CATALOG_CACHE, 'utf8')); } catch { catalog = { at: 0, models: {} }; } return catalog; }
function writeCatalog() { try { fs.mkdirSync(path.dirname(CATALOG_CACHE), { recursive: true }); fs.writeFileSync(CATALOG_CACHE, JSON.stringify(catalog)); } catch { /* ignore */ } }
const strip = (html) => html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ')
  .replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCharCode(parseInt(h, 16))).replace(/&#(\d+);/g, (m, d) => String.fromCharCode(Number(d)))
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ');
async function text(url) { const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 Lepton' }, signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.text(); }
// The pages Kie lists, with their titles.
async function listPages() {
  const html = await text(`${DOCS}/`);
  const out = new Map();
  for (const m of html.matchAll(/<a[^>]+href="(\/market\/[^"#?]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
    const href = m[1], title = strip(m[2]).trim();
    const cat = href.split('/')[2] || '';
    if (!title || out.has(href) || SKIP_CATEGORY.test(cat) || SKIP_PATH.test(href)) continue;
    out.set(href, title);
  }
  return out;
}
// Each page also carries the full description of its request (every field with its choices, limits and default) in the
// data the page is drawn from: one flat list, in which objects and arrays hold positions in that same list. It is what
// Kie checks a request against, so choices read from it are the ones it accepts; the example shows only one value per
// field. docOf reads it into a small table: { field: { t: type, e: choices, d: default, min, max, n: most files, r: required } }.
function docOf(html, id) {
  try {
    for (const m of html.matchAll(/enqueue\(("(?:[^"\\]|\\.)*")\)/g)) {
      let flat; try { flat = JSON.parse(JSON.parse(m[1])); } catch { continue; }
      if (!Array.isArray(flat)) continue;
      const memo = new Map();
      const get = (i) => {
        if (!Number.isInteger(i)) return undefined;
        if (i < 0) return i === -7 ? null : undefined;
        if (memo.has(i)) return memo.get(i);
        const v = flat[i];
        if (v === null || typeof v !== 'object') { memo.set(i, v); return v; }
        if (Array.isArray(v)) {
          if (typeof v[0] === 'string') { memo.set(i, undefined); return undefined; } // dates and other special values
          const a = []; memo.set(i, a); for (const x of v) a.push(get(x)); return a;
        }
        const o = {}; memo.set(i, o);
        for (const [k, x] of Object.entries(v)) { const name = flat[Number(k.slice(1))]; if (typeof name === 'string') o[name] = get(x); }
        return o;
      };
      // The request: the one object that describes both "model" and "input".
      const seen = new Set(); let req = null;
      (function walk(o, depth) {
        if (!o || typeof o !== 'object' || seen.has(o) || req || depth > 80) return; seen.add(o);
        const p = o.properties;
        if (p && typeof p === 'object' && p.model && p.input && typeof p.input === 'object') {
          const ids = [].concat((p.model && p.model.enum) || [], (p.model && p.model.default) || []);
          if (!id || !ids.length || ids.includes(id)) { req = o; return; }
        }
        for (const v of Array.isArray(o) ? o : Object.values(o)) walk(v, depth + 1);
      })(get(0), 0);
      if (!req) continue;
      const inp = req.properties.input;
      // Some models describe several ways to call them (first frame only, first and last…): the fields of each are pooled.
      const props = { ...(inp.properties || {}) };
      for (const b of [].concat(inp.oneOf || [], inp.anyOf || [])) for (const [k, p] of Object.entries((b && b.properties) || {})) if (!(k in props)) props[k] = p;
      const required = new Set(Array.isArray(inp.required) ? inp.required : []);
      const plain = (x) => ['string', 'number', 'boolean'].includes(typeof x);
      const out = {};
      for (const [k, p] of Object.entries(props)) {
        if (!p || typeof p !== 'object') continue;
        const t = Array.isArray(p.type) ? p.type.find((x) => x !== 'null') : p.type; if (typeof t !== 'string') continue;
        const d = { t };
        const e = Array.isArray(p.enum) ? p.enum.filter(plain) : [];
        if (e.length) d.e = e;
        if (plain(p.default)) d.d = p.default;
        if (t === 'string' && Number.isFinite(p.maxLength) && p.maxLength > 0) d.len = p.maxLength; // the longest text Kie takes here
        if (Number.isFinite(p.minimum) && Number.isFinite(p.maximum) && p.minimum < p.maximum) { d.min = p.minimum; d.max = p.maximum; }
        if (t === 'array' && Number.isFinite(p.maxItems)) d.n = p.maxItems;
        if (required.has(k)) d.r = 1;
        // Limits given only in words: "Optional duration: 3s - 15s", "the range is [2, 30]", "must be within [2, 30]", "Range is 1-4 when…" (the
        // first range named is the one for a plain request).
        if ((t === 'integer' || t === 'number' || k === 'duration') && !d.e && d.min === undefined) {
          const text = String(p.description || '');
          const r = /\b(?:range\s*(?:is|:)?|within|between)\s*\[?\s*(\d+)\s*(?:-|–|,|to|and)\s*(\d+)\s*\]?/i.exec(text) || (k === 'duration' ? /(\d+)\s*s?\s*(?:-|–|to)\s*(\d+)\s*s?\b/.exec(text) : null);
          if (r && Number(r[1]) < Number(r[2]) && Number(r[2]) <= (k === 'duration' ? 120 : 1000)) { d.min = Number(r[1]); d.max = Number(r[2]); }
        }
        out[k] = d;
      }
      if (Object.keys(out).length) return out;
    }
  } catch { /* a page laid out some other way: its example is used on its own */ }
  return null;
}
// One page → { id, input example, doc }.
async function readPage(href) {
  const html = await text(`${DOCS}${href}`);
  const t = strip(html);
  const m = /--data(?:-raw)? '(\{.*?\})'\s+Response/.exec(t); if (!m) return null;
  let body = m[1].replace(/' \\ '' s/g, "'s");
  let j = null;
  try { j = JSON.parse(body); } catch { /* fall back to a rough read */ }
  if (j) return { id: j.model, input: j.input || {}, doc: docOf(html, j.model) };
  const id = (/"model":\s*"([^"]+)"/.exec(body) || [])[1]; if (!id) return null;
  const inner = body.split('"input"')[1] || '';
  const input = {}; for (const k of inner.matchAll(/"([a-z_]+)":\s*("([^"]*)"|true|false|-?\d+(?:\.\d+)?|\[)/g)) input[k[1]] = k[3] !== undefined ? k[3] : k[2] === 'true' ? true : k[2] === 'false' ? false : k[2] === '[' ? [] : Number(k[2]);
  return { id, input, doc: docOf(html, id) };
}
// Turn an example request into a model entry: ports from the file fields, controls from the rest. Where the page's own
// description was read (doc), choices, limits and what is required come from it; the example then only supplies defaults.
function fromExample(id, title, input, href, doc) {
  input = tidyExample(input);
  const D = doc || {};
  // What the model makes. Its own page is asked first: a length in seconds, or a first or last frame, means a video; an
  // id that ends in "image" ("kling-4-0/image", "wan/2-7-image-pro") is a picture model whatever family it is in. Only
  // then do the words in the id decide ("…/video-edit" and "videoedit" make a video).
  const fields = new Set([...Object.keys(D), ...Object.keys(input)]);
  const timed = ['duration', 'first_frame_url', 'last_frame_url', 'first_frame_image_url', 'last_frame_image_url', 'num_frames', 'frames_per_second'].some((k) => fields.has(k));
  const namedImage = /(^|[\/-])image(-pro)?$/i.test(id);
  const byWords = VIDEO_HINT.test(`${id} ${href}`) && !/image-to-image|text-to-image|image-edit|(?<!video-?)edit$|upscale\/image|image-upscale/.test(`${id} ${href}`);
  const type = timed ? 'video' : namedImage ? 'image' : byWords ? 'video' : 'image';
  const spec = { name: tidyName(title), type, in: {}, fixed: {}, asString: [], params: [], requires: [] };
  // A field that takes files. A list stays a list even when it holds one file (Kling 2.6 takes "image_urls" of one).
  const file = (k, spare) => {
    const [role, multi] = ROLE_OF[k]; const d = D[k];
    if (spare && spec.in[role]) return;
    const list = d ? d.t === 'array' : multi;
    spec.in[role] = [k, list ? (d && d.n) || 10 : 1, list];
    if (d && d.r && !spec.requires.includes(role)) spec.requires.push(role);
  };
  // A setting the description spells out. False when it says too little, and the example is read the old way.
  const documented = (k, v, d) => {
    if (!d || k === 'negative_prompt' || k === 'seed') return false;
    if (d.t === 'boolean') { spec.params.push(P(k, 'boolean', typeof v === 'boolean' ? v : d.d === true)); return true; }
    const num = d.t === 'integer' || d.t === 'number';
    if (!num && d.t !== 'string') return false;
    const ranged = d.min !== undefined && d.max !== undefined;
    if (ranged && (num || k === 'duration')) {
      const n = Number(v);
      // "n" is how many results one request makes. Kie's examples ask for the most (4); a node makes one unless told
      // otherwise, as every other model does, so nothing is paid for that was not asked for.
      const def = k === 'n' ? d.min : Math.max(d.min, Math.min(d.max, v !== '' && v !== null && Number.isFinite(n) ? n : Number.isFinite(Number(d.d)) ? Number(d.d) : d.min));
      spec.params.push(P(k, 'integer', def, null, { min: d.min, max: d.max }));
      if (!num) spec.asString.push(k);
      return true;
    }
    if (!d.e) return false;
    const en = num ? d.e.map(Number).filter(Number.isFinite) : d.e.map(String);
    if (!en.length) return false;
    const pick = (x) => en.find((e) => String(e) === String(x));
    const def = pick(v) !== undefined ? pick(v) : pick(d.d) !== undefined ? pick(d.d) : en[0];
    spec.params.push(P(k, num ? 'integer' : 'string', def, en));
    if (!num && k === 'duration') spec.asString.push(k);
    return true;
  };
  for (const [k, v] of Object.entries(input)) {
    if (k === 'prompt' || k === 'callBackUrl') continue;
    if (ROLE_OF[k]) { file(k); continue; }
    if (FIXED_FALSE.has(k)) { spec.fixed[k] = false; continue; }
    if ((v === null || typeof v !== 'object') && documented(k, v, D[k])) continue;
    if (typeof v === 'boolean') spec.params.push(P(k, 'boolean', v));
    else if (k === 'seed') { if (typeof v === 'number' || typeof v === 'string') spec.params.push(P(k, 'integer', null)); } // any whole number; left out unless set
    else if (typeof v === 'number') spec.params.push(P(k, 'integer', v, null, k === 'duration' ? { min: 2, max: 15 } : { min: 0, max: 100 }));
    else if (typeof v === 'string') {
      if (k === 'negative_prompt') continue;
      if (ENUMS[k]) spec.params.push(P(k, 'string', v, [...new Set([...ENUMS[k], v])]));
      else if (k === 'duration') { spec.params.push(P(k, 'string', v, [...new Set(['3', '4', '5', '6', '8', '10', '12', v])])); spec.asString.push(k); }
      else if (/^\d+$/.test(v)) spec.params.push(P(k, 'string', v, [v]));
      else if (/size|style|preset|model_type|variant|format/.test(k)) spec.params.push(P(k, 'string', v, [v]));
      // other free-text fields have no sensible control; they are left out and the API applies its default
    }
    // arrays that are not files (multi_prompt, elements…) are advanced features the node does not expose
  }
  // What the description lists and the example leaves out: a place for a file, and the shape and size of the result.
  for (const [k, d] of Object.entries(D)) {
    if (k in input) continue;
    if (ROLE_OF[k]) file(k, true);
    else if ((k === 'aspect_ratio' || k === 'resolution') && d.t === 'string' && d.e) documented(k, d.d, d);
  }
  // What Kie insists on receiving: a control's value is always sent, and a field with no control goes as the example has it.
  for (const [k, d] of Object.entries(D)) {
    if (!d.r || k === 'prompt' || ROLE_OF[k] || k in spec.fixed) continue;
    const p = spec.params.find((x) => x.name === k);
    if (p) p.required = true;
    else if (['string', 'number', 'boolean'].includes(typeof input[k])) spec.fixed[k] = input[k];
  }
  // What Lepton cannot run: a model that carries on from an earlier Kie task (upscale, extend or finish "task_id" …), and
  // one that requires a file the canvas has no port for (a mask, a list of described references). Sending the page's own
  // example in its place would run someone else's picture, so these are left out of the list.
  const ports = new Set(Object.values(spec.in).map((x) => x[0]));
  if (Object.keys({ ...input, ...D }).some((k) => /(^|_)task_?id$/i.test(k))) spec.unusable = 'needs an earlier task';
  for (const [k, d] of Object.entries(D)) {
    if (!d.r || k === 'prompt' || ports.has(k) || spec.params.some((x) => x.name === k)) continue;
    const v = input[k];
    if (d.t === 'array' || d.t === 'object' || /url|mask|file/i.test(k) || (typeof v === 'string' && /^https?:/.test(v))) { spec.unusable = `needs ${k}`; delete spec.fixed[k]; }
  }
  // A model whose result is a sound file (Seed Audio's separation and dubbing) is not one of the speech models the Audio
  // node knows how to ask, and its result does not belong on a picture or video node.
  if (D.output_format && Array.isArray(D.output_format.e) && D.output_format.e.some((x) => /^(mp3|wav|flac|ogg)$/i.test(String(x)))) spec.unusable = 'makes a sound file';
  // Nor does one that answers in words: a transcript of a recording, a verdict on a picture.
  if (/transcri|moderation|speech-to-text/i.test(id)) spec.unusable = 'answers in words, not with a file';
  spec.noPrompt = !('prompt' in input) && !D.prompt;
  if (spec.noPrompt && !ports.size) spec.unusable = spec.unusable || 'nothing to give it';
  spec.extra = () => spec.params;
  return spec;
}
async function scrapeCatalogue() {
  const pages = await listPages();
  const models = {};
  const hrefs = [...pages.keys()];
  const missed = new Set();
  const known = new Set(Object.values(readCatalog().models || {}).map((m) => m.href)); // pages that were read before
  const worker = async () => { while (hrefs.length) { const href = hrefs.shift(); try { const r = await readPage(href); if (r && r.id) models[r.id] = { title: pages.get(href), href, input: r.input, ...(r.doc ? { doc: r.doc } : {}) }; else if (known.has(href)) missed.add(href); } catch { missed.add(href); } } };
  await Promise.all(Array.from({ length: 10 }, worker));
  if (!Object.keys(models).length) throw new Error('No model pages could be read');
  // A page that did not answer this time (Kie's site turns some away when many are asked for at once) is tried once more,
  // one at a time; a model still unread keeps what was known of it, so it does not vanish from the list for a day.
  for (const href of [...missed]) { try { const r = await readPage(href); if (r && r.id) { models[r.id] = { title: pages.get(href), href, input: r.input, ...(r.doc ? { doc: r.doc } : {}) }; missed.delete(href); } } catch { /* still unavailable */ } }
  for (const [id, m] of Object.entries(readCatalog().models || {})) if (!models[id] && missed.has(m.href)) models[id] = m;
  catalog = { at: Date.now(), v: CATALOG_V, models }; writeCatalog();
  return catalog;
}
// The catalogue as specs keyed by id, refreshed in the background when it is a day old. First use waits a little.
async function catalogueSpecs(force = false) {
  const c = readCatalog();
  // Refresh models reads Kie's pages again (not more than once in five minutes), so a model added today shows today.
  const asked = force && Date.now() - (c.at || 0) > 5 * 60 * 1000;
  const stale = asked || Date.now() - (c.at || 0) > CATALOG_TTL || c.v !== CATALOG_V || !Object.keys(c.models || {}).length;
  if (stale && !scraping) scraping = scrapeCatalogue().catch(() => null).finally(() => { scraping = null; });
  if (scraping && asked) await Promise.race([scraping, new Promise((r) => setTimeout(r, 40000))]);
  // With nothing to show yet, wait a little. A catalogue from before the descriptions were kept has the old guessed
  // choices, which Kie turns away, so that one is waited for too (once, about a quarter of a minute).
  const old = c.v !== CATALOG_V && Object.keys(c.models || {}).length;
  if (scraping && (old || !Object.keys(c.models || {}).length)) await Promise.race([scraping, new Promise((r) => setTimeout(r, old ? 40000 : 15000))]);
  const out = {};
  for (const [id, m] of Object.entries(readCatalog().models || {})) { try { const spec = fromExample(id, m.title, m.input || {}, m.href || '', m.doc); if (!spec.unusable) out[id] = spec; } catch { /* skip odd page */ } }
  return out;
}
let specCache = {};
function specFor(id) { return M[id] || specCache[id] || generic(id); }
// The settings of a model. For the table above, a list of choices is replaced by the one on Kie's own page when that page
// has been read: the table is written by hand and Kie adds and drops sizes (Seedance gained 4k, Seedream never took 4:5).
// Lists with labels of Lepton's own ("Auto", "Edit it") are the table's to keep.
function paramsOf(id, spec) {
  const ps = spec.extra();
  const doc = M[id] ? ((readCatalog().models || {})[id] || {}).doc : null;
  if (!doc) return ps;
  return ps.map((p) => {
    const d = doc[p.name];
    if (!Array.isArray(p.enum) || p.labels || !d || !Array.isArray(d.e) || !d.e.length) return p;
    const num = p.type === 'integer' || p.type === 'number';
    const said = num ? d.e.map(Number).filter(Number.isFinite) : d.e.map(String);
    if (!said.length) return p;
    const same = (x) => said.find((e) => String(e).toLowerCase() === String(x).toLowerCase());
    // The table's order is kept for the choices both have; what only Kie lists follows.
    const en = [...new Set([...p.enum.map(same).filter((e) => e !== undefined), ...said])];
    const pick = (x) => en.find((e) => String(e).toLowerCase() === String(x).toLowerCase());
    const def = pick(p.default) !== undefined ? pick(p.default) : pick(d.d) !== undefined ? pick(d.d) : en[0];
    return { ...p, enum: en, default: def };
  });
}

function parse(key) {
  try { const j = JSON.parse(key); if (j && j.key) return { key: j.key, models: Array.isArray(j.models) ? j.models : [] }; } catch { /* plain key */ }
  return { key: String(key || '').trim(), models: [] };
}
const hdr = (k) => ({ Authorization: `Bearer ${parse(k).key}` });
// Kie answers HTTP 200 with its own code; anything but 200 there is an error.
async function call(key, url, opts = {}) {
  const r = await fetchJson(url, { headers: hdr(key), ...opts });
  if (r && typeof r === 'object' && 'code' in r && Number(r.code) !== 200) throw new ApiError(r.msg || `Kie.ai error ${r.code}`, { code: Number(r.code) === 401 ? 'API_AUTH' : Number(r.code) === 402 ? 'API_CREDITS' : 'API_ERROR', status: Number(r.code) || undefined });
  return r;
}

function mediasFor(spec) {
  const out = [];
  for (const [role, [param, max]] of Object.entries(spec.in)) {
    if (role === 'frames') { out.push({ role: 'start_image', param, multi: false, ...((spec.requires || []).includes('frames') ? { required: true } : {}) }, { role: 'end_image', param, multi: false }); continue; }
    const r = role === 'start' ? 'start_image' : role === 'end' ? 'end_image' : role;
    out.push({ role: r, param, multi: max > 1, max, ...((spec.requires || []).includes(role) ? { required: true } : {}) });
  }
  return out;
}
// The longest prompt a model takes, in characters: what its entry here says, else what Kie's page for it says
// (Seedream 5 Pro and 5.5: 5,000; Seedream 4.5: 3,000), else the model's own cap. 0 when nothing is known. Kie turns a
// longer prompt away, so the node counts against this and stops before anything is sent.
function promptMaxOf(id, spec) {
  const doc = (readCatalog().models || {})[id];
  const said = doc && doc.doc && doc.doc.prompt && doc.doc.prompt.len;
  return spec.promptMax || (Number.isFinite(said) && said >= 100 ? said : 0) || promptLimit(id);
}
function toModel(id) {
  const spec = specFor(id);
  const max = promptMaxOf(id, spec);
  const params = [...(spec.noPrompt ? [] : [P('prompt', 'string', null, null, { required: true, ...(max ? { maxLength: max } : {}) })]), ...paramsOf(id, spec)];
  return { job_type: PREFIX + id, display_name: spec.name, description: '', type: spec.type, provider: 'kie', slug: id, params, medias: mediasFor(spec), ...(spec.note ? { note: spec.note } : {}) };
}
async function listModels(key, force = false) {
  if (force) newerPrices(true).catch(() => {}); // Refresh models brings the price list up to date too, without holding the list up
  specCache = await catalogueSpecs(force);
  const ids = [...new Set([...Object.keys(M), ...Object.keys(specCache), ...parse(key).models])];
  return ids.map(toModel);
}
async function verify(key) {
  if (!parse(key).key) return { ok: false, error: 'Paste the API key from kie.ai → API Key Management.' };
  try { const r = await call(key, `${BASE}/chat/credit`, { timeoutMs: 20000 }); return { ok: true, credits: r && r.data }; }
  catch (e) { return { ok: false, error: e.code === 'API_AUTH' ? 'Kie.ai didn’t recognise this key. Copy it again from kie.ai → API Key Management, making sure you get all of it, or make a new key there.' : e.message }; }
}

// Local files must be reachable by Kie: they go up once through its upload service, which keeps them for a day.
function readCache() { try { return JSON.parse(fs.readFileSync(URL_CACHE, 'utf8')); } catch { return {}; } }
async function publicUrl(key, m) {
  if (m.url && /^https?:\/\//.test(m.url) && !/localhost|127\.0\.0\.1/.test(m.url)) return m.url;
  const f = await localFile(m);
  const cache = readCache(); const ck = `${path.basename(f.abs)}:${fs.statSync(f.abs).size}`;
  if (cache[ck] && Date.now() - cache[ck].at < UPLOAD_TTL) return cache[ck].url;
  const form = new FormData();
  form.append('file', new Blob([fs.readFileSync(f.abs)], { type: mimeOf(f.abs) }), path.basename(f.abs));
  form.append('uploadPath', 'lepton');
  // A refused upload also comes back as HTTP 200, with Kie's reason in the body: call() turns that into an error.
  let r;
  try { r = await call(key, UPLOAD, { method: 'POST', form, timeoutMs: 300000 }); }
  catch (e) {
    const why = e.code === 'API_AUTH' ? 'it didn’t accept the API key. Connect Kie.ai again in Settings with a key copied from kie.ai → API Key Management.' : e.message;
    throw new ApiError(`Kie.ai couldn’t take the file “${path.basename(f.abs)}”: ${why}`, { code: e.code, status: e.status });
  }
  const url = r && r.data && (r.data.downloadUrl || r.data.fileUrl);
  if (!url) throw new ApiError(`Kie.ai did not return a link for the uploaded file.${r && r.msg ? ` It said: ${r.msg}` : ''}`);
  cache[ck] = { url, at: Date.now() };
  try { fs.writeFileSync(URL_CACHE, JSON.stringify(cache, null, 1)); } catch { /* ignore */ }
  return url;
}

// The settings a node always shows a value for.
const SHOWN = new Set(['aspect_ratio', 'ratio', 'size', 'image_size', 'resolution', 'quality', 'mode', 'duration', 'background', 'output_format', 'sound', 'audio', 'generate_audio', 'n']);
// A setting in the form the model takes it. A node can carry a value from before the model's list changed, or one saved
// by a switch that wrote "on" and "off": a switch becomes true or false, and a choice that is not on the list is matched
// without regard to capitals ("4K" for "4k") or, failing that, replaced by the model's own default.
function tidyValue(p, v) {
  if (v === undefined || v === null || v === '') return v;
  if (p.type === 'boolean') return v === true || /^(true|on|yes|1)$/i.test(String(v));
  if (Array.isArray(p.enum) && p.enum.length && !p.enum.some((e) => String(e) === String(v))) {
    const same = p.enum.find((e) => String(e).toLowerCase() === String(v).toLowerCase());
    return same !== undefined ? same : p.default;
  }
  return v;
}

async function generate(key, model, params, medias, count, _schema, ctl) {
  const id = model.replace(PREFIX, '');
  const spec = specFor(id);
  if (spec.check) spec.check(params, medias);
  const input = { ...(spec.fixed || {}) };
  if (!spec.noPrompt && params.prompt && !spec.dialogue && !spec.turns) input[spec.promptField || 'prompt'] = params.prompt;
  for (const p of paramsOf(id, spec)) {
    let v = tidyValue(p, params[p.name]);
    // A control left alone still shows a value, and Kie turns away a request that lacks a field it requires ("This field
    // is required"): the value on show is sent.
    if ((v === undefined || v === null || v === '') && spec.type !== 'audio' && (p.required || SHOWN.has(p.name))) v = p.default;
    // "auto" on a video model means "the shape of what was connected". With nothing connected there is nothing to follow,
    // so the field is left out and the model uses its own shape (Kling 4.0: 16:9).
    if (spec.type === 'video' && !p.required && (p.name === 'aspect_ratio' || p.name === 'ratio') && String(v).toLowerCase() === 'auto' && !medias.length) continue;
    if (v !== undefined && v !== null && v !== '') input[p.name] = (spec.asString || []).includes(p.name) ? String(v) : p.type === 'integer' || p.type === 'number' ? Number(v) : v;
  }
  if (spec.type === 'audio' && !spec.noPrompt && !input.voice && !spec.dialogue && !spec.turns) input.voice = VOICES[0].id;
  if (spec.turns) {
    // Gemini: who speaks (one or two voices), then the lines in order.
    const lines = dialogueOf(params.prompt, input.voice || 'Fola', GEMINI_VOICES); delete input.voice;
    if (!lines.length) throw new ApiError('Write the words to be spoken first.');
    const voices = [...new Set(lines.map((l) => l.voice))];
    if (voices.length > 2) throw new ApiError(`${spec.name} speaks in one or two voices, and this text names ${voices.length} (${voices.join(', ')}).`);
    input.speakers = voices.map((v, i) => ({ speaker_id: `Speaker ${i + 1}`, voice_name: v }));
    input.dialogue_turns = lines.map((l) => ({ speaker_id: `Speaker ${voices.indexOf(l.voice) + 1}`, text: l.text }));
  }
  if (spec.dialogue) {
    // The script becomes one entry per speaker turn; the node's own Voice is only the starting speaker.
    const lines = dialogueOf(params.prompt, input.voice); delete input.voice;
    if (!lines.length) throw new ApiError('Write the lines to be spoken first.');
    input.dialogue = lines;
  }
  // Media by role, in the order connected.
  const byRole = {}; for (const m of medias) (byRole[m.role] ||= []).push(m);
  for (const [role, [param, max, list]] of Object.entries(spec.in)) {
    if (role === 'frames') {
      // First frame, then last, in one list: a last frame on its own would be read as the first.
      if ((byRole.end_image || []).length && !(byRole.start_image || []).length) throw new ApiError(`${spec.name} needs a start frame to go with the end frame. Connect one, or move this picture to the start.`);
      const urls = []; for (const r of ['start_image', 'end_image']) for (const m of byRole[r] || []) urls.push(await publicUrl(key, m));
      if (urls.length) input[param] = urls.slice(0, max);
      continue;
    }
    const r = role === 'start' ? 'start_image' : role === 'end' ? 'end_image' : role;
    const items = byRole[r] || []; if (!items.length) continue;
    const urls = []; for (const m of items.slice(0, max)) urls.push(await publicUrl(key, m));
    input[param] = max > 1 || list ? urls : urls[0];
  }
  const unused = medias.filter((m) => !Object.keys(spec.in).some((role) => (role === 'frames' ? ['start_image', 'end_image'] : [role === 'start' ? 'start_image' : role === 'end' ? 'end_image' : role]).includes(m.role)));
  if (unused.length) { const what = unused[0].role.replace('_', ' '); throw new ApiError(`${spec.name} doesn't take ${/^[aeiou]/.test(what) ? 'an' : 'a'} ${what} input.`); }
  if (spec.shape) spec.shape(input);
  const tooLong = (msg) => {
    if (!/text length|maximum limit|too long/i.test(msg)) return msg;
    const len = String(input.prompt || '').length; const lim = promptMaxOf(id, spec);
    return `${spec.name} rejected the prompt as too long: ${len.toLocaleString()} characters${lim ? `, ${Math.max(0, len - lim).toLocaleString()} over its ${lim.toLocaleString()} limit. Shorten it by ${Math.max(0, len - lim).toLocaleString()} characters` : ''}.`;
  };
  require('./common.js').aboutToSend(ctl);
  const runs = await Promise.allSettled(Array.from({ length: count }, () => call(key, `${BASE}/jobs/createTask`, { method: 'POST', body: { model: id, input }, timeoutMs: 60000 })));
  const jobs = [], errors = [];
  for (const r of runs) {
    if (r.status === 'rejected') errors.push(tooLong(r.reason.message));
    else if (r.value && r.value.data && r.value.data.taskId) jobs.push({ id: PREFIX + r.value.data.taskId, status: 'queued' });
    else errors.push('No task id returned');
  }
  return { jobs, errors };
}

async function job(key, id) {
  const tid = id.replace(PREFIX, '');
  let r;
  try { r = await call(key, `${BASE}/jobs/recordInfo?taskId=${encodeURIComponent(tid)}`, { timeoutMs: 30000 }); }
  catch (e) { throw e.status === 404 || e.status === 422 ? new ApiError(e.message, { code: 'API_404', status: 404 }) : e; } // no such task
  const d = (r && r.data) || {};
  const state = String(d.state || 'waiting').toLowerCase();
  if (state === 'fail') {
    // Kie's own catch-all ("Internal Error, Please try again later.") says nothing about where it went wrong. Say whose it is.
    const msg = String(d.failMsg || d.failCode || 'Generation failed');
    return { id, status: 'failed', error: /internal error|try again later|system error|server error/i.test(msg) ? `Kie.ai could not finish this and gave no reason ("${msg.replace(/\s+/g, ' ').trim()}"). The request itself was accepted, so nothing in the node needs changing: try again later, or try another model.` : msg };
  }
  if (state !== 'success') return { id, status: state === 'generating' ? 'in_progress' : 'queued' };
  let urls = [];
  try { const j = typeof d.resultJson === 'string' ? JSON.parse(d.resultJson) : d.resultJson || {}; urls = j.resultUrls || j.result_urls || []; } catch { /* no result list */ }
  if (!urls.length && d.response && Array.isArray(d.response.resultUrls)) urls = d.response.resultUrls;
  if (!urls.length) return { id, status: 'failed', error: 'No result returned' };
  // Kie keeps results for two weeks; they are copied here so they last.
  const local = [];
  for (const u of urls) {
    let kept = null;
    for (let i = 0; i < 3 && !kept; i++) { // a dropped download is tried again before settling for Kie's own link
      if (i) await new Promise((r) => setTimeout(r, 2000));
      try { const f = await localFile({ url: u }); kept = `/uploads/${path.basename(f.abs)}`; } catch { /* again */ }
    }
    local.push(kept || u);
  }
  return { id, status: 'completed', result_url: local[0], extra_urls: local.slice(1) };
}

// ---------- what a run costs ----------
// Kie publishes its whole price list (kie.ai/pricing): one row per way a model can be run, in credits, with the dollar
// figure beside it. "Kling 3.0, video, with audio-1080P: 30.2 per second". The list is read once a day and kept, so an
// estimate needs no key and costs nothing. A row says in words which settings it is for; `features` reads those words
// and `price` picks the row that fits the node. Where the list does not settle it, the answer is the range.
const PRICES_URL = process.env.KIE_PRICES || 'https://api.kie.ai/client/v1/model-pricing/page';
const PRICES_CACHE = path.join(ROOT, '.cache', 'kie-prices.json');
const PRICES_TTL = 24 * 3600 * 1000;
const CREDIT_USD = 0.005; // what Kie charges for a credit; a row's own dollar figure is used when it has one
let priceList = null, pricing = null;
function readPrices() { if (priceList) return priceList; try { priceList = JSON.parse(fs.readFileSync(PRICES_CACHE, 'utf8')); } catch { priceList = { at: 0, rows: [] }; } return priceList; }
async function fetchPrices() {
  const rows = [];
  for (let page = 1, pages = 1; page <= pages && page <= 40; page++) {
    const r = await fetchJson(PRICES_URL, { method: 'POST', body: { pageNum: page, pageSize: 100, modelDescription: '', interfaceType: '' }, timeoutMs: 30000 });
    const d = r && r.data; if (!d || !Array.isArray(d.records)) throw new Error('Unexpected price list');
    pages = Number(d.pages) || 1;
    for (const x of d.records) { const c = Number(x.creditPrice); if (x.modelDescription && Number.isFinite(c)) rows.push({ d: String(x.modelDescription), c, u: String(x.creditUnit || ''), usd: Number(x.usdPrice), a: String(x.anchor || '') }); }
  }
  if (rows.length < 50) throw new Error('The price list came back nearly empty');
  priceList = { at: Date.now(), rows }; byModel = null;
  try { fs.mkdirSync(path.dirname(PRICES_CACHE), { recursive: true }); fs.writeFileSync(PRICES_CACHE, JSON.stringify(priceList)); } catch { /* kept in memory */ }
}
// The list, a day old at most. The first read waits a few seconds for it; after that a stale list is used while a new one loads.
async function priceRows() {
  const p = readPrices();
  if (Date.now() - (p.at || 0) > PRICES_TTL && !pricing && process.env.KIE_PRICES !== 'off') {
    pricing = fetchPrices().catch(() => { readPrices().at = Date.now() - PRICES_TTL + 3600 * 1000; }).finally(() => { pricing = null; });
  }
  if (pricing && !p.rows.length) await Promise.race([pricing, new Promise((r) => setTimeout(r, 8000))]);
  return readPrices().rows;
}
// A model the list has no row for may simply be newer than the list (HappyWan was added to Kie hours after the day's
// copy was taken). The list is read again there and then, at most once an hour, and the answer waits a few seconds
// for it. "Refresh models" in Settings does the same without the hour's wait. True when a newer list arrived.
const PRICES_RETRY = 3600 * 1000;
let priceTry = 0;
async function newerPrices(force = false) {
  if (process.env.KIE_PRICES === 'off') return false;
  const had = readPrices().at || 0;
  if (!pricing) {
    if (!force && (Date.now() - had < PRICES_RETRY || Date.now() - priceTry < PRICES_RETRY)) return false;
    priceTry = Date.now();
    pricing = fetchPrices().catch(() => { /* the list in hand stands */ }).finally(() => { pricing = null; });
  }
  await Promise.race([pricing, new Promise((r) => setTimeout(r, 12000))]);
  return (readPrices().at || 0) > had;
}
// Rows whose link does not name the model, by the words they open with.
const PRICE_ALIAS = [
  [/^google nano banana pro\b/i, 'nano-banana-pro'], [/^google nano banana 2\b/i, 'nano-banana-2'], [/^google nano banana, /i, 'google/nano-banana'],
  [/^kling 3\.0, video/i, 'kling-3.0/video'], [/^kling 3\.0 turbo, (image|text)-to-video/i, (m) => `kling/v3-turbo-${m[1].toLowerCase()}-to-video`],
  [/^kling 3\.0 motion control/i, 'kling-3.0/motion-control'], [/^kling 2\.6 motion control/i, 'kling-2.6/motion-control'], [/^kling 2\.6, image-to-video/i, 'kling-2.6/image-to-video'],
  [/^seedream 5 pro, image-to-image/i, 'seedream/5-pro-image-to-image'], [/^seedream 3\.0/i, 'bytedance/seedream'],
  [/^topaz image upscaler/i, 'topaz/image-upscale'], [/^topaz video upscaler/i, 'topaz/video-upscale'],
  [/^kie image upscale/i, 'kie/image-upscale'], [/^kie video upscale/i, 'video/upscale'],
  [/^elevenlabs v3, text to dialogue/i, 'elevenlabs/text-to-dialogue-v3'],
  [/^gemini 3\.8 flash-lite tts/i, 'google/gemini-3-8-flash-lite-tts'], [/^gemini 3\.8 flash tts/i, 'google/gemini-3-8-flash-tts'],
  [/^wan ?3\.0 video prime/i, 'wan/3-0-video-prime'], [/^wan ?3\.0 video/i, 'wan/3-0-video'], [/^wan 2\.7 image$/i, 'wan/2-7-image'],
  [/^wan 2\.2 animate, 2\.2 animate (replace|move)/i, (m) => `wan/2-2-animate-${m[1].toLowerCase()}`], [/^wan 2\.2 a14b turbo api speech to video/i, 'wan/2-2-a14b-speech-to-video-turbo'],
  [/^qwen-image-2\.1, text to image/i, 'qwen2-1/text-to-image'], [/^qwen z-image/i, 'z-image'],
  [/^qwen image, (text-to-image|image-to-image)/i, (m) => `qwen/${m[1].toLowerCase()}`], [/^qwen image-edit/i, 'qwen/image-edit'],
  [/^gpt-image-2-5-flare, (image|text)-to-image/i, (m) => `gpt-image-2-5-flare-${m[1].toLowerCase()}-to-image`],
  [/^meigen-ai infinitetalk/i, 'infinitalk/from-audio'], [/^recraft remove background/i, 'recraft/remove-background'], [/^recraft crisp upscale/i, 'recraft/crisp-upscale'],
  [/^ideogram character, /i, 'ideogram/character'],
  [/^nemotron-3-5-transcribe\b/i, 'nvidia/nemotron-3-5-transcribe'],
];
// Models the list prices under a sibling's name ("Text / Image to Video" filed under image to video).
const PRICE_SHARE = {
  'pixverse-v6/text-to-video': 'pixverse-v6/image-to-video', 'pixverse-v6-max/text-to-video': 'pixverse-v6-max/image-to-video',
  'gpt-image-2-6/flare-image-to-image': 'gpt-image-2-6/flare-text-to-image', 'gpt-image-2-6/sunburst-image-to-image': 'gpt-image-2-6/sunburst-text-to-image',
};
// A setting whose name does not say which row it means: Kling 3.0's modes are sizes, and so are Seedream 5 Pro's qualities.
const PRICE_HINT = {
  'kling-3.0/video': { mode: { std: '720p', pro: '1080p', '4k': '4k' } },
  'seedream/5-pro-text-to-image': { quality: { basic: '1k', high: '2k' } }, 'seedream/5-pro-image-to-image': { quality: { basic: '1k', high: '2k' } },
};
const TIERS = ['pro', 'standard', 'fast', 'quality', 'lite', 'turbo', 'balanced', 'high', 'medium', 'low', 'basic', 'max', 'ultra'];
// What a row is for, read from its words (the part after the model's name).
function features(row) {
  const cut = row.d.indexOf(','); const v = (cut < 0 ? '' : row.d.slice(cut + 1)).toLowerCase();
  const f = { res: [], tier: [], fac: [] };
  for (const m of v.matchAll(/(\d{3,4})\s*p\b/g)) f.res.push(`${m[1]}p`);
  for (const m of v.matchAll(/(?:(\d)\/)?(\d(?:\.\d)?)\s*k\b/g)) { if (m[1]) f.res.push(`${m[1]}k`); f.res.push(`${m[2]}k`); }
  for (const m of v.matchAll(/(?:(\d)x\/)?(\d)x\b/g)) { if (m[1]) f.fac.push(m[1]); f.fac.push(m[2]); }
  const d = /(\d+(?:\.\d+)?)\s*s\b/.exec(v); if (d) f.dur = Number(d[1]);
  if (/without audio|no (native )?audio/.test(v)) f.audio = false; else if (/with (native )?audio/.test(v)) f.audio = true;
  if (/no video|without video/.test(v)) f.vin = false; else if (/with video/.test(v)) f.vin = true;
  for (const t of TIERS) if (new RegExp(`(^|[^a-z])${t}([^a-z]|$)`).test(v.replace(/\bstd\b/g, 'standard'))) f.tier.push(t);
  // Charged on top of a run, or by the token: not a price for the run itself.
  f.perInput = /\(each\)|input image|first image free|(^|,)\s*input\b/.test(v);
  f.inVideo = /\binput video\b/.test(v); // each second of a clip handed in ("HappyWan Prime, 720P input video")
  f.extra = f.perInput || f.inVideo || /add-on|image input|video input, |svg output|cached/.test(v) || /token/i.test(row.u);
  f.speech = /audio output/.test(v) && /token/i.test(row.u);
  return f;
}
let byModel = null;
function pricesByModel(rows) {
  if (byModel) return byModel;
  const ids = new Set([...Object.keys(M), ...Object.keys((readCatalog().models) || {})]);
  byModel = new Map();
  for (const row of rows) {
    let id = null;
    const a = /[?&]model=([^&#]+)/.exec(row.a); if (a) { try { id = decodeURIComponent(a[1]); } catch { id = null; } }
    if (!id) { const head = row.d.split(',')[0].trim(); if (ids.has(head)) id = head; }
    if (!id) for (const [re, to] of PRICE_ALIAS) { const m = re.exec(row.d); if (m) { id = typeof to === 'function' ? to(m) : to; break; } }
    if (!id) continue;
    if (!byModel.has(id)) byModel.set(id, []);
    byModel.get(id).push({ ...row, f: features(row) });
  }
  return byModel;
}
const usdOf = (row) => (Number.isFinite(row.usd) && row.usd > 0 ? row.usd : row.c * CREDIT_USD);
// What a token-billed picture comes to, as a guide. OpenAI does not publish token counts per size for these models; a
// reseller's price per quality and size at OpenAI's own rate gives them (prices.js keeps those rows), and they are
// charged here at Kie's rate. A quality above High has no row: the figure is then "from".
const GUIDE_SIZES = { '1k': ['1024-x-768', '1024-x-1024', '1024-x-1536', '1920-x-1080'], '2k': ['2560-x-1440'], '4k': ['3840-x-2160'] };
function tokenPicture(row, quality, res) {
  let t; try { t = require('./prices.js').prices().models || {}; } catch { return null; }
  const openai = (t['gpt-image-2'] || {}).oi; if (!(openai > 0)) return null;
  const over = quality === 'xhigh' || quality === 'max';
  const qs = over ? ['high'] : ['low', 'medium', 'high'].includes(quality) ? [quality] : ['low', 'medium', 'high'];
  const sizes = GUIDE_SIZES[res] || GUIDE_SIZES['1k'];
  const tokens = []; for (const q of qs) for (const sz of sizes) { const g = t[`fal_ai/${q}/${sz}/gpt-image-2`]; if (g && g.img > 0) tokens.push(g.img / openai); }
  if (!tokens.length) return null;
  const lo = Math.min(...tokens), hi = Math.max(...tokens), perToken = row.c / 1e6, usdPer = usdOf(row) / 1e6;
  const said = [over ? `${quality} quality` : qs.length === 1 ? `${qs[0]} quality` : 'any quality', (GUIDE_SIZES[res] ? res : '1k').toUpperCase()].join(', ');
  return {
    credits: lo * perToken, usd: lo * usdPer, ...(hi > lo && !over ? { creditsMax: hi * perToken, usdMax: hi * usdPer } : {}), approx: true, ...(over ? { from: true } : {}),
    basis: said, rate: `Billed by the token (${row.c.toLocaleString('en-US')} credits per million image tokens), so this is a guide${over ? ' and the least it can cost' : ''}.`,
  };
}
// One output of this model with these settings: { credits, usd, creditsMax?, usdMax?, approx?, basis, rate? }, or null
// when Kie's list has no row for it.
async function price(key, model, ctx) {
  const id = model.slug || model.job_type.replace(PREFIX, '');
  const find = (map) => map.get(id) || map.get(PRICE_SHARE[id]);
  let rows = find(pricesByModel(await priceRows()));
  if ((!rows || !rows.length) && await newerPrices()) rows = find(pricesByModel(readPrices().rows));
  if (!rows || !rows.length) return null;
  const spec = specFor(id); const params = ctx.params || {}; const roles = ctx.roles || {};
  const defs = Object.fromEntries(paramsOf(id, spec).map((p) => [p.name, p.default]));
  const val = (name) => { const v = params[name]; return v === undefined || v === null || v === '' || v === '__auto__' ? defs[name] : v; };
  const low = (x) => (x === undefined || x === null ? '' : String(x).toLowerCase().replace(/\s+/g, ''));
  const hint = PRICE_HINT[id] || {};
  // The size the node is set to, wherever this model keeps it.
  let res = '';
  for (const name of ['resolution', 'image_resolution', 'size', 'image_size', 'quality', 'mode']) {
    const v = low(val(name)); if (!v) continue;
    if (hint[name] && hint[name][v]) { res = hint[name][v]; break; }
    if (/^\d{3,4}p$|^\d(\.\d)?k$/.test(v)) { res = v; break; }
  }
  // An edit is as long as the clip it edits, whatever the node's Duration says: its price is the rate, not a total.
  const dur = Number(val('duration')); const hasDur = Number.isFinite(dur) && dur > 0 && val('reference_task_type') !== 'edit';
  const soundKey = ['sound', 'audio', 'generate_audio', 'generate_audio_switch'].find((n) => n in defs);
  const audio = soundKey ? (val(soundKey) === true || /^(true|on|yes|1)$/i.test(String(val(soundKey)))) : undefined;
  const vin = (roles.video || 0) > 0;
  const tiers = ['mode', 'quality', 'rendering_speed', 'model_type', 'variant', 'speed'].map((n) => low(val(n)).replace(/^std$/, 'standard')).filter((t) => TIERS.includes(t));
  const fac = low(val('upscale_factor'));

  const base = rows.filter((r) => !r.f.extra);
  const fits = (r, timed) => {
    const f = r.f;
    if (f.res.length && res && !f.res.includes(res)) return false;
    if (timed && f.dur !== undefined && hasDur && !/second/.test(r.u) && f.dur !== dur) return false;
    if (f.audio !== undefined && audio !== undefined && f.audio !== audio) return false;
    if (f.vin !== undefined && f.vin !== vin) return false;
    if (f.tier.length && tiers.length && !f.tier.some((t) => tiers.includes(t))) return false;
    if (f.fac.length && fac && !f.fac.includes(fac)) return false;
    return true;
  };
  let scaled = false;
  let cand = base.filter((r) => fits(r, true));
  // A length the list has no row for (7 s where it lists 5 and 10): the nearest rows, at their rate per second.
  if (!cand.length && hasDur) { cand = base.filter((r) => fits(r, false) && r.f.dur); scaled = cand.length > 0; }
  if (vin && cand.some((r) => r.f.vin === true)) cand = cand.filter((r) => r.f.vin === true);
  let loose = false;
  if (!cand.length) { cand = base; loose = true; }
  // A spoken line billed by the token: about 25 audio tokens to a second, and about 15 characters spoken in one.
  const speech = rows.find((r) => r.f.speech);
  if (!cand.length && speech) {
    const chars = ctx.chars || 0; if (!chars) return null; // nothing to say yet
    const credits = (chars / 15) * 25 * speech.c / 1e6;
    return { credits, usd: credits * (usdOf(speech) / speech.c), approx: true, basis: `about ${Math.max(1, Math.round(chars / 15))} s of speech`, rate: `${speech.c} credits per million audio tokens` };
  }
  // A picture billed by the token (GPT Image 2.6 Flare and Sunburst): the list gives the rate, not how many tokens a
  // picture takes. The guide is what GPT Image 2 takes at each quality and size, at this model's rate.
  const imgOut = rows.find((r) => /image output/i.test(r.d) && /token/i.test(r.u));
  if (!cand.length && imgOut) return tokenPicture(imgOut, low(val('quality')), low(val('resolution')));
  if (!cand.length) return null;
  const said = [];
  const one = (r) => {
    let n = 1; const u = r.u.toLowerCase();
    if (scaled) n = dur / r.f.dur;
    else if (/second/.test(u)) { if (!hasDur) return null; n = dur; }
    else if (/1000 characters/.test(u)) n = (ctx.chars || 0) / 1000;
    else if (/megapixel|minute/.test(u)) return null;
    return { credits: r.c * n, usd: usdOf(r) * n };
  };
  const got = cand.map(one).filter(Boolean);
  if (!got.length) {
    // Billed by something the node does not set (the seconds of a clip being upscaled): the rate itself.
    const lo = cand.reduce((a, b) => (a.c <= b.c ? a : b));
    return { credits: lo.c, usd: usdOf(lo), per: lo.u.replace(/^per /, ''), approx: cand.some((r) => r.c !== lo.c), basis: lo.d.split(',').slice(1).join(',').trim() || lo.d };
  }
  // Each picture handed in, where the list charges for them.
  let addC = 0, addU = 0;
  const pics = (roles.image || 0) + (roles.start_image || 0) + (roles.end_image || 0);
  const per = rows.find((r) => r.f.perInput && /image/.test(r.u) && (!r.f.res.length || !res || r.f.res.includes(res)));
  if (per && pics) { const n = /first image free/i.test(per.d) ? pics - 1 : pics; if (n > 0) { addC = per.c * n; addU = usdOf(per) * n; said.push(`${n} input image${n === 1 ? '' : 's'}`); } }
  const lo = got.reduce((a, b) => (a.credits <= b.credits ? a : b)), hi = got.reduce((a, b) => (a.credits >= b.credits ? a : b));
  if (res) said.unshift(/k$/.test(res) ? res.toUpperCase() : res);
  if (hasDur && cand.some((r) => /second/.test(r.u) || r.f.dur !== undefined)) said.push(`${dur} s`);
  if (audio !== undefined && cand.some((r) => r.f.audio !== undefined)) said.push(audio ? 'with sound' : 'no sound');
  if (vin && cand.some((r) => r.f.vin === true)) said.push('video input');
  if (/1000 characters/.test(cand[0].u)) said.push(`${(ctx.chars || 0).toLocaleString()} characters`);
  const range = hi.credits > lo.credits;
  const first = cand[0];
  // A clip handed in is charged by its length too, which is not known here: the figure is for the result alone.
  const inRow = rows.find((r) => r.f.inVideo && (!r.f.res.length || !res || r.f.res.includes(res)));
  const clipToo = vin && (inRow || spec.billsInputVideo);
  if (clipToo) said.push(`plus ${inRow ? inRow.c : first.c} credits for each second of the connected video`);
  return {
    credits: lo.credits + addC, usd: lo.usd + addU,
    ...(range ? { creditsMax: hi.credits + addC, usdMax: hi.usd + addU } : {}),
    ...(scaled || loose || range || clipToo ? { approx: true } : {}),
    basis: said.join(', ') || (range ? 'depends on the size of the result' : first.d.split(',').slice(1).join(',').trim() || 'one run'),
    rate: scaled ? `About ${Number((lo.credits / dur).toFixed(2))} credits a second, worked out from the ${first.f.dur} s price` : `${first.c} credit${first.c === 1 ? '' : 's'} ${first.u}${cand.length > 1 && range ? ' and up' : ''}`,
  };
}

module.exports = {
  price,
  id: 'kie', name: 'Kie.ai', short: 'Kie',
  blurb: 'One key for Nano Banana, Seedream, GPT Image, Flux, Seedance, Kling, Grok Imagine, Wan, Hailuo, Topaz upscaling and ElevenLabs speech.',
  consoleUrl: 'https://kie.ai/api-key',
  fields: [
    { name: 'key', label: 'API key', placeholder: 'Add your API key', secret: true },
    { name: 'models', label: 'More models', placeholder: 'Optional: extra model ids from docs.kie.ai, comma separated' },
  ],
  parseKey: (f) => {
    const key = (f.key || '').trim();
    if (!key) throw new ApiError('Paste the API key from kie.ai.', { code: 'BAD_KEY' });
    const models = String(f.models || '').split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);
    return JSON.stringify({ key, models });
  },
  verify, listModels, generate, job,
  accepts: { image: true, video: true, audio: true },
  _test: { listPages, readPage, scrapeCatalogue, fromExample, dialogueOf, VOICES, features, pricesByModel, priceRows, catalogueSpecs: async () => { specCache = await catalogueSpecs(); return specCache; } },
};
