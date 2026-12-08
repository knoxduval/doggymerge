// "Live": the drawing comes to life and does its own thing. It doesn't replay the drawn
// frames; it takes one pose (the frame on screen) and gives it a mind of its own: it walks
// with a springy step, looks around, breathes, dances, does spinning jumps and naps.
// Tap the ground to call it over; tap it and it reacts.
import { contentBounds } from "./model.js";

const GRAVITY = 2600; // px/s²
const MAX_SCALE = 24;

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (weighted) => {
  let r = Math.random() * weighted.reduce((t, [, w]) => t + w, 0);
  for (const [v, w] of weighted) if ((r -= w) <= 0) return v;
  return weighted[0][0];
};

// What it might do next, and how likely each is.
const WANDER_ACTS = [["walk", 34], ["idle", 10], ["look", 12], ["dance", 12], ["spin", 9], ["jump", 9], ["sleep", 7]];
const STAY_ACTS = [["idle", 26], ["look", 20], ["dance", 22], ["spin", 12], ["jump", 12], ["sleep", 8]];

export function createLive(root) {
  const $ = (sel) => root.querySelector(sel);
  const world = $(".live-world");
  const actor = $(".live-actor");
  const body = $(".live-body");
  const sprite = $(".live-sprite");
  const ctx = sprite.getContext("2d");

  let raf = 0;
  let ro = null;
  let s = null; // everything about the running scene

  function paintPose(doc, pixels, box) {
    const img = new ImageData(box.w, box.h);
    for (let y = 0; y < box.h; y++) {
      for (let x = 0; x < box.w; x++) {
        const p = pixels[(box.y + y) * doc.width + box.x + x];
        if (!p) continue;
        const n = parseInt(p.slice(1), 16);
        img.data.set([n >> 16, (n >> 8) & 255, n & 255, 255], (y * box.w + x) * 4);
      }
    }
    sprite.width = box.w;
    sprite.height = box.h;
    ctx.putImageData(img, 0, 0);
  }

  // Sizes the character for the world and keeps it inside after a resize.
  function layout() {
    if (!s) return;
    const W = world.clientWidth;
    const groundTop = world.clientHeight * 0.78;
    const fit = Math.min((groundTop * 0.42) / s.box.h, (W * 0.36) / s.box.w);
    // Whole-number zoom keeps pixels crisp; a drawing too big for the world shrinks instead.
    s.scale = fit >= 1 ? Math.min(MAX_SCALE, Math.floor(fit)) : fit;
    s.aw = s.box.w * s.scale;
    s.ah = s.box.h * s.scale;
    s.W = W;
    s.groundTop = groundTop;
    actor.style.width = `${s.aw}px`;
    actor.style.height = `${s.ah}px`;
    actor.style.top = `${groundTop - s.ah}px`;
    s.x = Math.min(Math.max(s.x ?? (W - s.aw) / 2, 0), Math.max(0, W - s.aw));
  }

  const jumpSpeed = (power) => Math.sqrt(2 * GRAVITY * Math.max(s.ah * 0.45, 40) * power);
  const grounded = () => s.y === 0 && s.vy === 0;

  // `force` lets a tap jump even mid-hop, so it always reacts.
  function hop(power = 1, force = false) {
    if (!grounded() && !force) return false;
    s.vy = Math.max(s.vy, jumpSpeed(power));
    s.squash = 0;
    return true;
  }

  function spin(force = false) {
    if (hop(1.35, force)) { s.spinT = 0; s.spinDir = s.dir * s.facing; }
  }

  // A little symbol that floats up from the character: ♪ ♥ Z ! ?
  function emote(text) {
    const el = document.createElement("span");
    el.className = "live-emote";
    el.textContent = text;
    el.style.left = `${s.x + s.aw * (s.dir * s.facing > 0 ? 0.78 : 0.22)}px`;
    el.style.top = `${s.groundTop - s.ah - s.y - 4}px`;
    el.style.fontSize = `${Math.round(Math.min(44, Math.max(20, s.ah * 0.22)))}px`;
    el.addEventListener("animationend", () => el.remove());
    world.append(el);
  }

  function setAct(act) {
    s.act = act;
    s.actT = 0;
    s.beat = 0;
    switch (act) {
      case "walk":
        if (Math.random() < 0.35) s.dir = -s.dir;
        s.timer = rand(2, 4.5);
        break;
      case "idle": s.timer = rand(1, 2.4); break;
      case "look": s.timer = rand(1.6, 2.6); if (Math.random() < 0.5) emote("?"); break;
      case "dance": s.timer = rand(2.2, 3.6); emote("♪"); break;
      case "spin": spin(); s.act = "idle"; s.timer = rand(1.1, 1.6); break;
      case "jump": hop(1.6); s.act = "idle"; s.timer = rand(1, 1.5); break;
      case "sleep": s.timer = rand(4, 7); break;
    }
  }

  function pickNext() {
    let next = pick(s.mode === "walk" ? WANDER_ACTS : STAY_ACTS);
    if (next === "sleep" && s.lastAct === "sleep") next = "idle";
    s.lastAct = next;
    setAct(next);
  }

  function step(now) {
    raf = requestAnimationFrame(step);
    const dt = Math.min(0.05, (now - (s.last ?? now)) / 1000);
    s.last = now;
    s.t += dt;
    s.actT += dt;
    const max = Math.max(0, s.W - s.aw);
    const speed = Math.max(70, s.aw * 0.6);

    // Decide what to do: follow a tap, else keep doing the current thing until it's time to change.
    if (s.target != null && s.mode === "walk") {
      s.act = "run";
      s.dir = Math.sign(s.target - s.x) || s.dir;
      if (Math.abs(s.target - s.x) < 3) {
        s.target = null;
        emote("!");
        setAct("idle");
      }
    } else if ((s.timer -= dt) <= 0) {
      pickNext();
    }

    // Move.
    let moving = 0;
    if (s.act === "walk" || s.act === "run") {
      const v = speed * (s.act === "run" ? 2.4 : 1);
      const dx = s.dir * v * dt;
      s.x = s.target != null && Math.abs(s.target - s.x) < Math.abs(dx) ? s.target : s.x + dx;
      if (s.x <= 0) { s.x = 0; s.dir = 1; }
      if (s.x >= max) { s.x = max; s.dir = -1; }
      moving = s.act === "run" ? 2 : 1;
    } else if (s.mode === "stay") {
      s.x += ((s.W - s.aw) / 2 - s.x) * Math.min(1, dt * 5);
    }
    if (s.act === "look" && s.actT > 0.5 + s.beat * 0.65) { s.beat++; s.dir = -s.dir; }
    if (s.act === "dance" && grounded() && s.actT > s.beat * 0.42) { s.beat++; hop(0.35); if (s.beat % 4 === 0) emote("♪"); }
    if (s.act === "sleep" && s.actT > 0.6 + s.beat * 1.2) { s.beat++; emote("Z"); }

    // Springy steps while walking or running.
    let stepY = 0;
    if (moving) {
      const before = Math.floor(s.phase / Math.PI);
      s.phase += dt * (moving === 2 ? 15 : 9);
      if (Math.floor(s.phase / Math.PI) !== before) s.squash = Math.max(s.squash, 0.35);
      stepY = Math.abs(Math.sin(s.phase)) * Math.max(4, s.ah * (moving === 2 ? 0.1 : 0.07));
    }

    // Jumps, with a squash on landing.
    if (s.vy !== 0 || s.y > 0) {
      s.vy -= GRAVITY * dt;
      s.y = Math.max(0, s.y + s.vy * dt);
      if (s.y === 0 && s.vy < 0) {
        s.squash = Math.min(1, -s.vy / jumpSpeed(1)) * 0.9;
        s.vy = 0;
      }
    }
    s.squash = Math.max(0, s.squash - dt * 4.5);

    // Body shape: breathing, sleepy slump, stretch in the air, squash on landing.
    let sx = 1, sy = 1, rot = 0;
    if (s.act === "idle" || s.act === "look" || s.act === "dance") {
      const b = Math.sin(s.t * 2.6) * 0.03;
      sy += b; sx -= b / 2;
    }
    if (s.act === "sleep") {
      const b = Math.sin(s.t * 1.6) * 0.03;
      sy = 0.86 + b; sx = 1.07 - b / 2;
    }
    if (s.y > 0) {
      const stretch = Math.max(-1, Math.min(1, s.vy / jumpSpeed(1))) * 0.14;
      sy += stretch; sx -= stretch / 2;
    }
    sy -= s.squash * 0.28;
    sx += s.squash * 0.2;

    // Lean into the walk, wiggle when dancing, and spin on a spinning jump.
    if (moving) rot = s.dir * (moving === 2 ? 9 : 4);
    if (s.act === "dance") rot = Math.sin(s.t * 9) * 12;
    // Rock on the bottom corner it tilts toward, so it never sinks into the ground.
    let origin = rot > 0 ? "100% 100%" : rot < 0 ? "0% 100%" : "50% 100%";
    if (s.spinT != null) {
      s.spinT += dt;
      const k = Math.min(1, s.spinT / 0.7);
      rot += s.spinDir * 360 * (1 - (1 - k) ** 3);
      origin = "50% 50%";
      if (k >= 1) s.spinT = null;
    }

    const face = s.dir * s.facing;
    actor.dataset.act = s.spinT != null ? "spin" : s.y > 0 && s.act === "idle" ? "jump" : s.act;
    actor.style.transform = `translate(${s.x}px, ${-(s.y + stepY)}px)`;
    body.style.transformOrigin = origin;
    body.style.transform = `rotate(${rot}deg)`;
    sprite.style.transform = `scale(${face < 0 ? -sx : sx}, ${sy})`;
    actor.style.setProperty("--shadow", String(1 - Math.min(1, (s.y + stepY) / Math.max(1, s.ah)) * 0.6));
  }

  // Starts the scene with one pose: the given frame, or the first frame with a drawing.
  function start(doc, { frame = doc.current, facing = 1 } = {}) {
    const drawn = (f) => f && f.some((p) => p !== null);
    const idx = drawn(doc.frames[frame]) ? frame : doc.frames.findIndex(drawn);
    if (idx < 0) return false;
    const pixels = doc.frames[idx];
    const box = contentBounds({ width: doc.width, height: doc.height, frames: [pixels] });
    stop();
    paintPose(doc, pixels, box);
    s = {
      box, facing, mode: "walk", act: "walk", lastAct: "walk", timer: rand(1.5, 3), actT: 0, beat: 0,
      dir: 1, x: null, y: 0, vy: 0, target: null, phase: 0, squash: 0, spinT: null, spinDir: 1, t: 0, last: null,
    };
    layout();
    ro = new ResizeObserver(layout);
    ro.observe(world);
    setMode("walk");
    raf = requestAnimationFrame(step);
    return true;
  }

  function stop() {
    cancelAnimationFrame(raf);
    raf = 0;
    ro?.disconnect();
    ro = null;
    for (const el of world.querySelectorAll(".live-emote")) el.remove();
  }

  function setMode(mode) {
    if (!s) return;
    s.mode = mode;
    s.target = null;
    for (const b of root.querySelectorAll("[data-live-mode]")) {
      b.setAttribute("aria-pressed", String(b.dataset.liveMode === mode));
    }
    setAct(mode === "walk" ? "walk" : "idle");
  }

  // Tap the character: it reacts (wakes up, or jumps for joy). Tap the ground: it runs there.
  world.addEventListener("pointerdown", (e) => {
    if (!s) return;
    if (actor.contains(e.target)) {
      if (s.act === "sleep") { emote("!"); setAct("idle"); hop(1, true); return; }
      const r = Math.random();
      if (r < 0.45) { spin(true); emote("♥"); } else if (r < 0.75) { hop(1.7, true); emote("!"); } else { setAct("dance"); }
      return;
    }
    if (s.mode !== "walk") { setAct("jump"); return; }
    if (s.act === "sleep") emote("!");
    const r = world.getBoundingClientRect();
    s.target = Math.min(Math.max(e.clientX - r.left - s.aw / 2, 0), Math.max(0, s.W - s.aw));
  });

  return {
    start,
    stop,
    setMode,
    turnAround() { if (s) s.facing = -s.facing; return s?.facing ?? 1; },
  };
}
