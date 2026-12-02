import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createImage, getPixel, setPixel, linePoints, drawLine, floodFill, isEmpty,
  resizeImage, normalizeHex, createHistory, serialize, deserialize,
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

test("history undoes and redoes snapshots", () => {
  const img = createImage(2, 2);
  const h = createHistory();
  assert.equal(h.canUndo, false);
  h.push(img);
  setPixel(img, 0, 0, "#ff0000");
  const before = h.undo(img);
  assert.equal(before.pixels[0], null);
  assert.equal(h.canRedo, true);
  const after = h.redo(createImage(2, 2, before.pixels));
  assert.equal(after.pixels[0], "#ff0000");
  h.push(img);
  assert.equal(h.canRedo, false);
});

test("history respects its limit", () => {
  const img = createImage(1, 1);
  const h = createHistory(3);
  for (let i = 0; i < 5; i++) h.push(img);
  let n = 0;
  while (h.undo(img)) n++;
  assert.equal(n, 3);
});

test("serialize round-trips and deserialize rejects junk", () => {
  const img = createImage(3, 2);
  setPixel(img, 2, 1, "#123456");
  const back = deserialize(serialize(img));
  assert.deepEqual(back, img);
  assert.equal(deserialize("not json"), null);
  assert.equal(deserialize(JSON.stringify({ width: 2, height: 2, pixels: [null] })), null);
});
