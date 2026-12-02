// Pixel Animation Live UI: canvas rendering, pointer drawing, tools, colors, frames, playback,
// autosave and export.
import {
  SIZES, BRUSH_SIZES, brushRange, getPixel, setPixel, drawLine, floodFill, normalizeHex,
  createDoc, frameView, editFrame, goToFrame, insertFrame, duplicateFrame, deleteFrame,
  moveFrame, copyFromPrevious, resizeDoc, isDocEmpty, createHistory, serialize, deserialize, MAX_FRAMES,
} from "./model.js";
import { createLive } from "./live.js";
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
function writeDraft() {
  clearTimeout(saveTimer);
  saveTimer = 0;
  firstPending = 0;
  try {
    localStorage.setItem(IMAGE_KEY, serialize(state.doc, { fps: state.fps, project: state.project, dirty: state.dirty }));
  } catch { /* ignore */ }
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
      liveFacing: settings.liveFacing, pencilSize: state.sizes.pencil, eraserSize: state.sizes.eraser,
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

// Draws a frame at 1 canvas pixel per cell (thumbnails and the preview; CSS scales them up).
function paintSmall(cnv, pixels, W = state.doc.width, H = state.doc.height) {
  if (cnv.width !== W || cnv.height !== H) { cnv.width = W; cnv.height = H; }
  const c = cnv.getContext("2d");
  const data = c.createImageData(W, H);
  for (let i = 0; i < pixels.length; i++) {
    const p = pixels[i];
    if (!p) continue;
    const [r, g, b] = hexToRgb(p);
    data.data.set([r, g, b, 255], i * 4);
  }
  c.putImageData(data, 0, 0);
}

// ---------- Main canvas ----------
function resizeCanvas() {
  const dpr = window.devicePixelRatio || 1;
  const size = Math.max(1, Math.round(canvas.clientWidth * dpr));
  if (canvas.width !== size || canvas.height !== size) {
    canvas.width = size;
    canvas.height = size;
  }
  render();
}

function render() {
  const { width: W, height: H, frames, current } = state.doc;
  const pixels = frames[current];
  const onion = state.onion && current > 0 ? frames[current - 1] : null;
  const cw = canvas.width / W;
  const ch = canvas.height / H;
  const edgeX = (x) => Math.round(x * cw);
  const edgeY = (y) => Math.round(y * ch);
  const dark = isDark();
  const checker = dark ? ["#3a3330", "#2f2926"] : ["#ffffff", "#ebe4de"];
  const cell = (x, y) => {
    const x0 = edgeX(x), y0 = edgeY(y);
    ctx.fillRect(x0, y0, edgeX(x + 1) - x0, edgeY(y + 1) - y0);
  };

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = pixels[y * W + x];
      ctx.fillStyle = p || checker[(x + y) & 1];
      cell(x, y);
    }
  }

  // Onion skin: the previous frame, faded, wherever this frame is still empty.
  if (onion) {
    ctx.globalAlpha = ONION_ALPHA;
    for (let i = 0; i < onion.length; i++) {
      if (!onion[i] || pixels[i]) continue;
      ctx.fillStyle = onion[i];
      cell(i % W, (i / W) | 0);
    }
    ctx.globalAlpha = 1;
  }

  if (state.showGrid && cw >= 6) {
    ctx.strokeStyle = dark ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.12)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 1; x < W; x++) { const px = edgeX(x) + 0.5; ctx.moveTo(px, 0); ctx.lineTo(px, canvas.height); }
    for (let y = 1; y < H; y++) { const py = edgeY(y) + 0.5; ctx.moveTo(0, py); ctx.lineTo(canvas.width, py); }
    ctx.stroke();
  }

  if (state.mirror) {
    ctx.strokeStyle = themeColor("--accent-2") || "#5b8def";
    ctx.lineWidth = Math.max(1, Math.round((window.devicePixelRatio || 1) * 1.5));
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    const mid = Math.round(canvas.width / 2);
    ctx.moveTo(mid, 0); ctx.lineTo(mid, canvas.height);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  if (state.hover && !state.stroke) {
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
  const thumb = frameList.children[current]?.querySelector("canvas");
  if (thumb) paintSmall(thumb, pixels);
  if (!state.playing) paintSmall(preview, pixels);
}

let frame = 0;
function requestRender() {
  if (frame) return;
  frame = requestAnimationFrame(() => { frame = 0; render(); });
}

// ---------- Pointer drawing ----------
function cellAt(e) {
  const { width: W, height: H } = state.doc;
  const r = canvas.getBoundingClientRect();
  const x = Math.floor(((e.clientX - r.left) / r.width) * W);
  const y = Math.floor(((e.clientY - r.top) / r.height) * H);
  return [Math.min(Math.max(x, 0), W - 1), Math.min(Math.max(y, 0), H - 1)];
}

function updateCoords() {
  const { width, height } = state.doc;
  $("#coords").textContent = state.hover
    ? `${state.hover[0] + 1}, ${state.hover[1] + 1}  ·  ${width} × ${height}`
    : `${width} × ${height}`;
}

canvas.addEventListener("pointerdown", (e) => {
  if (state.stroke) return; // ignore a second finger mid-stroke
  if (e.button !== 0 && e.button !== 2) return;
  e.preventDefault();
  const [x, y] = cellAt(e);
  const tool = e.button === 2 ? "eraser" : state.tool;
  state.hover = [x, y];

  if (tool === "picker") {
    const c = getPixel(frameView(state.doc), x, y);
    if (c) { setColor(c); setTool("pencil"); } else toast("That pixel is empty");
    return;
  }

  history.push(state.doc);
  const img = editFrame(state.doc);
  if (tool === "fill") {
    if (floodFill(img, x, y, state.color)) { commit(); rememberColor(state.color); } else history.discard();
    return;
  }

  const color = tool === "eraser" ? null : state.color;
  const size = state.sizes[tool];
  const changed = drawLine(img, x, y, x, y, color, { mirror: state.mirror, size });
  state.stroke = { pointerId: e.pointerId, img, color, size, last: [x, y], changed };
  canvas.setPointerCapture(e.pointerId);
  requestRender();
});

canvas.addEventListener("pointermove", (e) => {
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
  // Coalesced events give every sample since the last frame, for smoother fast strokes.
  const samples = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
  for (const ev of samples.length ? samples : [e]) {
    const [cx, cy] = cellAt(ev);
    if (cx === s.last[0] && cy === s.last[1]) continue;
    if (drawLine(s.img, s.last[0], s.last[1], cx, cy, s.color, { mirror: state.mirror, size: s.size })) s.changed = true;
    s.last = [cx, cy];
  }
  state.hover = [x, y];
  updateCoords();
  requestRender();
});

function endStroke(e) {
  const s = state.stroke;
  if (!s || e.pointerId !== s.pointerId) return;
  state.stroke = null;
  if (s.changed) {
    commit();
    if (s.color) rememberColor(s.color);
  } else {
    history.discard();
  }
  if (e.pointerType === "touch") state.hover = null;
  requestRender();
}
canvas.addEventListener("pointerup", endStroke);
canvas.addEventListener("pointercancel", endStroke);
canvas.addEventListener("pointerleave", () => {
  if (state.stroke) return;
  state.hover = null;
  updateCoords();
  requestRender();
});
canvas.addEventListener("contextmenu", (e) => e.preventDefault());

// Called after every change to the document.
function commit() {
  markDirty();
  scheduleSave();
  updateHistoryButtons();
  requestRender();
}

// ---------- History ----------
function applySnapshot(snap) {
  if (!snap) return;
  state.doc = snap;
  $("#size-select").value = String(snap.width);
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
    toast(`That's the limit of ${MAX_FRAMES} frames`);
    return false;
  });
}
function prevFrame() { selectFrame(state.doc.current - 1); }

