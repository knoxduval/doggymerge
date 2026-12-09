// Game Mode battles: your drawing (its Power and Toughness from game.js) against CPU
// creatures from level 1 to 100. Pure functions with an injectable random source, so the
// rules are testable and a battle can be replayed with a seeded generator.
//
// Each turn both sides pick a move: attack, defend or special (the type's ability, then a
// cooldown). Defend always goes first, Electric's special too; otherwise the faster one.

export const MAX_LEVEL = 100;
export const SPECIAL_COOLDOWN = 3; // turns before a special can be used again
export const LEVEL_BONUS = 0.06; // extra Power and Toughness per level your creature has

export const MOVES = ["attack", "defend", "special"];

// What each type's special does in battle (shown on the card and the battle buttons).
export const SPECIALS = {
  fire: { name: "Burn", text: "Hits and sets the enemy on fire for 3 turns." },
  electric: { name: "Zap", text: "Always strikes first, hits hard, and may stun." },
  nature: { name: "Regrow", text: "Heals over a third of its HP." },
  water: { name: "Splash", text: "A big wave hit that also puts out fire." },
  magic: { name: "Hex", text: "Hits and weakens the enemy's attacks for 3 turns." },
  shadow: { name: "Sneak", text: "A sure critical hit that gets past any defense." },
  metal: { name: "Armor", text: "Blocks most of the damage from the next 2 hits." },
  ghost: { name: "Fade", text: "Hits, then dodges the next attack completely." },
  rainbow: { name: "Prism", text: "A strong hit that ignores types, and heals a little." },
};

// Which types each type is strong against (1.3× damage); the reverse is weak (0.77×).
const BEATS = {
  fire: ["nature", "metal"],
  water: ["fire"],
  nature: ["water", "electric"],
  electric: ["water", "metal"],
  metal: ["magic"],
  magic: ["shadow"],
  shadow: ["ghost"],
  ghost: ["magic"],
  rainbow: [],
};
// Types that hit `type` extra hard (for tips after a loss).
export function counterTypes(type) {
  return Object.keys(BEATS).filter((t) => BEATS[t].includes(type));
}
export function typeMultiplier(attacker, defender) {
  if (BEATS[attacker]?.includes(defender)) return 1.3;
  if (BEATS[defender]?.includes(attacker)) return 0.77;
  return 1;
}

// Battle numbers from Power and Toughness (1..10 from a drawing, plus level bonus).
export function fighterStats(power, toughness, level = 1) {
  const bonus = LEVEL_BONUS * (Math.max(1, level) - 1);
  const p = power + bonus, t = toughness + bonus;
  return { atk: 5 + p * 2.5, maxHp: Math.round(30 + t * 12), speed: p };
}

export function makeFighter({ name, type, power, toughness, level = 1, cpu = false }) {
  // The level bonus is for your creature; a CPU's strength is already built into its stats.
  const s = fighterStats(power, toughness, cpu ? 1 : level);
  return {
    name, type, power, toughness, level, cpu,
    atk: s.atk, speed: s.speed, maxHp: s.maxHp, hp: s.maxHp,
    cooldown: 0, defending: false, shield: 0, burn: 0, hex: 0, dodge: false, stunned: false,
  };
}

// ---------- CPU creatures ----------
// A small seeded generator so each level always has the same creature.
export function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CPU_TYPES = ["fire", "water", "nature", "electric", "metal", "magic", "shadow", "ghost"];
const TYPE_COLORS = {
  fire: ["#d94545", "#ff8a3d", "#ffd23f"],
  water: ["#1d3c8f", "#5b8def", "#9fd3ff"],
  nature: ["#1f6b3a", "#3fb950", "#a7e08a"],
  electric: ["#c98a00", "#ffd23f", "#fff3b0"],
  metal: ["#4a4e5a", "#8b8f99", "#c7cbd1"],
  magic: ["#4b2a8a", "#7b5bc9", "#d45a9b"],
  shadow: ["#1a1c2c", "#3b2f4a", "#7b5bc9"],
  ghost: ["#9aa6c2", "#dfe6f5", "#ffffff"],
  rainbow: ["#d94545", "#ffd23f", "#5b8def"],
};
const NAMES = {
  fire: ["Ember", "Cinder", "Blaze", "Inferno"],
  water: ["Drip", "Ripple", "Torrent", "Tsunami"],
  nature: ["Sprig", "Thorn", "Grove", "Ancient Oak"],
  electric: ["Spark", "Volt", "Thunder", "Storm King"],
  metal: ["Bolt", "Gear", "Steel", "Titan"],
  magic: ["Trick", "Charm", "Mystic", "Archmage"],
  shadow: ["Smudge", "Shade", "Phantom", "Nightmare"],
  ghost: ["Puff", "Wisp", "Specter", "Banshee"],
  rainbow: ["Prism", "Prism", "Prism", "Prism"],
};
const SHAPES = ["Pup", "Bug", "Blob", "Beast", "Bot", "Imp", "Golem", "Drake"];

