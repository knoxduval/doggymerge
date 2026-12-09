// "Game Mode": reads a drawing like a creature card and works out its Power and Toughness
// from how it looks. Pure functions, no DOM, so the rules can be tested in Node.
//
// Power   = 1 + size + fiery colors + spiky points + bright colors + animation
// Toughness = 1 + size + solid body + armor colors (dark, metal, cool) + symmetry
// Each part is a whole number of points so the card can list exactly why.

import { SPECIALS } from "./battle.js";

export const MAX_STAT = 10;

// The element a color belongs to, from its hue, saturation and lightness.
export const TYPES = {
  fire: { label: "Fire", emoji: "🔥", noun: "Blaze", ability: "Burn — its hits keep hurting for a turn." },
  electric: { label: "Electric", emoji: "⚡", noun: "Zapper", ability: "Zap — strikes first in a fight." },
  nature: { label: "Nature", emoji: "🌿", noun: "Sprout", ability: "Regrow — heals 1 Toughness each turn." },
  water: { label: "Water", emoji: "💧", noun: "Splash", ability: "Splash — puts out Fire attacks." },
  magic: { label: "Magic", emoji: "🔮", noun: "Mystic", ability: "Hex — makes the enemy lose 1 Power." },
  shadow: { label: "Shadow", emoji: "🌑", noun: "Shade", ability: "Sneak — can't be blocked the first time." },
  metal: { label: "Metal", emoji: "⚙️", noun: "Bot", ability: "Armor — ignores the first 1 damage." },
  ghost: { label: "Ghost", emoji: "👻", noun: "Wisp", ability: "Fade — dodges every other attack." },
  rainbow: { label: "Rainbow", emoji: "🌈", noun: "Prism", ability: "Prism — uses the best ability of any type." },
};

// The ability text is the type's real battle special (battle.js), so the card and the
// battles always agree.
for (const [t, info] of Object.entries(TYPES)) info.ability = `${SPECIALS[t].name} — ${SPECIALS[t].text}`;

export function hexToHsl(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
  else if (max === g) h = ((b - r) / d + 2) * 60;
  else h = ((r - g) / d + 4) * 60;
  return [h, s, l];
}

export function colorType(hex) {
  const [h, s, l] = hexToHsl(hex);
  if (l < 0.2) return "shadow";
  if (s < 0.18) return l > 0.85 ? "ghost" : l < 0.3 ? "shadow" : "metal";
  if (h < 40 || h >= 330) return "fire";
  if (h < 70) return "electric";
  if (h < 170) return "nature";
  if (h < 250) return "water";
  return "magic";
}

// How much each type adds to Power and to Toughness (fractions of a pixel).
const POWER_SHARE = { fire: 1, electric: 1, magic: 0.5, nature: 0, water: 0, shadow: 0, metal: 0, ghost: 0 };
const ARMOR_SHARE = { fire: 0, electric: 0, magic: 0.5, nature: 1, water: 1, shadow: 1, metal: 1, ghost: 0 };

// The frame Game Mode reads: the one on screen, or the first drawn one if that's empty.
export function pickFrame(doc, index = doc.current) {
  const drawn = (i) => doc.frames[i].some((p) => p !== null);
  if (drawn(index)) return index;
  const i = doc.frames.findIndex((_, j) => drawn(j));
  return i < 0 ? index : i;
}

