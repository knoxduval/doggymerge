// Pixel Animation Live UI: canvas rendering, pointer drawing, tools, colors, frames, playback,
// autosave and export.
import {
  BRUSH_SIZES, brushRange, getPixel, setPixel, drawLine, floodFill, normalizeHex,
  createDoc, frameView, editFrame, goToFrame, insertFrame, duplicateFrame, deleteFrame,
  moveFrame, copyFromPrevious, resizeDoc, isDocEmpty, connectedPiece, movePiece, clampPieceOffset, createHistory, serialize, deserialize,
  createSerializeCache, maxFramesFor, maxSizeFor, clampSize, sliderToSize, sizeToSlider,
} from "./model.js";
import { createLive } from "./live.js";
import { analyzeCreature, TYPES } from "./game.js";
import {
  cpuFor, makeFighter, newBattle, playTurn, cpuChooseMove, recordWin, validProgress, counterTypes,
  isBossLevel, SPECIALS, MAX_LEVEL,
} from "./battle.js";
import { openProjectStore, newProjectId, storeErrorMessage, MAX_PROJECT_BYTES } from "./projects.js";

const IMAGE_KEY = "pixelstudio.image.v1";
const SETTINGS_KEY = "pixelstudio.settings.v1";
const DEFAULT_SIZE = 32;
const DEFAULT_FPS = 6;
const RECENT_MAX = 8;
const EXPORT_TARGET_PX = 1024;
const ONION_ALPHA = 0.28;

const PALETTE = [
  "#1a1c2c", "#4a4e5a", "#8b8f99", "#c7cbd1", "#ffffff", "#5d3a26", "#9a6340", "#d8a46b",
  "#7a1f2b", "#d94545", "#ff8a3d", "#ffd23f", "#fff3b0", "#1f6b3a", "#3fb950", "#a7e08a",
  "#2e9c83", "#1d3c8f", "#5b8def", "#9fd3ff", "#7b5bc9", "#d45a9b", "#f4b6c2", "#f1c7a0",
];

const $ = (sel) => document.querySelector(sel);
const canvas = $("#canvas");
const ctx = canvas.getContext("2d");

// ---------- State ----------
const settings = loadSettings();
const saved = loadDoc();
const state = {
  doc: saved?.doc || createDoc(DEFAULT_SIZE, DEFAULT_SIZE),
  fps: clampFps(saved?.data?.fps ?? DEFAULT_FPS),
  tool: "pencil",
  color: normalizeHex(settings.color) || "#1a1c2c",
  showGrid: settings.showGrid !== false,
  mirror: !!settings.mirror,
  onion: settings.onion !== false,
  recent: Array.isArray(settings.recent) ? settings.recent.map(normalizeHex).filter(Boolean).slice(0, RECENT_MAX) : [],
  // Brush thickness for each tool, remembered separately (a thin pencil and a thick eraser).
  sizes: { pencil: validSize(settings.pencilSize), eraser: validSize(settings.eraserSize) },
  hover: null, // [x, y] under the pointer
  stroke: null, // { pointerId, img, color, last: [x, y], changed }
  playing: false,
  playIndex: 0,
  project: validProject(saved?.data?.project), // { id, name } once saved, else null
  dirty: saved ? saved.data.dirty !== false : false, // changes since the last save
};
const history = createHistory();

function validSize(n) {
  return BRUSH_SIZES.includes(n) ? n : 1;
}

function validProject(p) {
  return p && typeof p.id === "string" && typeof p.name === "string" ? { id: p.id, name: p.name } : null;
}

function clampFps(n) {
  return Math.min(24, Math.max(1, Math.round(Number(n)) || DEFAULT_FPS));
}

// ---------- Storage (guarded: storage can be unavailable) ----------
function loadDoc() {
  try { return deserialize(localStorage.getItem(IMAGE_KEY)); } catch { return null; }
}
function loadSettings() {
  try { return JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}; } catch { return {}; }
}
// The working drawing is written to localStorage shortly after each change, at most a
// second late during continuous edits, and straight away when the page is hidden or closed.
let saveTimer = 0;
let firstPending = 0;
const draftCache = createSerializeCache();
let draftWarned = false;
function writeDraft() {
  clearTimeout(saveTimer);
  saveTimer = 0;
  firstPending = 0;
  // The frame being drawn is still changing (and the cache keys on frame identity),
  // so check back once the stroke has finished.
  if (state.stroke) { firstPending = Date.now(); saveTimer = setTimeout(writeDraft, 500); return; }
  try {
    localStorage.setItem(IMAGE_KEY, serialize(state.doc, { fps: state.fps, project: state.project, dirty: state.dirty }, draftCache));
    draftWarned = false;
  } catch {
    // Usually the browser's storage is full: a big, detailed grid can outgrow it.
    if (!draftWarned && typeof toast === "function") {
      draftWarned = true;
      toast("This drawing is too big for the browser to keep as a draft — press Save to keep it");
    }
  }
}
function scheduleSave() {
  const now = Date.now();
  if (!firstPending) firstPending = now;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(writeDraft, now - firstPending > 1000 ? 0 : 250);
}
function flushDraft() {
  if (saveTimer) writeDraft();
}
window.addEventListener("pagehide", flushDraft);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushDraft(); });
function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({
      color: state.color, showGrid: state.showGrid, mirror: state.mirror, onion: state.onion, recent: state.recent,
      liveFacing: settings.liveFacing, watchBg: settings.watchBg, battle: settings.battle, pencilSize: state.sizes.pencil, eraserSize: state.sizes.eraser,
    }));
  } catch { /* ignore */ }
}