export const isBossLevel = (level) => level % 10 === 0;

// The CPU creature for a level: { name, type, power, toughness, level, boss, art: {width, height, pixels} }.
export function cpuFor(level) {
  const L = Math.min(MAX_LEVEL, Math.max(1, Math.round(level)));
  const rnd = seededRandom(L * 7919 + 17);
  const boss = isBossLevel(L);
  const type = L === MAX_LEVEL ? "rainbow" : CPU_TYPES[Math.floor(rnd() * CPU_TYPES.length)];
  // Strength climbs faster than your level bonus, so every drawing meets a wall somewhere:
  // about Lv 40 for a weak drawing, Lv 85 for an average one, and the Lv 100 boss needs a
  // strong one. Each creature leans a little toward attack or defense.
  const base = 0.5 + 0.111 * (L - 1) + (boss ? 0.6 : 0) + (L === MAX_LEVEL ? 1.2 : 0);
  const lean = (rnd() - 0.5) * 0.24;
  const power = Math.max(0.5, base * (1 + lean));
  const toughness = Math.max(0.5, base * (1 - lean));
  const tier = Math.min(3, Math.floor((L - 1) / 25));
  const shape = SHAPES[Math.floor(rnd() * SHAPES.length)];
  const name = L === MAX_LEVEL ? "Prism Overlord" : `${NAMES[type][tier]} ${shape}`;
  return { name, type, power, toughness, level: L, boss, art: cpuArt(L, type, boss) };
}

// A symmetric random pixel creature: random left half mirrored, an outline, eyes and,
// for bosses, a crown. Bigger at higher levels.
export function cpuArt(level, type, boss = false) {
  const rnd = seededRandom(level * 104729 + 3);
  const size = 10 + Math.floor((level - 1) / 20) * 2 + (boss ? 2 : 0); // 10..20
  const W = size, H = size;
  const [dark, mid, light] = TYPE_COLORS[type];
  const body = new Array(W * H).fill(false);
  const half = Math.ceil(W / 2);
  for (let y = 2; y < H - 1; y++) {
    for (let x = 1; x < half; x++) {
      // Denser toward the middle so it reads as one body.
      const dx = (half - x) / half, dy = Math.abs(y - H * 0.55) / (H / 2);
      if (rnd() < 0.85 - dx * 0.25 - dy * 0.55) {
        body[y * W + x] = true;
        body[y * W + (W - 1 - x)] = true;
      }
    }
  }
  // Keep only the part connected to the centre.
  const keep = new Array(W * H).fill(false);
  const start = Math.floor(H * 0.55) * W + half - 1;
  body[start] = body[start + (W % 2 ? 0 : 1)] = true;
  const stack = [start];
  while (stack.length) {
    const i = stack.pop();
    if (keep[i] || !body[i]) continue;
    keep[i] = true;
    const x = i % W;
    if (x > 0) stack.push(i - 1);
    if (x < W - 1) stack.push(i + 1);
    if (i >= W) stack.push(i - W);
    if (i < W * (H - 1)) stack.push(i + W);
  }
  const pixels = new Array(W * H).fill(null);
  for (let i = 0; i < W * H; i++) {
    if (!keep[i]) continue;
    const y = Math.floor(i / W);
    pixels[i] = y < H * 0.45 && rnd() < 0.5 ? light : mid;
  }
  // Outline.
  for (let i = 0; i < W * H; i++) {
    if (keep[i]) continue;
    const x = i % W;
    const near = (x > 0 && keep[i - 1]) || (x < W - 1 && keep[i + 1]) || (i >= W && keep[i - W]) || (i < W * (H - 1) && keep[i + W]);
    if (near) pixels[i] = dark;
  }
  // Eyes on the top part of the body.
  let eyeY = -1;
  for (let y = 1; y < H; y++) {
    const ex = half - 2 - (W > 12 ? 1 : 0);
    if (keep[y * W + ex] && keep[(y + 1) * W + ex]) { eyeY = y + 1; break; }
  }
  if (eyeY > 0) {
    const ex = half - 2 - (W > 12 ? 1 : 0);
    for (const x of [ex, W - 1 - ex]) {
      pixels[eyeY * W + x] = "#ffffff";
      if (eyeY + 1 < H) pixels[(eyeY + 1) * W + x] = boss ? "#d94545" : "#1a1c2c";
    }
  }
  if (boss) {
    let top = 0;
    while (top < H && !pixels.slice(top * W, top * W + W).some(Boolean)) top++;
    const cy = Math.max(0, top - 2);
    for (const dx of [-2, 0, 2]) pixels[cy * W + half - 1 + dx] = "#ffd23f";
    for (let dx = -2; dx <= 2; dx++) if (cy + 1 < H) pixels[(cy + 1) * W + half - 1 + dx] = "#ffd23f";
  }
  return { width: W, height: H, pixels };
}

