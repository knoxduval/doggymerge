// Builds the claude.ai artifact version of Pixel Animation Live into dist/artifact/.
// The artifact host wraps the page in its own document skeleton and blocks downloads,
// so this keeps only the page content and drops the PNG export and the Doggy Merge link.
//
//   node scripts/build-artifact.mjs
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "dist", "artifact");
const FILES = ["css/styles.css", "css/draw.css", "js/pixel/model.js", "js/pixel/projects.js", "js/pixel/live.js", "js/pixel/game.js", "js/pixel/battle.js", "js/pixel/draw.js"];

const html = readFileSync(join(root, "draw.html"), "utf8");
const pick = (re) => {
  const m = html.match(re);
  if (!m) throw new Error(`draw.html: missing ${re}`);
  return m[0];
};

const head = [
  pick(/<title>[\s\S]*?<\/title>/),
  ...html.match(/<link rel="preconnect"[^>]*>/g),
  pick(/<link href="https:\/\/fonts\.googleapis\.com[^>]*>/),
  ...html.match(/<link rel="stylesheet" href="css\/[^"]+">/g),
].join("\n");

let body = pick(/<body[^>]*>[\s\S]*<\/body>/)
  .replace(/^<body[^>]*>/, "")
  .replace(/<\/body>$/, "")
  .replace(/\s*<a class="tab back-link"[^>]*>[\s\S]*?<\/a>/, "")
  .replace(/\s*<button[^>]*id="export-btn"[\s\S]*?<\/button>/, "");
for (const gone of ['class="tab back-link"', 'id="export-btn"']) {
  if (body.includes(gone)) throw new Error(`could not remove ${gone}`);
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "index.html"), `${head}\n<div class="draw-page">${body}</div>\n`);
for (const f of FILES) {
  mkdirSync(dirname(join(out, f)), { recursive: true });
  cpSync(join(root, f), join(out, f));
}
console.log(`Built ${out}`);
