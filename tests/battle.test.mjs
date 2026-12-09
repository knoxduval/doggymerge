import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cpuFor, cpuArt, makeFighter, newBattle, playTurn, cpuChooseMove, typeMultiplier, seededRandom,
  recordWin, validProgress, isBossLevel, MAX_LEVEL, SPECIALS,
} from "../js/pixel/battle.js";
import { TYPES } from "../js/pixel/game.js";

function fight(you, level, seed = 1, policy) {
  const rnd = seededRandom(seed);
  const c = cpuFor(level);
  const b = newBattle(makeFighter({ name: "You", ...you }), makeFighter({ ...c, cpu: true }));
  const pick = policy || ((bt) => (bt.you.cooldown === 0 && bt.you.type !== "nature" && bt.you.type !== "metal" ? "special" : "attack"));
  while (!b.over && b.turn < 300) playTurn(b, pick(b), cpuChooseMove(b, rnd), rnd);
  return b;
}
const winRate = (you, level, n = 200) => {
  let w = 0;
  for (let i = 0; i < n; i++) if (fight(you, level, i + 1).winner === "you") w++;
  return w / n;
};

test("every type has a special", () => {
  for (const t of Object.keys(TYPES)) assert.ok(SPECIALS[t], t);
});

test("CPU creatures are fixed per level, get stronger, and bosses come every 10 levels", () => {
  assert.deepEqual(cpuFor(37), cpuFor(37));
  assert.equal(cpuFor(0).level, 1);
  assert.equal(cpuFor(500).level, MAX_LEVEL);
  assert.ok(cpuFor(80).power + cpuFor(80).toughness > cpuFor(20).power + cpuFor(20).toughness);
  assert.ok(isBossLevel(30) && !isBossLevel(31));
  assert.equal(cpuFor(100).type, "rainbow");
});

test("CPU art is a symmetric creature with something drawn", () => {
  for (const L of [1, 33, 70, 100]) {
    const c = cpuFor(L);
    const { width: W, height: H, pixels } = cpuArt(L, c.type, c.boss);
    assert.equal(pixels.length, W * H);
    assert.ok(pixels.filter(Boolean).length > W * H * 0.2, `L${L} has a body`);
    let same = 0, filled = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const p = pixels[y * W + x];
      if (!p) continue;
      filled++;
      if (pixels[y * W + (W - 1 - x)]) same++;
    }
    assert.ok(same / filled > 0.9, `L${L} is mirrored`);
  }
});

test("type matchups", () => {
  assert.ok(typeMultiplier("water", "fire") > 1);
  assert.ok(typeMultiplier("fire", "water") < 1);
  assert.equal(typeMultiplier("rainbow", "fire"), 1);
});

test("a turn deals damage, defending halves it, and battles end with a winner", () => {
  const rnd = seededRandom(5);
  const b = newBattle(makeFighter({ name: "A", type: "fire", power: 5, toughness: 5 }), makeFighter({ name: "B", type: "fire", power: 5, toughness: 5, cpu: true }));
  const ev = playTurn(b, "attack", "attack", rnd);
  assert.ok(ev.some((e) => e.kind === "hit"));
  assert.ok(b.you.hp < b.you.maxHp && b.cpu.hp < b.cpu.maxHp);

  let plain = 0, guarded = 0;
  for (let i = 0; i < 300; i++) {
    const r = seededRandom(i);
    const x = newBattle(makeFighter({ name: "A", type: "metal", power: 5, toughness: 9 }), makeFighter({ name: "B", type: "metal", power: 5, toughness: 9, cpu: true }));
    playTurn(x, "attack", "attack", r);
    plain += x.you.maxHp - x.you.hp;
    const y = newBattle(makeFighter({ name: "A", type: "metal", power: 5, toughness: 9 }), makeFighter({ name: "B", type: "metal", power: 5, toughness: 9, cpu: true }));
    playTurn(y, "defend", "attack", seededRandom(i));
    guarded += y.you.maxHp - y.you.hp; // at full HP the brace heals nothing
  }
  assert.ok(guarded < plain * 0.65, `defend ${guarded} vs ${plain}`);

  const done = fight({ type: "fire", power: 5, toughness: 5, level: 1 }, 1);
  assert.ok(done.over);
  assert.ok(["you", "cpu"].includes(done.winner));
});

test("specials do what they say", () => {
  const mk = (type) => newBattle(makeFighter({ name: "A", type, power: 5, toughness: 9 }), makeFighter({ name: "B", type: "metal", power: 5, toughness: 9, cpu: true }));
  let b = mk("fire"); playTurn(b, "special", "defend", seededRandom(2));
  assert.ok(b.cpu.burn > 0);
  b = mk("nature"); playTurn(b, "attack", "attack", seededRandom(2)); const hurt = b.you.hp;
  playTurn(b, "special", "defend", seededRandom(3)); assert.ok(b.you.hp > hurt);
  b = mk("metal"); playTurn(b, "special", "defend", seededRandom(2)); assert.equal(b.you.shield, 2);
  // a special can't be used again straight away: it becomes an attack and the cooldown stays
  b = mk("magic"); playTurn(b, "special", "defend", seededRandom(2)); assert.ok(b.you.cooldown > 0);
  const hex = b.cpu.hex; playTurn(b, "special", "defend", seededRandom(3)); assert.ok(b.cpu.hex < hex);
});

test("the ladder is fair: anyone beats Lv 1, strong drawings can beat Lv 100, weak ones can't", () => {
  assert.ok(winRate({ type: "ghost", power: 1, toughness: 1, level: 1 }, 1) > 0.9);
  assert.ok(winRate({ type: "fire", power: 9, toughness: 8, level: 99 }, 100) > 0.3);
  assert.ok(winRate({ type: "water", power: 3, toughness: 3, level: 99 }, 100) < 0.05);
});

test("winning unlocks the next level and levels your creature up", () => {
  let p = validProgress(null);
  assert.deepEqual(p, { level: 1, unlocked: 1, champion: false });
  let r = recordWin(p, 1);
  assert.equal(r.progress.unlocked, 2);
  assert.equal(r.progress.level, 2);
  assert.ok(r.leveledUp && r.unlockedNew);
  r = recordWin(r.progress, 1); // beating an old level again changes nothing
  assert.ok(!r.leveledUp && !r.unlockedNew);
  r = recordWin({ level: 99, unlocked: 100 }, 100);
  assert.equal(r.progress.unlocked, 100);
  assert.equal(r.progress.level, 100);
  assert.ok(r.progress.champion);
});