// ---------- Turns ----------
export function newBattle(you, cpu) {
  return { you, cpu, turn: 1, over: false, winner: null };
}

// The CPU's choice: random-ish at low levels, sensible at high levels.
export function cpuChooseMove(battle, rnd = Math.random) {
  const me = battle.cpu, foe = battle.you;
  const smart = me.level / MAX_LEVEL;
  const canSpecial = me.cooldown === 0;
  if (rnd() > 0.35 + smart * 0.6) {
    const options = canSpecial ? MOVES : ["attack", "defend"];
    return options[Math.floor(rnd() * options.length)];
  }
  const hpFrac = me.hp / me.maxHp;
  if (canSpecial) {
    if (me.type === "nature") { if (hpFrac < 0.55) return "special"; }
    else if (me.type === "metal") { if (me.shield === 0 && hpFrac < 0.9) return "special"; }
    else return "special";
  }
  // Brace for a big hit when low, or when the foe's special is ready.
  const foeHit = foe.atk * (foe.hex ? 0.75 : 1) * typeMultiplier(foe.type, me.type);
  if (hpFrac < 0.35 && me.hp <= foeHit * 1.6 && rnd() < 0.5 + smart * 0.3) return "defend";
  if (foe.cooldown === 0 && rnd() < 0.15 * smart) return "defend";
  return "attack";
}

