import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createImage, getPixel, setPixel, linePoints, drawLine, floodFill, isEmpty,
  resizeImage, normalizeHex, createHistory, serialize, deserialize,
  createDoc, frameView, editFrame, goToFrame, insertFrame, duplicateFrame, deleteFrame,
  moveFrame, resizeDoc, isDocEmpty, MAX_FRAMES, encodeFrame, decodeFrame, copyFromPrevious, contentBounds, brushRange, BRUSH_SIZES,
} from "../js/pixel/model.js";

test("a new image is transparent", () => {
  const img = createImage(4, 3);
  assert.equal(img.pixels.length, 12);
  assert.ok(isEmpty(img));
});

test("setPixel ignores out-of-bounds and reports changes", () => {
  const img = createImage(4, 4);
  assert.equal(setPixel(img, 1, 2, "#ff0000"), true);
  assert.equal(setPixel(img, 1, 2, "#ff0000"), false);
  assert.equal(setPixel(img, 4, 0, "#ff0000"), false);
  assert.equal(setPixel(img, -1, 0, "#ff0000"), false);
  assert.equal(getPixel(img, 1, 2), "#ff0000");
  assert.equal(getPixel(img, 9, 9), undefined);
});

test("linePoints connects both ends without gaps", () => {
  const pts = linePoints(0, 0, 5, 2);
  assert.deepEqual(pts[0], [0, 0]);
  assert.deepEqual(pts.at(-1), [5, 2]);
  for (let i = 1; i < pts.length; i++) {
    assert.ok(Math.abs(pts[i][0] - pts[i - 1][0]) <= 1);
    assert.ok(Math.abs(pts[i][1] - pts[i - 1][1]) <= 1);
  }
  assert.deepEqual(linePoints(3, 3, 3, 3), [[3, 3]]);
});

test("drawLine mirrors across the vertical center", () => {
  const img = createImage(8, 2);
  drawLine(img, 1, 0, 1, 1, "#000000", { mirror: true });
  assert.equal(getPixel(img, 1, 0), "#000000");
  assert.equal(getPixel(img, 6, 0), "#000000");
  assert.equal(getPixel(img, 6, 1), "#000000");
});

test("floodFill stays inside a closed region", () => {
  const img = createImage(5, 5);
  // A wall down column 2.
  for (let y = 0; y < 5; y++) setPixel(img, 2, y, "#000000");
  const n = floodFill(img, 0, 0, "#00ff00");
  assert.equal(n, 10);
  assert.equal(getPixel(img, 1, 4), "#00ff00");
  assert.equal(getPixel(img, 2, 0), "#000000");
  assert.equal(getPixel(img, 3, 0), null);
  assert.equal(floodFill(img, 0, 0, "#00ff00"), 0);
});

test("resizeImage keeps the top-left content", () => {
  const img = createImage(4, 4);
  setPixel(img, 0, 0, "#111111");
  setPixel(img, 3, 3, "#333333");
  const small = resizeImage(img, 2, 2);
  assert.equal(getPixel(small, 0, 0), "#111111");
  const big = resizeImage(img, 6, 6);
  assert.equal(getPixel(big, 3, 3), "#333333");
  assert.equal(getPixel(big, 5, 5), null);
});

test("normalizeHex accepts short and unprefixed colors", () => {
  assert.equal(normalizeHex("#ABC"), "#aabbcc");
  assert.equal(normalizeHex("ff8a3d"), "#ff8a3d");
  assert.equal(normalizeHex("red"), null);
  assert.equal(normalizeHex(null), null);
});

test("insertFrame adds a blank frame after the current one", () => {
  const doc = createDoc(2, 2);
  setPixel(editFrame(doc), 0, 0, "#ff0000");
  insertFrame(doc);
  assert.equal(doc.frames.length, 2);
  assert.equal(doc.current, 1);
  assert.ok(frameView(doc).pixels.every((p) => p === null));
  goToFrame(doc, 0);
  insertFrame(doc);
  assert.equal(doc.current, 1);
  assert.equal(doc.frames.length, 3);
});