// Returns null for an empty frame, otherwise
// { power, toughness, type, typeInfo, name, frame, powerReasons, toughnessReasons, features }.
// Each reason is { points, text }.
export function analyzeCreature(doc, { index = doc.current, name = "" } = {}) {
  const frame = pickFrame(doc, index);
  const { width: W, height: H } = doc;
  const pixels = doc.frames[frame];
  const at = (x, y) => (x >= 0 && y >= 0 && x < W && y < H ? pixels[y * W + x] : null);

  let filled = 0, minX = W, minY = H, maxX = -1, maxY = -1, edges = 0, tips = 0;
  let powerPx = 0, armorPx = 0, brightPx = 0;
  const typeCount = {};
  const typeCache = new Map();
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = pixels[y * W + x];
      if (!p) continue;
      filled++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      const n = (at(x - 1, y) ? 1 : 0) + (at(x + 1, y) ? 1 : 0) + (at(x, y - 1) ? 1 : 0) + (at(x, y + 1) ? 1 : 0);
      if (n < 4) edges++;
      if (n <= 1) tips++; // the end of a spike, horn, tail or lone dot
      let t = typeCache.get(p);
      if (!t) {
        const [, s, l] = hexToHsl(p);
        t = { type: colorType(p), bright: s > 0.6 && l > 0.45 && l < 0.8 };
        typeCache.set(p, t);
      }
      typeCount[t.type] = (typeCount[t.type] || 0) + 1;
      powerPx += POWER_SHARE[t.type];
      armorPx += ARMOR_SHARE[t.type];
      if (t.bright) brightPx++;
    }
  }
  if (!filled) return null;

  const bw = maxX - minX + 1, bh = maxY - minY + 1;
  const sizeScore = Math.sqrt((bw * bh) / (W * H)); // 0..1, how much of the grid it fills
  const density = filled / (bw * bh); // solid body vs. thin outline
  const spikiness = Math.min(1, tips / Math.max(3, Math.sqrt(filled)));
  let mirrored = 0;
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      if (at(x, y) && at(minX + maxX - x, y) === at(x, y)) mirrored++;
    }
  }
  const symmetry = mirrored / filled;
  const animated = doc.frames.filter((f) => f.some((p) => p !== null)).length;

  const sizePts = Math.round(sizeScore * 3);
  const sizeText = sizeScore > 0.66 ? "Huge — it fills the grid" : sizeScore > 0.4 ? "Big body" : sizeScore > 0.2 ? "Medium-sized" : "Tiny";
  const powerReasons = [
    { points: 1, text: "Every creature starts with 1" },
    { points: sizePts, text: sizeText },
    { points: Math.round((powerPx / filled) * 3), text: "Fiery colors (red, orange, yellow)" },
    { points: Math.round(spikiness * 2), text: "Spiky points, horns or claws" },
    { points: Math.round(brightPx / filled), text: "Bright, bold colors" },
    { points: animated > 1 ? 1 : 0, text: `Moves — ${animated} drawn frames` },
  ];
  const toughnessReasons = [
    { points: 1, text: "Every creature starts with 1" },
    { points: sizePts, text: sizeText },
    { points: Math.round(density * 2), text: density > 0.6 ? "Solid, filled-in body" : "Partly filled-in body" },
    { points: Math.round((armorPx / filled) * 3), text: "Armor colors (dark, metal, blue, green)" },
    { points: symmetry > 0.85 ? 1 : 0, text: "Balanced — both sides match" },
  ];
  const total = (list) => Math.min(MAX_STAT, list.reduce((t, r) => t + r.points, 0));

  // Its type is the color it's mostly made of; lots of different colors make it Rainbow.
  const ranked = Object.entries(typeCount).sort((a, b) => b[1] - a[1]);
  const strong = ranked.filter(([, c]) => c / filled >= 0.1).length;
  const type = strong >= 4 ? "rainbow" : ranked[0][0];
  const typeInfo = TYPES[type];

  const adjective = spikiness > 0.6 ? "Spiky" : sizeScore > 0.66 ? "Giant" : sizeScore < 0.2 ? "Tiny"
    : density > 0.75 ? "Chunky" : symmetry > 0.85 ? "Noble" : brightPx / filled > 0.5 ? "Shiny" : "Wild";

  return {
    power: total(powerReasons),
    toughness: total(toughnessReasons),
    type,
    typeInfo,
    name: name.trim() && name.trim() !== "Untitled" ? name.trim() : `${adjective} ${typeInfo.noun}`,
    frame,
    box: { x: minX, y: minY, w: bw, h: bh },
    powerReasons: powerReasons.filter((r) => r.points > 0),
    toughnessReasons: toughnessReasons.filter((r) => r.points > 0),
    features: { filled, sizeScore, density, spikiness, symmetry, animated },
  };
}
