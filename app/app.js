const $ = (s) => document.querySelector(s);
const els = {
  model: $('#model'),
  processor: $('#processor'),
  status: $('#status'),
  statusText: $('#status-text'),
  progress: $('#progress'),
  progressBar: $('#progress-bar'),
  drop: $('#drop'),
  file: $('#file'),
  toolbar: $('#toolbar'),
  results: $('#results'),
  downloadAll: $('#download-all'),
  clear: $('#clear'),
  customColor: $('#custom-color'),
  tpl: $('#card-tpl'),
};

const items = new Map(); // id -> item
let nextId = 1;
let worker = null;
let ready = false;
let running = null; // id of the image being processed
let background = 'transparent';
let downloads = {};

// ---------- settings ----------
els.model.value = localStorage.getItem('bgr.model') === 'quality' ? 'quality' : 'fast';
els.processor.value = localStorage.getItem('bgr.processor') || 'auto';
els.model.addEventListener('change', () => { localStorage.setItem('bgr.model', els.model.value); startWorker(); });
els.processor.addEventListener('change', () => {
  localStorage.setItem('bgr.processor', els.processor.value);
  if (els.processor.value === 'auto') Object.keys(localStorage).filter((k) => k.startsWith('bgr.gpuBroken.')).forEach((k) => localStorage.removeItem(k));
  startWorker();
});
const gpuKey = () => 'bgr.gpuBroken.' + els.model.value;

// ---------- status ----------
function setStatus(text, { error = false, percent = null } = {}) {
  els.statusText.textContent = text;
  els.status.classList.toggle('error', error);
  if (percent === null) {
    els.progress.hidden = true;
  } else {
    els.progress.hidden = false;
    els.progressBar.style.width = Math.max(0, Math.min(100, percent)) + '%';
  }
}

const mb = (b) => (b / 1048576).toFixed(0) + ' MB';

// ---------- worker ----------
function startWorker() {
  if (worker) worker.terminate();
  ready = false;
  downloads = {};
  if (running !== null) {
    const it = items.get(running);
    if (it && it.state === 'running') setItemState(it, 'queued');
    running = null;
  }
  setStatus('Loading AI model…');
  els.model.disabled = els.processor.disabled = true;

  worker = new Worker('worker.js', { type: 'module' });
  worker.onmessage = onWorkerMessage;
  worker.onerror = (e) => {
    console.error(e);
    setStatus('Could not start the AI engine: ' + (e.message || 'unknown error') + '. Try Chrome or Edge.', { error: true });
    els.model.disabled = els.processor.disabled = false;
  };
  worker.postMessage({ type: 'load', model: els.model.value, allowGpu: els.processor.value !== 'cpu' && !localStorage.getItem(gpuKey()) });
}

function onWorkerMessage(e) {
  const msg = e.data;
  switch (msg.type) {
    case 'status':
      setStatus(msg.text);
      break;
    case 'download': {
      downloads[msg.file] = msg;
      let loaded = 0, total = 0;
      for (const d of Object.values(downloads)) { loaded += d.loaded; total += d.total; }
      const pct = total ? (loaded / total) * 100 : 0;
      setStatus(`Loading AI model: ${mb(loaded)} of ${mb(total)} (the first time is a download, later it is instant)`, { percent: pct });
      break;
    }
    case 'gpu-failed':
      // This graphics card can't run this model: remember that and restart on the CPU.
      console.warn('Graphics card failed, switching to CPU:', msg.text);
      localStorage.setItem(gpuKey(), '1');
      setStatus('Your graphics card can\u2019t run this model, switching to the CPU…');
      startWorker();
      break;
    case 'ready':
      ready = true;
      els.model.disabled = els.processor.disabled = false;
      setStatus(msg.device === 'webgpu'
        ? 'Ready. Using your graphics card.'
        : `Ready. Using your CPU (${msg.threads} thread${msg.threads === 1 ? '' : 's'}).`);
      if (running === null) processNext();
      break;
    case 'done': {
      const it = items.get(msg.id);
      running = null;
      if (it) {
        it.cutout = msg.png;
        it.cutoutUrl = URL.createObjectURL(msg.png);
        it.el.querySelector('.cutout').src = it.cutoutUrl;
        it.ms = msg.ms;
        setItemState(it, 'done');
      }
      processNext();
      break;
    }
    case 'error':
      if (msg.stage === 'load') {
        ready = false;
        els.model.disabled = els.processor.disabled = false;
        setStatus('Could not load the AI model: ' + msg.text + '. Check your internet connection for the first download, then reload the page.', { error: true });
      } else {
        const it = items.get(msg.id);
        running = null;
        if (it) { it.error = msg.text; setItemState(it, 'failed'); }
        processNext();
      }
      break;
  }
}

