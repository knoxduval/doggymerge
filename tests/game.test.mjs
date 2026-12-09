import { test } from "node:test";
import assert from "node:assert/strict";
import { createDoc, insertFrame } from "../js/pixel/model.js";
import { analyzeCreature, colorType, pickFrame, MAX_STAT } from "../js/pixel/game.js";

function draw(doc, cells, color, frame = doc.current) {
  for (const [x, y] of cells) doc.frames[frame][y * doc.width + x] = color;
}
const rect = (x0, y0, w, h) => {
  const out = [];
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) out.push([x, y]);
  return out;
};

test("empty drawings have no stats", () => {
  assert.equal(analyzeCreature(createDoc(16, 16)), null);
});

test("colors map to types", () => {
  assert.equal(colorType("#d94545"), "fire");
  assert.equal(colorType("#ffd23f"), "electric");
  assert.equal(colorType("#3fb950"), "nature");
  assert.equal(colorType("#5b8def"), "water");
  assert.equal(colorType("#7b5bc9"), "magic");
  assert.equal(colorType("#1a1c2c"), "shadow");
  assert.equal(colorType("#8b8f99"), "metal");
  assert.equal(colorType("#ffffff"), "ghost");
});

test("a big solid grey block is tough; a small red spiky thing is powerful", () => {
  const block = createDoc(16, 16);
  draw(block, rect(1, 1, 14, 14), "#8b8f99");
  const b = analyzeCreature(block);
  assert.equal(b.type, "metal");
  assert.ok(b.toughness > b.power, `block ${b.power}/${b.toughness}`);
  assert.ok(b.toughness >= 8);

  const spiky = createDoc(16, 16);
  // a star: a centre with long thin arms
  draw(spiky, [[8, 8], ...[1, 2, 3, 4, 5].flatMap((d) => [[8 - d, 8], [8 + d, 8], [8, 8 - d], [8, 8 + d], [8 - d, 8 - d], [8 + d, 8 + d]])], "#ff3b1f");
  const s = analyzeCreature(spiky);
  assert.equal(s.type, "fire");
  assert.ok(s.power > s.toughness, `spiky ${s.power}/${s.toughness}`);
  assert.ok(s.powerReasons.some((r) => /Spiky/.test(r.text)));
});

test("stats stay in range and reasons add up", () => {
  const doc = createDoc(10, 10);
  draw(doc, rect(0, 0, 10, 10), "#ff3b1f");
  insertFrame(doc);
  draw(doc, rect(0, 0, 10, 10), "#ff3b1f");
  const c = analyzeCreature(doc);
  assert.ok(c.power >= 1 && c.power <= MAX_STAT);
  assert.ok(c.toughness >= 1 && c.toughness <= MAX_STAT);
  const sum = (l) => Math.min(MAX_STAT, l.reduce((t, r) => t + r.points, 0));
  assert.equal(sum(c.powerReasons), c.power);
  assert.equal(sum(c.toughnessReasons), c.toughness);
  assert.ok(c.powerReasons.some((r) => /Moves/.test(r.text)));
});

test("changing the drawing changes the stats", () => {
  const doc = createDoc(16, 16);
  draw(doc, rect(6, 6, 3, 3), "#5b8def");
  const before = analyzeCreature(doc);
  draw(doc, rect(1, 1, 14, 14), "#5b8def");
  const after = analyzeCreature(doc);
  assert.ok(after.toughness > before.toughness);
});

test("names come from the project, or from how it looks", () => {
  const doc = createDoc(16, 16);
  draw(doc, rect(1, 1, 14, 14), "#3fb950");
  assert.equal(analyzeCreature(doc, { name: "Rex" }).name, "Rex");
  assert.match(analyzeCreature(doc, { name: "Untitled" }).name, /Sprout$/);
});

test("reads the first drawn frame when the one on screen is empty", () => {
  const doc = createDoc(8, 8);
  draw(doc, [[1, 1]], "#ff0000");
  insertFrame(doc);
  assert.equal(doc.current, 1);
  assert.equal(pickFrame(doc), 0);
  assert.equal(analyzeCreature(doc).frame, 0);
});
