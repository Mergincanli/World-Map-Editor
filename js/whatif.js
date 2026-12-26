// "What if": the viewer describes an event, Claude answers with map changes, they land in a new moment.
import { M, stats, edit, newNation, newSphere, provsOf, scene, emit } from './model.js';

let ask = null;
export async function ready() {
  ask = globalThis.claude?.use ? await claude.use('sample').catch(() => null) : null;
  return !!ask;
}
const norm = s =>
  String(s ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
const find = (list, name) => {
  const n = norm(name);
  if (!n) return 0;
  let i = list.findIndex(x => x && norm(x.name) === n);
  if (i < 0) i = list.findIndex(x => x && (norm(x.name).includes(n) || n.includes(norm(x.name))));
  return Math.max(0, i);
};
const hex = c => (/^#[0-9a-f]{6}$/i.test(c || '') ? c : undefined);

export async function propose(text, { signal, onStep }) {
  const s = stats(),
    sc = scene();
  const list = M.nations
    .map((n, i) =>
      n && s.cnt[i]
        ? `${n.name}${n.s && M.spheres[n.s] ? ' [' + M.spheres[n.s].name + ']' : ''}: ${s.cnt[i]} provinces, ${Math.round(s.area[i] / 1000)}k km2`
        : null,
    )
    .filter(Boolean)
    .join('\n');
  const prompt = `You edit a political map in a worldbuilding editor. The current moment is "${sc.label}: ${sc.title}". ${sc.note || ''}

Countries (sphere in brackets):
${list}

Spheres of influence: ${
    M.spheres
      .filter(Boolean)
      .map(x => x.name)
      .join(', ') || 'none yet'
  }

The author asks: ${text}

Work out a believable result and express it as map changes. When only part of a country changes hands, call the provinces tool first and use the exact province ids it gives you. Keep to what the request implies; do not redraw unrelated parts of the world.

Answer with JSON only:
{"label":"short date or year for the timeline, max 10 characters","title":"max 40 characters","story":"2 to 4 sentences on what happened","ops":[
 {"op":"new_country","name":"","color":"#rrggbb (muted)","government":"","from":["whole countries it absorbs"],"provinces":[ids]},
 {"op":"transfer","to":"country name or null for unclaimed","from":["whole countries"],"provinces":[ids]},
 {"op":"rename","country":"","name":""},
 {"op":"new_sphere","name":"","color":"#rrggbb"},
 {"op":"sphere","sphere":"sphere name or null to leave","countries":[""],"strength":1}
]}
Strength is 1 soft, 2 strong or 3 firm. Operations run in order.`;
  const provinces = {
    name: 'provinces',
    description:
      'Lists the provinces of one country with id, name and centre (longitude, latitude), so that part of it can change hands.',
    inputSchema: { type: 'object', properties: { country: { type: 'string' } }, required: ['country'] },
    execute({ country }) {
      const i = find(M.nations, country);
      if (!i) throw new Error('No country with that name on this map.');
      onStep?.(`Looking at ${M.nations[i].name}`);
      return provsOf(i)
        .slice(0, 420)
        .map(id => {
          const p = M.mesh.provs[id];
          return `${id} ${p.name} (${p.cx.toFixed(1)}, ${p.cy.toFixed(1)})`;
        })
        .join('\n');
    },
  };
  return ask.json(prompt, { tools: [provinces], signal, modelTier: 'complex' });
}

export function applyOps(r) {
  // returns how many changes could be placed on the map, and where
  let ok = 0,
    spheres = false;
  const where = new Set();
  if (!r || !Array.isArray(r.ops)) return { ok };
  const give = (o, to) => {
    let n = 0;
    for (const f of [].concat(o.from || [])) {
      const i = find(M.nations, f);
      if (i && i !== to) {
        for (const id of provsOf(i)) {
          M.owner[id] = to;
          where.add(id);
        }
        n++;
      }
    }
    for (const id of [].concat(o.provinces || []))
      if (Number.isInteger(id) && M.mesh.provs[id]?.polys && M.owner[id] !== to) {
        M.owner[id] = to;
        where.add(id);
        n++;
      }
    return n;
  };
  edit('What if', () => {
    for (const o of r.ops.slice(0, 200)) {
      let did = 0;
      if (o.op === 'new_country' && o.name) {
        const i = newNation({
          name: String(o.name).slice(0, 60),
          ...(hex(o.color) ? { color: o.color } : {}),
          gov: String(o.government || '').slice(0, 80),
        });
        did = give(o, i);
        if (!did) M.nations[i] = null;
      } else if (o.op === 'transfer') {
        const to = o.to ? find(M.nations, o.to) : 0;
        if (!o.to || to) did = give(o, to);
      } else if (o.op === 'rename' && o.name) {
        const i = find(M.nations, o.country);
        if (i) {
          M.nations[i].name = String(o.name).slice(0, 60);
          did = 1;
        }
      } else if (o.op === 'new_sphere' && o.name) {
        if (!M.spheres.some(s => s && norm(s.name) === norm(o.name)))
          did = newSphere({ name: String(o.name).slice(0, 60), ...(hex(o.color) ? { color: o.color } : {}) });
      } else if (o.op === 'sphere') {
        const s = o.sphere ? find(M.spheres, o.sphere) : 0;
        if (!o.sphere || s)
          for (const c of [].concat(o.countries || [])) {
            const i = find(M.nations, c);
            if (i) {
              M.nations[i].s = s;
              M.nations[i].l = Math.max(1, Math.min(3, o.strength | 0 || 3));
              did++;
              spheres = true;
            }
          }
      }
      if (did) ok++;
    }
    return ok > 0;
  });
  emit('tool');
  return { ok, spheres, where: [...where] };
}