// Plays one turn. Returns a list of events for the UI to show in order:
// { kind: "hit"|"miss"|"heal"|"status"|"skip"|"burn"|"faint", who, target, amount, crit, mult, text }.
export function playTurn(battle, youMove, cpuMove, rnd = Math.random) {
  if (battle.over) return [];
  const events = [];
  const { you, cpu } = battle;
  const moves = new Map([[you, youMove], [cpu, cpuMove]]);
  const priority = (f) => (moves.get(f) === "defend" ? 2 : moves.get(f) === "special" && f.type === "electric" ? 1 : 0);
  const order = [you, cpu].sort((a, b) => priority(b) - priority(a) || (b.speed + rnd() * 2) - (a.speed + rnd() * 2));

  const hit = (attacker, target, scale, { ignoreType = false, crit = null, ignoreDefense = false } = {}) => {
    if (target.dodge) {
      target.dodge = false;
      events.push({ kind: "miss", who: attacker, target, text: `${target.name} faded away and dodged!` });
      return 0;
    }
    const mult = ignoreType ? 1 : typeMultiplier(attacker.type, target.type);
    const isCrit = crit ?? rnd() < 0.1;
    let dmg = attacker.atk * scale * mult * (0.75 + rnd() * 0.5) * (attacker.hex ? 0.75 : 1) * (isCrit ? 1.5 : 1);
    if (!ignoreDefense) {
      if (target.defending) dmg *= 0.5;
      if (target.shield > 0) { dmg *= 0.4; target.shield--; }
    }
    const amount = Math.max(1, Math.round(dmg));
    target.hp = Math.max(0, target.hp - amount);
    events.push({ kind: "hit", who: attacker, target, amount, crit: isCrit, mult });
    return amount;
  };
  const heal = (f, frac) => {
    const amount = Math.min(f.maxHp - f.hp, Math.round(f.maxHp * frac));
    f.hp += amount;
    if (amount > 0) events.push({ kind: "heal", who: f, amount });
  };

  for (const f of order) if (moves.get(f) === "defend") f.defending = true;

  for (const actor of order) {
    const target = actor === you ? cpu : you;
    if (actor.hp <= 0 || target.hp <= 0) continue;
    if (actor.stunned) {
      actor.stunned = false;
      events.push({ kind: "skip", who: actor, text: `${actor.name} is stunned and can't move!` });
      continue;
    }
    const move = moves.get(actor);
    if (move === "attack") {
      hit(actor, target, 1);
    } else if (move === "defend") {
      events.push({ kind: "status", who: actor, text: `${actor.name} braces itself.` });
      heal(actor, 0.06);
    } else if (move === "special" && actor.cooldown === 0) {
      actor.cooldown = SPECIAL_COOLDOWN + 1; // counts down at the end of this turn
      const sp = SPECIALS[actor.type];
      events.push({ kind: "status", who: actor, special: true, text: `${actor.name} used ${sp.name}!` });
      switch (actor.type) {
        case "fire": hit(actor, target, 1.1); if (target.hp > 0) { target.burn = 3; events.push({ kind: "status", who: target, text: `${target.name} is on fire!` }); } break;
        case "electric": hit(actor, target, 1.25); if (target.hp > 0 && rnd() < 0.35) { target.stunned = true; events.push({ kind: "status", who: target, text: `${target.name} is stunned!` }); } break;
        case "nature": heal(actor, 0.35); break;
        case "water": hit(actor, target, 1.3); if (actor.burn) { actor.burn = 0; events.push({ kind: "status", who: actor, text: `${actor.name} put out the fire.` }); } break;
        case "magic": hit(actor, target, 0.9); if (target.hp > 0) { target.hex = 3; events.push({ kind: "status", who: target, text: `${target.name}'s attacks are weakened!` }); } break;
        case "shadow": hit(actor, target, 1, { crit: true, ignoreDefense: true }); break;
        case "metal": actor.shield = 2; events.push({ kind: "status", who: actor, text: `${actor.name} is covered in armor!` }); break;
        case "ghost": hit(actor, target, 0.8); actor.dodge = true; break;
        default: hit(actor, target, 1.35, { ignoreType: true }); heal(actor, 0.1);
      }
    } else {
      hit(actor, target, 1); // a special that isn't ready yet becomes an attack
    }
  }

  // End of turn: fire burns, effects wear off.
  for (const f of [you, cpu]) {
    if (f.hp > 0 && f.burn > 0) {
      const amount = Math.max(1, Math.round(f.maxHp * 0.07));
      f.hp = Math.max(0, f.hp - amount);
      f.burn--;
      events.push({ kind: "burn", who: f, target: f, amount, text: `${f.name} is hurt by its burn.` });
    }
    f.defending = false;
    if (f.hex > 0) f.hex--;
    if (f.cooldown > 0) f.cooldown--;
  }
  for (const f of [you, cpu]) if (f.hp <= 0) events.push({ kind: "faint", who: f, text: `${f.name} fainted!` });
  if (you.hp <= 0 || cpu.hp <= 0) {
    battle.over = true;
    battle.winner = you.hp > 0 ? "you" : cpu.hp > 0 ? "cpu" : "cpu";
  }
  battle.turn++;
  return events;
}

// ---------- Progress ----------
// { level: your creature's level (1..100), unlocked: highest CPU level you may fight, best }.
export function validProgress(p) {
  const clampL = (n, d) => Math.min(MAX_LEVEL, Math.max(1, Math.round(Number(n)) || d));
  return { level: clampL(p?.level, 1), unlocked: clampL(p?.unlocked, 1), champion: !!p?.champion };
}

// After a win against `cpuLevel`: the next level unlocks and your creature levels up to
// match the toughest CPU it has beaten. Returns { progress, leveledUp, unlockedNew }.
export function recordWin(progress, cpuLevel) {
  const p = validProgress(progress);
  const next = { ...p };
  if (cpuLevel >= p.unlocked) next.unlocked = Math.min(MAX_LEVEL, cpuLevel + 1);
  next.level = Math.max(p.level, Math.min(MAX_LEVEL, cpuLevel + 1));
  if (cpuLevel === MAX_LEVEL) next.champion = true;
  return { progress: next, leveledUp: next.level > p.level, unlockedNew: next.unlocked > p.unlocked };
}