// ---------- Colors for rendering ----------
// A host page can force a theme with data-theme on <html>; otherwise follow the OS.
function isDark() {
  const forced = document.documentElement.dataset.theme;
  if (forced === "dark" || forced === "light") return forced === "dark";
  return matchMedia("(prefers-color-scheme: dark)").matches;
}
function themeColor(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
const rgbCache = new Map();
function hexToRgb(hex) {
  let c = rgbCache.get(hex);
  if (!c) {
    const n = parseInt(hex.slice(1), 16);
    c = [n >> 16, (n >> 8) & 255, n & 255];
    rgbCache.set(hex, c);
  }
  return c;
}

// A color as one 32-bit ImageData word (bytes R, G, B, A in memory; little-endian).
const wordCache = new Map();
function hexToWord(hex) {
  let w = wordCache.get(hex);
  if (w === undefined) {
    const [r, g, b] = hexToRgb(hex);
    w = ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
    wordCache.set(hex, w);
  }
  return w;
}

// Draws a frame onto `cnv` at one canvas pixel per square (transparent where empty).
function paintFull(cnv, pixels, W, H) {
  if (cnv.width !== W || cnv.height !== H) { cnv.width = W; cnv.height = H; }
  const c = cnv.getContext("2d");
  const data = c.createImageData(W, H);
  const out = new Uint32Array(data.data.buffer);
  for (let i = 0; i < pixels.length; i++) {
    const p = pixels[i];
    if (p) out[i] = hexToWord(p);
  }
  c.putImageData(data, 0, 0);
  return cnv;
}

// Thumbnails are at most THUMB_MAX pixels across and cached per frame (frames are
// immutable once stored), so the frame strip and playback stay quick on big grids.
const THUMB_MAX = 256;
const thumbCache = new WeakMap();
const scratch = document.createElement("canvas");
function thumbFor(pixels, W, H) {
  let t = thumbCache.get(pixels);
  if (t && t.srcW === W && t.srcH === H) return t;
  t = document.createElement("canvas");
  if (W <= THUMB_MAX && H <= THUMB_MAX) {
    paintFull(t, pixels, W, H);
  } else {
    paintFull(scratch, pixels, W, H);
    const k = THUMB_MAX / Math.max(W, H);
    t.width = Math.max(1, Math.round(W * k));
    t.height = Math.max(1, Math.round(H * k));
    const c = t.getContext("2d");
    c.imageSmoothingQuality = "high";
    c.drawImage(scratch, 0, 0, t.width, t.height);
    scratch.width = scratch.height = 1; // free the big scratch bitmap
  }
  t.srcW = W;
  t.srcH = H;
  thumbCache.set(pixels, t);
  return t;
}

// Draws a frame small (thumbnails and the preview; CSS scales them up).
function paintSmall(cnv, pixels, W = state.doc.width, H = state.doc.height) {
  const t = thumbFor(pixels, W, H);
  if (cnv.width !== t.width || cnv.height !== t.height) { cnv.width = t.width; cnv.height = t.height; }
  const c = cnv.getContext("2d");
  c.clearRect(0, 0, cnv.width, cnv.height);
  c.drawImage(t, 0, 0);
}

// ---------- Main canvas ----------
function resizeCanvas() {
  const dpr = window.devicePixelRatio || 1;
  const size = Math.max(1, Math.round(canvas.clientWidth * dpr));
  if (canvas.width !== size || canvas.height !== size) {
    canvas.width = size;
    canvas.height = size;
  }
  syncView();
  clampView(); // how far you can zoom depends on the canvas size
  updateZoomUi();
  render();
}

// Off-screen canvas holding the picture at one pixel per square.
const buffer = document.createElement("canvas");
const bctx = buffer.getContext("2d");
let bufferData = null;

function render() {
  const { width: W, height: H, frames, current } = state.doc;
  const pixels = frames[current];
  const onion = state.onion && current > 0 ? frames[current - 1] : null;
  syncView();
  // Device pixels per square, and where a square edge lands on screen with the zoom and pan.
  const cw = (canvas.width * view.zoom) / W;
  const ch = (canvas.height * view.zoom) / H;
  const edgeX = (x) => Math.round((x - view.x) * cw);
  const edgeY = (y) => Math.round((y - view.y) * ch);
  const dark = isDark();
  const checker = (dark ? ["#3a3330", "#2f2926"] : ["#ffffff", "#ebe4de"]).map(hexToRgb);

  // Build the whole picture at one pixel per square, then scale it up in one drawImage:
  // fast even for a 1000 × 1000 grid. On big grids the checkerboard squares cover several
  // cells so they stay about 4 screen pixels wide instead of turning into noise.
  if (buffer.width !== W || buffer.height !== H) { buffer.width = W; buffer.height = H; bufferData = null; }
  if (!bufferData) bufferData = bctx.createImageData(W, H);
  const out = new Uint32Array(bufferData.data.buffer);
  const blk = Math.max(1, Math.ceil(4 / cw));
  const word = ([r, g, b]) => ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
  const bg = checker.map(word);
  // Onion skin: the previous frame, faded over the checkerboard, wherever this frame is empty.
  const faded = new Map();
  const fade = (hex, parity) => {
    const key = hex + parity;
    let w = faded.get(key);
    if (w === undefined) {
      const c = hexToRgb(hex), b = checker[parity];
      w = word(c.map((v, k) => Math.round(v * ONION_ALPHA + b[k] * (1 - ONION_ALPHA))));
      faded.set(key, w);
    }
    return w;
  };
  const colParity = new Uint8Array(W);
  for (let x = 0; x < W; x++) colParity[x] = Math.floor(x / blk) & 1;
  for (let y = 0, i = 0; y < H; y++) {
    const rowParity = Math.floor(y / blk) & 1;
    for (let x = 0; x < W; x++, i++) {
      const p = pixels[i];
      if (p) { out[i] = hexToWord(p); continue; }
      const parity = rowParity ^ colParity[x];
      const o = onion && onion[i];
      out[i] = o ? fade(o, parity) : bg[parity];
    }
  }
  bctx.putImageData(bufferData, 0, 0);
  // Only the visible squares are scaled up, from whole-square edges so they line up with the grid.
  const sx = Math.max(0, Math.floor(view.x)), sy = Math.max(0, Math.floor(view.y));
  const ex = Math.min(W, Math.ceil(view.x + W / view.zoom)), ey = Math.min(H, Math.ceil(view.y + H / view.zoom));
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(buffer, sx, sy, ex - sx, ey - sy, edgeX(sx), edgeY(sy), edgeX(ex) - edgeX(sx), edgeY(ey) - edgeY(sy));

  if (state.showGrid && cw >= 6) {
    ctx.strokeStyle = dark ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.12)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = Math.max(1, sx); x <= Math.min(W - 1, ex); x++) { const px = edgeX(x) + 0.5; ctx.moveTo(px, 0); ctx.lineTo(px, canvas.height); }
    for (let y = Math.max(1, sy); y <= Math.min(H - 1, ey); y++) { const py = edgeY(y) + 0.5; ctx.moveTo(0, py); ctx.lineTo(canvas.width, py); }
    ctx.stroke();
  }

  if (state.mirror) {
    ctx.strokeStyle = themeColor("--accent-2") || "#5b8def";
    ctx.lineWidth = Math.max(1, Math.round((window.devicePixelRatio || 1) * 1.5));
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    const mid = edgeX(W / 2);
    ctx.moveTo(mid, 0); ctx.lineTo(mid, canvas.height);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Change location: a dashed box around the piece being moved.
  if (state.stroke?.kind === "relocate") {
    const { box } = state.stroke.piece;
    const [ox, oy] = state.stroke.offset;
    const x0 = edgeX(box.x + ox), y0 = edgeY(box.y + oy);
    ctx.lineWidth = Math.max(2, Math.round((window.devicePixelRatio || 1) * 1.5));
    ctx.strokeStyle = themeColor("--accent") || "#ff8a3d";
    ctx.setLineDash([8, 6]);
    ctx.strokeRect(x0 - 1, y0 - 1, edgeX(box.x + ox + box.w) - x0 + 2, edgeY(box.y + oy + box.h) - y0 + 2);
    ctx.setLineDash([]);
  }

  if (state.hover && !state.stroke && state.tool !== "relocate" && state.tool !== "move") {
    const [hx, hy] = state.hover;
    const brush = state.tool === "pencil" || state.tool === "eraser";
    const [lo, hi] = brushRange(brush ? state.sizes[state.tool] : 1);
    // Outline of the cells the brush would paint, clipped to the canvas.
    const outline = (x0c, x1c) => {
      const ax = Math.max(0, x0c), bx = Math.min(W - 1, x1c);
      const ay = Math.max(0, hy + lo), by = Math.min(H - 1, hy + hi);
      if (ax > bx || ay > by) return;
      const x0 = edgeX(ax), y0 = edgeY(ay);
      ctx.strokeRect(x0 + 1, y0 + 1, edgeX(bx + 1) - x0 - 2, edgeY(by + 1) - y0 - 2);
    };
    ctx.lineWidth = 2;
    ctx.strokeStyle = themeColor("--accent") || "#ff8a3d";
    outline(hx + lo, hx + hi);
    if (state.mirror && brush) outline(W - 1 - (hx + hi), W - 1 - (hx + lo));
  }

  // Keep the current frame's thumbnail (and the paused preview) in step with the drawing.
  // On big grids that waits for the end of a stroke, so drawing stays smooth.
  const live = !(state.stroke && W * H > 65536);
  if (live && frameDirty) { thumbCache.delete(pixels); frameDirty = false; }
  drawMinimap(pixels, W, H, dark);
  if (!live) return;
  const thumb = frameList.children[current]?.querySelector("canvas");
  if (thumb) paintSmall(thumb, pixels);
  if (!state.playing) paintSmall(preview, pixels);
}

// While zoomed in, a small map in the corner shows the whole frame and the part on screen.
const minimap = $("#minimap");
function drawMinimap(pixels, W, H, dark) {
  const zoomed = view.zoom > 1.001;
  minimap.hidden = !zoomed;
  if (!zoomed) return;
  const size = Math.max(1, Math.round((minimap.clientWidth || 96) * (window.devicePixelRatio || 1)));
  if (minimap.width !== size) { minimap.width = size; minimap.height = size; }
  const m = minimap.getContext("2d");
  m.imageSmoothingEnabled = false;
  m.fillStyle = dark ? "#2f2926" : "#f6f1ec";
  m.fillRect(0, 0, size, size);
  m.drawImage(thumbFor(pixels, W, H), 0, 0, size, size);
  const k = size / W;
  const lw = Math.max(2, Math.round(size / 48));
  m.lineWidth = lw;
  m.strokeStyle = themeColor("--accent") || "#ff8a3d";
  m.strokeRect(view.x * k + lw / 2, view.y * k + lw / 2, Math.max(lw, (W / view.zoom) * k - lw), Math.max(lw, (H / view.zoom) * (size / H) - lw));
}
let frameDirty = true; // the current frame changed since its thumbnail was drawn

let frame = 0;
function requestRender() {
  if (frame) return;
  frame = requestAnimationFrame(() => { frame = 0; render(); });
}

// ---------- Zoom & pan ----------
// view.zoom is 1 when the whole grid fits; view.x / view.y is the top-left visible square
// (fractional). Buttons, + / - / 0 keys, Ctrl + scroll (or a trackpad pinch), two-finger
// pinch on touch screens, and the Move tool / middle mouse button for panning.
const view = { zoom: 1, x: 0, y: 0, w: 0, h: 0 };
const ZOOM_STEP = 1.5;
const MAX_SQUARE_PX = 64; // zooming stops when a square is this many CSS pixels wide
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function maxZoom() {
  const css = canvas.clientWidth || 300;
  return Math.max(1, (Math.max(state.doc.width, state.doc.height) * MAX_SQUARE_PX) / css);
}
// A different grid size starts again with the whole grid in view.
function syncView() {
  const { width: W, height: H } = state.doc;
  if (view.w === W && view.h === H) return;
  view.w = W; view.h = H; view.zoom = 1; view.x = 0; view.y = 0;
  updateZoomUi();
}
function clampView() {
  const { width: W, height: H } = state.doc;
  view.zoom = clamp(view.zoom, 1, maxZoom());
  if (view.zoom < 1.001) view.zoom = 1;
  view.x = clamp(view.x, 0, W - W / view.zoom);
  view.y = clamp(view.y, 0, H - H / view.zoom);
}
// Where a screen point falls on the grid, in fractional squares, plus its fraction of the canvas.
function gridPoint(clientX, clientY) {
  const { width: W, height: H } = state.doc;
  const r = canvas.getBoundingClientRect();
  const fx = (clientX - r.left) / r.width, fy = (clientY - r.top) / r.height;
  return { fx, fy, x: view.x + (fx * W) / view.zoom, y: view.y + (fy * H) / view.zoom };
}
// Zooms to `z` keeping the grid point under (clientX, clientY) still; the centre if omitted.
function setZoom(z, clientX, clientY) {
  syncView();
  const { width: W, height: H } = state.doc;
  const r = canvas.getBoundingClientRect();
  const p = gridPoint(clientX ?? r.left + r.width / 2, clientY ?? r.top + r.height / 2);
  view.zoom = clamp(z, 1, maxZoom());
  view.x = p.x - (p.fx * W) / view.zoom;
  view.y = p.y - (p.fy * H) / view.zoom;
  clampView();
  updateZoomUi();
  requestRender();
}
function zoomIn() { setZoom(view.zoom * ZOOM_STEP); }
function zoomOut() { setZoom(view.zoom / ZOOM_STEP); }
function fitView() { setZoom(1); }
function panBy(dxPx, dyPx) {
  const { width: W, height: H } = state.doc;
  const r = canvas.getBoundingClientRect();
  view.x += (dxPx / r.width) * (W / view.zoom);
  view.y += (dyPx / r.height) * (H / view.zoom);
  clampView();
  requestRender();
}
function updateZoomUi() {
  const max = maxZoom();
  $("#zoom-level").textContent = `${Math.round(view.zoom * 100)}%`;
  $("#zoom-in").disabled = view.zoom >= max - 0.001;
  $("#zoom-out").disabled = view.zoom <= 1;
  $("#zoom-level").disabled = view.zoom <= 1;
  canvas.classList.toggle("is-zoomed", view.zoom > 1);
}
$("#zoom-in").addEventListener("click", zoomIn);
$("#zoom-out").addEventListener("click", zoomOut);
$("#zoom-level").addEventListener("click", fitView);

