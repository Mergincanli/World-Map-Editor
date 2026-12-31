// Panels, tool options, timeline and dialogs.
import {
  M,
  edit,
  begin,
  end,
  emit,
  undo as undoStep,
  redo as redoStep,
  newNation,
  newSphere,
  removeNation,
  removeSphere,
  sphereOf,
  stats,
  scene,
  resetScene,
  bboxOf,
  LEVELS,
} from './model.js';
import { T, TOOLS, setTool, zoomBy } from './tools.js';
import { PINS } from './labels.js';
import { THEMES } from './themes.js';
import { status } from './store.js';
import { readFile } from './import.js';
import { toned } from './tone.js';
import { slug, saveFile, geojson, provinceMap, legendRows } from './export.js';
import * as whatif from './whatif.js';
import { $, h, svg, seg, swatch, dot, slider, check, choose, km, pct, ago } from './dom.js';

const ICON = {
  select: '<path d="M5.5 3.5 11 19l2.4-6.6L20 10z"/>',
  paint:
    '<path d="M14.5 3.5 20.5 9.5 12.5 16 8 11.5zM8 11.5c-3 .5-3.500 3-3.500 5.200 0 1.300-.8 2.300-2 2.800 4 1.200 9.200.6 10-3.500"/>',
  sphere: '<circle cx="9" cy="12" r="6"/><circle cx="15" cy="12" r="6"/>',
  redraw:
    '<path d="M4 18c2-8 5 1 8-5S15 5 20 5"/><circle cx="4" cy="18.500" r="1.800"/><circle cx="20" cy="5" r="1.800"/>',
  split:
    '<circle cx="6" cy="6.500" r="2.800"/><circle cx="6" cy="17.500" r="2.800"/><path d="M8.300 8 20 17.500M8.300 16 20 6.500"/>',
  land: '<path d="m2.500 18.500 6.500-11 4 6.500 2.500-3.500 6 8z"/>',
  marker:
    '<path d="M12 21.500S5.200 15.500 5.200 10a6.800 6.800 0 0 1 13.600 0c0 5.500-6.800 11.500-6.800 11.500z"/><circle cx="12" cy="10" r="2.400"/>',
  arrow: '<path d="M4 20C6 12 11 8.500 19.500 8.500M14.500 3.500l5 5-5 5"/>',
  text: '<path d="M5 7V4.500h14V7M12 4.500v15M9 19.500h6"/>',
  trash: '<path d="M5 7h14M10 4h4M7 7l1 13h8l1-13M10.500 11v5M13.500 11v5"/>',
  stop: '<path class="fill" d="M7 6h3.600v12H7zM13.400 6H17v12h-3.600z"/>',
  play: '<path class="fill" d="M8 5v14l11-7z"/>',
};
let app,
  tab = 'countries',
  cache = null;
const panel = $('#panel'),
  small = () => innerWidth <= 1000;
const byName = (list, keep = () => true) =>
  list
    .map((x, i) => [i, x])
    .filter(([i, x]) => x && keep(i, x))
    .sort((a, b) => a[1].name.localeCompare(b[1].name, 'en'));
const calc = () => (cache ??= stats());
let toastT = 0;
export function toast(t) {
  const e = $('#toast');
  e.textContent = t;
  e.hidden = false;
  clearTimeout(toastT);
  toastT = setTimeout(
    () => {
      e.hidden = true;
    },
    2600 + t.length * 35,
  );
}