test("duplicate, move and delete frames", () => {
  const doc = createDoc(2, 1);
  setPixel(editFrame(doc), 0, 0, "#111111");
  duplicateFrame(doc);
  assert.deepEqual(doc.frames[1], doc.frames[0]);
  assert.notEqual(doc.frames[1], doc.frames[0]);
  setPixel(editFrame(doc), 1, 0, "#222222");
  assert.equal(moveFrame(doc, -1), true);
  assert.equal(doc.current, 0);
  assert.equal(doc.frames[0][1], "#222222");
  assert.equal(moveFrame(doc, -1), false);
  deleteFrame(doc);
  assert.equal(doc.frames.length, 1);
  assert.equal(doc.frames[0][1], null);
  deleteFrame(doc); // the last frame is cleared, not removed
  assert.equal(doc.frames.length, 1);
  assert.ok(isDocEmpty(doc));
});

test("insertFrame stops at the frame limit", () => {
  const doc = createDoc(1, 1);
  while (insertFrame(doc));
  assert.equal(doc.frames.length, MAX_FRAMES);
});

test("resizeDoc resizes every frame", () => {
  const doc = createDoc(4, 4);
  insertFrame(doc);
  setPixel(editFrame(doc), 1, 1, "#abcdef");
  const out = resizeDoc(doc, 2, 2);
  assert.equal(out.frames.length, 2);
  assert.equal(out.frames[1].length, 4);
  assert.equal(out.frames[1][3], "#abcdef");
});

test("history undoes edits without disturbing other snapshots", () => {
  let doc = createDoc(2, 2);
  const h = createHistory();
  assert.equal(h.canUndo, false);
  h.push(doc);
  setPixel(editFrame(doc), 0, 0, "#ff0000");
  h.push(doc);
  insertFrame(doc);
  setPixel(editFrame(doc), 1, 1, "#00ff00");
  doc = h.undo(doc);
  assert.equal(doc.frames.length, 1);
  assert.equal(doc.frames[0][0], "#ff0000");
  doc = h.undo(doc);
  assert.equal(doc.frames[0][0], null);
  assert.equal(h.canRedo, true);
  doc = h.redo(doc);
  doc = h.redo(doc);
  assert.equal(doc.frames.length, 2);
  assert.equal(doc.frames[1][3], "#00ff00");
  h.push(doc);
  assert.equal(h.canRedo, false);
});

test("history respects its limit", () => {
  const doc = createDoc(1, 1);
  const h = createHistory(3);
  for (let i = 0; i < 5; i++) h.push(doc);
  let n = 0;
  while (h.undo(doc)) n++;
  assert.equal(n, 3);
});

test("serialize round-trips frames compactly", () => {
  const doc = createDoc(3, 2);
  setPixel(editFrame(doc), 2, 1, "#123456");
  insertFrame(doc);
  setPixel(editFrame(doc), 0, 0, "#123456");
  const raw = serialize(doc, { fps: 8 });
  const back = deserialize(raw);
  assert.deepEqual(back.doc, doc);
  assert.equal(back.data.fps, 8);
  assert.deepEqual(JSON.parse(raw).colors, ["#123456"]);
  assert.equal(JSON.parse(raw).frames[0], "0*5,1");
});

test("run-length frames round-trip and reject bad input", () => {
  const idx = [0, 0, 0, 2, 2, 1, 0, ...new Array(60).fill(7)];
  const s = encodeFrame(idx);
  assert.deepEqual(decodeFrame(s, idx.length), idx);
  assert.equal(decodeFrame(s, idx.length + 1), null);
  assert.equal(decodeFrame("0*zz", 4), null);
  assert.equal(decodeFrame("x!", 1), null);
  assert.ok(encodeFrame(new Array(4096).fill(0)).length < 6);
});

test("deserialize still reads v2 saves", () => {
  const v2 = JSON.stringify({ v: 2, width: 2, height: 1, current: 0, colors: ["#ff0000"], frames: [[1, 0], [0, 1]] });
  const { doc } = deserialize(v2);
  assert.deepEqual(doc.frames, [["#ff0000", null], [null, "#ff0000"]]);
});