canvas.addEventListener("wheel", (e) => {
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? canvas.clientHeight : 1;
  const dx = e.deltaX * unit, dy = e.deltaY * unit;
  if (e.ctrlKey || e.metaKey) { // Ctrl + scroll, or a trackpad pinch
    e.preventDefault();
    setZoom(view.zoom * Math.exp(-dy * 0.0025), e.clientX, e.clientY);
    return;
  }
  if (view.zoom <= 1) return; // let the page scroll
  e.preventDefault();
  panBy(e.shiftKey ? dy : dx, e.shiftKey ? 0 : dy);
}, { passive: false });

// ---------- Pointer drawing ----------
function cellAt(e) {
  const { width: W, height: H } = state.doc;
  const p = gridPoint(e.clientX, e.clientY);
  return [clamp(Math.floor(p.x), 0, W - 1), clamp(Math.floor(p.y), 0, H - 1)];
}

function updateCoords() {
  const { width, height } = state.doc;
  $("#coords").textContent = state.hover
    ? `${state.hover[0] + 1}, ${state.hover[1] + 1}  ·  ${width} × ${height}`
    : `${width} × ${height}`;
}

const touches = new Map(); // pointerId → { x, y } for each finger on the canvas
let pinch = null; // { d0, z0, ax, ay } while two fingers zoom and pan
let gestureLock = false; // after a pinch, fingers do nothing until they have all lifted
let pan = null; // { pointerId, x, y } while dragging the view
let pendingTap = null; // on touch, fill and pick wait for the finger to lift: it may become a pinch

// Undoes the stroke in progress (a second finger means the first one was starting a pinch).
function cancelStroke() {
  const s = state.stroke;
  if (!s) return;
  state.doc.frames[s.frameIndex] = s.before;
  history.discard();
  state.stroke = null;
  canvas.classList.remove("is-dragging");
  frameDirty = true;
}

function pinchCenter() {
  const [a, b] = [...touches.values()];
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
}
function startPinch() {
  cancelStroke();
  pendingTap = null;
  pan = null;
  const c = pinchCenter();
  const p = gridPoint(c.x, c.y);
  pinch = { d0: c.d, z0: view.zoom, ax: p.x, ay: p.y };
  gestureLock = true;
  state.hover = null;
  requestRender();
}
function movePinch() {
  const { width: W, height: H } = state.doc;
  const c = pinchCenter();
  const r = canvas.getBoundingClientRect();
  view.zoom = clamp((pinch.z0 * c.d) / pinch.d0, 1, maxZoom());
  view.x = pinch.ax - (((c.x - r.left) / r.width) * W) / view.zoom;
  view.y = pinch.ay - (((c.y - r.top) / r.height) * H) / view.zoom;
  clampView();
  updateZoomUi();
  requestRender();
}

function applyTap(tool, x, y) {
  if (tool === "picker") {
    const c = getPixel(frameView(state.doc), x, y);
    if (c) { setColor(c); setTool("pencil"); } else toast("That pixel is empty");
    return;
  }
  history.push(state.doc);
  const img = editFrame(state.doc);
  if (floodFill(img, x, y, state.color)) { commit(); rememberColor(state.color); } else history.discard();
}

canvas.addEventListener("pointerdown", (e) => {
  if (e.pointerType === "touch") {
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 2) { e.preventDefault(); startPinch(); return; }
    if (touches.size > 2 || gestureLock) return;
  }
  if (state.stroke || pan || pendingTap) return;
  const middle = e.button === 1;
  if (e.button !== 0 && e.button !== 2 && !middle) return;
  e.preventDefault();
  if (middle || (state.tool === "move" && e.button === 0)) {
    pan = { pointerId: e.pointerId, x: e.clientX, y: e.clientY };
    canvas.setPointerCapture(e.pointerId);
    canvas.classList.add("is-panning");
    return;
  }
  const [x, y] = cellAt(e);
  const tool = e.button === 2 ? "eraser" : state.tool;
  state.hover = [x, y];

  if (tool === "relocate") {
    // Change location: pick up the connected piece under the pointer and drag it.
    const before = state.doc.frames[state.doc.current];
    const piece = connectedPiece(frameView(state.doc), x, y);
    if (!piece) { toast("Press on a drawn piece, then drag it to change its location"); return; }
    history.push(state.doc);
    editFrame(state.doc);
    state.stroke = {
      kind: "relocate", pointerId: e.pointerId, before, frameIndex: state.doc.current,
      piece, start: [x, y], offset: [0, 0], changed: false,
    };
    canvas.classList.add("is-dragging");
    canvas.setPointerCapture(e.pointerId);
    requestRender();
    return;
  }

  if (tool === "picker" || tool === "fill") {
    if (e.pointerType === "touch") pendingTap = { pointerId: e.pointerId, tool, x, y };
    else applyTap(tool, x, y);
    return;
  }

  const frameIndex = state.doc.current;
  const before = state.doc.frames[frameIndex];
  history.push(state.doc);
  const img = editFrame(state.doc);
  const color = tool === "eraser" ? null : state.color;
  const size = state.sizes[tool];
  const changed = drawLine(img, x, y, x, y, color, { mirror: state.mirror, size });
  state.stroke = { pointerId: e.pointerId, img, color, size, last: [x, y], changed, before, frameIndex };
  frameDirty = true;
  canvas.setPointerCapture(e.pointerId);
  requestRender();
});

canvas.addEventListener("pointermove", (e) => {
  if (touches.has(e.pointerId)) {
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && touches.size >= 2) { movePinch(); return; }
  }
  if (pan) {
    if (e.pointerId !== pan.pointerId) return;
    panBy(pan.x - e.clientX, pan.y - e.clientY);
    pan.x = e.clientX;
    pan.y = e.clientY;
    return;
  }
  if (gestureLock || pendingTap) return;
  const s = state.stroke;
  if (s && e.pointerId !== s.pointerId) return;
  const [x, y] = cellAt(e);
  if (!s) {
    if (e.pointerType !== "touch" && (!state.hover || state.hover[0] !== x || state.hover[1] !== y)) {
      state.hover = [x, y];
      updateCoords();
      requestRender();
    }
    return;
  }
  if (s.kind === "relocate") {
    const { width: W, height: H } = state.doc;
    const [dx, dy] = clampPieceOffset(s.piece.box, W, H, x - s.start[0], y - s.start[1]);
    if (dx !== s.offset[0] || dy !== s.offset[1]) {
      s.offset = [dx, dy];
      s.changed = dx !== 0 || dy !== 0;
      state.doc.frames[s.frameIndex] = movePiece(s.before, W, s.piece.cells, dx, dy);
      frameDirty = true;
    }
    state.hover = [x, y];
    updateCoords();
    requestRender();
    return;
  }
  // Coalesced events give every sample since the last frame, for smoother fast strokes.
  const samples = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
  for (const ev of samples.length ? samples : [e]) {
    const [cx, cy] = cellAt(ev);
    if (cx === s.last[0] && cy === s.last[1]) continue;
    if (drawLine(s.img, s.last[0], s.last[1], cx, cy, s.color, { mirror: state.mirror, size: s.size })) s.changed = true;
    s.last = [cx, cy];
  }
  frameDirty = true;
  state.hover = [x, y];
  updateCoords();
  requestRender();
});

function endStroke(e) {
  const s = state.stroke;
  if (!s || e.pointerId !== s.pointerId) return;
  state.stroke = null;
  canvas.classList.remove("is-dragging");
  if (s.changed) {
    commit();
    if (s.color) rememberColor(s.color);
  } else {
    if (s.kind === "relocate") state.doc.frames[s.frameIndex] = s.before; // nothing moved
    history.discard();
  }
  if (e.pointerType === "touch") state.hover = null;
  requestRender();
}
function endPointer(e) {
  if (touches.delete(e.pointerId)) {
    if (pinch && touches.size < 2) pinch = null;
    if (!touches.size) gestureLock = false;
  }
  if (pan && e.pointerId === pan.pointerId) {
    pan = null;
    canvas.classList.remove("is-panning");
    return;
  }
  if (pendingTap && e.pointerId === pendingTap.pointerId) {
    const t = pendingTap;
    pendingTap = null;
    if (e.type === "pointerup") applyTap(t.tool, t.x, t.y);
    state.hover = null;
    requestRender();
    return;
  }
  endStroke(e);
}
canvas.addEventListener("pointerup", endPointer);
canvas.addEventListener("pointercancel", endPointer);
canvas.addEventListener("pointerleave", () => {
  if (state.stroke) return;
  state.hover = null;
  updateCoords();
  requestRender();
});
canvas.addEventListener("contextmenu", (e) => e.preventDefault());

// Called after every change to the document.
function commit() {
  frameDirty = true;
  markDirty();
  scheduleSave();
  updateHistoryButtons();
  requestRender();
}

// ---------- History ----------
function applySnapshot(snap) {
  if (!snap) return;
  state.doc = snap;
  showSize(snap.width);
  updateCoords();
  renderFrames();
  commit();
}
function undo() { if (!state.stroke) applySnapshot(history.undo(state.doc)); }
function redo() { if (!state.stroke) applySnapshot(history.redo(state.doc)); }
function updateHistoryButtons() {
  $("#undo-btn").disabled = !history.canUndo;
  $("#redo-btn").disabled = !history.canRedo;
}
$("#undo-btn").addEventListener("click", undo);
$("#redo-btn").addEventListener("click", redo);

// ---------- Frames ----------
const frameList = $("#frames");

