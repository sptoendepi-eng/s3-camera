// S3: camera, shelf and roll. One rule runs through all of it: the viewfinder is the real
// picture, so what gets saved is what was on screen. Looks: s3core.js and tape.js.
{
const $ = id => document.getElementById(id), root = document.documentElement, pad = n => String(n).padStart(2, '0');
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches, KEY = 's3-clean-1';
let looks = [], look, engine, saver, ac;
let live = null, still = null, sample = null;      // where the picture comes from
let tall = false, flash = false, facing = 'environment', video = false, dates = {};
let tick = 1, seed = 23, dirty = true, busy = false, film = null, noLive = false, page = null, ears = false;
const src = document.createElement('canvas'), sx = src.getContext('2d');

// ---------- small helpers
function say(text, { ms = 2600, act, go } = {}) {
  const e = $('say'), b = e.lastElementChild; e.firstElementChild.textContent = text; b.hidden = !act; b.textContent = act || ''; b.onclick = () => { e.classList.remove('on'); go(); };
  e.classList.add('on'); clearTimeout(say.t); say.t = setTimeout(() => e.classList.remove('on'), ms);
}
const keep = () => { try { localStorage.setItem(KEY, JSON.stringify({ look: look.id, tall, dates })); } catch {} };
const later = ms => new Promise(r => setTimeout(r, ms));
const press = (e, on) => e.setAttribute('aria-pressed', !!on);
const audio = () => { ac ??= new (window.AudioContext || window.webkitAudioContext)(); ac.resume(); return ac; };
function click() { // two short bursts of filtered noise: mirror, then curtain
  try { const a = audio(); for (const [at, f, g] of [[0, 2600, .4], [.055, 1500, .28]]) { const b = a.createBuffer(1, 1400, a.sampleRate), d = b.getChannelData(0); for (let i = 0; i < 1400; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / 170); const s = a.createBufferSource(), q = a.createBiquadFilter(), v = a.createGain(); s.buffer = b; q.type = 'bandpass'; q.frequency.value = f; q.Q.value = .8; v.gain.value = g; s.connect(q).connect(v).connect(a.destination); s.start(a.currentTime + at); } } catch {}
  navigator.vibrate?.(12);
}

// ---------- the roll, kept in this browser
const roll = { shots: [], db: null, urls: new Map(),
  async open() {
    try {
      this.db = await new Promise((ok, no) => { const r = indexedDB.open('s3-clean-roll', 1); r.onupgradeneeded = () => r.result.createObjectStore('shots', { keyPath: 'id' }); r.onsuccess = () => ok(r.result); r.onerror = no; });
      const old = await new Promise((ok, no) => { const r = this.db.transaction('shots').objectStore('shots').getAll(); r.onsuccess = () => ok(r.result); r.onerror = no; });
      this.shots = [...this.shots, ...old].sort((a, b) => b.t - a.t);
    } catch { this.db = null; }
  },
  put(s) {
    this.shots.push(s); this.shots.sort((a, b) => b.t - a.t);
    const lost = () => say('No room to keep this one. Save it before you close the page.', { ms: 5000 });
    if (!this.db) return lost();
    try { const t = this.db.transaction('shots', 'readwrite'); t.onabort = lost; t.objectStore('shots').put(s); } catch { lost(); }
  },
  drop(id) { this.shots = this.shots.filter(s => s.id !== id); try { this.db?.transaction('shots', 'readwrite').objectStore('shots').delete(id); } catch {} },
  url(s, part = 'blob') { const k = s.id + part; if (!this.urls.has(k)) this.urls.set(k, URL.createObjectURL(s[part])); return this.urls.get(k); } };

// ---------- camcorder date, drawn on the picture before it goes to tape so it smears like the rest
const GLYPH = { 0: 'EHJLPHE', 1: '4C4444E', 2: 'EH1248V', 3: 'V2421HE', 4: '26AIV22', 5: 'VGU11HE', 6: '68GUHHE', 7: 'V124888', 8: 'EHHEHHE', 9: 'EHHF12C', A: 'EHHVHHH', B: 'UHHUHHU', C: 'EHGGGHE', D: 'UHHHHHU', E: 'VGGUGGV', F: 'VGGUGGG', G: 'EHGNHHE', J: '72222IC', L: 'GGGGGGV', M: 'HRLLHHH', N: 'HPLJHHH', O: 'EHHHHHE', P: 'UHHUGGG', R: 'UHHUKIH', S: 'FGGE11U', T: 'V444444', U: 'HHHHHHE', V: 'HHHHHA4', Y: 'HHA4444', ':': '0440440', ' ': '0000000' };
function clockOn(x, w, h) {
  const d = new Date(), u = Math.min(w, h) / 480 * 3.3, ux = u * 1.12, left = Math.max(w, h) * .045;
  const rows = [`${d.getHours() < 12 ? 'AM' : 'PM'} ${d.getHours() % 12 || 12}:${pad(d.getMinutes())}`, `${'JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split(' ')[d.getMonth()]} ${d.getDate()} ${d.getFullYear()}`];
  for (const [grow, ink] of [[.55, '#000000a0'], [0, '#f6f6f2']]) { x.fillStyle = ink; x.beginPath();
    rows.forEach((text, r) => { let at = left; const top = h - Math.min(w, h) * .075 - (2 - r) * u * 9.5;
      for (const c of text) { [...GLYPH[c]].forEach((k, j) => { const bits = parseInt(k, 32); for (let i = 0; i < 5; i++) if (bits & (16 >> i)) x.rect(at + i * ux - grow * u, top + j * u - grow * u, ux + grow * 2 * u + .3, u + grow * 2 * u + .3); }); at += ux * 6; } });
    x.fill('nonzero'); }
}

// ---------- picture in, look on, picture out
let colours; // all the filters come in one small file, so changing camera never waits for the network
const need = l => l.row === undefined ? Promise.resolve() : colours ??= (async () => { const im = new Image(); im.src = 'filters.webp'; await im.decode(); engine.setLUTs(im, looks); dirty = true; })().catch(() => { colours = null; });
const dateOn = () => dates[look.id] ?? !!(look.osd || look.stamp);
const feed = () => still || live || sample;
function params(w, h) {
  const l = look, s = Math.min(w, h), sw = .30 * s / w, sh = .06 * s / h;
  return { ...l, strength: 1, flash: Math.min(1, l.flash + (flash ? .35 : 0)), seed, grainSeed: moving() ? tick % 40 : 3, fisheye: 0, ev: 0, warmth: 0, glowR: l.glowTint[0], glowG: l.glowTint[1], glowB: l.glowTint[2],
    stampOn: +(dateOn() && !l.osd), stampW: sw, stampH: sh, stampX: 1 - sw - .045 * s / w, stampY: 1 - sh - .05 * s / h };
}
const moving = () => !!(feed()?.moves);
function take(long) { // crop the source to the frame; a selfie stays mirrored, on screen and in the file
  const f = feed(); if (f.moves) { f.w = f.pic.videoWidth; f.h = f.pic.videoHeight; } if (!f.w) return false;
  const r = tall ? 9 / 16 : 16 / 9, cw = Math.min(f.w, f.h * r), ch = cw / r, w = tall ? Math.round(long * 9 / 16) : long, h = tall ? long : Math.round(long * 9 / 16);
  if (src.width !== w || src.height !== h) { src.width = w; src.height = h; }
  const flip = f === live && facing === 'user', cy = f.sample && !tall ? .93 : .5;
  sx.setTransform(flip ? -1 : 1, 0, 0, 1, flip ? w : 0, 0); sx.drawImage(f.pic, (f.w - cw) / 2, (f.h - ch) * cy, cw, ch, 0, 0, w, h); sx.setTransform(1, 0, 0, 1, 0, 0);
  if (look.osd && dateOn()) clockOn(sx, w, h);
  engine.setSource(src, w, h); return true;
}
const ready = () => look.soft === undefined || !!engine.luts[look.id];
const lay = () => engine.record(look.tape, { tall, tick, seed, video: moving(), flash }, look.soft === undefined ? null : { id: look.id, params: params(tall ? 900 : 1600, tall ? 1600 : 900) });
const put = (w, h) => look.tape ? engine.replay(w, h) : engine.render(look.id, params(w, h), w, h);
let box = [320, 180];
function size() { const b = $('frame').getBoundingClientRect(), d = Math.min(devicePixelRatio || 1, 2); if (b.width) box = [Math.round(b.width * d), Math.round(b.height * d)]; dirty = true; }
let beat = 0;
function loop() {
  requestAnimationFrame(loop); beat++;
  if (document.hidden || page && !film || !look || !ready()) return;
  const f = feed(); if (!f) return;
  if (f.moves) { if (f.pic.readyState < 2 || f.watch && !f.fresh) return; f.fresh = false; }
  else if (!(dirty || look.tape && !calm && beat % 2)) return; // a still picture on tape keeps shimmering
  tick++; if (!take(look.tape ? 1920 : 1280)) return; dirty = false;
  if (look.tape) lay(); put(...(film ? film.size : box));
}
function watch(f) { if (!f.pic.requestVideoFrameCallback) return; f.watch = true; const on = () => { f.fresh = true; if (feed() === f || f === live) f.pic.requestVideoFrameCallback(on); }; f.pic.requestVideoFrameCallback(on); }

// ---------- the phone's camera
async function camera() {
  if (!navigator.mediaDevices?.getUserMedia) return none();
  try {
    live?.stream.getTracks().forEach(t => t.stop());
    const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 60 } } });
    const v = document.createElement('video'); Object.assign(v, { muted: true, playsInline: true, autoplay: true, srcObject: stream }); v.setAttribute('playsinline', ''); await v.play();
    live = { pic: v, moves: true, stream }; noLive = false; stream.getVideoTracks()[0].onended = () => { live = null; status(); }; watch(live); status(); return true;
  } catch (e) { live = null; if (['NotAllowedError', 'NotFoundError', 'SecurityError'].includes(e.name)) return none(); say('The camera would not start. Close other camera apps and try again.', { ms: 4000 }); status(); return false; }
}
function none() { noLive = true; status(); say("No live view here, so the shutter opens your phone's camera", { ms: 4200 }); return false; }
document.addEventListener('visibilitychange', () => { live?.stream.getTracks().forEach(t => { t.enabled = !document.hidden; }); if (document.hidden && film) film.stop(); });

