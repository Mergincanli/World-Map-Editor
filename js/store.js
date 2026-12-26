// Saving. Every change goes to this browser at once (IndexedDB) and, where the page may use it,
// to the artifact's own database so the same worlds open on other devices.
import { M, stash, uid } from './model.js';

const mem = new Map();
let idb = null,
  db = null,
  canWrite = true;
const open = () =>
  new Promise(ok => {
    try {
      const r = indexedDB.open('worldmaker', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('w');
      r.onsuccess = () => ok(r.result);
      r.onerror = r.onblocked = () => ok(null);
      setTimeout(() => ok(null), 2500);
    } catch {
      ok(null);
    }
  });
const tx = (mode, f) =>
  new Promise(ok => {
    if (!idb) return ok(undefined);
    try {
      const t = idb.transaction('w', mode),
        q = f(t.objectStore('w'));
      t.oncomplete = () => ok(q?.result);
      t.onerror = t.onabort = () => ok(undefined);
    } catch {
      ok(undefined);
    }
  });
export async function init() {
  idb = await open();
  return idb;
}
export const last = v => {
  try {
    if (v === undefined) return localStorage.getItem('wm-last');
    localStorage.setItem('wm-last', v);
  } catch {
    /* private mode */
  }
};
export const pref = (k, v) => {
  try {
    if (v === undefined) return JSON.parse(localStorage.getItem('wm-' + k));
    localStorage.setItem('wm-' + k, JSON.stringify(v));
  } catch {
    return null;
  }
};

/* ---------- worlds as plain objects ---------- */
export function worldJSON() {
  stash();
  const w = M.world;
  return {
    app: 'world-map-editor',
    v: 1,
    id: w.id,
    name: w.name,
    base: w.base,
    cur: w.cur,
    saved: w.saved || Date.now(),
    scenes: w.scenes.map(s => ({
      id: s.id,
      label: s.label,
      title: s.title,
      note: s.note,
      preset: s.preset,
      edited: !!s.edited,
      ...(s.edited || !s.preset ? { data: s.data } : {}),
    })),
  };
}
const meta = w => ({ id: w.id, name: w.name, saved: w.saved, kind: w.base.type, scenes: w.scenes.length });

async function squeeze(s) {
  if (!globalThis.CompressionStream) return 'p' + s;
  const b = new Uint8Array(
    await new Response(new Blob([s]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer(),
  );
  let o = '';
  for (let i = 0; i < b.length; i += 32768) o += String.fromCharCode(...b.subarray(i, i + 32768));
  return 'z' + btoa(o);
}
async function expand(s) {
  if (s[0] === 'p') return s.slice(1);
  const b = Uint8Array.from(atob(s.slice(1)), c => c.charCodeAt(0));
  return new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
}

let timer = 0,
  busy = false,
  again = false;
export const status = { text: 'Saved', set: null };
const say = t => {
  status.text = t;
  status.set?.(t);
};
export function schedule() {
  if (!M.world) return;
  say('Saving');
  clearTimeout(timer);
  timer = setTimeout(save, 1200);
}
const HERE = 'Saved in this browser',
  NOWHERE = 'Not saved: this browser blocks storage';
export async function save() {
  clearTimeout(timer);
  if (busy) {
    again = true;
    return;
  }
  if (!M.world || !M.dirty) return;
  busy = true;
  M.dirty = false;
  M.world.saved = Date.now();
  const w = worldJSON(),
    s = JSON.stringify(w);
  last(w.id);
  const kept = (await tx('readwrite', o => o.put({ meta: meta(w), json: s }, w.id))) !== undefined;
  if (kept) mem.delete(w.id);
  else mem.set(w.id, { meta: meta(w), json: s }); // lasts until the page closes
  let msg = kept ? HERE : NOWHERE;
  if (db && canWrite) {
    try {
      await push(w, s);
      msg = 'Saved';
    } catch (e) {
      if (e?.code === 'invalid_argument') canWrite = false;
      else
        msg = !kept
          ? 'Not saved yet, trying again'
          : e?.code === 'quota_exceeded'
            ? 'Online storage is full, saved in this browser'
            : HERE + ', will sync later';
    }
  }
  say(msg);
  busy = false;
  if (again || M.dirty) {
    again = false;
    schedule();
  }
}
export async function flush() {
  while (busy) await new Promise(r => setTimeout(r, 40));
  await save();
}
const PART = 200000;
async function push(w, s) {
  const z = await squeeze(s),
    n = Math.ceil(z.length / PART),
    d = db.doc('worlds/' + w.id),
    old = await d.get(),
    slot = old.exists && old.data().slot === 'a' ? 'b' : 'a';
  for (let i = 0; i < n; i++)
    await db.doc(`worlds/${w.id}/parts/${slot}${i}`).set({ d: z.slice(i * PART, (i + 1) * PART) });
  await d.set({ ...meta(w), slot, n });
}
async function pull(id, m) {
  let z = '';
  for (let i = 0; i < m.n; i++) {
    const p = await db.doc(`worlds/${id}/parts/${m.slot}${i}`).get();
    if (!p.exists) throw new Error('part missing');
    z += p.data().d;
  }
  return JSON.parse(await expand(z));
}
const remote = new Map();
export async function connect() {
  // resolves true once shared storage answered
  if (!globalThis.claude?.use) return false;
  db = await claude.use('db').catch(() => null);
  if (!db) return false;
  try {
    const q = await Promise.race([
      db.collection('worlds').get(),
      new Promise((_, no) => setTimeout(() => no(new Error('slow')), 10000)),
    ]);
    remote.clear();
    for (const d of q.docs) remote.set(d.id, d.data());
    return true;
  } catch {
    return false;
  }
}
export async function list() {
  const m = new Map();
  await tx('readonly', o => {
    // one at a time, because a world can be megabytes and only its summary is wanted
    o.openCursor().onsuccess = e => {
      const c = e.target.result;
      if (!c) return;
      if (c.value?.meta) m.set(c.key, { ...c.value.meta, where: 'here' });
      c.continue();
    };
  });
  for (const [k, w] of mem) m.set(k, { ...w.meta, where: 'here' });
  for (const [k, r] of remote) {
    const l = m.get(k);
    if (!l || r.saved > l.saved)
      m.set(k, { id: k, name: r.name, saved: r.saved, kind: r.kind, scenes: r.scenes, where: 'online' });
  }
  return [...m.values()].sort((a, b) => b.saved - a.saved);
}
export async function load(id) {
  const l = mem.get(id) || (await tx('readonly', o => o.get(id))),
    r = remote.get(id);
  if (r && (!l || r.saved > l.meta.saved)) {
    try {
      return await pull(id, r);
    } catch {
      if (!l) return null;
    }
  }
  return l ? JSON.parse(l.json) : null;
}
export async function remove(id) {
  mem.delete(id);
  remote.delete(id);
  await tx('readwrite', o => o.delete(id));
  if (db && canWrite) {
    try {
      const d = await db.doc('worlds/' + id).get();
      if (d.exists) {
        const { n } = d.data();
        await db.doc('worlds/' + id).delete();
        for (const s of ['a', 'b']) for (let i = 0; i < n; i++) await db.doc(`worlds/${id}/parts/${s}${i}`).delete();
      }
    } catch {
      /* stays online until next time */
    }
  }
}
export const remoteNewer = w => {
  const r = remote.get(w.id);
  return !!r && r.saved > (w.saved || 0);
};
export const checkImport = w => {
  if (!w || w.app !== 'world-map-editor' || !Array.isArray(w.scenes) || !w.base)
    throw new Error('That file is not a world saved from this editor.');
  return { ...w, id: uid() };
};