function renderFrames() {
  const { frames, current } = state.doc;
  frameList.replaceChildren(...frames.map((pixels, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "frame-thumb";
    b.setAttribute("role", "option");
    b.setAttribute("aria-selected", String(i === current));
    b.setAttribute("aria-label", `Frame ${i + 1}`);
    const c = document.createElement("canvas");
    paintSmall(c, pixels);
    const n = document.createElement("span");
    n.className = "frame-num";
    n.textContent = i + 1;
    b.append(c, n);
    b.addEventListener("click", () => selectFrame(i));
    return b;
  }));
  updateFrameControls();
  frameList.children[current]?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function updateFrameControls() {
  const { frames, current } = state.doc;
  const last = current === frames.length - 1;
  $("#frame-label").textContent = `Frame ${current + 1} of ${frames.length}`;
  $("#prev-frame").disabled = current === 0;
  const next = $("#next-frame");
  next.title = last ? "Add a new frame (→)" : "Next frame (→)";
  next.classList.toggle("is-add", last);
  $("#move-left").disabled = current === 0;
  $("#same-btn").disabled = current === 0;
  $("#move-right").disabled = last;
}

function selectFrame(i) {
  if (state.stroke) return;
  goToFrame(state.doc, i);
  for (const [j, el] of [...frameList.children].entries()) el.setAttribute("aria-selected", String(j === state.doc.current));
  frameList.children[state.doc.current]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  updateFrameControls();
  scheduleSave();
  requestRender();
}

// Runs a frame operation as one undoable step.
function frameAction(fn) {
  if (state.stroke) return;
  history.push(state.doc);
  if (fn() === false) { history.discard(); return; }
  renderFrames();
  commit();
}

function nextFrame() {
  const { frames, current } = state.doc;
  if (current < frames.length - 1) { selectFrame(current + 1); return; }
  frameAction(() => {
    if (insertFrame(state.doc)) return true;
    frameLimitToast();
    return false;
  });
}
function frameLimitToast() {
  const { width: W, height: H } = state.doc;
  const n = maxFramesFor(W, H);
  toast(n < 120 ? `A ${W} × ${H} grid can have up to ${n} frames — a smaller grid can have more`
    : `That's the limit of ${n} frames`);
}
function prevFrame() { selectFrame(state.doc.current - 1); }

$("#next-frame").addEventListener("click", nextFrame);
$("#prev-frame").addEventListener("click", prevFrame);
$("#dup-frame").addEventListener("click", () => frameAction(() => {
  if (duplicateFrame(state.doc)) return true;
  frameLimitToast();
  return false;
}));
function sameAsLast() {
  const { frames, current } = state.doc;
  if (current === 0) { toast("This is the first frame, so there's nothing before it"); return; }
  const hadDrawing = frames[current].some((p) => p !== null);
  let copied = false;
  frameAction(() => (copied = copyFromPrevious(state.doc)));
  if (!copied) toast("This frame already matches the last one");
  else if (hadDrawing) toast("Replaced with the last frame — Undo brings yours back");
}
$("#same-btn").addEventListener("click", sameAsLast);
$("#move-left").addEventListener("click", () => frameAction(() => moveFrame(state.doc, -1)));
$("#move-right").addEventListener("click", () => frameAction(() => moveFrame(state.doc, 1)));
// Deletes the selected frame after asking. With one frame left it is cleared instead.
let deleting = false;
async function confirmDeleteFrame() {
  if (state.stroke || deleting) return;
  const { frames, current } = state.doc;
  const single = frames.length === 1;
  if (single && isDocEmpty(state.doc)) { toast("This frame is already empty"); return; }
  if (state.playing) setPlaying(false);
  deleting = true;
  const yes = await ask("Are you Sure You Want to delete this Frame?", [
    { label: "No", value: false, focus: true },
    { label: "Yes", value: true, kind: "danger" },
  ], { preview: frames[current], caption: `Frame ${current + 1} of ${frames.length}` });
  deleting = false;
  if (!yes) return;
  frameAction(() => deleteFrame(state.doc));
  toast(single ? "Frame cleared — Undo brings it back" : "Frame deleted — Undo brings it back");
}
$("#del-frame").addEventListener("click", confirmDeleteFrame);

// ---------- Playback ----------
const preview = $("#preview");
let playTimer = 0;

function showPlayFrame() {
  const { frames } = state.doc;
  state.playIndex %= frames.length;
  paintSmall(preview, frames[state.playIndex]);
  for (const [j, el] of [...frameList.children].entries()) el.classList.toggle("is-playing", j === state.playIndex);
}

function startTimer() {
  clearInterval(playTimer);
  playTimer = setInterval(() => { state.playIndex++; showPlayFrame(); }, 1000 / state.fps);
}

function setPlaying(on) {
  state.playing = on;
  const btn = $("#play-btn");
  btn.textContent = on ? "⏸ Pause" : "▶ Play";
  btn.setAttribute("aria-pressed", String(on));
  if (on) {
    if (state.doc.frames.length < 2) toast("Tap Next ▶ to add more frames to animate");
    state.playIndex = 0;
    showPlayFrame();
    startTimer();
  } else {
    clearInterval(playTimer);
    for (const el of frameList.children) el.classList.remove("is-playing");
    requestRender();
  }
}

$("#play-btn").addEventListener("click", () => setPlaying(!state.playing));
preview.addEventListener("click", () => setPlaying(!state.playing));

const fpsInput = $("#fps");
function showFps() { $("#fps-out").textContent = `${state.fps} fps`; }
fpsInput.value = String(state.fps);
showFps();
fpsInput.addEventListener("input", () => setFps(fpsInput.value));

$("#onion-toggle").checked = state.onion;
$("#onion-toggle").addEventListener("change", (e) => { state.onion = e.target.checked; saveSettings(); requestRender(); });

// ---------- Tools ----------
const toolButtons = [...document.querySelectorAll("[data-tool]")];
function setTool(tool) {
  state.tool = tool;
  for (const b of toolButtons) {
    const on = b.dataset.tool === tool;
    b.classList.toggle("is-active", on);
    b.setAttribute("aria-pressed", String(on));
  }
  canvas.style.cursor = tool === "picker" ? "copy" : tool === "fill" ? "cell" : tool === "move" ? "grab" : tool === "relocate" ? "move" : "crosshair";
  if (tool === "move" && view.zoom <= 1) toast("Zoom in first (+ or pinch), then drag to move around");
  updateSizes();
  requestRender();
}

// ---------- Brush size ----------
// The picker shows the size of the active brush (pencil or eraser). With fill or pick
// selected, choosing a size switches back to the pencil.
const sizeBox = $("#sizes");
const brushTool = () => (state.tool === "eraser" ? "eraser" : "pencil");

function renderSizes() {
  for (const n of BRUSH_SIZES) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "size-btn";
    b.dataset.size = String(n);
    b.setAttribute("role", "radio");
    b.setAttribute("aria-label", `${n} pixel${n === 1 ? "" : "s"}`);
    b.title = `${n} px`;
    const dot = document.createElement("span");
    dot.className = "size-dot";
    dot.style.setProperty("--d", `${Math.min(22, 3 + n * 3)}px`);
    b.append(dot);
    b.addEventListener("click", () => setSize(n));
    sizeBox.append(b);
  }
  updateSizes();
}

function updateSizes() {
  const tool = brushTool();
  const active = state.tool === "pencil" || state.tool === "eraser";
  const label = tool === "eraser" ? "Eraser size" : "Pencil size";
  $("#sizes-label").textContent = active ? (tool === "eraser" ? "Eraser" : "Pencil") : "Size";
  sizeBox.setAttribute("aria-label", label);
  sizeBox.classList.toggle("is-idle", !active);
  for (const b of sizeBox.querySelectorAll(".size-btn")) {
    const on = Number(b.dataset.size) === state.sizes[tool];
    b.setAttribute("aria-checked", String(on));
    b.tabIndex = on ? 0 : -1;
  }
}

function setSize(n) {
  if (state.tool !== "pencil" && state.tool !== "eraser") setTool("pencil");
  state.sizes[brushTool()] = validSize(n);
  updateSizes();
  saveSettings();
  requestRender();
}

// Steps the active brush thinner (-1) or thicker (+1).
function stepSize(dir) {
  const i = BRUSH_SIZES.indexOf(state.sizes[brushTool()]);
  const n = BRUSH_SIZES[Math.min(BRUSH_SIZES.length - 1, Math.max(0, i + dir))];
  setSize(n);
  toast(`${brushTool() === "eraser" ? "Eraser" : "Pencil"} size ${n}`);
}
for (const b of toolButtons) b.addEventListener("click", () => setTool(b.dataset.tool));

// ---------- Colors ----------
function swatch(color) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "swatch";
  b.style.background = color;
  b.dataset.color = color;
  b.setAttribute("role", "option");
  b.setAttribute("aria-label", color);
  b.title = color;
  b.addEventListener("click", () => {
    setColor(color);
    if (state.tool === "eraser" || state.tool === "picker") setTool("pencil");
  });
  return b;
}

function renderSwatches() {
  $("#palette").replaceChildren(...PALETTE.map(swatch));
  $("#recent").replaceChildren(...state.recent.map(swatch));
  markSelectedSwatch();
}

function markSelectedSwatch() {
  for (const s of document.querySelectorAll(".swatch")) {
    s.setAttribute("aria-selected", String(s.dataset.color === state.color));
  }
}

function setColor(hex, { fromInput = false } = {}) {
  const c = normalizeHex(hex);
  if (!c) return;
  state.color = c;
  $("#color-preview").style.background = c;
  $("#color-input").value = c;
  if (!fromInput) $("#hex-input").value = c;
  $("#hex-input").removeAttribute("aria-invalid");
  markSelectedSwatch();
  saveSettings();
}