function status() {
  $('start').hidden = !!(live || still || noLive); $('leave').hidden = !still || !!film; $('b-flip').disabled = !live || !!still; $('b-flip').style.opacity = $('b-flip').disabled ? .3 : 1;
  root.classList.toggle('tall', tall); root.classList.toggle('video', video); root.classList.toggle('rec', !!film);
  $('shoot').setAttribute('aria-label', film ? 'Stop' : video ? 'Record' : 'Take a photo'); press($('m-photo'), !video); press($('m-video'), video); press($('b-flash'), flash); if (look) press($('b-date'), dateOn());
  requestAnimationFrame(size);
}

// ---------- pictures and clips from outside
async function load(file) {
  if (!file || film) return false; const isV = file.type.startsWith('video/') || /\.(mp4|mov|m4v|webm)$/i.test(file.name), u = URL.createObjectURL(file); drop();
  try { still = isV ? await clip(u) : await photo(u); } catch { still = null; status(); say(isV ? 'That video would not open. Try an MP4 or MOV.' : 'That photo would not open. Try a JPG or PNG.', { ms: 4000 }); return false; }
  tall = still.h > still.w; video = isV; status(); if (isV) watch(still); return true;
}
async function photo(u) { const im = new Image(); im.src = u; await im.decode(); const k = Math.min(1, 4032 / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas'); c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); return { pic: c, w: c.width, h: c.height }; }
const clip = u => new Promise((ok, no) => { const v = document.createElement('video'); Object.assign(v, { muted: true, loop: true, playsInline: true, preload: 'auto' }); v.setAttribute('playsinline', ''); v.onerror = no; v.onloadeddata = () => { v.play().catch(() => {}); ok({ pic: v, w: v.videoWidth, h: v.videoHeight, moves: true, clip: true }); }; v.src = u; v.load(); });
function drop() { if (still?.clip) { still.pic.pause(); still.pic.removeAttribute('src'); still.pic.load(); } still = null; status(); }

// ---------- the shutter
async function shoot() {
  if (film) return film.stop(); if (busy) return;
  if (!live && !still) { if (!noLive && await camera()) return; if (noLive) $(video ? 'snapv' : 'snap').click(); return; }
  if (video && (still?.clip || live && !still)) return record();
  busy = true; root.classList.add('busy');
  try {
    const torch = await light(true); if (torch) await later(320);
    click(); $('blink').className = ''; void $('blink').offsetWidth; $('blink').className = flash && !torch ? 'on lit' : 'on';
    await develop(); if (torch) light(false);
  } catch (e) { console.log(e.message); say("That one didn't come out. Try again."); } finally { busy = false; root.classList.remove('busy'); }
}
async function light(on) { if (!flash || !live || still) return false; const t = live.stream.getVideoTracks()[0]; try { if (!t.getCapabilities?.().torch) return false; await t.applyConstraints({ advanced: [{ torch: on }] }); return true; } catch { return false; } }
async function develop() {
  await need(look); const f = feed();
  // tape: play back the very field in the viewfinder. Film: the same source and seeds, at full size.
  const long = look.tape ? 1920 : Math.min(3840, Math.max(1920, f.w || 0, f.h || 0)), w = tall ? Math.round(long * 9 / 16) : long, h = tall ? long : Math.round(long * 9 / 16);
  if (look.tape) { if (!engine.field || engine.T.cols !== (tall ? 648 : 1152)) { take(1920); lay(); } } else take(long);
  put(w, h); const made = new Promise(r => $('live').toBlob(r, 'image/jpeg', .93)); put(...box); dirty = true;
  add({ kind: 'photo', w, h, blob: await made }); seed = 1 + Math.floor(Math.random() * 900);
}
function add(s) { const t = Date.now(); s = { id: t + '-' + Math.random().toString(36).slice(2, 7), t, look: look.id, ...s }; roll.put(s); thumb(true); return s; }
function thumb(pop) { const s = roll.shots[0], b = $('b-roll'); b.textContent = ''; if (!s) { b.innerHTML = '<svg><use href="#i-roll"/></svg>'; return; } const im = new Image(); im.src = roll.url(s, s.kind === 'video' ? 'poster' : 'blob'); im.alt = ''; b.append(im); if (pop && !calm) b.animate([{ scale: .7 }, { scale: 1.08 }, { scale: 1 }], { duration: 320, easing: 'ease-out' }); }

// ---------- video: the viewfinder itself is what gets recorded
async function sound(f, to) { // through a camcorder's small microphone, with a little hiss on tape
  const a = audio(); let from;
  if (f.clip) { f.sound ??= a.createMediaElementSource(f.pic); f.sound.disconnect(); from = f.sound; f.pic.muted = false; }
  else { f.mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true } }); from = a.createMediaStreamSource(f.mic); }
  if (!look.tape) { from.connect(to); return; }
  const lo = a.createBiquadFilter(), hi = a.createBiquadFilter(), g = a.createGain(), n = a.createBufferSource(), b = a.createBuffer(1, a.sampleRate * 2, a.sampleRate), d = b.getChannelData(0);
  lo.type = 'lowpass'; lo.frequency.value = 7000; hi.type = 'highpass'; hi.frequency.value = 110; for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  n.buffer = b; n.loop = true; g.gain.value = .0035; from.connect(hi).connect(lo).connect(to); n.connect(g).connect(to); n.start(); f.hiss = n;
}
async function record() {
  const canvas = $('live'); if (!window.MediaRecorder || !canvas.captureStream) return say('Recording needs a newer browser. Try Safari or Chrome.', { ms: 4000 });
  busy = true; await need(look); const f = feed(), v = f.pic, long = look.tape ? 1920 : 1280, dims = tall ? [Math.round(long * 9 / 16), long] : [long, Math.round(long * 9 / 16)];
  if (f.clip) { v.pause(); v.loop = false; v.currentTime = 0; }
  film = { size: dims, stop() {} }; status(); put(...dims);
  const stream = canvas.captureStream(60), to = (() => { try { return audio().createMediaStreamDestination(); } catch { return null; } })();
  let quiet = false; try { await sound(f, to); to.stream.getAudioTracks().forEach(t => stream.addTrack(t)); } catch { quiet = true; }
  const torch = await light(true), type = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t)), bits = [];
  let rec; try { rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 12e6 }); } catch { film = null; busy = false; status(); return say('Recording would not start here.'); }
  const poster = await new Promise(r => canvas.toBlob(r, 'image/jpeg', .85)), end = new Promise(r => { rec.ondataavailable = e => e.data.size && bits.push(e.data); rec.onstop = r; });
  film.stop = () => rec.state !== 'inactive' && rec.stop(); if (f.clip) v.onended = film.stop;
  const from = Date.now(), long2 = () => Math.floor((Date.now() - from) / 1000), show = () => { const s = long2(); $('clock').textContent = `${Math.floor(s / 60)}:${pad(s % 60)}`; };
  $('clock').classList.add('on'); show(); const clock = setInterval(show, 250); busy = false; navigator.vibrate?.(12);
  if (quiet && !f.clip) say('Recording without sound. The microphone is off here.');
  try { rec.start(1000); if (f.clip) await v.play(); } catch { film.stop(); }
  await end; clearInterval(clock); const secs = Math.max(1, Math.round((Date.now() - from) / 1000));
  $('clock').classList.remove('on'); $('clock').textContent = 'S3'; if (torch) light(false);
  f.mic?.getTracks().forEach(t => t.stop()); f.mic = null; f.hiss?.stop(); f.hiss = null; film = null;
  if (f.clip) { v.onended = null; v.muted = true; v.loop = true; v.play().catch(() => {}); } status();
  if (bits.length) add({ kind: 'video', w: dims[0], h: dims[1], secs, type, poster, blob: new Blob(bits, { type }) }); else say("That one didn't record. Try again.");
}

