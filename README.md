# Background Remover (local)

Removes image backgrounds with AI, entirely in your browser on your own Windows PC. Images are never uploaded.

## Start

1. Double-click **Start Background Remover.bat**.
2. Your browser opens `http://localhost:8723`. Keep the black window open while you use the app; close it to stop.
3. Drop images in, paste with Ctrl+V, or click to choose files, then **Download PNG** or **Download all**.

The AI model is downloaded once from Hugging Face on first use (about 170 to 210 MB), then cached by the browser so the app works offline.

## How it works

- `server.ps1` is a tiny PowerShell web server (built into Windows, nothing to install) that serves `app/` on localhost only, with the COOP/COEP headers needed for multi-threaded WebAssembly.
- `app/worker.js` runs [Transformers.js](https://github.com/huggingface/transformers.js) 4.3.2 with ONNX Runtime Web (vendored in `app/vendor/`) in a Web Worker.
- It tries the graphics card (WebGPU) first, checks it with a test run, and falls back to the CPU automatically if the GPU can't handle the model.

## Models

| Option | Model | Speed (tested laptop) | Licence |
|---|---|---|---|
| Fast (default) | [onnx-community/ISNet-ONNX](https://huggingface.co/onnx-community/ISNet-ONNX) fp32 | ~1.5 s GPU, ~4 s CPU | AGPL-3.0 |
| Finest hair detail | [onnx-community/BEN2-ONNX](https://huggingface.co/onnx-community/BEN2-ONNX) fp16 | ~30 s CPU | MIT |

The ISNet weights are AGPL-3.0: fine for personal use; check the licence before building them into a product you distribute.

## Third-party code

`app/vendor/` contains Transformers.js and ONNX Runtime Web, both Apache-2.0 / MIT licensed (see `app/vendor/LICENSE-transformers.txt`).
