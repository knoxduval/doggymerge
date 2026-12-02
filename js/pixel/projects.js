// Saved projects. On claude.ai the artifact database keeps them in the viewer's own private
// area (data/users/<id>/), so they survive across devices and cleared browsers. Anywhere else
// (GitHub Pages, signed out) they live in this browser's localStorage.
//
// A project is { id, name, updatedAt, data } where data is a serialize() string.

const LOCAL_KEY = "pixelstudio.projects.v1";
const TIMEOUT_MS = 10_000;
// The database caps a document at 256 KiB; leave room for the other fields.
export const MAX_PROJECT_BYTES = 240_000;

export function newProjectId() {
  return "p-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
}

function withTimeout(promise, ms = TIMEOUT_MS) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject({ code: "timeout", message: "No answer" }), ms)),
  ]);
}

function isProject(p) {
  return p && typeof p.id === "string" && typeof p.name === "string" && typeof p.data === "string";
}

export function createLocalStore(storage = globalThis.localStorage) {
  const read = () => {
    try {
      const all = JSON.parse(storage.getItem(LOCAL_KEY));
      return all && typeof all === "object" ? all : {};
    } catch {
      return {};
    }
  };
  const write = (all) => {
    try {
      storage.setItem(LOCAL_KEY, JSON.stringify(all));
    } catch {
      throw { code: "quota_exceeded", message: "This browser's storage is full" };
    }
  };
  return {
    kind: "local",
    async list() {
      return Object.values(read()).filter(isProject).sort((a, b) => b.updatedAt - a.updatedAt);
    },
    async save(project) {
      const all = read();
      all[project.id] = project;
      write(all);
    },
    async remove(id) {
      const all = read();
      delete all[id];
      write(all);
    },
  };
}

function createCloudStore(db, uid) {
  const col = db.collection("data/users/" + uid);
  return {
    kind: "cloud",
    async list() {
      const snap = await withTimeout(col.get());
      return snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter(isProject)
        .sort((a, b) => b.updatedAt - a.updatedAt);
    },
    async save({ id, ...rest }) {
      await withTimeout(col.doc(id).set(rest));
    },
    async remove(id) {
      await withTimeout(col.doc(id).delete());
    },
  };
}

// Resolves the best store this view can use. Never rejects.
export async function openProjectStore() {
  try {
    const claude = globalThis.window?.claude;
    if (claude?.use) {
      const [db, user] = await Promise.all([claude.use("db"), claude.use("user")]);
      const uid = db && user ? await user.id() : null;
      if (db && uid) return createCloudStore(db, uid);
    }
  } catch {
    /* fall through to the browser */
  }
  return createLocalStore();
}

// A short message for a failed store call.
export function storeErrorMessage(e) {
  switch (e?.code) {
    case "quota_exceeded": return "Storage is full. Delete an old project and try again.";
    case "timeout":
    case "unavailable": return "Couldn't reach your saved projects. Check your connection and try again.";
    case "invalid_argument": return "You don't have permission to save projects here.";
    default: return "Something went wrong with your saved projects.";
  }
}