// ---------- choosing a camera
const strip = $('strip'), tile = id => strip.querySelector(`[data-id="${id}"]`);
function pick(id, from) {
  if (film) return; const was = look; look = looks.find(l => l.id === id) || looks[0]; if (engine) engine.field = null; dirty = true;
  $('name').firstElementChild.textContent = look.name; $('name').lastElementChild.textContent = look.line;
  document.querySelectorAll('#strip button,#cams button').forEach(b => press(b, b.dataset.id === look.id)); press($('b-date'), dateOn());
  if (from !== 'strip') centre(was && from !== 'start'); need(look).then(() => { if (!ready()) say('That camera would not load. Check your connection.', { ms: 4000 }); }); keep();
}
let aim = null; // the camera a tap or arrow is scrolling to; cameras passed on the way don't count
function centre(smooth) { const b = tile(look.id); aim = look.id; if (b) strip.scrollTo({ left: b.offsetLeft - strip.offsetLeft - (strip.clientWidth - b.offsetWidth) / 2, behavior: smooth && !calm ? 'smooth' : 'instant' }); }
const step = n => { if (film) return; const i = looks.indexOf(look) + n; if (looks[i]) { pick(looks[i].id); navigator.vibrate?.(8); } };
function detent() { // a quiet tick as each camera passes, like a dial with stops
  try { if (ac?.state !== 'running') return; const b = ac.createBuffer(1, 260, ac.sampleRate), d = b.getChannelData(0); for (let i = 0; i < 260; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / 28); const s = ac.createBufferSource(), q = ac.createBiquadFilter(), g = ac.createGain(); s.buffer = b; q.type = 'bandpass'; q.frequency.value = 3400; g.gain.value = .11; s.connect(q).connect(g).connect(ac.destination); s.start(); } catch {}
  navigator.vibrate?.(5);
}
let notch = -1; addEventListener('pointerup', () => { try { audio(); } catch {} }, { once: true });
let held = 0; strip.onscroll = () => { const slot = strip.firstElementChild?.offsetWidth || 1, now = Math.round(strip.scrollLeft / slot); if (now !== notch) { if (notch >= 0 && !page && !film) detent(); notch = now; } clearTimeout(held); held = setTimeout(() => { if (page) return; const mid = strip.scrollLeft + strip.offsetLeft + strip.clientWidth / 2; let best, gap = 1e9; for (const b of strip.children) { const d = Math.abs(b.offsetLeft + b.offsetWidth / 2 - mid); if (d < gap) { gap = d; best = b; } } if (aim) { if (best?.dataset.id === aim) aim = null; return; } if (best && best.dataset.id !== look.id) pick(best.dataset.id, 'strip'); }, 90); };
for (const e of ['pointerdown', 'touchstart', 'wheel']) strip.addEventListener(e, () => { aim = null; }, { passive: true });
{ let x = null; const f = $('finder'); f.onpointerdown = e => { x = [e.clientX, e.clientY]; }; f.onpointerup = e => { if (!x) return; const dx = e.clientX - x[0], dy = e.clientY - x[1]; x = null; if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1); }; f.onpointercancel = () => { x = null; }; }

