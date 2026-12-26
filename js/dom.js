// Small helpers for building the panels. Text always goes in as text, never as markup.
export const $ = (s, r = document) => r.querySelector(s);
export function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'style') e.style.cssText = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'class') e.className = v;
    else if (k in e && !k.includes('-')) e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat(3).filter(x => x != null && x !== false && x !== ''));
  return e;
}
export const svg = d => {
  const t = document.createElement('template');
  t.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  return t.content.firstChild;
}; // fixed icon paths only
export const seg = (label, items, value, pick) =>
  h(
    'div',
    { class: 'seg', role: 'group', 'aria-label': label },
    items.map(([v, t]) =>
      h(
        'button',
        {
          type: 'button',
          'aria-pressed': String(v === value),
          onclick: e => {
            for (const b of e.currentTarget.parentNode.children)
              b.setAttribute('aria-pressed', String(b === e.currentTarget));
            pick(v);
          },
        },
        t,
      ),
    ),
  );
export const swatch = c => h('i', { class: 'sw', style: 'background:' + (/^#[0-9a-f]{6}$/i.test(c) ? c : '#999999') });
export const dot = c => h('i', { class: 'dot', style: 'background:' + (/^#[0-9a-f]{6}$/i.test(c) ? c : '#999999') });
export const slider = (id, label, min, max, step, value, fmt, input) => {
  const out = h('span', { class: 'v', text: fmt(value) });
  return h(
    'label',
    { for: id },
    label,
    h('input', {
      id,
      type: 'range',
      min,
      max,
      step,
      value,
      oninput: e => {
        out.textContent = fmt(+e.target.value);
        input(+e.target.value);
      },
    }),
    out,
  );
};
export const check = (id, label, value, change) =>
  h(
    'label',
    { class: 'tog', for: id },
    h('input', { id, type: 'checkbox', checked: value, onchange: e => change(e.target.checked) }),
    label,
  );
export const km = a =>
  a >= 1e6
    ? (a / 1e6).toFixed(a >= 1e7 ? 1 : 2) + ' million km²'
    : Math.round(a / (a > 1e4 ? 1000 : 1)) * (a > 1e4 ? 1000 : 1) === 0
      ? 'under 1 km²'
      : (Math.round(a / (a > 1e4 ? 1000 : 1)) * (a > 1e4 ? 1000 : 1)).toLocaleString('en') + ' km²';
export const pct = v => (v <= 0 ? '0%' : v < 0.001 ? '<0.1%' : (v * 100).toFixed(v < 0.1 ? 1 : 0) + '%');
export const ago = t => {
  const m = (Date.now() - t) / 6e4;
  return m < 2
    ? 'just now'
    : m < 60
      ? Math.round(m) + ' min ago'
      : m < 1440
        ? Math.round(m / 60) + ' h ago'
        : new Date(t).toLocaleDateString('en', { day: 'numeric', month: 'short' });
};

/* A picker in the page's own colours: the browser's list ignores them on some systems. items: [value, name, icon?], find: show a search field */
export function choose({ id, label, items, value, pick, find = items.length > 9, wide = '' }) {
  const now = items.find(x => x[0] === value) || items[0],
    b = h(
      'button',
      {
        id,
        type: 'button',
        class: 'pickb',
        role: 'combobox',
        'aria-haspopup': 'listbox',
        'aria-expanded': 'false',
        'aria-label': label + ': ' + (now?.[1] ?? ''),
        style: wide,
      },
      now?.[2]?.(),
      h('span', { text: now?.[1] ?? '' }),
      svg('<path d="m7 10 5 5 5-5"/>'),
    );
  let open = null,
    shut = 0;
  const show = () => {
    let at = -1,
      rows = [];
    const list = h('div', { class: 'opts', role: 'listbox', id: id + '-list', 'aria-label': label }),
      q =
        find &&
        h('input', {
          type: 'search',
          id: id + '-q',
          placeholder: 'Search',
          'aria-label': 'Search ' + label.toLowerCase(),
          autocomplete: 'off',
          'aria-controls': id + '-list',
          oninput: () => fill(),
        }),
      pop = h('div', { class: 'pop', popover: 'auto', tabindex: '-1' }, q, list);
    const mark = (i, scroll = true) => {
      rows[at]?.classList.remove('at');
      at = Math.max(0, Math.min(rows.length - 1, i));
      const r = rows[at];
      if (!r) return;
      r.classList.add('at');
      if (scroll) r.scrollIntoView({ block: 'nearest' });
      (q || pop).setAttribute('aria-activedescendant', r.id);
    };
    const take = i => {
      const v = rows[i]?.val;
      if (v === undefined) return;
      pop.hidePopover();
      pick(v);
      for (const ms of [40, 260])
        setTimeout(() => {
          if (document.activeElement === document.body) document.getElementById(id)?.focus({ preventScroll: true });
        }, ms);
    }; // the options may be drawn again first
    const fill = () => {
      const t = (q ? q.value : '').trim().toLocaleLowerCase(),
        l = items.filter(x => !t || x[3] || x[1].toLocaleLowerCase().includes(t));
      if (t)
        l.sort(
          (a, c) => !!a[3] - !!c[3] || c[1].toLocaleLowerCase().startsWith(t) - a[1].toLocaleLowerCase().startsWith(t),
        );
      rows = l.map((x, i) => {
        const r = h(
          'div',
          {
            role: 'option',
            id: `${id}-o${i}`,
            class: x[3] ? 'opt add' : 'opt',
            'aria-selected': String(x[0] === value),
            onclick: () => take(i),
            onpointermove: () => {
              if (at !== i) mark(i, false);
            },
          },
          x[2]?.(),
          h('span', { text: x[1] }),
        );
        r.val = x[0];
        return r;
      });
      list.replaceChildren(...rows);
      at = -1;
      mark(
        t
          ? 0
          : Math.max(
              0,
              l.findIndex(x => x[0] === value),
            ),
      );
    };
    let typed = '',
      typedT = 0;
    pop.addEventListener('keydown', e => {
      e.stopPropagation();
      const k = e.key;
      if (k === 'ArrowDown') mark(at + 1);
      else if (k === 'ArrowUp') mark(at - 1);
      else if (k === 'PageDown') mark(at + 8);
      else if (k === 'PageUp') mark(at - 8);
      else if (k === 'Home' && !q) mark(0);
      else if (k === 'End' && !q) mark(rows.length - 1);
      else if (k === 'Enter' || (k === ' ' && document.activeElement !== q)) take(at);
      else if (k === 'Tab') {
        pop.hidePopover();
        return;
      } else if (k === 'Escape') {
        pop.hidePopover();
        b.focus();
      } else {
        if (!q && k.length === 1 && !e.ctrlKey && !e.metaKey) {
          clearTimeout(typedT);
          typedT = setTimeout(() => {
            typed = '';
          }, 700);
          typed += k.toLowerCase();
          const i = rows.findIndex(r => r.textContent.toLowerCase().startsWith(typed));
          if (i >= 0) mark(i);
        }
        return;
      }
      e.preventDefault();
    });
    pop.addEventListener('toggle', e => {
      if (e.newState === 'closed') {
        shut = performance.now();
        b.setAttribute('aria-expanded', 'false');
        pop.remove();
        if (open === pop) open = null;
      }
    });
    (b.closest('dialog') || document.body).append(pop);
    pop.showPopover();
    open = pop;
    b.setAttribute('aria-expanded', 'true');
    fill();
    const r = b.getBoundingClientRect(),
      w = Math.min(innerWidth - 16, Math.max(r.width, find ? 260 : 190)),
      below = innerHeight - r.bottom - 14,
      above = r.top - 14,
      up = below < 220 && above > below;
    pop.style.width = w + 'px';
    pop.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left)) + 'px';
    pop.style.maxHeight = Math.min(400, up ? above : below) + 'px';
    if (up) pop.style.bottom = innerHeight - r.top + 6 + 'px';
    else pop.style.top = r.bottom + 6 + 'px';
    mark(at);
    (q && !matchMedia('(pointer: coarse)').matches ? q : pop).focus({ preventScroll: true }); // on touch the keyboard waits until the search field is tapped
  };
  b.addEventListener('click', () => {
    if (open || performance.now() - shut < 220) return;
    show();
  });
  b.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      show();
    }
  });
  return b;
}