// ---------- queue ----------
function processNext() {
  if (!ready || running !== null) return;
  const it = [...items.values()].find((x) => x.state === 'queued');
  if (!it) { updateToolbar(); return; }
  running = it.id;
  setItemState(it, 'running');
  worker.postMessage({ type: 'run', id: it.id, blob: it.file });
}

function addFiles(fileList) {
  const files = [...fileList].filter((f) => f && (f.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp|gif|avif)$/i.test(f.name)));
  if (!files.length) return;
  for (const file of files) {
    const id = nextId++;
    const el = els.tpl.content.firstElementChild.cloneNode(true);
    const it = { id, file, el, state: 'queued', originalUrl: URL.createObjectURL(file), cutout: null, cutoutUrl: null };
    items.set(id, it);

    const orig = el.querySelector('.original');
    const cut = el.querySelector('.cutout');
    orig.src = it.originalUrl;
    orig.onload = () => { it.w = orig.naturalWidth; it.h = orig.naturalHeight; renderInfo(it); };
    orig.onerror = () => { it.unreadable = true; };
    el.querySelector('.name').textContent = file.name || 'Pasted image';
    el.querySelector('.name').title = file.name || '';

    const compare = el.querySelector('.compare');
    const show = (o) => { if (it.state !== 'done') return; orig.hidden = !o; cut.hidden = o; };
    compare.addEventListener('pointerdown', (ev) => { ev.preventDefault(); show(true); });
    for (const t of ['pointerup', 'pointerleave', 'pointercancel']) compare.addEventListener(t, () => show(false));
    compare.addEventListener('keydown', (ev) => { if (ev.key === ' ' || ev.key === 'Enter') { ev.preventDefault(); show(true); } });
    compare.addEventListener('keyup', () => show(false));
    compare.addEventListener('blur', () => show(false));

    el.querySelector('.download').addEventListener('click', () => download(it));
    el.querySelector('.remove').addEventListener('click', () => removeItem(it));

    applyBackground(it);
    els.results.prepend(el);
    setItemState(it, 'queued');
  }
  updateToolbar();
  processNext();
}

function setItemState(it, state) {
  it.state = state;
  const busy = it.el.querySelector('.busy');
  const label = busy.querySelector('span');
  const orig = it.el.querySelector('.original');
  const cut = it.el.querySelector('.cutout');
  busy.classList.remove('failed');
  busy.hidden = state === 'done';
  if (state === 'queued') label.textContent = ready ? 'Waiting…' : 'Waiting for AI model…';
  clearInterval(it.timer);
  if (state === 'running') {
    const t0 = Date.now();
    const tick = () => {
      const sec = Math.round((Date.now() - t0) / 1000);
      label.textContent = 'Removing background…' + (sec >= 2 ? ` ${sec} s` : '');
    };
    tick();
    it.timer = setInterval(tick, 1000);
  }
  if (state === 'failed') {
    busy.classList.add('failed');
    label.textContent = it.unreadable || /decod/i.test(it.error || '')
      ? 'This file type can’t be opened by the browser. Please use JPG, PNG or WEBP.'
      : 'Failed: ' + it.error;
  }
  orig.hidden = state === 'done';
  cut.hidden = state !== 'done';
  it.el.querySelector('.download').disabled = state !== 'done';
  it.el.querySelector('.compare').disabled = state !== 'done';
  renderInfo(it);
  updateToolbar();
}