function rememberColor(c) {
  state.recent = [c, ...state.recent.filter((r) => r !== c)].slice(0, RECENT_MAX);
  $("#recent").replaceChildren(...state.recent.map(swatch));
  markSelectedSwatch();
  saveSettings();
}

$("#color-input").addEventListener("input", (e) => setColor(e.target.value));
$("#hex-input").addEventListener("input", (e) => {
  const c = normalizeHex(e.target.value);
  if (c) setColor(c, { fromInput: true });
  else e.target.setAttribute("aria-invalid", "true");
});
$("#hex-input").addEventListener("blur", (e) => { e.target.value = state.color; e.target.removeAttribute("aria-invalid"); });

// ---------- Canvas settings ----------
// Grid size: a slider from 10 × 10 to 300 × 300, plus a box to type an exact number.
// While dragging, every size is made from the grid as it was when the drag started, so
// going smaller and back again doesn't lose the drawing; letting go makes it one undo step.
const sizeRange = $("#size-range");
const sizeInput = $("#size-input");
let resizeBase = null; // the document before this drag
let pendingSize = 0;
let sizeRaf = 0;
let limitWarned = false;

function showSize(n) {
  sizeRange.value = String(sizeToSlider(n));
  sizeRange.setAttribute("aria-valuetext", `${n} by ${n} squares`);
  sizeInput.value = String(n);
  $("#size-y").textContent = String(n);
}

function previewSize(n) {
  if (state.stroke) return;
  if (!resizeBase) { resizeBase = state.doc; limitWarned = false; }
  const limit = maxSizeFor(resizeBase.frames.length);
  if (n > limit) {
    n = limit;
    if (!limitWarned) {
      limitWarned = true;
      toast(`With ${resizeBase.frames.length} frames, the biggest grid is ${limit} × ${limit}`);
    }
  }
  sizeInput.value = String(n);
  $("#size-y").textContent = String(n);
  if (n === state.doc.width && n === state.doc.height) return;
  state.doc = n === resizeBase.width && n === resizeBase.height ? resizeBase : resizeDoc(resizeBase, n, n);
  updateCoords();
  requestRender();
}

function commitSize() {
  cancelAnimationFrame(sizeRaf);
  sizeRaf = 0;
  if (pendingSize) { previewSize(pendingSize); pendingSize = 0; }
  const base = resizeBase;
  resizeBase = null;
  if (!base) return;
  showSize(state.doc.width);
  if (state.doc === base) return;
  history.push(base);
  if (state.doc.width < base.width && !isDocEmpty(base)) toast("Cropped from the top-left — Undo to restore");
  renderFrames();
  commit();
}

showSize(state.doc.width);
sizeRange.addEventListener("input", () => {
  pendingSize = sliderToSize(Number(sizeRange.value));
  sizeInput.value = String(pendingSize);
  if (!sizeRaf) {
    sizeRaf = requestAnimationFrame(() => {
      sizeRaf = 0;
      if (pendingSize) { previewSize(pendingSize); pendingSize = 0; }
    });
  }
});
sizeRange.addEventListener("change", commitSize);
sizeInput.addEventListener("change", () => {
  if (state.stroke) { showSize(state.doc.width); return; }
  pendingSize = 0;
  previewSize(clampSize(sizeInput.value));
  commitSize();
});
sizeInput.addEventListener("keydown", (e) => { if (e.key === "Enter") sizeInput.blur(); });

$("#grid-toggle").checked = state.showGrid;
$("#grid-toggle").addEventListener("change", (e) => { state.showGrid = e.target.checked; saveSettings(); requestRender(); });
$("#mirror-toggle").checked = state.mirror;
$("#mirror-toggle").addEventListener("change", (e) => { state.mirror = e.target.checked; saveSettings(); requestRender(); });

$("#clear-btn").addEventListener("click", () => {
  const { doc } = state;
  if (doc.frames[doc.current].every((p) => p === null)) return;
  history.push(doc);
  doc.frames[doc.current] = new Array(doc.width * doc.height).fill(null);
  commit();
  toast("Frame cleared — Undo brings it back");
});

// ---------- Export (current frame as PNG; absent where downloads are blocked) ----------
$("#export-btn")?.addEventListener("click", () => {
  const { width: W, height: H, pixels } = frameView(state.doc);
  const scale = Math.max(1, Math.floor(EXPORT_TARGET_PX / Math.max(W, H)));
  const out = document.createElement("canvas");
  out.width = W * scale;
  out.height = H * scale;
  const octx = out.getContext("2d");
  octx.imageSmoothingEnabled = false;
  octx.drawImage(paintFull(document.createElement("canvas"), pixels, W, H), 0, 0, out.width, out.height);
  out.toBlob((blob) => {
    if (!blob) { toast("Couldn't create the image"); return; }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `pixel-art-${W}x${H}-frame${state.doc.current + 1}.png`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    toast(`Saved a ${out.width} × ${out.height} PNG`);
  }, "image/png");
});

// ---------- Projects: save, favorites, new ----------
const storeReady = openProjectStore();

function markDirty() {
  state.dirty = true;
  updateSaveState();
}

function updateSaveState() {
  $("#project-name").textContent = state.project?.name || "Untitled";
  const el = $("#save-state");
  el.textContent = !state.project ? "Not saved yet" : state.dirty ? "Unsaved changes" : "Saved ✓";
  el.classList.toggle("is-saved", !!state.project && !state.dirty);
}

// Replaces what's on screen with another document (opened project or new blank one).
function loadDocument(doc, { project = null, fps = state.fps } = {}) {
  setPlaying(false);
  state.doc = doc;
  state.fps = clampFps(fps);
  state.project = project;
  state.dirty = false;
  state.playIndex = 0;
  history.clear();
  fpsInput.value = String(state.fps);
  showFps();
  showSize(doc.width);
  renderFrames();
  updateCoords();
  updateHistoryButtons();
  updateSaveState();
  scheduleSave();
  requestRender();
}

// ----- Small dialogs (the page can't use alert/confirm/prompt) -----
function openDialog(d) {
  if (!d.open) d.showModal();
}

// Asks a question; resolves the chosen button's value, or null if dismissed.
// Optional `preview` (a frame's pixels) and `caption` show a picture of what the question is about.
function ask(text, buttons, { preview = null, caption = "" } = {}) {
  const d = $("#ask-dialog");
  $("#ask-text").textContent = text;
  $("#ask-preview").hidden = !preview;
  if (preview) {
    paintSmall($("#ask-canvas"), preview);
    $("#ask-caption").textContent = caption;
  }
  return new Promise((resolve) => {
    const done = (v) => { d.removeEventListener("close", onClose); d.close(); resolve(v); };
    const onClose = () => done(null);
    let focusBtn = null;
    $("#ask-actions").replaceChildren(...buttons.map(({ label, value, kind = "ghost", focus = false }) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `btn btn-${kind}`;
      b.textContent = label;
      b.addEventListener("click", () => done(value));
      if (focus) focusBtn = b;
      return b;
    }));
    d.addEventListener("close", onClose);
    openDialog(d);
    (focusBtn || d.querySelector(".btn-primary, .btn-danger"))?.focus();
  });
}

// Asks for a project name; resolves the trimmed name, or null if cancelled.
function askName(initial, title = "Save project") {
  const d = $("#name-dialog");
  const input = $("#name-input");
  $("#name-title").textContent = title;
  input.value = initial;
  return new Promise((resolve) => {
    const finish = (v) => {
      $("#name-form").removeEventListener("submit", onSubmit);
      $("#name-cancel").removeEventListener("click", onCancel);
      d.removeEventListener("close", onCancel);
      if (d.open) d.close();
      resolve(v);
    };
    const onSubmit = (e) => {
      e.preventDefault();
      const v = input.value.trim();
      if (v) finish(v.slice(0, 40)); else input.focus();
    };
    const onCancel = () => finish(null);
    $("#name-form").addEventListener("submit", onSubmit);
    $("#name-cancel").addEventListener("click", onCancel);
    d.addEventListener("close", onCancel);
    openDialog(d);
    input.focus();
    input.select();
  });
}

async function suggestName() {
  try {
    const names = new Set((await (await storeReady).list()).map((p) => p.name));
    for (let i = 1; ; i++) {
      const n = i === 1 ? "My pixel art" : `My pixel art ${i}`;
      if (!names.has(n)) return n;
    }
  } catch {
    return "My pixel art";
  }
}

let saving = false;
// Saves the current drawing as a project. Asks for a name the first time (or when renaming).
// Resolves true once saved.
async function saveProject({ rename = false } = {}) {
  if (saving || state.stroke) return false;
  let name = state.project?.name;
  if (!state.project || rename) {
    name = await askName(name || (await suggestName()), rename ? "Rename project" : "Save project");
    if (!name) return false;
  }
  const data = serialize(state.doc, { fps: state.fps });
  if (data.length > MAX_PROJECT_BYTES) {
    toast("This animation is too big to save. Try fewer frames or a smaller size.");
    return false;
  }
  const project = { id: state.project?.id || newProjectId(), name };
  saving = true;
  const btn = $("#save-btn");
  btn.disabled = true;
  btn.textContent = "Saving…";
  try {
    const store = await storeReady;
    await store.save({ ...project, updatedAt: Date.now(), data });
    state.project = project;
    state.dirty = false;
    updateSaveState();
    scheduleSave();
    toast(`Saved “${name}”`);
    return true;
  } catch (e) {
    toast(storeErrorMessage(e));
    return false;
  } finally {
    saving = false;
    btn.disabled = false;
    btn.textContent = "💾 Save";
  }
}

// Before replacing the drawing: offers to save unsaved work. Resolves true to go ahead.
async function confirmLeave() {
  const blank = !state.project && isDocEmpty(state.doc);
  if (!state.dirty || blank) return true;
  const name = state.project?.name;
  const choice = await ask(
    name ? `Save your changes to “${name}” first?` : "Save this drawing first? Otherwise it will be lost.",
    [
      { label: "Cancel", value: "cancel" },
      { label: "Don't save", value: "discard" },
      { label: "Save", value: "save", kind: "primary" },
    ],
  );
  if (choice === "save") return saveProject();
  return choice === "discard";
}