/* A field that edits the open world: one undo step from focus to blur. */
const live = (label, set) => {
  let ch = false;
  return {
    onfocus: () => {
      ch = false;
      begin(label);
    },
    oninput: e => {
      begin(label);
      ch = true;
      set(e.target.value);
    },
    onblur: () => {
      end(ch);
      if (ch) emit('lists');
      ch = false;
    },
    onchange: e => {
      if (e.target.type === 'color') {
        end(ch);
        ch = false;
        emit('lists');
      }
    },
    onkeydown: e => {
      if (e.key === 'Escape' || (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA')) e.target.blur();
      e.stopPropagation();
    },
  };
};

/* ---------- tools ---------- */
const plus = () => svg('<path d="M12 5v14M5 12h14"/>'),
  named = (list, icon, keep) => byName(list, keep).map(([i, n]) => [i, n.name, () => icon(n.color)]);
const nationSelect = (id, value, pick, label = 'Country') =>
  choose({
    id,
    label,
    value,
    find: true,
    items: [
      ...(M.nations[value] ? [] : [[0, 'Choose a country']]),
      ['new', 'New country', plus, true],
      ...named(M.nations, swatch),
    ],
    pick(v) {
      if (v === 'new') {
        edit('New country', () => {
          M.active = M.sel = newNation();
        });
        openNation(M.active, true);
      } else if (v) pick(v);
    },
  });
const sphereSelect = (id, value) =>
  choose({
    id,
    label: 'Sphere',
    value,
    items: [
      ...(M.spheres[value] ? [] : [[0, 'Choose a sphere']]),
      ['new', 'New sphere', plus, true],
      ...named(M.spheres, dot),
    ],
    pick(v) {
      if (v === 'new') {
        edit('New sphere', () => {
          M.sphere = newSphere();
        });
        openTab('spheres');
        focusSphere(M.sphere);
      } else if (v) M.sphere = v;
      emit('lists', 'tool');
    },
  });
const pinSelect = (value, pick) =>
  choose({ id: 'mk', label: 'Marker type', value, find: false, items: Object.entries(PINS), pick });
const strength = () =>
  seg(
    'Strength',
    [1, 2, 3].map(l => [l, LEVELS[l]]),
    M.level,
    v => {
      M.level = v;
    },
  );
const ragged = v => (v < 0.08 ? 'smooth' : v < 0.4 ? 'natural' : v < 0.75 ? 'rough' : 'wild');
function markEditor(m) {
  const change = (k, l) =>
      live(l, v => {
        const q = M.marks.find(x => x.id === m.id);
        if (q) {
          q[k] = v;
          app.inv('over');
        }
      }),
    del = h(
      'button',
      {
        class: 'btn warn',
        type: 'button',
        onclick: () => {
          edit('Delete marker', () => {
            M.marks = M.marks.filter(x => x.id !== m.id);
            M.markSel = null;
          });
          emit('tool');
        },
      },
      'Delete',
    );
  return [
    m.type === 'pin' &&
      pinSelect(m.kind, v => {
        edit('Marker type', () => {
          const q = M.marks.find(x => x.id === m.id);
          if (q) q.kind = v;
        });
        T.pin = v;
      }),
    h('input', {
      id: 'ml',
      type: 'text',
      value: m.label,
      placeholder: m.type === 'pin' ? 'Name this place' : 'Label',
      'aria-label': 'Label',
      autocomplete: 'off',
      style: 'width:190px',
      ...change('label', 'Label'),
    }),
    h('input', {
      id: 'mc',
      type: 'color',
      value: m.color || '#333333',
      'aria-label': 'Colour',
      ...change('color', 'Marker colour'),
    }),
    m.type !== 'pin' &&
      slider(
        'ms',
        'Size',
        8,
        80,
        1,
        Math.round(m.type === 'text' ? m.size : m.size),
        v => String(v),
        v => {
          begin('Size');
          const q = M.marks.find(x => x.id === m.id);
          if (q) q.size = v;
          app.inv('over');
        },
      ),
    m.type === 'text' &&
      check('mi', 'Italic', m.italic, v =>
        edit('Italic', () => {
          const q = M.marks.find(x => x.id === m.id);
          if (q) q.italic = v;
        }),
      ),
    del,
  ];
}
let optSig = '';
function renderOpts(force) {
  const mk = M.marks.find(m => m.id === M.markSel),
    t = T.tool,
    sig = [
      t,
      mk?.id,
      mk?.kind,
      M.sel,
      M.nations[M.sel]?.name,
      M.nations[M.sel]?.color,
      M.active,
      M.nations[M.active]?.name,
      M.nations[M.active]?.color,
      M.sphere,
      M.spheres[M.sphere]?.name,
      M.spheres[M.sphere]?.color,
      M.nations.length,
      M.spheres.length,
      M.level,
      T.scope.paint,
      T.scope.sphere,
      T.target,
      T.exact,
      T.land,
      T.brush,
      T.contested,
      panel.hidden,
    ].join('|');
  if (sig === optSig && !force) return;
  const box = $('#opts');
  if (
    !force &&
    box.contains(document.activeElement) &&
    /text|range|color/.test(document.activeElement.type) &&
    optSig.startsWith([t, mk?.id].join('|'))
  )
    return;
  optSig = sig;
  let k = [],
    hint = TOOLS[t][2];
  const brush = () =>
    slider(
      'br',
      'Brush',
      0,
      90,
      1,
      T.brush,
      v => (v ? v + ' px' : 'click'),
      v => {
        T.brush = v;
      },
    );
  const lock = () =>
      check('lk', 'Only take from the country I start on', T.lock, v => {
        T.lock = v;
      }),
    wob = () =>
      slider('wb', 'Line', 0, 1, 0.05, T.wobble, ragged, v => {
        T.wobble = v;
      });
  if (mk && (t === 'select' || mk.type === { marker: 'pin', arrow: 'arrow', text: 'text' }[t])) {
    k = markEditor(mk);
    hint = t === 'select' ? 'Drag it on the map to move it.' : hint;
  } else if (t === 'select') {
    const n = M.nations[M.sel];
    if (n) {
      const a = calc();
      k = [
        h('span', { class: 'who' }, swatch(n.color), h('span', { text: n.name })),
        h('span', {
          class: 'meta',
          text: a.cnt[M.sel]
            ? `${km(a.area[M.sel])}, ${a.cnt[M.sel]} ${a.cnt[M.sel] === 1 ? 'province' : 'provinces'}`
            : 'No land yet',
        }),
        (small() || panel.hidden) &&
          h('button', { class: 'btn', type: 'button', onclick: () => openNation(M.sel) }, 'Details'),
        h(
          'button',
          {
            class: 'btn',
            type: 'button',
            onclick: () => {
              M.active = M.sel;
              setTool('paint');
            },
          },
          'Paint with it',
        ),
      ];
      hint = '';
    }
  } else if (t === 'paint')
    k = [
      nationSelect('pn', M.active, v => {
        M.active = v;
        emit('lists', 'tool');
      }),
      seg(
        'What a stroke takes',
        [
          ['provinces', 'Provinces'],
          ['country', 'Whole countries'],
        ],
        T.scope.paint,
        v => {
          T.scope.paint = v;
          renderOpts(true);
        },
      ),
      brush(),
      T.scope.paint === 'provinces' && lock(),
    ];
  else if (t === 'sphere') {
    k = [
      sphereSelect('sn', M.sphere),
      seg(
        'What a click takes',
        [
          ['country', 'Countries'],
          ['provinces', 'Provinces'],
        ],
        T.scope.sphere,
        v => {
          T.scope.sphere = v;
          renderOpts(true);
        },
      ),
      strength(),
      T.scope.sphere === 'country'
        ? check('ct', 'As a rival claim (striped)', T.contested, v => {
            T.contested = v;
          })
        : brush(),
    ];
    if (T.scope.sphere !== 'country')
      hint = 'Drag over land to put single provinces in a sphere, whatever their country does.';
  } else if (t === 'redraw') {
    k = [
      seg(
        'What to give the area to',
        [
          ['country', 'Country'],
          ['sphere', 'Sphere'],
        ],
        T.target,
        v => {
          T.target = v;
          renderOpts(true);
        },
      ),
      T.target === 'sphere'
        ? sphereSelect('sn', M.sphere)
        : nationSelect('pn', M.active, v => {
            M.active = v;
            emit('lists', 'tool');
          }),
      seg(
        'Border',
        [
          [true, 'Follow my line'],
          [false, 'Snap to provinces'],
        ],
        T.exact,
        v => {
          T.exact = v;
          renderOpts(true);
        },
      ),
      T.exact && wob(),
      lock(),
    ];
    if (!T.exact) hint = 'Draw a loop. Every province whose centre is inside changes hands.';
  } else if (t === 'split') k = [wob()];
  else if (t === 'land')
    k = [
      seg(
        'Land',
        [
          ['raise', 'Raise land'],
          ['sink', 'Sink land'],
        ],
        T.land,
        v => {
          T.land = v;
          renderOpts(true);
        },
      ),
      slider('wb', 'Coast', 0, 1, 0.05, T.coast, ragged, v => {
        T.coast = v;
      }),
      T.land === 'raise' &&
        h(
          'div',
          { class: 'field' },
          'Belongs to',
          choose({
            id: 'lo',
            label: 'Belongs to',
            value: T.landOwner,
            find: false,
            items: [
              ['none', 'Nobody yet'],
              ['new', 'A new country'],
              M.nations[M.active] && ['active', M.nations[M.active].name, () => swatch(M.nations[M.active].color)],
            ].filter(Boolean),
            pick(v) {
              T.landOwner = v;
              renderOpts(true);
            },
          }),
        ),
      T.land === 'raise' &&
        check('lp', 'Divide into provinces', T.parts, v => {
          T.parts = v;
        }),
    ];
  else if (t === 'marker')
    k = [
      pinSelect(T.pin, v => {
        T.pin = v;
        renderOpts(true);
      }),
      h('input', {
        id: 'mc',
        type: 'color',
        value: T.color,
        'aria-label': 'Colour',
        oninput: e => {
          T.color = e.target.value;
        },
      }),
    ];
  else if (t === 'arrow')
    k = [
      seg(
        'Kind',
        [
          ['attack', 'Offensive'],
          ['route', 'Route'],
        ],
        T.arrow,
        v => {
          T.arrow = v;
        },
      ),
      h('input', {
        id: 'mc',
        type: 'color',
        value: T.color,
        'aria-label': 'Colour',
        oninput: e => {
          T.color = e.target.value;
        },
      }),
    ];
  box.replaceChildren(...k.flat().filter(Boolean), ...(hint ? [h('span', { class: 'hint', text: hint })] : []));
}
function toolChanged() {
  for (const b of $('#tools').children) b.setAttribute('aria-pressed', String(b.dataset.tool === T.tool));
  if (T.tool === 'sphere' || (T.tool === 'redraw' && T.target === 'sphere')) {
    if (app.look.mode === 0) app.setLook({ mode: 1 });
    if (!M.spheres[M.sphere]) M.sphere = Math.max(0, M.spheres.findIndex(Boolean));
  } else if (T.tool === 'paint' && app.look.mode === 1) app.setLook({ mode: 2 });
  renderOpts(true);
}

/* ---------- countries ---------- */
function renderList() {
  const a = calc(),
    q = $('#search').value.trim().toLowerCase(),
    rows = M.nations
      .map((n, i) => [i, n])
      .filter(([, n]) => n && (!q || n.name.toLowerCase().includes(q)))
      .sort((x, y) => a.area[y[0]] - a.area[x[0]] || x[1].name.localeCompare(y[1].name));
  $('#nlist').replaceChildren(
    ...rows.map(([i, n]) =>
      h(
        'button',
        {
          class: 'row',
          type: 'button',
          'aria-current': String(i === M.sel),
          onclick: () => {
            pick(i);
            if (a.cnt[i]) app.flyNation(i);
          },
        },
        swatch(n.color),
        h('span', { class: 'n', text: n.name }),
        n.s && M.spheres[n.s] ? dot(M.spheres[n.s].color) : null,
        h('small', { text: a.cnt[i] ? pct(a.area[i] / a.land) : 'no land' }),
      ),
    ),
    ...(rows.length
      ? []
      : [
          h('p', {
            class: 'meta',
            text: q ? 'No country has that name.' : 'No countries yet. Raise some land, then make one with New.',
          }),
        ]),
  );
}
let detSig = '';
function renderDetail(force) {
  const box = $('#detail'),
    n = M.nations[M.sel],
    sc = scene(),
    a = calc();
  const facts = () =>
    n
      ? !a.cnt[M.sel]
        ? 'No land yet. Paint some on the map.'
        : `${km(a.area[M.sel])}, ${pct(a.area[M.sel] / a.land)} of all land, ${a.cnt[M.sel]} ${a.cnt[M.sel] === 1 ? 'province' : 'provinces'}`
      : '';
  const sig = n ? 'n' + M.sel + sc?.id : 's' + sc?.id + sc?.title + sc?.note + sc?.label + sc?.edited;
  if (!force && box.contains(document.activeElement) && document.activeElement !== document.body && sig === detSig) {
    const f = $('#facts');
    if (f) f.textContent = facts();
    return;
  }
  detSig = sig;
  if (!n) {
    box.replaceChildren(
      sc
        ? h(
            'div',
            { class: 'card' },
            h('div', { style: 'font:500 21px/1.1 "Alegreya SC",Georgia,serif', text: `${sc.label}: ${sc.title}` }),
            sc.note && h('div', { text: sc.note }),
            h(
              'div',
              { class: 'acts' },
              h('button', { class: 'btn', type: 'button', onclick: () => momentDialog(sc.id) }, 'Edit this moment'),
              sc.preset &&
                sc.edited &&
                h('button', { class: 'btn', type: 'button', onclick: reset }, 'Undo all my changes'),
            ),
          )
        : '',
    );
    return;
  }
  const i = M.sel,
    set = (k, l) =>
      live(l, v => {
        if (M.nations[i]) {
          M.nations[i][k] = v;
          emit(k === 'color' ? 'state' : 'marks');
        }
      }),
    sel = (id, label, v, f) =>
      h(
        'div',
        { class: 'f' },
        label,
        choose({
          id,
          label,
          value: v || 0,
          wide: 'width:100%',
          items: [[0, 'None'], ...named(M.spheres, dot)],
          pick(x) {
            edit(label, () => f(x));
            emit('tool');
          },
        }),
      );
  box.replaceChildren(
    h(
      'div',
      { class: 'card' },
      h(
        'div',
        { class: 'head' },
        h('input', { id: 'nc', type: 'color', value: n.color, 'aria-label': 'Colour', ...set('color', 'Colour') }),
        h('input', {
          id: 'nn',
          type: 'text',
          value: n.name,
          'aria-label': 'Name',
          maxLength: 60,
          autocomplete: 'off',
          ...set('name', 'Rename'),
        }),
      ),
      h('div', { id: 'facts', class: 'meta', text: facts() }),
      h(
        'div',
        { class: 'acts' },
        h(
          'button',
          {
            class: 'btn go',
            type: 'button',
            onclick: () => {
              M.active = i;
              setTool('paint');
              if (small()) togglePanel(false);
            },
          },
          'Paint with it',
        ),
        h(
          'button',
          {
            class: 'btn',
            type: 'button',
            onclick: () => {
              app.flyNation(i);
              if (small()) togglePanel(false);
            },
          },
          'Zoom to it',
        ),
      ),
      h(
        'div',
        { class: 'two' },
        sel('ns', 'Sphere', n.s, v => {
          n.s = v;
          if (v && !n.l) n.l = 3;
          if (n.s2 === v) n.s2 = 0;
          renderDetail(true);
        }),
        sel('n2', 'Rival claim', n.s2, v => {
          n.s2 = v;
          n.l2 = n.l2 || 2;
        }),
      ),
      n.s
        ? seg(
            'Strength of influence',
            [1, 2, 3].map(l => [l, LEVELS[l]]),
            n.l || 3,
            v =>
              edit('Strength', () => {
                n.l = v;
              }),
          )
        : null,
      h(
        'div',
        { class: 'two' },
        h(
          'label',
          { class: 'f', for: 'ng' },
          'Government',
          h('input', { id: 'ng', type: 'text', value: n.gov || '', autocomplete: 'off', ...set('gov', 'Government') }),
        ),
        h(
          'label',
          { class: 'f', for: 'nl' },
          'Leader',
          h('input', {
            id: 'nl',
            type: 'text',
            value: n.leader || '',
            autocomplete: 'off',
            ...set('leader', 'Leader'),
          }),
        ),
      ),
      h(
        'label',
        { class: 'f', for: 'no' },
        'Notes',
        h('textarea', {
          id: 'no',
          rows: 3,
          value: n.notes || '',
          placeholder: 'History, resources, tensions',
          ...set('notes', 'Notes'),
        }),
      ),
      h(
        'div',
        { class: 'two' },
        choose({
          id: 'nm',
          label: 'Merge into another country',
          value: 0,
          wide: 'width:100%',
          find: true,
          items: [[0, 'Merge into'], ...named(M.nations, swatch, k => k !== i)],
          pick(to) {
            if (!to) return;
            const nm = n.name;
            edit('Merge', () => {
              removeNation(i, to);
              M.sel = to;
            });
            emit('tool');
            toast(`${nm} is now part of ${M.nations[to].name}.`);
            renderDetail(true);
          },
        }),
        h(
          'button',
          {
            class: 'btn warn',
            type: 'button',
            onclick: () => {
              const nm = n.name;
              edit('Remove country', () => {
                removeNation(i);
                M.sel = 0;
              });
              emit('tool');
              toast(`${nm} is gone, its land is unclaimed. Undo brings it back.`);
            },
          },
          'Remove',
        ),
      ),
    ),
  );
}
export function pick(i) {
  M.sel = i;
  M.active = i;
  if (!small() && !panel.hidden && tab !== 'countries') openTab('countries');
  emit('state', 'lists', 'tool');
  renderDetail(true);
  if (tab === 'countries' && !panel.hidden) $('#t-countries').scrollTop = 0;
}
export function openNation(i, focus) {
  openTab('countries');
  pick(i);
  if (focus)
    requestAnimationFrame(() => {
      const f = $('#nn');
      f?.focus();
      f?.select();
    });
}

/* ---------- spheres ---------- */
const focusSphere = i =>
  requestAnimationFrame(() => {
    const f = $('#sp' + i);
    f?.scrollIntoView({ block: 'nearest' });
    f?.focus();
    f?.select();
  });
function renderSpheres() {
  const box = $('#t-spheres'),
    f = document.activeElement;
  if (box.contains(f) && f.type === 'text') return;
  const a = calc(),
    all = M.spheres
      .map((s, i) => [i, s])
      .filter(x => x[1])
      .sort((x, y) => a.sphere[y[0]] - a.sphere[x[0]]),
    top = box.scrollTop;
  const use = i => {
    M.sphere = i;
    emit('lists');
    if (T.tool !== 'sphere') setTool('sphere');
    else emit('tool');
  };
  box.replaceChildren(
    all.length
      ? h(
          'div',
          {
            class: 'bal',
            role: 'img',
            'aria-label': 'Share of land: ' + all.map(([i, s]) => `${s.name} ${pct(a.sphere[i] / a.land)}`).join(', '),
          },
          all.map(([i, s]) =>
            h('i', { style: `width:${(a.sphere[i] / a.land) * 100}%;background:${s.color}`, title: s.name }),
          ),
        )
      : h('p', {
          style: 'margin:0 0 10px',
          text: 'A sphere is a power and everyone under its influence. Make one, then click countries on the map to pull them in.',
        }),
    ...all.map(([i, s]) => {
      const mem = byName(M.nations, (k, n) => n.s === i && a.cnt[k]);
      let extra = 0;
      for (const p of M.mesh.provs) if (p?.polys && (M.ov[p.id] & 255) === i + 1) extra++;
      return h(
        'div',
        { class: 'sph', 'aria-current': String(i === M.sphere && T.tool === 'sphere') },
        h(
          'div',
          { class: 'head' },
          h('input', {
            type: 'color',
            id: 'sc' + i,
            value: s.color,
            'aria-label': 'Colour of ' + s.name,
            ...live('Sphere colour', v => {
              M.spheres[i].color = v;
              emit('state');
            }),
          }),
          h('input', {
            type: 'text',
            id: 'sp' + i,
            value: s.name,
            'aria-label': 'Sphere name',
            maxLength: 50,
            autocomplete: 'off',
            ...live('Rename sphere', v => {
              M.spheres[i].name = v;
              legend();
            }),
          }),
          h(
            'button',
            {
              class: 'ic',
              type: 'button',
              title: 'Remove ' + s.name,
              'aria-label': 'Remove ' + s.name,
              onclick: () => {
                edit('Remove sphere', () => removeSphere(i));
                emit('tool');
                toast(`${s.name} is dissolved. Undo brings it back.`);
              },
            },
            svg(ICON.trash),
          ),
        ),
        h(
          'div',
          { class: 'acts', style: 'align-items:center' },
          h(
            'button',
            {
              class: 'btn pick',
              type: 'button',
              onclick: () => {
                use(i);
                if (small()) togglePanel(false);
              },
            },
            i === M.sphere && T.tool === 'sphere' ? 'Click countries on the map' : 'Add countries',
          ),
          h('span', {
            class: 'meta',
            text: `${pct(a.sphere[i] / a.land)} of land, ${mem.length} ${mem.length === 1 ? 'country' : 'countries'}${extra ? `, ${extra} single provinces` : ''}`,
          }),
        ),
        mem.length
          ? h(
              'div',
              { class: 'mem' },
              mem.map(([k, n]) =>
                h(
                  'button',
                  {
                    type: 'button',
                    title: `Take ${n.name} out`,
                    onclick: () => {
                      edit('Leave sphere', () => {
                        M.nations[k].s = 0;
                      });
                    },
                  },
                  swatch(n.color),
                  n.name,
                ),
              ),
            )
          : null,
      );
    }),
    h(
      'div',
      { class: 'acts', style: 'padding-top:12px;border-top:1px solid var(--line)' },
      h(
        'button',
        {
          class: 'btn go',
          type: 'button',
          onclick: () => {
            edit('New sphere', () => {
              M.sphere = newSphere();
            });
            use(M.sphere);
            renderSpheres();
            focusSphere(M.sphere);
          },
        },
        'New sphere',
      ),
      M.world?.base.type === 'earth' &&
        choose({
          id: 'bloc',
          label: 'Add a real alliance',
          value: '',
          find: false,
          wide: 'flex:1',
          items: [['', 'Add a real alliance'], ...Object.entries(M.blocs).map(([k, b]) => [k, b[0]])],
          pick(v) {
            if (v) addBloc(v);
          },
        }),
    ),
  );
  box.scrollTop = top;
}
function addBloc(id) {
  const [name, color, codes] = M.blocs[id];
  let n = 0,
    miss = 0;
  edit('Add ' + name, () => {
    const s = (M.sphere = newSphere({ name, color }));
    for (const c of codes.split(' ')) {
      const [code, l] = c.split(':'),
        x = M.nations.find(q => q && q.code === code);
      if (!x) {
        miss++;
        continue;
      }
      n++;
      if (x.s) {
        x.s2 = s;
        x.l2 = +l || 3;
      } else {
        x.s = s;
        x.l = +l || 3;
      }
    }
  });
  if (app.look.mode === 0) app.setLook({ mode: 1 });
  emit('tool');
  toast(
    `${name}: ${n} members added${miss > 2 ? `, ${miss} do not exist on this map` : ''}. Countries already in a sphere show stripes.`,
  );
}

/* ---------- look ---------- */
function renderLook() {
  const L = app.look,
    cur = Object.entries(THEMES).find(([, t]) => t === app.theme())[0],
    y = L.layers,
    t = app.theme(),
    earth = M.world?.base.type === 'earth';
  const mini = t => {
    // the same small coast in every style
    const e = svg(''),
      a = t.plain ? '' : t.pen === 1 ? '38' : t.flow ? '22' : t.pen ? '88' : 'aa';
    e.setAttribute('viewBox', '0 0 120 62');
    e.setAttribute('preserveAspectRatio', 'xMidYMid slice');
    const p = (d, f, s, w = 1.2, dash) => {
        const q = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        q.setAttribute('d', d);
        q.setAttribute('fill', f || 'none');
        if (s) {
          q.setAttribute('stroke', s);
          q.setAttribute('stroke-width', w);
          if (dash) q.setAttribute('stroke-dasharray', dash);
        }
        e.append(q);
      },
      col = c => (t.tone ? toned(c, t.tone) : c) + a,
      own = t.pen === 1 ? null : t.ink;
    p('M0 0h120v62H0z', t.sea);
    if (t.pen)
      p(
        'M2 60h12M4 56h14M1 52h18M7 48h13M5 44h18M10 40h14M14 36h15M20 32h22M24 28h22M33 24h16M36 20h17M40 16h16M38 12h26M45 8h50M60 5h30M88 11h24M96 15h22',
        '',
        t.ink,
        0.5,
      );
    else p('M8 70 22 38 40 30 52 12 80 8 104 20 130 14V70z', t.shoal);
    p('M16 70 30 42 46 34 56 18 80 14 102 26 130 20V70z', t.land, t.coast);
    p('M30 42 46 34 60 40 62 70H18z', col('#c98276'), own);
    p('M46 34 56 18 80 14 86 36 60 40z', col('#86b07a'), own);
    p('M80 14 102 26 130 20V70H62L60 40 86 36z', col('#7596c2'), own);
    if (t.pen === 1) p('M46 34 60 40 62 70M60 40 86 36 80 14', '', t.ink, 1.5, '.1 3.2');
    if (t.pen) {
      for (const [x, y] of [
        [74, 32],
        [66, 35],
        [82, 53],
        [92, 57],
        [100, 52],
        [90, 48],
      ]) {
        p(`M${x - 7} ${y}L${x} ${y - 9}l7 9z`, t.rock?.[0] || t.land, t.ink, 0.8);
        p(`M${x} ${y - 9}l7 9h-4l-2-4z`, t.ink);
      }
      for (const [x, y] of [
        [34, 50],
        [38, 53],
        [32, 55],
        [40, 48],
        [44, 52],
      ])
        p(`M${x - 2.4} ${y}a2.400 2.400 0 1 0 4.800 0a2.400 2.400 0 1 0-4.800 0z`, t.leaf?.[0] || t.land, t.ink, 0.7);
    }
    if (t.flow)
      [
        ['M20 60 34 54 38 44 50 41 57 45', 0, 2],
        ['M34 54 44 58 52 54M38 44 33 41', 0, 1],
        ['M54 24 64 26 70 22 80 25M64 26 66 34 76 33', 4, 1.6],
        ['M94 23 92 34 98 44 90 52 92 62M98 44 110 40 118 44', 5, 2.4],
        ['M92 34 104 32 114 26M90 52 78 50 70 56M98 44 104 52 116 54', 5, 1.1],
        ['M72 40 80 44 86 41', 7, 1.2],
      ].forEach(([d, c, w]) => p(d, '', t.flow[c], w));
    return e;
  };
  const lay = (k, t) => check('ly' + k, t, !!y[k], v => app.setLook({ layers: { [k]: v } }));
  $('#t-look').replaceChildren(
    h('div', { class: 'sub', text: 'Map style' }),
    h(
      'div',
      { class: 'styles' },
      Object.entries(THEMES).map(([k, t]) =>
        h(
          'button',
          { type: 'button', 'aria-pressed': String(k === cur), onclick: () => app.setLook({ style: k }) },
          mini(t),
          h('span', { text: t.name }),
        ),
      ),
    ),
    h('div', { class: 'sub', text: 'Projection' }),
    seg(
      'Projection',
      [
        [0, 'Flat'],
        [1, 'Equal area'],
        [2, 'Globe'],
      ],
      L.proj,
      v => app.setLook({ proj: v }),
    ),
    h('div', { class: 'sub', text: 'Show' }),
    lay('labels', 'Country names'),
    lay('marks', 'Markers, arrows and labels'),
    lay('provs', 'Province lines when zoomed in'),
    t.pen
      ? lay('glyphs', 'Mountains, woods and dunes')
      : M.world?.base.type !== 'blank' && !!t.relief && lay('relief', 'Mountains'),
    t.pen && lay('decor', 'Compass, ships and sea beasts'),
    earth && lay('cities', 'Real cities when zoomed in'),
    earth && lay('seas', 'Names of seas'),
    earth && lay('lakes', 'Lakes'),
    t.flow || t.pen ? lay('flow', 'Rivers') : earth && lay('rivers', 'Rivers'),
    lay('grid', 'Latitude and longitude lines'),
    check('lyleg', 'Sphere legend', L.legend, v => app.setLook({ legend: v })),
    h('div', { class: 'sub', text: 'Name size' }),
    h(
      'div',
      { class: 'field' },
      slider(
        'lsz',
        '',
        0.5,
        1.5,
        0.05,
        L.labelScale,
        v => Math.round(v * 100) + '%',
        v => app.setLook({ labelScale: v }),
      ),
    ),
  );
}
function legend() {
  const e = $('#legend'),
    on = app.look.mode > 0 && app.look.legend,
    rows = on ? legendRows(calc(), app.theme().tone) : [];
  e.hidden = !rows.length || (small() && !panel.hidden);
  e.replaceChildren(
    ...rows.map(r =>
      h('div', null, dot(r[1]), h('span', { text: r[0] }), h('small', { text: r[2].replace(' of land', '') })),
    ),
  );
}

/* ---------- panel ---------- */
export function togglePanel(open) {
  panel.hidden = !open;
  if (open) refresh('lists', 'look', 'state');
  legend();
  renderOpts(true);
}
export function openTab(t) {
  tab = t;
  for (const b of panel.querySelectorAll('[role=tab]')) b.setAttribute('aria-selected', String(b.dataset.tab === t));
  for (const n of ['countries', 'spheres', 'look']) $('#t-' + n).hidden = n !== t;
  if (panel.hidden) togglePanel(true);
  else refresh('lists', 'look', 'state');
}

/* ---------- timeline ---------- */
let playing = 0;
function renderTime() {
  const cur = M.world.cur;
  $('#chips').replaceChildren(
    ...M.world.scenes.map(s =>
      h(
        'button',
        {
          type: 'button',
          'aria-current': String(s.id === cur),
          title: s.id === cur ? 'Click again to edit this moment' : s.title,
          onclick: () => {
            stopPlay();
            s.id === M.world.cur ? momentDialog(s.id) : app.goto(s.id);
          },
        },
        h('b', { text: s.label }),
        h('span', { text: s.title }),
      ),
    ),
  );
  $('#chips [aria-current=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  $('#wname').textContent = M.world.name;
  $('#delS').disabled = M.world.scenes.length < 2;
}
const stopPlay = () => {
  clearInterval(playing);
  playing = 0;
  $('#play').replaceChildren(svg(ICON.play));
  $('#play').setAttribute('aria-label', 'Play the timeline');
};
function play() {
  if (playing) return stopPlay();
  const l = M.world.scenes;
  if (l.length < 2) return toast('Add a second moment first, then play them in order.');
  const step = () => {
    const i = M.world.scenes.findIndex(s => s.id === M.world.cur);
    app.goto(M.world.scenes[(i + 1) % M.world.scenes.length].id);
    if (i + 2 === M.world.scenes.length) stopPlay();
  };
  app.goto(l[0].id);
  playing = setInterval(step, 2300);
  {
    $('#play').replaceChildren(svg(ICON.stop));
    $('#play').setAttribute('aria-label', 'Stop');
  }
}
function reset() {
  resetScene();
  emit('tool');
  renderDetail(true);
  toast('Back to the original map of this moment.');
}

/* ---------- dialogs ---------- */
const D = $('#dlg');
const close = () => D.close();
function dialog(title, ...body) {
  D.replaceChildren(
    h(
      'div',
      { class: 'dl' },
      h(
        'div',
        { class: 'top' },
        h('h2', { text: title }),
        h(
          'button',
          { class: 'ic', type: 'button', 'aria-label': 'Close', onclick: close },
          svg('<path d="M6 6l12 12M18 6 6 18"/>'),
        ),
      ),
      ...body,
    ),
  );
  if (!D.open) D.showModal();
}
const big = (t, d, f) =>
  h('button', { class: 'big', type: 'button', onclick: f }, h('b', { text: t }), h('span', { text: d }));
const fail = e => {
  console.error(e);
  toast(e?.message || 'That did not work. Try again.');
};

function momentDialog(id) {
  const s = M.world.scenes.find(x => x.id === id),
    set = k => e => {
      s[k] = e.target.value;
      M.dirty = true;
      emit('saved', 'scene');
    };
  dialog(
    'This moment',
    h(
      'div',
      { class: 'two', style: 'grid-template-columns:120px 1fr' },
      h(
        'label',
        { class: 'f', for: 'mol' },
        'Year or date',
        h('input', {
          id: 'mol',
          type: 'text',
          maxLength: 14,
          value: s.label,
          oninput: set('label'),
          autocomplete: 'off',
        }),
      ),
      h(
        'label',
        { class: 'f', for: 'mot' },
        'What is happening',
        h('input', {
          id: 'mot',
          type: 'text',
          maxLength: 70,
          value: s.title,
          oninput: set('title'),
          autocomplete: 'off',
        }),
      ),
    ),
    h(
      'label',
      { class: 'f', for: 'mon' },
      'Notes',
      h('textarea', { id: 'mon', rows: 4, value: s.note || '', oninput: set('note') }),
    ),
    h(
      'div',
      { class: 'acts' },
      h('button', { class: 'btn go', type: 'button', onclick: close }, 'Done'),
      h(
        'button',
        {
          class: 'btn',
          type: 'button',
          onclick: () => {
            close();
            addMoment();
          },
        },
        'Copy to a new moment',
      ),
      s.preset &&
        s.edited &&
        h(
          'button',
          {
            class: 'btn',
            type: 'button',
            onclick: () => {
              close();
              reset();
            },
          },
          'Undo all my changes',
        ),
      M.world.scenes.length > 1 &&
        h(
          'button',
          {
            class: 'btn warn',
            type: 'button',
            onclick: () => removeDialog(id),
          },
          'Remove',
        ),
    ),
  );
}
function removeDialog(id) {
  const s = M.world.scenes.find(x => x.id === id);
  if (!s || M.world.scenes.length < 2) return;
  stopPlay();
  const keep = h('button', { class: 'btn', type: 'button', onclick: close }, 'Keep it');
  dialog(
    `Remove ${s.label}?`,
    h('p', {
      text: `“${s.title}” disappears from the timeline${s.preset && !s.edited ? '' : ', with everything you changed in it'}. You can’t undo this.`,
    }),
    h(
      'div',
      { class: 'acts' },
      h(
        'button',
        {
          id: 'delY',
          class: 'btn go',
          type: 'button',
          onclick: () => {
            close();
            app.removeScene(id);
            toast(`Removed ${s.label}.`);
          },
        },
        'Remove',
      ),
      keep,
    ),
  );
  keep.focus();
}
function addMoment() {
  const s = app.duplicate();
  momentDialog(s.id);
  const f = $('#mol');
  f.focus();
  f.select();
}

async function worldsDialog() {
  const box = h('div', { class: 'wl' }, h('p', { text: 'Loading your worlds' }));
  let seed = Math.floor(Math.random() * 1e6),
    land = 0.33,
    size = 1,
    count = 60;
  dialog(
    'Worlds',
    h(
      'label',
      { class: 'f', for: 'wn' },
      'Name of this world',
      h('input', {
        id: 'wn',
        type: 'text',
        maxLength: 60,
        value: M.world.name,
        autocomplete: 'off',
        oninput: e => {
          M.world.name = e.target.value || 'World';
          $('#wname').textContent = M.world.name;
          M.dirty = true;
          emit('saved');
        },
      }),
    ),
    h('h3', { text: 'Start another' }),
    h(
      'div',
      { class: 'grid3' },
      big('Earth', 'Today and the six other maps', () => {
        close();
        app.newWorld('earth').catch(fail);
      }),
      big('Random world', 'New continents and countries', () => {
        opts.hidden = !opts.hidden;
      }),
      big('Empty ocean', 'Draw every coast yourself', () => {
        close();
        app.newWorld('blank').catch(fail);
      }),
    ),
  );
  const opts = h(
    'div',
    { hidden: true, style: 'display:grid;gap:10px;justify-items:start' },
    slider(
      'rl',
      'Land',
      0.12,
      0.7,
      0.01,
      land,
      v => Math.round(v * 100) + '%',
      v => {
        land = v;
      },
    ),
    slider('rc', 'Countries', 5, 160, 1, count, String, v => {
      count = v;
    }),
    h(
      'div',
      { class: 'field' },
      'Continents',
      seg(
        'Continents',
        [
          [0, 'A few huge'],
          [1, 'Like Earth'],
          [2, 'Many islands'],
        ],
        size,
        v => {
          size = v;
        },
      ),
    ),
    h(
      'label',
      { class: 'field', for: 'rs' },
      'Seed',
      h('input', {
        id: 'rs',
        type: 'number',
        value: seed,
        style: 'width:130px',
        oninput: e => {
          seed = parseInt(e.target.value) || 0;
        },
      }),
    ),
    h(
      'button',
      {
        class: 'btn go',
        type: 'button',
        onclick: e => {
          e.target.textContent = 'Growing continents';
          setTimeout(
            () =>
              app
                .newWorld('random', {
                  seed: Math.abs(seed) || 1,
                  land,
                  size,
                  count,
                  name: 'World ' + (Math.abs(seed) || 1),
                })
                .then(close)
                .catch(er => {
                  fail(er);
                  e.target.textContent = 'Create world';
                }),
            40,
          );
        },
      },
      'Create world',
    ),
  );
  const dl = $('.dl', D);
  dl.append(
    opts,
    h('h3', { text: 'Saved worlds' }),
    box,
    h(
      'div',
      { class: 'acts' },
      h('button', { class: 'btn', type: 'button', onclick: () => importDialog() }, 'Import a file'),
    ),
  );
  await app.store.save();
  const l = await app.store.list();
  if (!box.isConnected) return;
  box.replaceChildren(
    ...(l.length
      ? l.map(w =>
          h(
            'div',
            { style: 'display:flex;gap:4px;align-items:center' },
            h(
              'button',
              {
                class: 'row',
                type: 'button',
                'aria-current': String(w.id === M.world.id),
                onclick: async () => {
                  if (w.id !== M.world.id) {
                    try {
                      const d = await app.store.load(w.id);
                      if (!d) throw new Error('That world could not be opened. Check your connection and try again.');
                      await app.openWorld(d);
                    } catch (e) {
                      fail(e);
                    }
                  }
                  close();
                },
              },
              h('span', { class: 'n', text: w.name }),
              h('small', { text: `${w.scenes} ${w.scenes === 1 ? 'moment' : 'moments'}, ${ago(w.saved)}` }),
            ),
            h(
              'button',
              {
                class: 'ic',
                type: 'button',
                'aria-label': 'Delete ' + w.name,
                title: 'Delete',
                disabled: w.id === M.world.id,
                onclick: async e => {
                  const b = e.currentTarget;
                  if (!b.dataset.sure) {
                    b.dataset.sure = 1;
                    b.style.color = 'var(--acc)';
                    toast(`Click again to delete ${w.name} for good.`);
                    return;
                  }
                  await app.store.remove(w.id);
                  b.parentNode.remove();
                },
              },
              svg(ICON.trash),
            ),
          ),
        )
      : [h('p', { text: 'Nothing saved yet. Your first change saves this world by itself.' })]),
  );
}
/* ---------- import ---------- */
const pickFile = () => $('#file').click();
function importDialog(problem) {
  dialog(
    'Import',
    problem && h('p', { class: 'oops', role: 'alert', text: problem }),
    h(
      'button',
      { id: 'impf', class: 'dropzone', type: 'button', onclick: pickFile },
      h('b', { text: 'Choose a file' }),
      h('span', { text: 'or drop one on the map' }),
    ),
    h('p', {
      text: 'Opens what you saved with Export: a World file brings back a whole world with its timeline, Shapes bring back one moment.',
    }),
    h('p', {
      text: 'Maps from elsewhere work too, as long as they are GeoJSON files. The world you have open stays saved.',
    }),
  );
  $('#impf').focus();
}
async function importFile(f) {
  try {
    if (D.open && $('#impf')) $('#impf b').textContent = 'Reading ' + f.name;
    await new Promise(r => setTimeout(r, 30));
    const got = readFile(await f.text(), f.name);
    if (got.kind === 'shapes') {
      if (app.shapesFit(got)) shapesDialog(got);
      else await openShapes(got);
      return;
    }
    await app.openWorld(got.world);
    M.dirty = true;
    emit('saved');
    if (D.open) close();
    toast(`Opened ${got.world.name}.`);
  } catch (e) {
    console.warn(e);
    importDialog(e?.message || 'That file could not be opened.');
  }
}
async function openShapes(got) {
  const w = await app.openShapes(got);
  if (D.open) close();
  toast(`Opened ${w.name} as a new world.`);
}
function shapesDialog(got) {
  const m = got.extra?.moment;
  dialog(
    m?.label ? `Import ${m.label}` : 'Import this map',
    h('p', { text: `${got.filename} holds ${got.list.length.toLocaleString('en')} provinces.` }),
    h(
      'div',
      { class: 'grid2' },
      big('Add to the timeline', `As a new moment in ${M.world.name}, next to the one you see now`, () => {
        const s = app.addShapes(got);
        close();
        app.flyShapes();
        toast(`Added ${s.label} to the timeline.`);
      }),
      big('Open as a new world', 'With only this moment. The world you have open stays saved', () =>
        openShapes(got).catch(fail),
      ),
    ),
  );
  $('.big', D).focus();
}

function exportDialog() {
  let whole = false,
    w = 2560,
    leg = app.look.mode > 0;
  const sc = scene(),
    name = slug(M.world.name + ' ' + sc.label);
  const run = (t, f) => async e => {
    const b = e.currentTarget,
      old = b.textContent;
    if (b.className !== 'big') b.textContent = t;
    b.disabled = true;
    await new Promise(r => setTimeout(r, 30));
    try {
      toast(await f());
    } catch (er) {
      fail(er);
    }
    b.disabled = false;
    if (b.className !== 'big') b.textContent = old;
  };
  dialog(
    'Export',
    h(
      'div',
      { style: 'display:grid;gap:10px;justify-items:start' },
      seg(
        'Area',
        [
          [false, 'What I see now'],
          [true, 'The whole world'],
        ],
        whole,
        v => {
          whole = v;
        },
      ),
      seg(
        'Width',
        [
          [1920, '1920 px'],
          [2560, '2560 px'],
          [3840, '4K'],
          [5760, 'Poster'],
        ],
        w,
        v => {
          w = v;
        },
      ),
      h(
        'label',
        { class: 'field', for: 'ext', style: 'width:100%' },
        'Title',
        h('input', { id: 'ext', type: 'text', value: `${sc.label}: ${sc.title}`, autocomplete: 'off' }),
      ),
      check('exl', 'Add the sphere legend', leg, v => {
        leg = v;
      }),
      h(
        'button',
        {
          class: 'btn go',
          type: 'button',
          onclick: run('Drawing', async () => {
            const b = await app.snapshot({ whole, w, legend: leg, title: $('#ext').value.trim() });
            return saveFile(name + '.png', b);
          }),
        },
        'Save picture',
      ),
    ),
    h('h3', { text: 'For your game' }),
    h(
      'div',
      { class: 'grid3' },
      big(
        'Province map',
        'A PNG where every province has its own colour, plus a table with owners',
        run('', async () => {
          const p = await provinceMap(4096);
          await saveFile(name + '-provinces.png', p.png);
          return saveFile(name + '-provinces.csv', p.csv);
        }),
      ),
      big(
        'Shapes',
        'GeoJSON of this moment, for other programs or to import here again',
        run('', () => saveFile(name + '-geo.json', geojson())),
      ),
      big(
        'World file',
        'Every moment in one file, to import here again or keep as a backup',
        run('', () => saveFile(slug(M.world.name) + '-world.json', JSON.stringify(app.store.worldJSON()))),
      ),
    ),
    h(
      'div',
      { class: 'acts' },
      h('button', { class: 'btn', type: 'button', onclick: () => importDialog() }, 'Import a file'),
    ),
  );
}
const KEYS = [
  ['Select', 'V'],
  ['Paint', 'B'],
  ['Sphere', 'S'],
  ['Redraw a border', 'R'],
  ['Split a country', 'C'],
  ['Raise or sink land', 'L'],
  ['Marker', 'M'],
  ['Arrow', 'A'],
  ['Text', 'T'],
  ['New country', 'N'],
  ['Pick a country up from the map', 'Alt click'],
  ['Move the map with any tool', 'Right drag or Space'],
  ['Brush size', '[ and ]'],
  ['Undo, redo', 'Ctrl Z, Ctrl Shift Z'],
  ['Countries, Spheres, Both', '1, 2, 3'],
  ['Flat, equal area, globe', 'G'],
];
export function help() {
  dialog(
    'Shortcuts',
    h(
      'dl',
      { class: 'keys' },
      KEYS.map(([a, b]) => h('div', null, h('dt', { text: a }), h('dd', { style: 'margin:0' }, h('kbd', { text: b })))),
    ),
    h('p', {
      text: 'Borders of today follow the United Nations, plus Kosovo, Taiwan and Palestine. Historical frontiers that cut through modern provinces were drawn by hand, so treat them as close, not exact.',
    }),
    h('p', {
      text: 'Map data: Natural Earth (public domain). Relief: NASA. You can use everything you make here in your own games.',
    }),
  );
}

let ctl = null;
function whatIfDialog() {
  const out = h('p', { 'aria-live': 'polite' }),
    field = h('textarea', {
      id: 'wi',
      rows: 3,
      placeholder:
        'The Ottoman Empire survives the war and industrialises. What does the map look like thirty years later?',
    });
  const go = h(
    'button',
    {
      class: 'btn go',
      type: 'button',
      onclick: async () => {
        const t = field.value.trim();
        if (!t) return field.focus();
        go.disabled = true;
        out.textContent = 'Claude is redrawing the map. This can take a minute.';
        ctl = new AbortController();
        const here = M.world.id + M.world.cur;
        try {
          const r = await whatif.propose(t, {
            signal: ctl.signal,
            onStep: s => {
              out.textContent = s;
            },
          });
          if (here !== M.world.id + M.world.cur)
            throw new Error('You switched to another map, so nothing was changed.');
          const s = app.duplicate({
            label: String(r.label || 'What if').slice(0, 14),
            title: String(r.title || t).slice(0, 70),
            note: String(r.story || '').slice(0, 1500),
          });
          const done = whatif.applyOps(r),
            n = done.ok;
          if (!n) {
            app.removeScene(s.id);
            throw new Error('Claude had no changes that fit this map. Try naming the countries involved.');
          }
          M.sel = 0;
          openTab('countries');
          emit('lists', 'tool', 'scene');
          close();
          if (done.spheres && app.look.mode === 0) app.setLook({ mode: 2 });
          if (done.where.length) app.flyBox(bboxOf(done.where), 0.5);
          toast(`${n} ${n === 1 ? 'change' : 'changes'}, on a new moment. The original is untouched.`);
        } catch (e) {
          if (e?.code === 'not_granted') {
            $('#whatif').hidden = true;
            close();
            return;
          }
          out.textContent =
            e?.name === 'AbortError'
              ? ''
              : e?.code === 'rate_limited'
                ? 'Claude is busy. Wait a minute and try again.'
                : e?.code
                  ? 'Claude could not answer. Try again in a moment.'
                  : e.message;
        }
        go.disabled = false;
      },
    },
    'Redraw the map',
  );
  dialog(
    'What if',
    h('p', {
      text: 'Describe an event. Claude works out who gains, who loses and who falls into which sphere, and puts the result on a new moment of your timeline.',
    }),
    field,
    h('div', { class: 'acts' }, go),
    out,
  );
  D.addEventListener('close', () => ctl?.abort(), { once: true });
  field.focus();
}

/* ---------- tooltip, undo ---------- */
let tipFor = '';
export function tip(p, id, n) {
  const e = $('#tip');
  if (!p || id < 0 || T.drawing) {
    e.hidden = true;
    return;
  }
  const N = M.nations[n],
    [s, l] = sphereOf(id),
    P = M.mesh.provs[id],
    sub = [
      P.name !== N?.name && P.iso !== 'NEW' ? P.name : '',
      s && M.spheres[s] ? `${M.spheres[s].name}${l < 3 ? ', ' + LEVELS[l].toLowerCase() : ''}` : '',
      N?.s2 && M.spheres[N.s2] ? 'claimed by ' + M.spheres[N.s2].name : '',
    ]
      .filter(Boolean)
      .join(' · ');
  const name = N ? N.name : 'Unclaimed land';
  if (tipFor !== name + '\n' + sub) {
    tipFor = name + '\n' + sub;
    e.replaceChildren(name, ...(sub ? [h('small', { text: sub })] : []));
  }
  e.hidden = false;
  const w = e.offsetWidth,
    t = e.offsetHeight;
  e.style.left = Math.min(innerWidth - w - 8, p[0] + 16) + 'px';
  e.style.top = (p[1] + 20 + t > innerHeight ? p[1] - t - 12 : p[1] + 20) + 'px';
}
export const undo = () => {
  const l = undoStep();
  toast(l ? 'Undid: ' + l.toLowerCase() : 'Nothing to undo.');
};
export const redo = () => {
  const l = redoStep();
  toast(l ? 'Redid: ' + l.toLowerCase() : 'Nothing to redo.');
};
export function focusMark() {
  renderOpts(true);
  requestAnimationFrame(() => {
    const f = $('#ml');
    f?.focus();
    f?.select();
  });
}

/* ---------- refresh what changed, once per frame ---------- */
const want = new Set();
let q = 0;
export function refresh(...k) {
  for (const x of k) want.add(x);
  if (!q) q = requestAnimationFrame(flush);
}
function flush() {
  q = 0;
  if (T.stroke) return;
  const k = new Set(want);
  want.clear();
  if (!M.world) return;
  const data = k.has('state') || k.has('lists') || k.has('geom') || k.has('scene') || k.has('world');
  if (data) cache = null;
  if (k.has('scene') || k.has('world')) {
    renderTime();
  }
  if (k.has('undo') || data) {
    $('#undo').disabled = !M.undoStack.length;
    $('#redo').disabled = !M.redoStack.length;
  }
  if (k.has('look') || k.has('world'))
    for (const b of $('#mode').children) b.setAttribute('aria-pressed', String(+b.dataset.mode === app.look.mode));
  if (!panel.hidden) {
    if (tab === 'countries' && data) {
      renderDetail(k.has('scene'));
      renderList();
    }
    if (tab === 'spheres' && (data || k.has('tool'))) renderSpheres();
    if (tab === 'look' && (k.has('look') || k.has('world'))) {
      const f = document.activeElement?.id;
      renderLook();
      if (f && document.activeElement?.id !== f) document.getElementById(f)?.focus();
    }
  }
  if (data || k.has('look')) legend();
  if (data || k.has('tool')) {
    if (data) optSig && renderOpts(k.has('scene'));
    else renderOpts();
  }
}

export function initUI(a) {
  app = a;
  panel.hidden = small();
  $('#tools').replaceChildren(
    ...Object.entries(TOOLS).map(([k, [name, key, hint]]) =>
      h(
        'button',
        {
          type: 'button',
          'data-tool': k,
          title: `${name} (${key}). ${hint}`,
          'aria-label': name,
          onclick: () => setTool(k),
        },
        svg(ICON[k]),
        h('span', { text: name }),
      ),
    ),
  );
  for (const b of panel.querySelectorAll('[role=tab]')) b.onclick = () => openTab(b.dataset.tab);
  $('.close', panel).onclick = () => togglePanel(false);
  $('#pbtn').onclick = () => togglePanel(panel.hidden);
  $('#search').oninput = renderList;
  $('#search').onkeydown = e => {
    e.stopPropagation();
    if (e.key === 'Enter') $('#nlist .row')?.click();
  };
  $('#addN').onclick = () => {
    edit('New country', () => {
      M.sel = M.active = newNation();
    });
    setTool('paint');
    openNation(M.active, true);
  };
  for (const b of $('#mode').children) b.onclick = () => app.setLook({ mode: +b.dataset.mode });
  $('#undo').onclick = undo;
  $('#redo').onclick = redo;
  $('#help').onclick = help;
  $('#import').onclick = () => importDialog();
  $('#export').onclick = exportDialog;
  $('#world').onclick = worldsDialog;
  $('#whatif').onclick = whatIfDialog;
  $('#play').onclick = play;
  $('#addS').onclick = addMoment;
  $('#delS').onclick = () => removeDialog(M.world.cur);
  $('#zin').onclick = () => zoomBy(1.7);
  $('#zout').onclick = () => zoomBy(1 / 1.7);
  $('#globe').onclick = () => app.setLook({ proj: (app.look.proj + 1) % 3 });
  $('#file').onchange = e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f) importFile(f);
  };
  D.addEventListener('click', e => {
    if (e.target === D) close();
  });
  addEventListener('dragover', e => e.preventDefault());
  addEventListener('drop', e => {
    e.preventDefault();
    const f = e.dataTransfer?.files[0];
    if (f) importFile(f);
  });
  status.set = t => {
    $('#wstat').textContent = t;
  };
  status.set('Changes save by themselves');
  whatif.ready().then(ok => {
    $('#whatif').hidden = !ok;
  });
  for (const b of panel.querySelectorAll('[role=tab]')) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  toolChanged();
  refresh('look');
  return {
    refresh,
    toast,
    openTab,
    openNation,
    toolChanged,
    tip,
    pick,
    focusMark,
    undo,
    redo,
    help,
    sideWidth: () => (panel.hidden || small() ? 0 : 340),
  };
}
