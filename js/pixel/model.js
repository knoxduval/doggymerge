// Pixel image model: a width × height grid where each cell is a "#rrggbb" color
// string or null (transparent). Pure functions, no DOM, so it can be tested in Node.

export const SIZES = [16, 24, 32, 48, 64];
// The grid-size slider runs from MIN_SIZE to MAX_SIZE squares on each side.
export const MIN_SIZE = 10;
export const MAX_SIZE = 300;
// Saves from before the slider topped out at 300 can be up to 1000 squares wide and still open.
export const MAX_LOAD_SIZE = 1000;
export const MAX_HISTORY = 100;

export function clampSize(n) {
  return Math.min(MAX_SIZE, Math.max(MIN_SIZE, Math.round(Number(n)) || MIN_SIZE));
}

// The slider is logarithmic so small grids (where most pixel art lives) get most of its
// travel: position 0..SLIDER_STEPS maps to MIN_SIZE..MAX_SIZE.
export const SLIDER_STEPS = 1000;
export function sliderToSize(pos) {
  const t = Math.min(1, Math.max(0, pos / SLIDER_STEPS));
  return clampSize(MIN_SIZE * (MAX_SIZE / MIN_SIZE) ** t);
}
export function sizeToSlider(size) {
  return Math.round((Math.log(clampSize(size) / MIN_SIZE) / Math.log(MAX_SIZE / MIN_SIZE)) * SLIDER_STEPS);
}

export function createImage(width, height, pixels) {
  const n = width * height;
  const data = pixels && pixels.length === n ? pixels.slice() : new Array(n).fill(null);
  return { width, height, pixels: data };
}

export function inBounds(img, x, y) {
  return x >= 0 && y >= 0 && x < img.width && y < img.height;
}

export function getPixel(img, x, y) {
  return inBounds(img, x, y) ? img.pixels[y * img.width + x] : undefined;
}

// Returns true if the pixel changed.
export function setPixel(img, x, y, color) {
  if (!inBounds(img, x, y)) return false;
  const i = y * img.width + x;
  if (img.pixels[i] === color) return false;
  img.pixels[i] = color;
  return true;
}

// Every grid cell on the straight line from (x0, y0) to (x1, y1), inclusive (Bresenham).
// Used to fill the gaps between pointer events during a fast stroke.
export function linePoints(x0, y0, x1, y1) {
  const points = [];
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    points.push([x0, y0]);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x0 += sx; }
    if (e2 <= dx) { err += dx; y0 += sy; }
  }
  return points;
}

export const BRUSH_SIZES = [1, 2, 3, 4, 6];

// The square a brush of `size` covers around a cell: offsets lo..hi on each axis.
// Even sizes lean toward the bottom-right, like most pixel editors.
export function brushRange(size = 1) {
  const lo = -Math.floor((Math.max(1, size) - 1) / 2) || 0; // || 0 avoids -0
  return [lo, lo + Math.max(1, size) - 1];
}

// Draws a line of `color` with a square brush `size` cells wide, optionally mirrored
// across the vertical center line. Returns true if anything changed.
export function drawLine(img, x0, y0, x1, y1, color, { mirror = false, size = 1 } = {}) {
  const [lo, hi] = brushRange(size);
  let changed = false;
  for (const [x, y] of linePoints(x0, y0, x1, y1)) {
    for (let dy = lo; dy <= hi; dy++) {
      for (let dx = lo; dx <= hi; dx++) {
        if (setPixel(img, x + dx, y + dy, color)) changed = true;
        if (mirror && setPixel(img, img.width - 1 - (x + dx), y + dy, color)) changed = true;
      }
    }
  }
  return changed;
}

// Paint-bucket fill of the 4-connected region of same-colored pixels around (x, y).
// Returns the number of pixels changed.
export function floodFill(img, x, y, color) {
  if (!inBounds(img, x, y)) return 0;
  const { width, height, pixels } = img;
  const target = pixels[y * width + x];
  if (target === color) return 0;
  const stack = [y * width + x];
  let count = 0;
  while (stack.length) {
    const i = stack.pop();
    if (pixels[i] !== target) continue;
    pixels[i] = color;
    count++;
    const px = i % width;
    const py = (i - px) / width;
    if (px > 0) stack.push(i - 1);
    if (px < width - 1) stack.push(i + 1);
    if (py > 0) stack.push(i - width);
    if (py < height - 1) stack.push(i + width);
  }
  return count;
}