async function newProject() {
  if (!(await confirmLeave())) return;
  $("#projects-dialog").close();
  loadDocument(createDoc(state.doc.width, state.doc.height), { fps: DEFAULT_FPS });
  toast("New animation started");
}

async function openProject(p) {
  if (state.project?.id === p.id && !state.dirty) { $("#projects-dialog").close(); return; }
  if (!(await confirmLeave())) return;
  const parsed = deserialize(p.data);
  if (!parsed) { toast("That project couldn't be opened"); return; }
  $("#projects-dialog").close();
  loadDocument(parsed.doc, { project: { id: p.id, name: p.name }, fps: parsed.data.fps ?? DEFAULT_FPS });
  toast(`Opened “${p.name}”`);
}

async function deleteProject(p) {
  const choice = await ask(`Delete “${p.name}”? This can't be undone.`, [
    { label: "Cancel", value: false },
    { label: "Delete", value: true, kind: "danger" },
  ]);
  if (!choice) return;
  try {
    await (await storeReady).remove(p.id);
    if (state.project?.id === p.id) {
      state.project = null; // the drawing stays on screen, now unsaved
      markDirty();
      scheduleSave();
    }
    toast(`Deleted “${p.name}”`);
  } catch (e) {
    toast(storeErrorMessage(e));
  }
  refreshProjects();
}

const dateFmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function projectCard(p) {
  const parsed = deserialize(p.data);
  const li = document.createElement("li");
  li.className = "project-card";
  const open = document.createElement("button");
  open.type = "button";
  open.className = "project-open";
  open.setAttribute("aria-label", `Open ${p.name}`);
  const thumb = document.createElement("canvas");
  thumb.className = "project-thumb";
  if (parsed) paintSmall(thumb, parsed.doc.frames[0], parsed.doc.width, parsed.doc.height);
  const name = document.createElement("span");
  name.className = "project-title";
  name.textContent = p.name;
  const meta = document.createElement("span");
  meta.className = "project-meta";
  const frames = parsed?.doc.frames.length ?? 0;
  meta.textContent = parsed
    ? `${parsed.doc.width}×${parsed.doc.height} · ${frames} frame${frames === 1 ? "" : "s"}`
    : "Can't be read";
  const when = document.createElement("span");
  when.className = "project-meta";
  when.textContent = p.updatedAt ? dateFmt.format(new Date(p.updatedAt)) : "";
  open.append(thumb, name, meta, when);
  open.addEventListener("click", () => openProject(p));
  if (state.project?.id === p.id) {
    li.classList.add("is-current");
    const tag = document.createElement("span");
    tag.className = "project-tag";
    tag.textContent = "Open now";
    li.append(tag);
  }
  const del = document.createElement("button");
  del.type = "button";
  del.className = "project-delete";
  del.textContent = "🗑️";
  del.title = `Delete ${p.name}`;
  del.setAttribute("aria-label", `Delete ${p.name}`);
  del.addEventListener("click", () => deleteProject(p));
  li.append(open, del);
  return li;
}

let listToken = 0;
async function refreshProjects() {
  const token = ++listToken;
  const status = $("#projects-status");
  status.textContent = "Loading your projects…";
  $("#projects-empty").hidden = true;
  try {
    const store = await storeReady;
    $("#projects-note").textContent = store.kind === "cloud"
      ? "Saved to your Claude account. Only you can see them."
      : "Saved in this browser.";
    const list = await store.list();
    if (token !== listToken) return;
    status.textContent = "";
    $("#project-list").replaceChildren(...list.map(projectCard));
    $("#projects-empty").hidden = list.length > 0;
  } catch (e) {
    if (token !== listToken) return;
    status.textContent = storeErrorMessage(e);
  }
}

$("#save-btn").addEventListener("click", () => saveProject());
$("#project-name").addEventListener("click", () => saveProject({ rename: !!state.project }));
$("#favorites-btn").addEventListener("click", () => {
  if (state.playing) setPlaying(false);
  openDialog($("#projects-dialog"));
  refreshProjects();
});
$("#projects-close").addEventListener("click", () => $("#projects-dialog").close());
$("#new-project-btn").addEventListener("click", newProject);
$("#new-anim-btn").addEventListener("click", newProject);
// Clicking the dim backdrop closes the favorites sheet.
$("#projects-dialog").addEventListener("click", (e) => {
  const d = e.currentTarget;
  if (e.target !== d) return;
  const r = d.getBoundingClientRect();
  const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
  if (!inside) d.close();
});

// ---------- Live ----------
const liveDialog = $("#live-dialog");
const live = createLive(liveDialog);

function openLive() {
  if (state.stroke) return;
  if (isDocEmpty(state.doc)) { toast("Draw something first, then press Live"); return; }
  if (state.playing) setPlaying(false);
  openDialog(liveDialog);
  live.start(state.doc, { frame: state.doc.current, facing: settings.liveFacing === -1 ? -1 : 1 });
}
$("#live-btn").addEventListener("click", openLive);
$("#live-close").addEventListener("click", () => liveDialog.close());
liveDialog.addEventListener("close", () => live.stop());
for (const b of liveDialog.querySelectorAll("[data-live-mode]")) {
  b.addEventListener("click", () => live.setMode(b.dataset.liveMode));
}
$("#live-turn").addEventListener("click", () => {
  settings.liveFacing = live.turnAround();
  saveSettings();
});

// ---------- Game Mode ----------
// Shows the drawing as a creature card. Its Power and Toughness come from how it looks
// (see game.js), so changing the drawing changes them; the card says what changed.
const gameDialog = $("#game-dialog");
let lastCreature = null; // { power, toughness, key } from the last time, to show what changed

function openGame() {
  if (state.stroke || gameDialog.open) return;
  const c = analyzeCreature(state.doc, { name: state.project?.name || "" });
  if (!c) { toast("Draw something first, then press Game Mode"); return; }
  if (state.playing) setPlaying(false);
  const { width: W, height: H } = state.doc;
  $("#game-card").dataset.type = c.type;
  $("#game-name").textContent = c.name;
  $("#game-type").textContent = `${c.typeInfo.emoji} ${c.typeInfo.label}`;
  $("#game-ability").textContent = c.typeInfo.ability;

  // The art is the drawing cropped to what's drawn, scaled up crisply.
  const art = $("#game-canvas");
  const { x, y, w, h } = c.box;
  const full = paintFull(document.createElement("canvas"), state.doc.frames[c.frame], W, H);
  art.width = w;
  art.height = h;
  const actx = art.getContext("2d");
  actx.clearRect(0, 0, w, h);
  actx.drawImage(full, x, y, w, h, 0, 0, w, h);
  const target = Math.min(300, window.innerWidth - 120) * 0.82;
  let k = target / Math.max(w, h);
  if (k >= 1) k = Math.min(40, Math.floor(k)); // whole pixels per square when it fits
  art.style.width = `${w * k}px`;
  art.style.height = `${h * k}px`;

  const key = state.project?.id || "draft";
  const prev = lastCreature && lastCreature.key === key ? lastCreature : null;
  const showStat = (id, value, before) => {
    const el = $(id);
    el.textContent = String(value);
    el.classList.remove("is-new");
    void el.offsetWidth; // restart the pop animation
    el.classList.add("is-new");
    el.title = before === undefined || before === value ? "" : `Was ${before}`;
  };
  showStat("#game-power", c.power, prev?.power);
  showStat("#game-tough", c.toughness, prev?.toughness);
  const list = (id, reasons) => $(id).replaceChildren(...reasons.map((r) => {
    const li = document.createElement("li");
    const b = document.createElement("b");
    b.textContent = `+${r.points}`;
    li.append(b, ` ${r.text}`);
    return li;
  }));
  list("#game-power-why", c.powerReasons);
  list("#game-tough-why", c.toughnessReasons);

  const diff = (v, b) => (v > b ? `+${v - b}` : `${v - b}`);
  const changes = [];
  if (prev && prev.power !== c.power) changes.push(`Power ${diff(c.power, prev.power)}`);
  if (prev && prev.toughness !== c.toughness) changes.push(`Toughness ${diff(c.toughness, prev.toughness)}`);
  $("#game-tip").textContent = changes.length
    ? `Your changes did this: ${changes.join(", ")} since last time.`
    : "Change your drawing and press Game Mode again: bigger, spikier, more colorful or more solid drawings get different stats.";
  lastCreature = { power: c.power, toughness: c.toughness, key };
  openDialog(gameDialog);
}
$("#game-btn").addEventListener("click", openGame);
$("#game-close").addEventListener("click", () => gameDialog.close());
$("#game-battle").addEventListener("click", () => { gameDialog.close(); openLadder(); });

// ---------- Battles ----------
// Your creature (from Game Mode) against CPU creatures from Lv 1 to Lv 100. Progress
// (your creature's level and the highest unlocked CPU) is kept in this browser and shared
// by all your drawings, so you can redraw a stronger creature and keep climbing.
const ladderDialog = $("#ladder-dialog");
const battleDialog = $("#battle-dialog");
const progress = () => validProgress(settings.battle);
const fmtStat = (n) => String(Math.max(1, Math.round(n)));
const typeLabel = (t) => `${TYPES[t].emoji} ${TYPES[t].label}`;