test("deserialize reads single-image saves and rejects junk", () => {
  const v1 = JSON.stringify({ v: 1, width: 2, height: 1, pixels: ["#ABC", null] });
  const { doc } = deserialize(v1);
  assert.equal(doc.frames.length, 1);
  assert.equal(doc.frames[0][0], "#aabbcc");
  assert.equal(deserialize("not json"), null);
  assert.equal(deserialize(JSON.stringify({ width: 2, height: 2, pixels: [null] })), null);
  assert.equal(deserialize(JSON.stringify({ v: 2, width: 1, height: 1, colors: [], frames: [[0, 0]] })), null);
});

test("copyFromPrevious makes the current frame match the one before", () => {
  const doc = createDoc(2, 1);
  setPixel(editFrame(doc), 0, 0, "#111111");
  assert.equal(copyFromPrevious(doc), false); // first frame: nothing before it
  insertFrame(doc);
  setPixel(editFrame(doc), 1, 0, "#222222");
  assert.equal(copyFromPrevious(doc), true);
  assert.deepEqual(doc.frames[1], ["#111111", null]);
  assert.notEqual(doc.frames[1], doc.frames[0]); // a copy, not shared
  assert.equal(copyFromPrevious(doc), false); // already the same
});

test("contentBounds covers drawn pixels across every frame", () => {
  const doc = createDoc(8, 8);
  assert.equal(contentBounds(doc), null);
  setPixel(editFrame(doc), 2, 3, "#111111");
  assert.deepEqual(contentBounds(doc), { x: 2, y: 3, w: 1, h: 1 });
  insertFrame(doc);
  setPixel(editFrame(doc), 5, 6, "#222222");
  assert.deepEqual(contentBounds(doc), { x: 2, y: 3, w: 4, h: 4 });
});

test("thick brushes paint a square around each point", () => {
  assert.deepEqual(brushRange(1), [0, 0]);
  assert.deepEqual(brushRange(2), [0, 1]);
  assert.deepEqual(brushRange(3), [-1, 1]);
  assert.deepEqual(brushRange(6), [-2, 3]);
  const img = createImage(8, 8);
  drawLine(img, 4, 4, 4, 4, "#000000", { size: 3 });
  assert.equal(img.pixels.filter(Boolean).length, 9);
  assert.equal(getPixel(img, 3, 3), "#000000");
  assert.equal(getPixel(img, 5, 5), "#000000");
  assert.equal(getPixel(img, 6, 6), null);
  // A thick eraser clears the same square; edges are clipped, not wrapped.
  drawLine(img, 0, 0, 0, 0, "#ff0000", { size: 4 }); // covers -1..2, clipped to 0..2
  assert.equal(getPixel(img, 0, 2), "#ff0000");
  assert.equal(getPixel(img, 2, 2), "#ff0000");
  assert.equal(getPixel(img, 0, 3), null);
  assert.equal(getPixel(img, 7, 0), null);
  drawLine(img, 4, 4, 4, 4, null, { size: 2 });
  assert.equal(getPixel(img, 4, 4), null);
  assert.equal(getPixel(img, 5, 5), null);
  assert.equal(getPixel(img, 3, 3), "#000000");
  assert.ok(BRUSH_SIZES.includes(1));
});

test("a thick line has no gaps", () => {
  const img = createImage(16, 16);
  drawLine(img, 1, 1, 14, 9, "#000000", { size: 2 });
  for (let x = 1; x <= 14; x++) {
    let col = 0;
    for (let y = 0; y < 16; y++) if (getPixel(img, x, y)) col++;
    assert.ok(col >= 2, `column ${x} has ${col}`);
  }
});

test("grid size slider maps 10..300 logarithmically and round-trips", async () => {
  const { sliderToSize, sizeToSlider, clampSize, SLIDER_STEPS, MIN_SIZE, MAX_SIZE } = await import("../js/pixel/model.js");
  assert.equal(sliderToSize(0), MIN_SIZE);
  assert.equal(sliderToSize(SLIDER_STEPS), MAX_SIZE);
  assert.equal(clampSize(2), 10);
  assert.equal(clampSize(5000), 300);
  assert.equal(clampSize("abc"), 10);
  for (const n of [10, 16, 32, 64, 100, 300]) assert.equal(sliderToSize(sizeToSlider(n)), n);
  // Near the top one slider step spans a few sizes (the number box gives exact ones).
  assert.ok(Math.abs(sliderToSize(sizeToSlider(250)) - 250) <= 1);
  assert.ok(sliderToSize(SLIDER_STEPS / 2) < 100, "small grids get most of the slider");
});

