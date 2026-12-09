# 🐶 Doggy Merge

Pick two dog breeds, merge them into a brand-new breed, see an AI-generated picture of the result, and add it to your collection.

Works in any modern browser and adapts to phone (iPhone), tablet (iPad) and desktop screens. It can also be added to the home screen.

## Features

- **Two breed lists** with 138 major breeds and a real photo of each, searchable and filterable by group (Sporting, Hound, Working, Terrier, Toy, Non-Sporting, Herding).
- **Merge** any two breeds, or tap **🎲 Surprise me** for a random pair.
- **Generated names**: well-known crosses get their real names (Labradoodle, Puggle, Pomsky…); every other pair gets an invented name that blends syllables from both breeds (e.g. Rottweiler + Golden Retriever → *Rottriever*). Tap 🔀 for alternatives, or type your own.
- **AI image** of the new dog, built from both parents' coats and features. Tap **🔄 New image** for a different take.
- **Collection** saved in your browser (localStorage), with a detail view and a remove option.
- **Merge your own dogs**: every saved dog appears under "Your dogs" at the top of both lists, so you can keep crossing them with breeds or with each other across generations.

## Pixel Animation Live

`draw.html` is a pixel-art editor (open **/draw.html** on the site).

- Pencil, eraser, paint-bucket fill and color picker, with gap-free strokes for fast mouse, finger or stylus movement.
- **🔀 Change location** (R): press on any part of your drawing and drag. The whole connected piece (every drawn square touching it, including at corners, in any color) moves with your finger or mouse, shown by a dashed box, and stays inside the grid. Letting go drops it on top of whatever is there; Undo puts it back.
- **Brush size**: pencil and eraser come in 1, 2, 3, 4 and 6 pixel thicknesses, each remembered separately (a thin pencil and a thick eraser). The outline on the canvas shows exactly what the brush will cover.
- 24-color palette, any custom color (color picker or hex), and your recently used colors.
- **Grid size slider** from 10×10 to 300×300 (with a box to type an exact size), toggleable grid, and a mirror mode for symmetrical drawings. Dragging is previewed live and letting go is one undo step.
- **Zoom**: − / + buttons (tap the % to see the whole grid again), + − 0 keys, Ctrl/⌘ + scroll or a trackpad pinch to zoom where you point, and two-finger pinch on phones and tablets. Move around with two fingers, the ✋ Pan tool (H), the middle mouse button or the scroll wheel. A small map in the corner shows which part you're looking at.
- **Animation frames**: **Next ▶** moves to the next frame, or adds a new blank grid on the last one. **Same as Last** copies the previous frame onto the current one so you only redraw what moves. Frames show as thumbnails you can tap, copy, reorder or delete (tap a frame and press Backspace, or use 🗑️ Delete; both ask "Are you sure?" first), and the previous frame shows faintly (onion skin) so you can line up the next drawing.
- **Playback**: a live preview loops through all frames at 1–24 frames per second.
- **📺 See Animation** (or A) plays the animation on the full screen, as big as it fits with crisp pixels. Pause or play (tap the picture or press Space), step through frames with ←/→ while paused, change the speed, and switch between a light and dark background. ✕ Close or Esc goes back.
- **🌟 Live**: your drawing comes to life in a little world (a night scene in dark mode) and does its own thing instead of replaying your frames. It takes the frame on screen as its pose and walks with a springy step, looks around, breathes, dances (♪), does spinning jumps and naps (Z). Tap the ground to call it over, tap it and it reacts, switch to **Stay** to keep it in one spot, or **Turn around** if it walks backwards.
- **🎮 Game Mode** (next to Live, or C) turns the drawing into a creature card with **⚔️ Power** and **🛡️ Toughness** from 1 to 10, worked out from how it looks: size, fiery colors, spiky points and bright colors add Power; size, a solid filled-in body, armor colors (dark, metal, blue, green) and symmetry add Toughness, and moving (more than one frame) adds a point of Power. Its main color gives it a type (Fire, Water, Nature, Electric, Magic, Shadow, Metal, Ghost or Rainbow) with an ability, and an untitled drawing gets a name from its looks. "Why these numbers?" lists every point, and after you change the drawing the card says how the stats changed. The rules live in `js/pixel/game.js`.
- **⚔️ Battles** (the Battle! button on the Game Mode card, or X): fight CPU creatures from **Lv 1 to Lv 100** on a ladder. Beat a level to unlock the next; every 10th level is a 👑 boss and Lv 100 is the final boss. Each turn pick ⚔️ Attack, 🛡️ Defend (halves damage, heals a little) or your type's ✨ special (Burn, Zap, Regrow, Splash, Hex, Sneak, Armor, Fade or Prism, then a 3-turn cooldown). Types are strong or weak against each other (Water beats Fire, Fire beats Nature and Metal, and so on). Your drawing's Power and Toughness set your attack and HP, and your creature levels up as it wins (+0.06 to both per level). CPUs get stronger faster than that, so each drawing meets a wall: redraw a stronger creature to climb higher (progress is kept in the browser and shared by all your drawings). The rules live in `js/pixel/battle.js`.
- Undo/redo (including frame changes), and your animation autosaves in the browser.
- **Projects**: **💾 Save** keeps the drawing as a named project (it asks for a name the first time; Ctrl/⌘+S works too). **⭐ Favorites** lists your saved projects to open, rename or delete, and **＋ New project** (or **✨ New animation** in the top bar) starts a fresh design, offering to save unsaved work first. On claude.ai, projects are stored privately in your Claude account (people who open a shared link with view-only access save in their own browser instead); elsewhere they're stored in the browser.
- **Save PNG** exports the current frame as a crisp, scaled-up image (about 1024px) with a transparent background.
- Keyboard: B pencil · E eraser · [ ] thinner/thicker · G fill · I pick · R change location · H pan · + − 0 zoom · ←/→ frames · Backspace delete frame · L same as last · Space play · A see animation · V live · C game mode · X battle ladder · 1/2/3 battle moves · O onion skin · # grid · M mirror · Ctrl/⌘+Z undo · Ctrl/⌘+Shift+Z redo. Right-click erases.