function renderInfo(it) {
  const parts = [];
  if (it.w) parts.push(`${it.w}×${it.h}`);
  if (it.state === 'done' && it.ms) parts.push((it.ms / 1000).toFixed(1) + ' s');
  it.el.querySelector('.info').textContent = parts.join(' · ');
}

function removeItem(it) {
  clearInterval(it.timer);
  items.delete(it.id);
  if (it.originalUrl) URL.revokeObjectURL(it.originalUrl);
  if (it.cutoutUrl) URL.revokeObjectURL(it.cutoutUrl);
  it.el.remove();
  updateToolbar();
}

function updateToolbar() {
  els.toolbar.hidden = items.size === 0;
  els.downloadAll.disabled = ![...items.values()].some((x) => x.state === 'done');
}

// ---------- background colour ----------
function applyBackground(it) {
  const stage = it.el.querySelector('.stage');
  if (background === 'transparent') {
    stage.classList.add('checker');
    stage.style.background = '';
  } else {
    stage.classList.remove('checker');
    stage.style.background = background;
  }
}

function selectBackground(value, button) {
  background = value;
  document.querySelectorAll('.swatch').forEach((s) => s.classList.toggle('active', s === button));
  items.forEach(applyBackground);
}

document.querySelectorAll('button.swatch').forEach((b) => b.addEventListener('click', () => selectBackground(b.dataset.bg, b)));
const customSwatch = els.customColor.closest('.swatch');
els.customColor.addEventListener('input', () => selectBackground(els.customColor.value, customSwatch));
els.customColor.addEventListener('click', () => selectBackground(els.customColor.value, customSwatch));

// ---------- downloads ----------
async function makeOutput(it) {
  if (background === 'transparent') return it.cutout;
  const bmp = await createImageBitmap(it.cutout);
  const canvas = document.createElement('canvas');
  canvas.width = bmp.width;
  canvas.height = bmp.height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  return await new Promise((res) => canvas.toBlob(res, 'image/png'));
}

async function download(it) {
  if (!it.cutout) return;
  const blob = await makeOutput(it);
  const base = (it.file.name || 'image').replace(/\.[^.]+$/, '') || 'image';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${base}-no-bg.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

els.downloadAll.addEventListener('click', async () => {
  els.downloadAll.disabled = true;
  for (const it of items.values()) {
    if (it.state === 'done') {
      await download(it);
      await new Promise((r) => setTimeout(r, 400));
    }
  }
  updateToolbar();
});

els.clear.addEventListener('click', () => { [...items.values()].forEach(removeItem); });

// ---------- input: picker, drag & drop, paste ----------
els.file.addEventListener('change', () => { addFiles(els.file.files); els.file.value = ''; });
els.drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); els.file.click(); } });

let dragDepth = 0;
window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; els.drop.classList.add('over'); });
window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) els.drop.classList.remove('over'); });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  els.drop.classList.remove('over');
  if (e.dataTransfer && e.dataTransfer.files) addFiles(e.dataTransfer.files);
});
window.addEventListener('paste', (e) => {
  const files = [...((e.clipboardData && e.clipboardData.items) || [])]
    .filter((i) => i.kind === 'file')
    .map((i) => i.getAsFile())
    .filter(Boolean);
  if (files.length) { e.preventDefault(); addFiles(files); }
});

// ---------- go ----------
if (location.protocol === 'file:') {
  setStatus('Please start this app with "Start Background Remover.bat" instead of opening the HTML file directly.', { error: true });
} else {
  startWorker();
}