// ---------- pages
function open(id) { page = id; for (const p of ['shelf', 'roll', 'view']) $(p).hidden = p !== id && !(p === 'roll' && id === 'view'); $('cam').inert = !!id; $('roll').inert = id === 'view'; if (!id) { dirty = true; centre(false); } }
document.querySelectorAll('[data-shut]').forEach(b => { b.onclick = () => open(null); });
$('b-shelf').onclick = () => { open('shelf'); $('cams').querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' }); };
$('b-roll').onclick = () => { sheet(); open('roll'); };

const nameOf = id => looks.find(l => l.id === id)?.name || 'S3', time = s => `${Math.floor(s / 60)}:${pad(s % 60)}`;
const day = t => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
function sheet() {
  const box = $('days'); box.textContent = ''; if (!roll.shots.length) { box.innerHTML = '<div id="none"><b>Nothing on the roll yet</b><span>Take a shot, or import a photo or video and put it through a camera.</span></div>'; return; }
  let last, grid; roll.shots.forEach((s, i) => { const d = day(s.t); if (d !== last) { last = d; const h = document.createElement('h3'); h.textContent = d; grid = document.createElement('div'); grid.className = 'shots'; box.append(h, grid); }
    const b = document.createElement('button'), im = new Image(); im.loading = 'lazy'; im.style.aspectRatio = `${s.w}/${s.h}`; im.src = roll.url(s, s.kind === 'video' ? 'poster' : 'blob'); im.alt = `${nameOf(s.look)} ${s.kind}`; b.append(im); if (s.kind === 'video') { const m = document.createElement('em'); m.textContent = time(s.secs); b.append(m); } b.onclick = () => look1(i); grid.append(b); });
}
let at = 0; const track = $('track');
function look1(i) {
  track.textContent = ''; for (const s of roll.shots) { const f = document.createElement('figure'); if (s.kind === 'video') { const v = document.createElement('video'); Object.assign(v, { controls: true, loop: true, playsInline: true, preload: 'none', poster: roll.url(s, 'poster'), src: roll.url(s) }); v.setAttribute('playsinline', ''); f.append(v); } else { const im = new Image(); im.loading = 'lazy'; im.src = roll.url(s); im.alt = `${nameOf(s.look)} photo`; im.width = s.w; im.height = s.h; im.style.cssText = 'width:auto;height:auto'; f.append(im); } track.append(f); }
  open('view'); at = i; track.scrollTo({ left: i * track.clientWidth, behavior: 'instant' }); facts();
}
function facts() { const s = roll.shots[at]; if (!s) return; const d = new Date(s.t), [b, m] = $('view').querySelector('header div').children; b.textContent = nameOf(s.look); m.textContent = `${d.getDate()} ${d.toLocaleDateString('en-GB', { month: 'short' })}, ${pad(d.getHours())}:${pad(d.getMinutes())}`; }
track.onscroll = () => { const i = Math.round(track.scrollLeft / track.clientWidth); if (i !== at && roll.shots[i]) { track.children[at]?.querySelector('video')?.pause(); at = i; facts(); } };
const turn = n => { if (roll.shots[at + n]) track.scrollTo({ left: (at + n) * track.clientWidth, behavior: calm ? 'instant' : 'smooth' }); };
$('v-back').onclick = () => { track.textContent = ''; sheet(); open('roll'); };
$('v-save').onclick = async () => {
  const s = roll.shots[at], d = new Date(s.t), ext = s.kind === 'photo' ? 'jpg' : s.type.includes('mp4') ? 'mp4' : 'webm';
  if (!saver) return say(s.kind === 'photo' ? 'Press and hold the photo to save it' : 'Saving is off in this window. Open S3 in Safari.', { ms: 4200 });
  try { await saver.save({ filename: `S3-${nameOf(s.look).replace(/\W+/g, '')}-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.${ext}`, data: s.blob }); say('Saved'); } catch (e) { if (e?.code !== 'declined') say('It would not save here. Open S3 in Safari and try again.', { ms: 4500 }); }
};
$('v-bin').onclick = () => { const s = roll.shots[at]; roll.drop(s.id); thumb(); if (roll.shots.length) look1(Math.min(at, roll.shots.length - 1)); else { track.textContent = ''; sheet(); open('roll'); }
  say('Deleted', { ms: 5000, act: 'Undo', go: () => { roll.put(s); thumb(); if (page === 'view') look1(roll.shots.indexOf(s)); else if (page === 'roll') sheet(); } }); };

// ---------- buttons
$('shoot').onclick = shoot; $('start').onclick = camera; $('leave').onclick = drop;
$('b-flash').onclick = () => { flash = !flash; dirty = true; status(); };
$('b-date').onclick = () => { dates[look.id] = !dateOn(); dirty = true; status(); keep(); };
$('b-frame').onclick = () => { tall = !tall; if (engine) engine.field = null; status(); keep(); setTimeout(() => centre(false), 30); };
$('b-flip').onclick = () => { facing = facing === 'user' ? 'environment' : 'user'; camera(); };
$('m-photo').onclick = () => { if (still?.clip) drop(); video = false; status(); }; $('m-video').onclick = async () => {
  if (still && !still.clip) drop(); video = true; status();
  if (live && !ears) { ears = true; try { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach(t => t.stop()); } catch {} } // ask for the microphone now, not halfway into a take
};
$('bring').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (await load(f)) { open(null); say(still.clip ? 'Pick a camera, then press record' : 'Pick a camera, then press the shutter'); } };
for (const id of ['snap', 'snapv']) $(id).onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!await load(f)) return; await later(200); if (still?.clip) await record(); else await shoot(); await later(900); if (still) drop(); };
addEventListener('dragover', e => e.preventDefault()); addEventListener('drop', async e => { e.preventDefault(); if (await load(e.dataTransfer.files[0])) open(null); });
addEventListener('keydown', e => { const n = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (e.key === 'Escape' && page) page === 'view' ? $('v-back').click() : open(null); else if (n && page === 'view') { e.preventDefault(); turn(n); } else if (n && !page) { e.preventDefault(); step(n); } else if (e.key === ' ' && !page && !e.target.closest('button')) { e.preventDefault(); shoot(); } });
new ResizeObserver(() => { size(); if (look && !page) centre(false); }).observe($('frame'));

