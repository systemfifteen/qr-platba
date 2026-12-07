// Čítanie QR (a PDF417) z obrázka, PDF a kamery. Všetko lokálne v prehliadači.
import jsQR from "jsqr";

let detector = null;
async function nativeDetector() {
  if (detector !== null) return detector;
  detector = false;
  try {
    if ("BarcodeDetector" in window) {
      const fmts = await window.BarcodeDetector.getSupportedFormats();
      const want = ["qr_code", "pdf417"].filter((f) => fmts.includes(f));
      if (want.length) detector = new window.BarcodeDetector({ formats: want });
    }
  } catch { detector = false; }
  return detector;
}

const dims = (src) => [src.naturalWidth || src.videoWidth || src.width, src.naturalHeight || src.videoHeight || src.height];
function canvasFrom(src, w, h, sx = 0, sy = 0, sw, sh) {
  const [W, H] = dims(src);
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const x = c.getContext("2d", { willReadFrequently: true });
  x.imageSmoothingQuality = "high";
  x.drawImage(src, sx, sy, sw ?? W, sh ?? H, 0, 0, w, h);
  return c;
}
function jsqrCanvas(c) {
  const d = c.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, c.width, c.height);
  const r = jsQR(d.data, c.width, c.height, { inversionAttempts: "attemptBoth" });
  return r?.data ? [r.data] : [];
}

// Vráti zoznam textov nájdených kódov (môže byť viac).
export async function scanSource(src, { quick = false } = {}) {
  const [W, H] = dims(src);
  if (!W || !H) return [];
  const det = await nativeDetector();
  if (det) {
    try {
      const found = await det.detect(src);
      const t = found.map((b) => b.rawValue).filter(Boolean);
      if (t.length || quick) return t;
    } catch { /* skús jsQR */ }
  }
  const sizes = quick ? [800] : [1600, 1100, 2400, 700];
  for (const max of sizes) {
    const s = Math.min(1, max / Math.max(W, H));
    const r = jsqrCanvas(canvasFrom(src, Math.round(W * s), Math.round(H * s)));
    if (r.length) return r;
  }
  if (quick) return [];
  // malý kód na veľkej fotke/strane: prejdi prekrývajúce sa výrezy
  const tiles = 3, tw = W / tiles * 1.5, th = H / tiles * 1.5;
  for (let iy = 0; iy < tiles; iy++) {
    for (let ix = 0; ix < tiles; ix++) {
      const sx = Math.max(0, Math.min(W - tw, ix * (W - tw) / (tiles - 1)));
      const sy = Math.max(0, Math.min(H - th, iy * (H - th) / (tiles - 1)));
      const s = Math.min(1.5, 1400 / Math.max(tw, th));
      const r = jsqrCanvas(canvasFrom(src, Math.round(tw * s), Math.round(th * s), sx, sy, tw, th));
      if (r.length) return r;
    }
  }
  return [];
}

export function loadImage(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error("Obrázok sa nedá otvoriť.")); };
    img.src = url;
  });
}

let pdfjs = null;
async function loadPdfjs() {
  if (pdfjs) return pdfjs;
  const path = "/pdfjs/pdf.min.mjs";
  pdfjs = await import(/* @vite-ignore */ path);
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";
  return pdfjs;
}

// PDF faktúra: vykresli strany a hľadaj kód
export async function scanPdf(file, onProgress) {
  const lib = await loadPdfjs();
  const task = lib.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    isEvalSupported: false,
    standardFontDataUrl: "/pdfjs/standard_fonts/",
    wasmUrl: "/pdfjs/wasm/",
  });
  const doc = await task.promise;
  const pages = Math.min(doc.numPages, 6);
  try {
    for (let i = 1; i <= pages; i++) {
      onProgress?.(`Hľadám QR kód na strane ${i} z ${doc.numPages}…`);
      const page = await doc.getPage(i);
      for (const target of [2200, 3400]) {
        const vp1 = page.getViewport({ scale: 1 });
        const vp = page.getViewport({ scale: target / Math.max(vp1.width, vp1.height) });
        const c = document.createElement("canvas");
        c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
        const ctx = c.getContext("2d", { willReadFrequently: true });
        ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
        await page.render({ canvasContext: ctx, canvas: c, viewport: vp }).promise;
        const found = await scanSource(c);
        if (found.length) return found;
      }
      page.cleanup();
    }
  } finally {
    await task.destroy?.();
  }
  return [];
}

// Živá kamera
export async function startCamera(video, onFound) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("Prehliadač nepovoľuje kameru – použi Fotka / PDF.");
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
  });
  video.srcObject = stream;
  video.setAttribute("playsinline", "");
  await video.play();
  let stopped = false, busy = false;
  const stop = () => {
    stopped = true;
    stream.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
  };
  const tick = async () => {
    if (stopped) return;
    if (!busy && video.readyState >= 2) {
      busy = true;
      try {
        const W = video.videoWidth, H = video.videoHeight;
        // stred obrazu, kde býva kód
        const side = Math.min(W, H) * 0.8;
        const c = canvasFrom(video, 720, 720, (W - side) / 2, (H - side) / 2, side, side);
        let t = await scanSource(c, { quick: true });
        if (!t.length) t = await scanSource(video, { quick: true });
        if (t.length && !stopped && onFound(t) !== false) { stop(); return; }
      } catch { /* ďalší snímok */ }
      busy = false;
    }
    setTimeout(tick, 120);
  };
  tick();
  return stop;
}