// Draws pixels cropped to `box` onto a canvas at one pixel per square.
function paintCrop(cnv, pixels, W, H, box = { x: 0, y: 0, w: W, h: H }) {
  const full = paintFull(document.createElement("canvas"), pixels, W, H);
  cnv.width = box.w;
  cnv.height = box.h;
  const c = cnv.getContext("2d");
  c.clearRect(0, 0, box.w, box.h);
  c.drawImage(full, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
}
// Scales a sprite canvas to fit `px` CSS pixels, in whole pixels per square when it can.
function fitSprite(cnv, px) {
  let k = px / Math.max(cnv.width, cnv.height);
  if (k >= 1) k = Math.floor(k);
  cnv.style.width = `${cnv.width * k}px`;
  cnv.style.height = `${cnv.height * k}px`;
}

function yourCreature() {
  const c = analyzeCreature(state.doc, { name: state.project?.name || "" });
  return c && { ...c, level: progress().level };
}

function openLadder() {
  if (state.stroke) return;
  const me = yourCreature();
  if (!me) { toast("Draw something first, then press Game Mode"); return; }
  if (state.playing) setPlaying(false);
  const p = progress();
  paintCrop($("#ladder-you-art"), state.doc.frames[me.frame], state.doc.width, state.doc.height, me.box);
  $("#ladder-you-name").textContent = `${me.name} · Lv ${p.level}`;
  $("#ladder-you-stats").textContent = `${typeLabel(me.type)} · ⚔️ ${me.power} 🛡️ ${me.toughness}` +
    (p.level > 1 ? ` (+${((p.level - 1) * 0.06).toFixed(1)} from levels)` : "") + (p.champion ? " · 🏆 Champion" : "");
  const next = p.champion ? MAX_LEVEL : p.unlocked;
  const cpu = cpuFor(next);
  paintCrop($("#ladder-next-art"), cpu.art.pixels, cpu.art.width, cpu.art.height);
  $("#ladder-next-label").textContent = p.champion ? "Rematch the champion" : isBossLevel(next) ? "Next up · 👑 Boss" : "Next up";
  $("#ladder-next-name").textContent = `Lv ${next} ${cpu.name}`;
  $("#ladder-next-stats").textContent = `${typeLabel(cpu.type)} · ⚔️ ${fmtStat(cpu.power)} 🛡️ ${fmtStat(cpu.toughness)}`;
  $("#ladder-fight").textContent = "Fight!";
  $("#ladder-fight").onclick = () => startBattle(next);

  $("#ladder-grid").replaceChildren(...Array.from({ length: MAX_LEVEL }, (_, i) => {
    const L = i + 1;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ladder-cell";
    b.setAttribute("role", "listitem");
    b.textContent = String(L);
    const beaten = L < p.unlocked || (L === MAX_LEVEL && p.champion);
    const locked = L > p.unlocked;
    b.disabled = locked;
    b.classList.toggle("is-beaten", beaten);
    b.classList.toggle("is-next", L === p.unlocked && !p.champion);
    b.classList.toggle("is-boss", isBossLevel(L));
    const c = cpuFor(L);
    b.title = locked ? `Lv ${L} — locked` : `Lv ${L} ${c.name} (${TYPES[c.type].label})${beaten ? " — beaten" : ""}`;
    b.setAttribute("aria-label", b.title);
    b.addEventListener("click", () => startBattle(L));
    return b;
  }));
  openDialog(ladderDialog);
  ladderDialog.querySelector(".is-next")?.scrollIntoView({ block: "nearest" });
}
$("#ladder-close").addEventListener("click", () => ladderDialog.close());

const bt = { battle: null, level: 1, busy: false, shown: { you: 0, cpu: 0 }, token: 0 };
const sideOf = (f) => (f === bt.battle.you ? "you" : "cpu");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function layoutBattle() {
  const col = $("#fighter-you");
  const stage = col.querySelector(".fighter-stage");
  const px = Math.max(48, Math.min(col.clientWidth * 0.9, stage.clientHeight * 0.85, 320));
  fitSprite($("#you-sprite"), px);
  fitSprite($("#cpu-sprite"), px);
}

function renderFighter(side) {
  const f = bt.battle[side];
  const hp = Math.max(0, Math.min(f.maxHp, bt.shown[side]));
  const frac = hp / f.maxHp;
  const fill = $(`#${side}-hp-fill`);
  fill.style.width = `${frac * 100}%`;
  fill.classList.toggle("is-mid", frac <= 0.5 && frac > 0.2);
  fill.classList.toggle("is-low", frac <= 0.2);
  $(`#${side}-hp`).textContent = `${Math.round(hp)} / ${f.maxHp}`;
  const icons = [];
  if (f.burn) icons.push("🔥");
  if (f.shield) icons.push("🛡️".repeat(f.shield));
  if (f.hex) icons.push("🌀");
  if (f.stunned) icons.push("💫");
  if (f.dodge) icons.push("👻");
  $(`#${side}-status`).textContent = icons.join(" ");
}

function updateMoves() {
  const you = bt.battle.you;
  const ready = you.cooldown === 0;
  const sp = SPECIALS[you.type];
  $("#special-name").textContent = `✨ ${sp.name}`;
  $("#special-note").textContent = ready ? sp.text : `Ready in ${you.cooldown} turn${you.cooldown === 1 ? "" : "s"}`;
  for (const b of $("#battle-moves").querySelectorAll(".move-btn")) {
    b.disabled = bt.busy || bt.battle.over || (b.dataset.move === "special" && !ready);
  }
  $("#battle-turn").textContent = `Turn ${bt.battle.turn}`;
}

function startBattle(level) {
  const me = yourCreature();
  if (!me) return;
  const p = progress();
  if (level > p.unlocked) return;
  ladderDialog.close();
  const cpuInfo = cpuFor(level);
  bt.level = level;
  bt.token++;
  bt.busy = false;
  bt.battle = newBattle(
    makeFighter({ name: me.name, type: me.type, power: me.power, toughness: me.toughness, level: p.level }),
    makeFighter({ name: cpuInfo.name, type: cpuInfo.type, power: cpuInfo.power, toughness: cpuInfo.toughness, level, cpu: true }),
  );
  bt.shown = { you: bt.battle.you.maxHp, cpu: bt.battle.cpu.maxHp };

  paintCrop($("#you-sprite"), state.doc.frames[me.frame], state.doc.width, state.doc.height, me.box);
  paintCrop($("#cpu-sprite"), cpuInfo.art.pixels, cpuInfo.art.width, cpuInfo.art.height);
  $("#you-name").textContent = me.name;
  $("#you-lv").textContent = `Lv ${p.level}`;
  $("#you-type").textContent = `${typeLabel(me.type)} · ⚔️ ${me.power} 🛡️ ${me.toughness}`;
  $("#cpu-name").textContent = cpuInfo.name;
  $("#cpu-lv").textContent = `Lv ${level}`;
  $("#cpu-type").textContent = `${typeLabel(cpuInfo.type)} · ⚔️ ${fmtStat(cpuInfo.power)} 🛡️ ${fmtStat(cpuInfo.toughness)}`;
  $("#battle-title").textContent = `${cpuInfo.boss ? "👑 Boss · " : ""}Lv ${level}${level === MAX_LEVEL ? " · Final battle" : ""}`;
  for (const id of ["#fighter-you", "#fighter-cpu"]) $(id).className = "fighter";
  $("#battle-result").hidden = true;
  renderFighter("you");
  renderFighter("cpu");
  updateMoves();
  say(`${cpuInfo.boss ? "👑 Boss battle! " : ""}The Lv ${level} ${cpuInfo.name} wants to fight. What will ${me.name} do?`);
  openDialog(battleDialog);
  requestAnimationFrame(layoutBattle);
}

function say(text) { $("#battle-log").textContent = text; }

function floatNum(side, text, kind = "") {
  const stage = $(`#fighter-${side} .fighter-stage`);
  const el = document.createElement("span");
  el.className = `float-num ${kind}`;
  el.textContent = text;
  stage.append(el);
  setTimeout(() => el.remove(), 1000);
}
function flash(side, cls, ms = 450) {
  const el = $(`#fighter-${side}`);
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
  setTimeout(() => el.classList.remove(cls), ms);
}

async function showEvent(e, token) {
  if (token !== bt.token) return;
  const who = sideOf(e.who);
  const target = e.target ? sideOf(e.target) : who;
  if (e.kind === "hit") {
    flash(who, "is-lunge", 350);
    await wait(170);
    bt.shown[target] -= e.amount;
    flash(target, "is-hurt", 400);
    floatNum(target, `-${e.amount}`, e.crit ? "is-crit" : "");
    const notes = [];
    if (e.crit) notes.push("Critical hit!");
    if (e.mult > 1) notes.push(`${TYPES[e.who.type].label} is strong against ${TYPES[e.target.type].label}!`);
    if (e.mult < 1) notes.push(`${TYPES[e.target.type].label} resists ${TYPES[e.who.type].label}…`);
    say(`${e.who.name} hits for ${e.amount}! ${notes.join(" ")}`.trim());
  } else if (e.kind === "heal") {
    bt.shown[who] += e.amount;
    floatNum(who, `+${e.amount}`, "is-heal");
    say(`${e.who.name} recovers ${e.amount} HP.`);
  } else if (e.kind === "burn") {
    bt.shown[who] -= e.amount;
    flash(who, "is-hurt", 400);
    floatNum(who, `-${e.amount}`);
    say(e.text);
  } else if (e.kind === "miss") {
    flash(who, "is-lunge", 350);
    flash(target, "is-dodge", 450);
    say(e.text);
  } else if (e.kind === "faint") {
    $(`#fighter-${who}`).classList.add("is-fainted");
    say(e.text);
  } else {
    if (e.special) flash(who, "is-special", 600);
    say(e.text);
  }
  renderFighter("you");
  renderFighter("cpu");
  await wait(e.kind === "status" && !e.special ? 650 : 850);
}

async function chooseMove(move) {
  if (!bt.battle || bt.busy || bt.battle.over) return;
  if (move === "special" && bt.battle.you.cooldown > 0) return;
  bt.busy = true;
  updateMoves();
  const token = bt.token;
  const events = playTurn(bt.battle, move, cpuChooseMove(bt.battle));
  for (const e of events) await showEvent(e, token);
  if (token !== bt.token) return;
  bt.busy = false;
  if (bt.battle.over) { endBattle(); return; }
  updateMoves();
  say(`What will ${bt.battle.you.name} do?`);
}
for (const b of $("#battle-moves").querySelectorAll(".move-btn")) b.addEventListener("click", () => chooseMove(b.dataset.move));

function endBattle() {
  updateMoves();
  const won = bt.battle.winner === "you";
  const L = bt.level;
  const lines = [];
  const actions = [];
  const button = (label, kind, fn) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `btn btn-${kind}`;
    b.textContent = label;
    b.addEventListener("click", fn);
    actions.push(b);
    return b;
  };
  if (won) {
    const r = recordWin(settings.battle, L);
    settings.battle = r.progress;
    saveSettings();
    $("#result-title").textContent = L === MAX_LEVEL ? "🏆 Champion!" : "🎉 You win!";
    lines.push(L === MAX_LEVEL ? `You beat the Lv ${MAX_LEVEL} ${bt.battle.cpu.name}. Your creature is the champion!` : `${bt.battle.you.name} beat the Lv ${L} ${bt.battle.cpu.name}.`);
    if (r.leveledUp) lines.push(`Your creature grew to Lv ${r.progress.level}! (+0.06 Power and Toughness per level)`);
    if (r.unlockedNew) lines.push(`Lv ${r.progress.unlocked} is unlocked.`);
    if (L < MAX_LEVEL) button(`Next: Lv ${L + 1} ▶`, "primary", () => startBattle(L + 1));
  } else {
    $("#result-title").textContent = "💥 You lost";
    const counters = counterTypes(bt.battle.cpu.type).map((t) => TYPES[t].label);
    lines.push(`The Lv ${L} ${bt.battle.cpu.name} was too strong this time.`);
    lines.push(`Tip: Defend when you're low, save your special for a big moment, or redraw a stronger creature` +
      (counters.length ? ` — ${counters.join(" or ")} types hit ${TYPES[bt.battle.cpu.type].label} extra hard.` : "."));
    button("Try again", "primary", () => startBattle(L));
  }
  button("Ladder", "ghost", () => { battleDialog.close(); openLadder(); });
  button("Back to drawing", "ghost", () => battleDialog.close());
  $("#result-text").textContent = lines.join("\n");
  $("#result-actions").replaceChildren(...actions);
  $("#battle-result").hidden = false;
  actions[0].focus();
}