$("#next-frame").addEventListener("click", nextFrame);
$("#prev-frame").addEventListener("click", prevFrame);
$("#dup-frame").addEventListener("click", () => frameAction(() => {
  if (duplicateFrame(state.doc)) return true;
  toast(`That's the limit of ${MAX_FRAMES} frames`);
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
fpsInput.addEventListener("input", () => {
  state.fps = clampFps(fpsInput.value);
  showFps();
  if (state.playing) startTimer();
  markDirty();
  scheduleSave();
});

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
  canvas.style.cursor = tool === "picker" ? "copy" : tool === "fill" ? "cell" : "crosshair";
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
const sizeSelect = $("#size-select");
for (const s of SIZES) sizeSelect.add(new Option(`${s} × ${s}`, String(s)));
if (!SIZES.includes(state.doc.width)) sizeSelect.add(new Option(`${state.doc.width} × ${state.doc.height}`, String(state.doc.width)));
sizeSelect.value = String(state.doc.width);
sizeSelect.addEventListener("change", () => {
  const n = Number(sizeSelect.value);
  if (n === state.doc.width && n === state.doc.height) return;
  if (n < state.doc.width && !isDocEmpty(state.doc)) toast("Cropped from the top-left — Undo to restore");
  history.push(state.doc);
  state.doc = resizeDoc(state.doc, n, n);
  updateCoords();
  renderFrames();
  commit();
});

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
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = pixels[y * W + x];
      if (!p) continue;
      octx.fillStyle = p;
      octx.fillRect(x * scale, y * scale, scale, scale);
    }
  }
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
  if (![...sizeSelect.options].some((o) => o.value === String(doc.width))) {
    sizeSelect.add(new Option(`${doc.width} × ${doc.height}`, String(doc.width)));
  }
  sizeSelect.value = String(doc.width);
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
  const tools = { b: "pencil", p: "pencil", e: "eraser", g: "fill", f: "fill", i: "picker" };
  if (tools[k]) { setTool(tools[k]); return; }
  if (e.key === "#") { $("#grid-toggle").click(); return; }
  if (k === "m") { $("#mirror-toggle").click(); return; }
  if (k === "o") { $("#onion-toggle").click(); return; }
  if (k === "l") { sameAsLast(); return; }
  if (k === "v") { openLive(); return; }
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