export function isEmpty(img) {
  return img.pixels.every((p) => p === null);
}

// Copies the image onto a new grid size, anchored at the top-left corner.
export function resizeImage(img, width, height) {
  const out = createImage(width, height);
  for (let y = 0; y < Math.min(height, img.height); y++) {
    for (let x = 0; x < Math.min(width, img.width); x++) {
      out.pixels[y * width + x] = img.pixels[y * img.width + x];
    }
  }
  return out;
}

// Normalizes user color input to lowercase "#rrggbb", or null if it isn't a hex color.
export function normalizeHex(value) {
  if (typeof value !== "string") return null;
  let v = value.trim().toLowerCase();
  if (!v.startsWith("#")) v = "#" + v;
  if (/^#[0-9a-f]{3}$/.test(v)) v = "#" + [...v.slice(1)].map((c) => c + c).join("");
  return /^#[0-9a-f]{6}$/.test(v) ? v : null;
}

// ---------- Animation document ----------
// A document is a stack of same-sized frames: { width, height, frames: [pixels], current }.
// Frame pixel arrays are treated as immutable once stored in history: anything that edits a
// frame first calls editFrame(), which swaps in a fresh copy (copy-on-write). That lets each
// history snapshot share unchanged frames instead of copying the whole animation.

export const MAX_FRAMES = 120;
// Big grids use a lot of memory per frame, so the frame limit shrinks as the grid grows:
// a 1000 × 1000 animation can have 40 frames, anything up to about 577 × 577 the full 120.
export const CELL_BUDGET = 40_000_000;
export function maxFramesFor(width, height) {
  return Math.max(1, Math.min(MAX_FRAMES, Math.floor(CELL_BUDGET / (width * height))));
}
// The biggest square grid that still fits `frameCount` frames.
export function maxSizeFor(frameCount) {
  return Math.max(MIN_SIZE, Math.min(MAX_SIZE, Math.floor(Math.sqrt(CELL_BUDGET / Math.max(1, frameCount)))));
}

export function createDoc(width, height, frames) {
  const n = width * height;
  const list = (frames && frames.length ? frames : [null]).map((f) =>
    f && f.length === n ? f.slice() : new Array(n).fill(null));
  return { width, height, frames: list, current: 0 };
}

// An image view of one frame (shares its pixel array).
export function frameView(doc, i = doc.current) {
  return { width: doc.width, height: doc.height, pixels: doc.frames[i] };
}

// Makes the current frame safe to mutate and returns a view of it.
export function editFrame(doc) {
  doc.frames[doc.current] = doc.frames[doc.current].slice();
  return frameView(doc);
}

const clampIndex = (doc, i) => Math.min(Math.max(i, 0), doc.frames.length - 1);

export function goToFrame(doc, i) {
  doc.current = clampIndex(doc, i);
  return doc.current;
}

// Inserts a frame after the current one (blank, or a copy of `pixels`) and selects it.
// Returns false at the frame limit.
export function insertFrame(doc, pixels = null) {
  if (doc.frames.length >= maxFramesFor(doc.width, doc.height)) return false;
  const frame = pixels ? pixels.slice() : new Array(doc.width * doc.height).fill(null);
  doc.frames.splice(doc.current + 1, 0, frame);
  doc.current++;
  return true;
}

export function duplicateFrame(doc) {
  return insertFrame(doc, doc.frames[doc.current]);
}

// Replaces the current frame with a copy of the one before it ("Same as Last").
// Returns false on the first frame, or when the two already match.
export function copyFromPrevious(doc) {
  const i = doc.current;
  if (i === 0) return false;
  const prev = doc.frames[i - 1];
  const cur = doc.frames[i];
  if (prev.every((p, k) => p === cur[k])) return false;
  doc.frames[i] = prev.slice();
  return true;
}

// Removes the current frame. The last remaining frame is cleared instead.
export function deleteFrame(doc) {
  if (doc.frames.length === 1) {
    doc.frames[0] = new Array(doc.width * doc.height).fill(null);
    return;
  }
  doc.frames.splice(doc.current, 1);
  doc.current = clampIndex(doc, doc.current);
}

// Moves the current frame one step left (-1) or right (+1). Returns true if it moved.
export function moveFrame(doc, dir) {
  const to = doc.current + dir;
  if (to < 0 || to >= doc.frames.length) return false;
  [doc.frames[doc.current], doc.frames[to]] = [doc.frames[to], doc.frames[doc.current]];
  doc.current = to;
  return true;
}

export function resizeDoc(doc, width, height) {
  const frames = doc.frames.map((pixels) =>
    resizeImage({ width: doc.width, height: doc.height, pixels }, width, height).pixels);
  return { width, height, frames, current: doc.current };
}

// The smallest box holding every drawn pixel across all frames: { x, y, w, h }, or null if
// nothing is drawn. Used to crop away empty space so a character stands on the ground.
export function contentBounds(doc) {
  const { width: W, height: H, frames } = doc;
  let minX = W, minY = H, maxX = -1, maxY = -1;
  for (const pixels of frames) {
    for (let i = 0; i < pixels.length; i++) {
      if (pixels[i] === null) continue;
      const x = i % W, y = (i - x) / W;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

export function isDocEmpty(doc) {
  return doc.frames.every((pixels) => pixels.every((p) => p === null));
}

// Undo/redo of document snapshots. Call push() before every change, then editFrame() or
// replace frames, never mutate a stored frame in place.
// Each undo step usually keeps one old frame, so on big grids fewer steps are kept
// (20 on a 1000 × 1000 grid) to stay within HISTORY_CELLS.
export const HISTORY_CELLS = 20_000_000;
export function createHistory(limit = MAX_HISTORY) {
  const undoStack = [];
  const redoStack = [];
  const snap = (doc) => ({ width: doc.width, height: doc.height, current: doc.current, frames: doc.frames.slice() });
  const restore = (s) => ({ ...s, frames: s.frames.slice() });
  return {
    push(doc) {
      undoStack.push(snap(doc));
      const cap = Math.min(limit, Math.max(5, Math.floor(HISTORY_CELLS / (doc.width * doc.height))));
      while (undoStack.length > cap) undoStack.shift();
      redoStack.length = 0;
    },
    // Drops the last snapshot (for an action that turned out to change nothing).
    discard() { undoStack.pop(); },
    undo(doc) {
      if (!undoStack.length) return null;
      redoStack.push(snap(doc));
      return restore(undoStack.pop());
    },
    redo(doc) {
      if (!redoStack.length) return null;
      undoStack.push(snap(doc));
      return restore(redoStack.pop());
    },
    clear() { undoStack.length = 0; redoStack.length = 0; },
    get canUndo() { return undoStack.length > 0; },
    get canRedo() { return redoStack.length > 0; },
  };
}

// ---------- Serialization ----------
// v3 stores a shared color list and each frame as a run-length string of indices into it
// (0 = transparent): "0*1g,3*4,0*c" means 52 empty cells, 4 of color 3, 12 empty (base 36).
// Pixel art is mostly runs, so a long animation stays small enough for storage.

export function encodeFrame(indices) {
  const runs = [];
  for (let i = 0; i < indices.length;) {
    let j = i + 1;
    while (j < indices.length && indices[j] === indices[i]) j++;
    const v = indices[i].toString(36);
    runs.push(j - i === 1 ? v : `${v}*${(j - i).toString(36)}`);
    i = j;
  }
  return runs.join(",");
}

// Returns the index array, or null if the string is malformed or not `n` cells long.
export function decodeFrame(str, n) {
  if (typeof str !== "string") return null;
  const out = [];
  for (const run of str.split(",")) {
    const m = /^([0-9a-z]+)(?:\*([0-9a-z]+))?$/.exec(run);
    if (!m) return null;
    const v = parseInt(m[1], 36);
    const count = m[2] ? parseInt(m[2], 36) : 1;
    if (out.length + count > n) return null;
    for (let k = 0; k < count; k++) out.push(v);
  }
  return out.length === n ? out : null;
}

// Optional cache from createSerializeCache(): frames are immutable once stored, so an
// encoded frame can be reused by array identity, and autosaving a big animation only
// re-encodes the frame that changed. The color list only grows, so old encodings stay valid.
export function createSerializeCache() {
  return { colors: [], index: new Map(), encoded: new WeakMap() };
}

export function serialize(doc, extra = {}, cache = createSerializeCache()) {
  const { colors, index, encoded } = cache;
  const frames = doc.frames.map((pixels) => {
    let str = encoded.get(pixels);
    if (str === undefined) {
      str = encodeFrame(pixels.map((p) => {
        if (p === null) return 0;
        if (!index.has(p)) { colors.push(p); index.set(p, colors.length); }
        return index.get(p);
      }));
      encoded.set(pixels, str);
    }
    return str;
  });
  return JSON.stringify({ v: 3, width: doc.width, height: doc.height, current: doc.current, colors, frames, ...extra });
}

// Returns { doc, data } (data = the parsed object, for extra fields), or null.
// Also reads v2 saves (index arrays) and v1 saves (a single image).
export function deserialize(raw) {
  try {
    const d = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!d || !Number.isInteger(d.width) || !Number.isInteger(d.height)) return null;
    if (d.width < 1 || d.height < 1 || d.width > MAX_LOAD_SIZE || d.height > MAX_LOAD_SIZE) return null;
    const n = d.width * d.height;
    let frames;
    if (d.v === 2 || d.v === 3) {
      if (!Array.isArray(d.colors) || !Array.isArray(d.frames) || !d.frames.length) return null;
      const colors = d.colors.map(normalizeHex);
      const toPixels = (idx) => (idx ? idx.map((i) => (i > 0 && colors[i - 1]) || null) : null);
      frames = d.frames.slice(0, maxFramesFor(d.width, d.height)).map((f) => {
        if (d.v === 3) return toPixels(decodeFrame(f, n));
        return Array.isArray(f) && f.length === n ? toPixels(f) : null;
      });
    } else {
      if (!Array.isArray(d.pixels) || d.pixels.length !== n) return null;
      frames = [d.pixels.map((p) => (p === null ? null : normalizeHex(p)))];
    }
    if (frames.some((f) => !f)) return null;
    const doc = createDoc(d.width, d.height, frames);
    goToFrame(doc, Number.isInteger(d.current) ? d.current : 0);
    return { doc, data: d };
  } catch {
    return null;
  }
}

// ---------- Moving a connected piece ("Change location") ----------
// The piece is every drawn cell joined to (x, y) through sides or corners, whatever its
// color. Returns { cells: [indices], box: {x, y, w, h} }, or null if (x, y) is empty.
export function connectedPiece(img, x, y) {
  const { width: W, height: H, pixels } = img;
  if (!inBounds(img, x, y) || pixels[y * W + x] === null) return null;
  const seen = new Uint8Array(W * H);
  const cells = [];
  const stack = [y * W + x];
  seen[y * W + x] = 1;
  let minX = x, maxX = x, minY = y, maxY = y;
  while (stack.length) {
    const i = stack.pop();
    cells.push(i);
    const cx = i % W, cy = (i - cx) / W;
    if (cx < minX) minX = cx;
    if (cx > maxX) maxX = cx;
    if (cy < minY) minY = cy;
    if (cy > maxY) maxY = cy;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const j = ny * W + nx;
        if (seen[j] || pixels[j] === null) continue;
        seen[j] = 1;
        stack.push(j);
      }
    }
  }
  return { cells, box: { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 } };
}

// Limits a move so the piece's box stays inside the grid.
export function clampPieceOffset(box, width, height, dx, dy) {
  return [
    Math.min(width - box.x - box.w, Math.max(-box.x, dx)) || 0, // || 0 avoids -0
    Math.min(height - box.y - box.h, Math.max(-box.y, dy)) || 0,
  ];
}

// A copy of `pixels` with the piece's cells lifted and put down (dx, dy) away, on top of
// whatever is there. The original array is not changed.
export function movePiece(pixels, width, cells, dx, dy) {
  const out = pixels.slice();
  for (const i of cells) out[i] = null;
  for (const i of cells) {
    const x = i % width, y = (i - x) / width;
    out[(y + dy) * width + (x + dx)] = pixels[i];
  }
  return out;
}
