// Runs the AI model in a background thread so the page stays responsive.
// Everything happens on this computer: images are never uploaded anywhere.
import { pipeline, env, RawImage } from './vendor/transformers.min.js';

const MODELS = {
  fast: { id: 'onnx-community/ISNet-ONNX', dtype: 'fp32' },
  quality: { id: 'onnx-community/BEN2-ONNX', dtype: 'fp16' },
};

// Use the ONNX runtime files shipped in ./vendor instead of a CDN.
const vendor = new URL('./vendor/', self.location.href).href;
env.allowLocalModels = false;
env.allowRemoteModels = true;
env.useBrowserCache = true; // model is downloaded once, then reused offline
env.backends.onnx.wasm.wasmPaths = {
  mjs: vendor + 'ort-wasm-simd-threaded.asyncify.mjs',
  wasm: vendor + 'ort-wasm-simd-threaded.asyncify.wasm',
};
const cores = navigator.hardwareConcurrency || 4;
env.backends.onnx.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(8, cores - 1)) : 1;

let remover = null;
let device = null;
let modelKey = null;
let allowGpu = true;

const post = (msg, transfer) => self.postMessage(msg, transfer || []);

async function hasWebGPU() {
  try {
    if (!('gpu' in navigator)) return false;
    const adapter = await navigator.gpu.requestAdapter();
    return !!adapter;
  } catch {
    return false;
  }
}

function progressCallback(p) {
  if (p && p.status === 'progress' && p.file) {
    post({ type: 'download', file: p.file, loaded: p.loaded || 0, total: p.total || 0 });
  }
}

async function removeBackground(input) {
  const out = await remover(input);
  return Array.isArray(out) ? out[0] : out;
}

// Load the model. If the graphics card is allowed and available, try it first and
// prove it works with a test run. Any graphics-card problem is reported back so the
// page can restart a clean engine on the CPU (mixing both in one engine is unreliable).
async function load() {
  const m = MODELS[modelKey];
  const gpu = allowGpu && (await hasWebGPU());
  device = gpu ? 'webgpu' : 'wasm';
  try {
    remover = await pipeline('background-removal', m.id, { device, dtype: m.dtype, progress_callback: progressCallback });
    if (device === 'webgpu') {
      // Test run on a small blank image: catches graphics-driver problems before your photos.
      const size = 64;
      await removeBackground(new RawImage(new Uint8ClampedArray(size * size * 3).fill(128), size, size, 3));
    }
  } catch (err) {
    if (device === 'webgpu') {
      post({ type: 'gpu-failed', text: String((err && err.message) || err) });
      return false;
    }
    throw err;
  }
  return true;
}

self.onmessage = async (e) => {
  const msg = e.data;
  try {
    if (msg.type === 'load') {
      modelKey = msg.model in MODELS ? msg.model : 'fast';
      allowGpu = msg.allowGpu !== false;
      post({ type: 'status', text: 'Loading AI model…' });
      if (await load()) post({ type: 'ready', device, threads: env.backends.onnx.wasm.numThreads });
    } else if (msg.type === 'run') {
      const t0 = performance.now();
      // Decode first, so a broken or unsupported file is never blamed on the graphics card.
      const image = await RawImage.read(msg.blob);
      let result;
      try {
        result = await removeBackground(image);
      } catch (err) {
        if (device === 'webgpu') {
          post({ type: 'gpu-failed', id: msg.id, text: String((err && err.message) || err) });
          return;
        }
        throw err;
      }
      const png = await result.toBlob('image/png');
      post({ type: 'done', id: msg.id, png, ms: Math.round(performance.now() - t0) });
    }
  } catch (err) {
    post({ type: 'error', id: msg.id, stage: msg.type, text: String((err && err.message) || err) });
  }
};
