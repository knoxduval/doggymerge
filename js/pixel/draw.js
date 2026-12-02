// Pixel Studio UI: canvas rendering, pointer drawing, tools, colors, autosave and export.
import {
  SIZES, createImage, getPixel, setPixel, drawLine, floodFill, isEmpty, resizeImage,
  normalizeHex, createHistory, serialize, deserialize,
} from "./model.js";

const IMAGE_KEY = "pixelstudio.image.v1";
const SETTINGS_KEY = "pixelstudio.settings.v1";
const DEFAULT_SIZE = 32;
const RECENT_MAX = 8;
const EXPORT_TARGET_PX = 1024;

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
const state = {
  img: loadImage() || createImage(DEFAULT_SIZE, DEFAULT_SIZE),
  tool: "pencil",
  color: normalizeHex(settings.color) || "#1a1c2c",
  showGrid: settings.showGrid !== false,
  mirror: !!settings.mirror,
  recent: Array.isArray(settings.recent) ? settings.recent.map(normalizeHex).filter(Boolean).slice(0, RECENT_MAX) : [],
  hover: null, // [x, y] under the pointer
  stroke: null, // { pointerId, tool, color, last: [x, y], changed }
};
const history = createHistory();

// ---------- Storage (guarded: storage can be unavailable) ----------
function loadImage() {
  try { return deserialize(localStorage.getItem(IMAGE_KEY)); } catch { return null; }
}
function loadSettings() {
  try { return JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}; } catch { return {}; }
}
let saveTimer;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(IMAGE_KEY, serialize(state.img)); } catch { /* ignore */ }
  }, 250);
}
function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({
      color: state.color, showGrid: state.showGrid, mirror: state.mirror, recent: state.recent,
    }));
  } catch { /* ignore */ }
}

// ---------- Rendering ----------
// A host page can force a theme with data-theme on <html>; otherwise follow the OS.
function isDark() {
  const forced = document.documentElement.dataset.theme;
  if (forced === "dark" || forced === "light") return forced === "dark";
  return matchMedia("(prefers-color-scheme: dark)").matches;
}

function themeColor(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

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
  const { width: W, height: H, pixels } = state.img;
  const cw = canvas.width / W;
  const ch = canvas.height / H;
  const edgeX = (x) => Math.round(x * cw);
  const edgeY = (y) => Math.round(y * ch);
  const dark = isDark();
  const checker = dark ? ["#3a3330", "#2f2926"] : ["#ffffff", "#ebe4de"];

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = pixels[y * W + x];
      ctx.fillStyle = p || checker[(x + y) & 1];
      const x0 = edgeX(x), y0 = edgeY(y);
      ctx.fillRect(x0, y0, edgeX(x + 1) - x0, edgeY(y + 1) - y0);
    }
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
    const outline = (x) => {
      const x0 = edgeX(x), y0 = edgeY(hy);
      ctx.strokeRect(x0 + 1, y0 + 1, edgeX(x + 1) - x0 - 2, edgeY(hy + 1) - y0 - 2);
    };
    ctx.lineWidth = 2;
    ctx.strokeStyle = themeColor("--accent") || "#ff8a3d";
    outline(hx);
    if (state.mirror && (state.tool === "pencil" || state.tool === "eraser")) outline(W - 1 - hx);
  }
}

let frame = 0;
function requestRender() {
  if (frame) return;
  frame = requestAnimationFrame(() => { frame = 0; render(); });
}

// ---------- Pointer drawing ----------
function cellAt(e) {
  const r = canvas.getBoundingClientRect();
  const x = Math.floor(((e.clientX - r.left) / r.width) * state.img.width);
  const y = Math.floor(((e.clientY - r.top) / r.height) * state.img.height);
  return [Math.min(Math.max(x, 0), state.img.width - 1), Math.min(Math.max(y, 0), state.img.height - 1)];
}

function updateCoords() {
  const { width, height } = state.img;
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
    const c = getPixel(state.img, x, y);
    if (c) { setColor(c); setTool("pencil"); } else toast("That pixel is empty");
    return;
  }

  history.push(state.img);
  if (tool === "fill") {
    if (floodFill(state.img, x, y, state.color)) { commit(); rememberColor(state.color); } else history.discard();
    return;
  }

  const color = tool === "eraser" ? null : state.color;
  const changed = drawLine(state.img, x, y, x, y, color, { mirror: state.mirror });
  state.stroke = { pointerId: e.pointerId, tool, color, last: [x, y], changed };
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
    if (drawLine(state.img, s.last[0], s.last[1], cx, cy, s.color, { mirror: state.mirror })) s.changed = true;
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

// Called after every change to the image.
function commit() {
  scheduleSave();
  updateHistoryButtons();
  requestRender();
}

// ---------- History ----------
function applySnapshot(snap) {
  if (!snap) return;
  state.img = createImage(snap.width, snap.height, snap.pixels);
  $("#size-select").value = String(snap.width);
  updateCoords();
  commit();
}
function undo() { if (!state.stroke) applySnapshot(history.undo(state.img)); }
function redo() { if (!state.stroke) applySnapshot(history.redo(state.img)); }
function updateHistoryButtons() {
  $("#undo-btn").disabled = !history.canUndo;
  $("#redo-btn").disabled = !history.canRedo;
}
$("#undo-btn").addEventListener("click", undo);
$("#redo-btn").addEventListener("click", redo);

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
  requestRender();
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
if (!SIZES.includes(state.img.width)) sizeSelect.add(new Option(`${state.img.width} × ${state.img.height}`, String(state.img.width)));
sizeSelect.value = String(state.img.width);
sizeSelect.addEventListener("change", () => {
  const n = Number(sizeSelect.value);
  if (n === state.img.width && n === state.img.height) return;
  if (n < state.img.width && !isEmpty(state.img)) toast("Cropped from the top-left — Undo to restore");
  history.push(state.img);
  state.img = resizeImage(state.img, n, n);
  updateCoords();
  commit();
});

$("#grid-toggle").checked = state.showGrid;
$("#grid-toggle").addEventListener("change", (e) => { state.showGrid = e.target.checked; saveSettings(); requestRender(); });
$("#mirror-toggle").checked = state.mirror;
$("#mirror-toggle").addEventListener("change", (e) => { state.mirror = e.target.checked; saveSettings(); requestRender(); });

$("#clear-btn").addEventListener("click", () => {
  if (isEmpty(state.img)) return;
  history.push(state.img);
  state.img = createImage(state.img.width, state.img.height);
  commit();
  toast("Cleared — Undo brings it back");
});

// ---------- Export ----------
$("#export-btn")?.addEventListener("click", () => {
  const { width: W, height: H, pixels } = state.img;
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
    a.download = `pixel-art-${W}x${H}.png`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    toast(`Saved a ${out.width} × ${out.height} PNG`);
  }, "image/png");
});

// ---------- Keyboard ----------
document.addEventListener("keydown", (e) => {
  if (e.target.closest("input, select, textarea")) return;
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (mod && k === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (mod && k === "y") { e.preventDefault(); redo(); return; }
  if (mod || e.altKey) return;
  const tools = { b: "pencil", p: "pencil", e: "eraser", g: "fill", f: "fill", i: "picker" };
  if (tools[k]) { setTool(tools[k]); return; }
  if (e.key === "#") { $("#grid-toggle").click(); return; }
  if (k === "m") { $("#mirror-toggle").click(); }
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
setColor(state.color);
updateHistoryButtons();
updateCoords();
new ResizeObserver(resizeCanvas).observe(canvas);
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", requestRender);
new MutationObserver(requestRender).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
window.addEventListener("resize", resizeCanvas);
