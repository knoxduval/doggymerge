// "Live": the animation comes to life in a little world. The character plays its frames
// while it wanders left and right on its own, turns at the edges, pauses, and hops.
// Tap the ground to call it over; tap the character to make it jump.
import { contentBounds } from "./model.js";

const GRAVITY = 2600; // px/s²
const MAX_SCALE = 24;

const rand = (a, b) => a + Math.random() * (b - a);

export function createLive(root) {
  const $ = (sel) => root.querySelector(sel);
  const world = $(".live-world");
  const actor = $(".live-actor");
  const sprite = $(".live-sprite");
  const ctx = sprite.getContext("2d");

  let raf = 0;
  let ro = null;
  let s = null; // everything about the running scene

  // Crops each frame to the drawn area once, as ImageData ready to paint.
  function prepareFrames(doc, box) {
    return doc.frames.map((pixels) => {
      const img = new ImageData(box.w, box.h);
      for (let y = 0; y < box.h; y++) {
        for (let x = 0; x < box.w; x++) {
          const p = pixels[(box.y + y) * doc.width + box.x + x];
          if (!p) continue;
          const n = parseInt(p.slice(1), 16);
          img.data.set([n >> 16, (n >> 8) & 255, n & 255, 255], (y * box.w + x) * 4);
        }
      }
      return img;
    });
  }

  // Sizes the character for the world and keeps it inside after a resize.
  function layout() {
    if (!s) return;
    const W = world.clientWidth;
    const groundTop = world.clientHeight * 0.78;
    const fit = Math.min((groundTop * 0.45) / s.box.h, (W * 0.38) / s.box.w);
    s.scale = Math.max(1, Math.min(MAX_SCALE, Math.floor(fit) || fit));
    s.aw = s.box.w * s.scale;
    s.ah = s.box.h * s.scale;
    s.W = W;
    s.groundTop = groundTop;
    actor.style.width = `${s.aw}px`;
    actor.style.height = `${s.ah}px`;
    actor.style.top = `${groundTop - s.ah}px`;
    s.x = Math.min(Math.max(s.x ?? (W - s.aw) / 2, 0), Math.max(0, W - s.aw));
  }

  function pickNext() {
    if (s.mode === "stay") {
      s.state = "idle";
      s.timer = rand(2.5, 5);
      return;
    }
    const r = Math.random();
    if (r < 0.62) {
      s.state = "walk";
      if (Math.random() < 0.3) s.dir = -s.dir;
      s.timer = rand(1.8, 4.5);
    } else if (r < 0.88) {
      s.state = "idle";
      s.timer = rand(0.7, 1.8);
    } else {
      s.state = "walk";
      s.timer = rand(1.5, 3);
      hop();
    }
  }

  function hop(power = 1) {
    if (s.y > 0) return;
    const height = Math.max(s.ah * 0.45, 40) * power;
    s.vy = Math.sqrt(2 * GRAVITY * height);
  }

  function step(now) {
    raf = requestAnimationFrame(step);
    const dt = Math.min(0.05, (now - (s.last ?? now)) / 1000);
    s.last = now;
    const max = Math.max(0, s.W - s.aw);
    const speed = Math.max(60, s.aw * 0.55) * (s.fps / 6);

    // Behavior: follow a tap target, else wander on a timer.
    if (s.target != null) {
      const d = s.target - s.x;
      if (Math.abs(d) < 4) {
        s.target = null;
        s.state = "idle";
        s.timer = rand(1, 2);
      } else {
        s.state = "walk";
        s.dir = Math.sign(d);
      }
    } else if ((s.timer -= dt) <= 0) {
      pickNext();
    }

    if (s.state === "walk" && s.mode === "walk") {
      // It hurries when called over.
      const step = s.dir * speed * (s.target != null ? 2.2 : 1) * dt;
      s.x = s.target != null && Math.abs(s.target - s.x) < Math.abs(step) ? s.target : s.x + step;
      if (s.x <= 0) { s.x = 0; s.dir = 1; }
      if (s.x >= max) { s.x = max; s.dir = -1; }
    } else if (s.mode === "stay") {
      s.x += ((s.W - s.aw) / 2 - s.x) * Math.min(1, dt * 6);
    }

    // Jumping.
    if (s.vy !== 0 || s.y > 0) {
      s.vy -= GRAVITY * dt;
      s.y = Math.max(0, s.y + s.vy * dt);
      if (s.y === 0 && s.vy < 0) s.vy = 0;
    }

    // Frames play at the animation's own speed, whatever it's doing.
    s.frameClock += dt;
    const frameLen = 1 / s.fps;
    if (s.frameClock >= frameLen) {
      s.frameClock %= frameLen;
      s.frame = (s.frame + 1) % s.frames.length;
      ctx.putImageData(s.frames[s.frame], 0, 0);
    }

    // A single-frame drawing gets a little bounce in its step so it still looks alive.
    const walking = s.state === "walk" && s.mode === "walk";
    const bob = s.frames.length === 1 && walking ? Math.abs(Math.sin(now / 140)) * s.scale * 1.5 : 0;
    const facing = s.dir * s.facing;
    actor.style.transform = `translate(${s.x}px, ${-(s.y + bob)}px)`;
    sprite.style.transform = facing < 0 ? "scaleX(-1)" : "none";
    const lift = Math.min(1, s.y / Math.max(1, s.ah));
    actor.style.setProperty("--shadow", String(1 - lift * 0.6));
  }

  function start(doc, { fps = 6, facing = 1 } = {}) {
    const box = contentBounds(doc);
    if (!box) return false;
    stop();
    s = {
      box, frames: prepareFrames(doc, box), fps: Math.max(1, fps), facing,
      mode: "walk", state: "walk", timer: rand(1.5, 3), dir: 1,
      x: null, y: 0, vy: 0, target: null, frame: 0, frameClock: 0, last: null,
    };
    sprite.width = box.w;
    sprite.height = box.h;
    ctx.putImageData(s.frames[0], 0, 0);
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
  }

  function setMode(mode) {
    if (!s) return;
    s.mode = mode;
    s.target = null;
    for (const b of root.querySelectorAll("[data-live-mode]")) {
      b.setAttribute("aria-pressed", String(b.dataset.liveMode === mode));
    }
    pickNext();
  }

  // Tap the character: jump. Tap anywhere else in the world: walk there.
  world.addEventListener("pointerdown", (e) => {
    if (!s) return;
    if (actor.contains(e.target)) { hop(1.4); return; }
    if (s.mode !== "walk") { hop(); return; }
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