function leaveBattle() {
  battleDialog.close();
}
$("#battle-leave").addEventListener("click", leaveBattle);
battleDialog.addEventListener("close", () => { bt.token++; bt.busy = false; });
window.addEventListener("resize", () => { if (battleDialog.open) layoutBattle(); });
battleDialog.addEventListener("keydown", (e) => {
  const moves = { 1: "attack", 2: "defend", 3: "special", a: "attack", d: "defend", s: "special" };
  const m = moves[e.key.toLowerCase()];
  if (m && $("#battle-result").hidden) { e.preventDefault(); chooseMove(m); }
});

// ---------- See Animation (full screen) ----------
const watchDialog = $("#watch-dialog");
const watchCanvas = $("#watch-canvas");
const watchFps = $("#watch-fps");
const watch = { index: 0, playing: true, timer: 0, fullscreen: false };

// Largest size that fits the screen; whole device pixels per square when possible, so
// every square is the same size.
function layoutWatch() {
  const { width: W, height: H } = state.doc;
  const stage = $("#watch-stage");
  const cs = getComputedStyle(stage);
  const availW = stage.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const availH = stage.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  const dpr = window.devicePixelRatio || 1;
  let k = Math.max(0.01, Math.min(availW / W, availH / H));
  if (Math.floor(k * dpr) >= 1) k = Math.floor(k * dpr) / dpr;
  watchCanvas.style.width = `${W * k}px`;
  watchCanvas.style.height = `${H * k}px`;
}
function showWatchFrame() {
  const { frames, width: W, height: H } = state.doc;
  watch.index = ((watch.index % frames.length) + frames.length) % frames.length;
  paintFull(watchCanvas, frames[watch.index], W, H);
  $("#watch-frame").textContent = frames.length > 1 ? `Frame ${watch.index + 1} of ${frames.length}` : "Only 1 frame";
}
function setWatchPlaying(on) {
  watch.playing = on;
  clearInterval(watch.timer);
  if (on) watch.timer = setInterval(() => { watch.index++; showWatchFrame(); }, 1000 / state.fps);
  const b = $("#watch-play");
  b.textContent = on ? "⏸ Pause" : "▶ Play";
  b.setAttribute("aria-pressed", String(on));
}
function showWatchBg() {
  const dark = watchDialog.dataset.bg === "dark";
  $("#watch-bg").textContent = dark ? "☀️ Light" : "🌙 Dark";
}
function setFps(n) {
  state.fps = clampFps(n);
  fpsInput.value = watchFps.value = String(state.fps);
  showFps();
  $("#watch-fps-out").textContent = `${state.fps} fps`;
  if (state.playing) startTimer();
  if (watch.playing && watchDialog.open) setWatchPlaying(true);
  markDirty();
  scheduleSave();
}

function openWatch() {
  if (state.stroke || watchDialog.open) return;
  if (isDocEmpty(state.doc)) { toast("Draw something first, then press See Animation"); return; }
  if (state.playing) setPlaying(false);
  watchDialog.dataset.bg = settings.watchBg === "dark" ? "dark" : "light";
  showWatchBg();
  watchFps.value = String(state.fps);
  $("#watch-fps-out").textContent = `${state.fps} fps`;
  watch.index = 0;
  openDialog(watchDialog);
  layoutWatch();
  showWatchFrame();
  setWatchPlaying(state.doc.frames.length > 1);
  if (state.doc.frames.length < 2) toast("Tap Next ▶ to add more frames to animate");
  // Real full screen where the browser allows it; otherwise the dialog still fills the window.
  watch.fullscreen = false;
  try {
    const req = watchDialog.requestFullscreen?.({ navigationUI: "hide" });
    if (req) req.then(() => { watch.fullscreen = true; }, () => {});
  } catch { /* not allowed here */ }
}
function closeWatch() {
  if (watchDialog.open) watchDialog.close();
}
watchDialog.addEventListener("close", () => {
  clearInterval(watch.timer);
  if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
});
// Leaving full screen (Esc, or the browser's own control) also closes the player.
document.addEventListener("fullscreenchange", () => {
  if (document.fullscreenElement) { requestAnimationFrame(layoutWatch); return; }
  if (watch.fullscreen && watchDialog.open) closeWatch();
  watch.fullscreen = false;
});
window.addEventListener("resize", () => { if (watchDialog.open) layoutWatch(); });
$("#see-btn").addEventListener("click", openWatch);
$("#watch-close").addEventListener("click", closeWatch);
$("#watch-play").addEventListener("click", () => setWatchPlaying(!watch.playing));
watchCanvas.addEventListener("click", () => setWatchPlaying(!watch.playing));
watchFps.addEventListener("input", () => setFps(watchFps.value));
$("#watch-bg").addEventListener("click", () => {
  watchDialog.dataset.bg = watchDialog.dataset.bg === "dark" ? "light" : "dark";
  settings.watchBg = watchDialog.dataset.bg;
  saveSettings();
  showWatchBg();
});
watchDialog.addEventListener("keydown", (e) => {
  if (e.target.closest("input")) return;
  if (e.key === " ") { e.preventDefault(); setWatchPlaying(!watch.playing); return; }
  if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
    e.preventDefault();
    setWatchPlaying(false);
    watch.index += e.key === "ArrowRight" ? 1 : -1;
    showWatchFrame();
  }
});

// ---------- Keyboard ----------
document.addEventListener("keydown", (e) => {
  if (document.querySelector("dialog[open]")) return;
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (mod && k === "s") { e.preventDefault(); saveProject(); return; }
  if (e.target.closest("input, select, textarea")) return;
  if (mod && k === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (mod && k === "y") { e.preventDefault(); redo(); return; }
  if (mod || e.altKey) return;
  if (e.key === "ArrowRight" || e.key === ".") { e.preventDefault(); nextFrame(); return; }
  if (e.key === "ArrowLeft" || e.key === ",") { e.preventDefault(); prevFrame(); return; }
  if (e.key === "Backspace" || e.key === "Delete") { e.preventDefault(); confirmDeleteFrame(); return; }
  if (e.key === " " && !e.target.closest("button")) { e.preventDefault(); setPlaying(!state.playing); return; }
  if (e.key === "+" || e.key === "=") { zoomIn(); return; }
  if (e.key === "-" || e.key === "_") { zoomOut(); return; }
  if (e.key === "0") { fitView(); return; }
  const tools = { b: "pencil", p: "pencil", e: "eraser", g: "fill", f: "fill", i: "picker", h: "move", r: "relocate" };
  if (tools[k]) { setTool(tools[k]); return; }
  if (e.key === "#") { $("#grid-toggle").click(); return; }
  if (k === "m") { $("#mirror-toggle").click(); return; }
  if (k === "o") { $("#onion-toggle").click(); return; }
  if (k === "l") { sameAsLast(); return; }
  if (k === "v") { openLive(); return; }
  if (k === "a") { openWatch(); return; }
  if (k === "c") { openGame(); return; }
  if (k === "x") { openLadder(); return; }
  if (e.key === "[") { stepSize(-1); return; }
  if (e.key === "]") { stepSize(1); }
});

// ---------- Toast ----------
let toastTimer;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2500);
}

// ---------- Start ----------
renderSwatches();
renderSizes();
setColor(state.color);
renderFrames();
updateHistoryButtons();
updateCoords();
updateSaveState();
new ResizeObserver(resizeCanvas).observe(canvas);
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", requestRender);
new MutationObserver(requestRender).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
window.addEventListener("resize", resizeCanvas);
