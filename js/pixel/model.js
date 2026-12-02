// Pixel image model: a width × height grid where each cell is a "#rrggbb" color
// string or null (transparent). Pure functions, no DOM, so it can be tested in Node.

export const SIZES = [16, 24, 32, 48, 64];
export const MAX_HISTORY = 100;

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

// Draws a line of `color`, optionally mirrored across the vertical center line.
// Returns true if anything changed.
export function drawLine(img, x0, y0, x1, y1, color, { mirror = false } = {}) {
  let changed = false;
  for (const [x, y] of linePoints(x0, y0, x1, y1)) {
    if (setPixel(img, x, y, color)) changed = true;
    if (mirror && setPixel(img, img.width - 1 - x, y, color)) changed = true;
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

// Undo/redo of whole-image snapshots. A snapshot is taken before each stroke,
// which is cheap at these sizes (at most 64 × 64 = 4096 cells).
export function createHistory(limit = MAX_HISTORY) {
  const undoStack = [];
  const redoStack = [];
  const snap = (img) => ({ width: img.width, height: img.height, pixels: img.pixels.slice() });
  return {
    // Call before changing `img`.
    push(img) {
      undoStack.push(snap(img));
      if (undoStack.length > limit) undoStack.shift();
      redoStack.length = 0;
    },
    // Drops the last snapshot (for a stroke that turned out to change nothing).
    discard() { undoStack.pop(); },
    undo(img) {
      if (!undoStack.length) return null;
      redoStack.push(snap(img));
      return undoStack.pop();
    },
    redo(img) {
      if (!redoStack.length) return null;
      undoStack.push(snap(img));
      return redoStack.pop();
    },
    clear() { undoStack.length = 0; redoStack.length = 0; },
    get canUndo() { return undoStack.length > 0; },
    get canRedo() { return redoStack.length > 0; },
  };
}

// Serialization for localStorage.
export function serialize(img) {
  return JSON.stringify({ v: 1, width: img.width, height: img.height, pixels: img.pixels });
}

export function deserialize(raw) {
  try {
    const d = JSON.parse(raw);
    if (!d || !Number.isInteger(d.width) || !Number.isInteger(d.height)) return null;
    if (d.width < 1 || d.height < 1 || d.width > 256 || d.height > 256) return null;
    if (!Array.isArray(d.pixels) || d.pixels.length !== d.width * d.height) return null;
    const pixels = d.pixels.map((p) => (p === null ? null : normalizeHex(p)));
    return createImage(d.width, d.height, pixels);
  } catch {
    return null;
  }
}