(async () => {
  window.claude?.use?.('downloads').then(d => { saver = d; }, () => {});
  try { looks = await fetch('looks.json').then(r => r.json()); } catch { return say('S3 could not load. Check your connection and reload.', { ms: 60000 }); }
  const cam = l => { const b = document.createElement('button'), im = document.createElement('i'); b.dataset.id = l.id; im.className = 'pic'; im.style.backgroundPosition = `${l.cell % 3 * 50}% ${Math.floor(l.cell / 3) * 25}%`; return [b, im]; };
  for (const l of looks) {
    const [b, im] = cam(l); b.setAttribute('aria-label', l.name); b.append(im); b.onclick = () => l === look ? $('b-shelf').click() : pick(l.id); strip.append(b);
    const [c, im2] = cam(l), p = document.createElement('span'), n = document.createElement('b'), t = document.createElement('small'); p.append(im2); n.textContent = l.name; t.textContent = l.line; c.append(p, n, t); c.onclick = () => { open(null); pick(l.id); }; $('cams').append(c);
  }
  let id = 'vhs'; try { const k = JSON.parse(localStorage.getItem(KEY)); if (k) { id = k.look || id; tall = !!k.tall; dates = k.dates || {}; } } catch {}
  try { engine = new S3TapeEngine($('live')); } catch (e) { console.log(e.message); return say('This browser cannot run the cameras. Try Safari or Chrome.', { ms: 60000 }); }
  const d = new Date(); engine.setStamp(s3Stamp(`${pad(d.getDate())} ${pad(d.getMonth() + 1)} '${pad(d.getFullYear() % 100)}`));
  pick(id, 'start'); status(); loop(); need(looks[1]);
  photo('rocket.jpg').then(p => { sample = Object.assign(p, { sample: true }); dirty = true; }).catch(() => {});
  roll.open().then(() => thumb());
  try { if ((await navigator.permissions.query({ name: 'camera' })).state === 'granted') camera(); } catch {}
})();
window.S3 = { roll, get look() { return look; }, get engine() { return engine; } };
}