A private copy is also hosted as a claude.ai artifact. `node scripts/build-artifact.mjs` builds that version into `dist/` (without PNG export, since artifact pages block downloads).

## Running locally

It's a static site with no build step. Serve the folder with any web server (ES modules don't load from `file://`):

```sh
npm start          # python3 -m http.server 8000
# then open http://localhost:8000
```

Run the tests (Node 18+):

```sh
npm test
```

## Image generation

Images come from [Pollinations](https://pollinations.ai), which is free and needs no API key: the prompt and a random seed are encoded in an image URL. To use a different provider, change `imageUrl()` in `js/imagegen.js`. A provider that needs a secret API key should go through a small backend proxy so the key never reaches the browser.

When you save a dog, the app also tries to store a small thumbnail of the image in the collection, so saved dogs keep their picture even if the generator changes.

## Breed photos

Each breed's photo is the lead image of its Wikipedia article (or a hand-picked Wikimedia Commons photo where that image didn't suit), stored as small copies in `images/breeds/`. Authors and licenses are listed in [CREDITS.md](CREDITS.md), and the selected breed shows its photo credit in the app.

To refresh the photos or add a breed, run:

```sh
node scripts/fetch-breed-photos.mjs
```

It only downloads photos that aren't already in `images/breeds/`; delete a file to fetch it again. Set a breed's Wikipedia article in `TITLES` or a specific photo in `FILES` at the top of the script.

## Project layout

```
index.html            App shell
css/styles.css        Responsive styles (light and dark mode)
js/app.js             UI and state
js/breeds.js          Breed catalogue (group, size, temperament, look)
js/naming.js          Breed-name generator and description
js/imagegen.js        Prompt building and image-generator calls
js/storage.js         Collection persistence
js/mydogs.js          Turns saved dogs into mergeable "breeds"
js/breed-photos.js    Generated: photo paths and credits for each breed
draw.html             Pixel Animation Live page
css/draw.css          Pixel Animation Live styles
js/pixel/model.js     Pixel grid, fill, lines, undo history (no DOM)
js/pixel/projects.js  Saved projects (claude.ai database or localStorage)
js/pixel/live.js      Live mode: the character does its own thing
js/pixel/draw.js      Pixel Animation Live UI
images/breeds/        Breed photos (120px for lists, 330px for the selected breed)
scripts/              Photo lookup script
CREDITS.md            Generated: photo authors and licenses
tests/                Node tests (naming, saved dogs, image retries, pixel model, projects)
```

## Deploying

The app is published with GitHub Pages at **https://knoxduval.github.io/doggymerge/**. Pages serves the repository root of the publishing branch (Settings → Pages → Deploy from a branch) and republishes on every push. The empty `.nojekyll` file tells Pages to serve the files as they are, without a Jekyll build.

Any other static host works too (Cloudflare Pages, Vercel, Netlify).