test("bigger grids allow fewer frames", async () => {
  const { maxFramesFor, maxSizeFor, MAX_FRAMES } = await import("../js/pixel/model.js");
  assert.equal(maxFramesFor(32, 32), MAX_FRAMES);
  assert.equal(maxFramesFor(1000, 1000), 40);
  assert.equal(maxSizeFor(1), 300);
  assert.ok(maxFramesFor(maxSizeFor(120), maxSizeFor(120)) >= 120);
  const doc = createDoc(1000, 1000);
  for (let i = 0; i < 50; i++) insertFrame(doc);
  assert.equal(doc.frames.length, 40);
});

test("1000 × 1000 documents serialize and load, reusing cached frame encodings", async () => {
  const { createSerializeCache } = await import("../js/pixel/model.js");
  const doc = createDoc(1000, 1000);
  editFrame(doc);
  doc.frames[0][123456] = "#ff0000";
  const cache = createSerializeCache();
  const a = serialize(doc, {}, cache);
  insertFrame(doc);
  const b = serialize(doc, {}, cache);
  const back = deserialize(b).doc;
  assert.equal(back.width, 1000);
  assert.equal(back.frames.length, 2);
  assert.equal(back.frames[0][123456], "#ff0000");
  assert.ok(a.length < 200);
  assert.equal(deserialize(serialize(doc)).doc.frames[0][123456], "#ff0000");
});

test("history keeps fewer steps on big grids", () => {
  const h = createHistory();
  const doc = createDoc(1000, 1000);
  for (let i = 0; i < 40; i++) h.push(doc);
  let n = 0;
  while (h.undo(doc)) n++;
  assert.equal(n, 20);
});

test("connectedPiece finds everything touching, including corners, across colors", async () => {
  const { connectedPiece } = await import("../js/pixel/model.js");
  const img = createImage(6, 6);
  setPixel(img, 1, 1, "#ff0000");
  setPixel(img, 2, 2, "#00ff00"); // diagonal neighbour, different color
  setPixel(img, 2, 3, "#00ff00");
  setPixel(img, 5, 5, "#0000ff"); // separate piece
  const p = connectedPiece(img, 2, 3);
  assert.equal(p.cells.length, 3);
  assert.deepEqual(p.box, { x: 1, y: 1, w: 2, h: 3 });
  assert.equal(connectedPiece(img, 0, 0), null);
  assert.equal(connectedPiece(img, 5, 5).cells.length, 1);
});

test("movePiece moves a piece, leaves others alone, and offsets are clamped to the grid", async () => {
  const { connectedPiece, movePiece, clampPieceOffset } = await import("../js/pixel/model.js");
  const img = createImage(6, 6);
  setPixel(img, 0, 0, "#ff0000");
  setPixel(img, 1, 0, "#ff0000");
  setPixel(img, 5, 5, "#0000ff");
  const before = img.pixels.slice();
  const p = connectedPiece(img, 0, 0);
  const out = movePiece(img.pixels, 6, p.cells, 2, 3);
  assert.deepEqual(img.pixels, before, "original untouched");
  const get = (x, y) => out[y * 6 + x];
  assert.equal(get(0, 0), null);
  assert.equal(get(2, 3), "#ff0000");
  assert.equal(get(3, 3), "#ff0000");
  assert.equal(get(5, 5), "#0000ff");
  assert.deepEqual(clampPieceOffset(p.box, 6, 6, 10, 10), [4, 5]);
  assert.deepEqual(clampPieceOffset(p.box, 6, 6, -3, -1), [0, 0]);
  // overlapping its own old spot works (shift by one)
  const shifted = movePiece(img.pixels, 6, p.cells, 1, 0);
  assert.deepEqual([shifted[0], shifted[1], shifted[2]], [null, "#ff0000", "#ff0000"]);
});
