const $ = (id) => document.getElementById(id);
/** Builds an element. Children are added as text, so nothing from an API is ever parsed as HTML. */
function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'class') n.className = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
  return n;
}
const rs = (n) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const hours = (m) => (m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60 ? `${m % 60}m` : ''}`.trim());
const about = (o, n) => (o.priceKind === 'estimate' ? `~${rs(n)}` : rs(n));
const nice = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const anchor = (id) => `t-${id.replace(/[^a-zA-Z0-9]+/g, '-')}`;
const people = (n) => (n === 1 ? '1 traveller' : `${n} travellers`);

async function get(path, params = {}) {
  const res = await fetch(`${path}?${new URLSearchParams(params)}`).catch(() => { throw new Error('Could not reach the server. Is it still running?'); });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body;
}

/* ---------- place pickers ---------- */
const picked = { from: null, to: null };
const show = (p) => (p.kind === 'city' ? p.name : `${p.name} (${p.detail.split(',')[0]})`);

function picker(key) {
  const input = $(key); const list = $(`${key}-list`);
  let items = []; let at = 0; let timer; let turn = 0;
  const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); };
  const choose = (p) => { picked[key] = p; input.value = show(p); close(); };
  const draw = () => {
    list.replaceChildren(...items.map((p, i) => el('li', { role: 'option', id: `${key}-${i}`, 'aria-selected': String(i === at), onmousedown: (e) => { e.preventDefault(); choose(p); } }, p.name, el('span', {}, `${p.detail}${p.kind === 'city' ? '' : ` · ${p.kind}`}`))));
    list.hidden = !items.length;
    input.setAttribute('aria-expanded', String(!list.hidden));
    if (items.length) input.setAttribute('aria-activedescendant', `${key}-${at}`);
  };
  const load = async () => {
    const mine = ++turn;
    const found = await get('/api/places', { q: input.value }).catch(() => []);
    if (mine === turn) { items = found; at = 0; }
    return mine === turn;
  };
  input.addEventListener('input', () => { picked[key] = null; clearTimeout(timer); timer = setTimeout(async () => { if (await load() && document.activeElement === input) draw(); }, 120); });
  input.addEventListener('keydown', (e) => {
    if (list.hidden) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); at = (at + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length; draw(); }
    else if (e.key === 'Enter') { e.preventDefault(); choose(items[at]); }
    else if (e.key === 'Escape') close();
  });
  input.addEventListener('blur', close);
  return { choose, settle: async () => { // typed but never picked: take the top match
    clearTimeout(timer);
    if (!picked[key] && input.value.trim().length > 1) { await load(); if (items[0]) choose(items[0]); }
  } };
}
const pickers = { from: picker('from'), to: picker('to') };
$('swap').addEventListener('click', () => {
  [picked.from, picked.to] = [picked.to, picked.from];
  [$('from').value, $('to').value] = [$('to').value, $('from').value];
});

/* ---------- results ---------- */
let result = null; let ctx = null; let sort = 'best'; let sureOnly = true;

const SEAT = { confirmed: 'Confirmed seat', rac: 'RAC: you travel, may share a berth', waitlist: 'Waitlisted', unknown: 'Seats not checked' };
const seatTag = (o) => el('span', { class: `tag ${o.seat}` }, o.seat === 'waitlist' ? `Waitlisted${o.chance === null ? '' : `, ${o.chance}% chance`}` : SEAT[o.seat], o.quota === 'TQ' ? ' (Tatkal)' : '');
const bookLink = (l, text = l.app) => el('a', { class: 'book', href: l.url, target: '_blank', rel: 'noopener noreferrer' }, text);
const name = (o) => `${o.title}${o.number ? ` · ${o.number}` : ''}`;
const place = (p) => (p.code ? `${p.name} (${p.code})` : p.name);

function summary(o) {
  const stops = o.mode === 'flight' && o.stops !== undefined ? (o.stops ? `, ${o.stops} stop${o.stops > 1 ? 's' : ''}` : ', non-stop') : '';
  return [
    el('h3', {}, name(o)),
    el('p', { class: 'times num' }, o.dep ? `${o.dep} → ${o.arr}${o.dayOffset ? ` (+${o.dayOffset} day${o.dayOffset > 1 ? 's' : ''})` : ''}` : 'Several departures', el('span', { class: 'soft' }, `  ${o.dep ? '' : 'about '}${hours(o.minutes)}${stops}`)),
    el('div', { class: 'soft' }, `${place(o.from)} → ${place(o.to)}`),
  ];
}
function money(o) {
  if (o.price === null) return el('div', { class: 'money' }, el('b', {}, 'Check price'));
  return el('div', { class: 'money num' },
    el('b', {}, o.range ? `~${rs(o.range[0])}–${rs(o.range[1])}` : about(o, o.price)),
    el('span', { class: 'soft' }, [o.priceKind === 'estimate' && 'estimate', o.classes.length && o.cls, people(ctx.pax)].filter(Boolean).join(' · ')),
    o.access.cost > 0 && el('div', { class: 'soft' }, `${about(o, o.total)} with ~${rs(o.access.cost)} transfers`));
}

function card(o) {
  const saved = shortlist.some((s) => s.o.id === o.id);
  return el('article', { class: 'trip', id: anchor(o.id) },
    el('div', { class: 'top' }, el('div', {}, summary(o)), money(o)),
    el('div', { class: 'tags' }, seatTag(o), o.steal && el('span', { class: 'tag steal' }, `Steal deal: ${rs(o.steal.save)} ${o.steal.why}`), o.data === 'timetable' && el('span', { class: 'tag' }, '2016 timetable, verify times'), el('span', { class: 'tag' }, `about ${hours(o.doorMinutes)} door to door`)),
    o.classes.length > 0 && el('ul', { class: 'classes num' }, o.classes.map((c) => el('li', {}, el('b', {}, c.code + (c.quota === 'TQ' ? ' Tatkal' : '')), c.price === null ? 'fare n/a' : about({ priceKind: c.fareKind }, c.price), el('span', { class: c.seat }, c.text + (c.chance === null ? '' : ` · ${c.chance}% chance`))))),
    el('div', { class: 'acts' }, o.links.map((l) => bookLink(l)), el('button', { type: 'button', 'aria-pressed': String(saved), onclick: () => { toggle(o); draw(); } }, saved ? '✓ Shortlisted' : 'Add to shortlist')));
}

function stationTable(rows) {
  if (!rows.length) return null;
  return [el('h2', {}, 'Price from each nearby station and airport'),
    el('div', { class: 'scroll' }, el('table', {},
      el('thead', {}, el('tr', {}, ['Route', 'Seat', 'Ticket', 'Transfers', 'Total', 'Against closest'].map((h, i) => el('th', { class: i > 1 && 'r', scope: 'col' }, h)))),
      el('tbody', {}, rows.map((r) => el('tr', {},
        el('td', {}, el('a', { href: `#${anchor(r.optionId)}`, onclick: () => { sureOnly = sureOnly && r.seat === 'confirmed'; draw(); } }, `${r.from.code} → ${r.to.code}`), el('div', { class: 'soft' }, `${r.from.name} (${r.from.km} km away) → ${r.to.name} (${r.to.km} km)`)),
        el('td', {}, el('span', { class: `tag ${r.seat}` }, `${r.cls} · ${{ confirmed: 'confirmed', rac: 'RAC', waitlist: 'waitlist', unknown: 'not checked' }[r.seat]}`)),
        el('td', { class: 'r' }, about(r, r.price)), el('td', { class: 'r' }, `~${rs(r.transfer)}`), el('td', { class: 'r' }, el('b', {}, about(r, r.total))),
        el('td', { class: 'r' }, r.closest ? 'Closest' : r.saves === null ? '–' : r.saves > 0 ? el('span', { class: 'save' }, `Save ${rs(r.saves)}`) : r.saves < 0 ? `${rs(-r.saves)} more` : 'Same')))))),
    el('p', { class: 'soft' }, `Cheapest ticket in the same class for ${people(ctx.pax)}. Transfers are estimated auto or cab fares at both ends.`)];
}

function draw() {
  $('count').textContent = shortlist.length;
  if (!result) return;
  const { options, winners, stations, notes } = result;
  const sure = options.filter((o) => o.seat === 'confirmed');
  const by = { cheapest: (o) => o.total ?? Infinity, fastest: (o) => o.doorMinutes, best: null }[sort];
  let list = sureOnly && sure.length ? sure : options;
  if (by) list = [...list].sort((a, b) => { const [x, y] = [by(a), by(b)]; return x === y ? 0 : x - y; });
  const win = [['best', 'Best overall'], ['cheapest', 'Cheapest'], ['fastest', 'Fastest']]
    .map(([k, label]) => [label, options.find((o) => o.id === winners[k])]).filter(([, o]) => o);

  $('results').replaceChildren(...[
    notes.length > 0 && el('ul', { class: 'notes' }, notes.map((n) => el('li', { class: n.level }, n.text))),
    win.length > 0 && el('div', { class: 'winners' }, win.map(([label, o]) => el('a', { href: `#${anchor(o.id)}` }, el('span', {}, `${label}, confirmed`), el('b', {}, about(o, o.total)), el('span', {}, `${name(o)}`), el('span', {}, `${hours(o.doorMinutes)} door to door`)))),
    el('div', { class: 'bar' }, el('h2', {}, `${list.length} option${list.length === 1 ? '' : 's'} for ${nice(ctx.date)}`),
      sure.length > 0 ? el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: sureOnly, onchange: (e) => { sureOnly = e.target.checked; draw(); } }), sureOnly && options.length > sure.length ? `Confirmed only (hides ${options.length - sure.length})` : 'Confirmed only') : el('span', { class: 'soft' }, options.some((o) => ['rac', 'waitlist'].includes(o.seat)) ? 'No confirmed seats found' : ''),
      el('label', { class: 'inline' }, 'Sort by ', el('select', { onchange: (e) => { sort = e.target.value; draw(); } }, [['best', 'Best'], ['cheapest', 'Cheapest total'], ['fastest', 'Fastest']].map(([v, t]) => el('option', { value: v, selected: v === sort }, t))))),
    ...(list.length ? list.map(card) : [el('p', {}, 'No direct trains, flights or buses found. Try a wider station distance or another date.')]),
    ...(stationTable(stations) ?? []),
  ].filter(Boolean));
}

$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('error').textContent = '';
  await Promise.all([pickers.from.settle(), pickers.to.settle()]);
  const submit = e.target.querySelector('.primary');
  submit.disabled = true;
  $('results').replaceChildren(); result = null;
  $('status').textContent = 'Checking seats and prices. This can take up to a minute.';
  try {
    const next = { from: picked.from?.id ?? '', to: picked.to?.id ?? '', date: $('date').value, pax: Number($('pax').value), radius: $('radius').value, cls: $('cls').value, modes: [...document.querySelectorAll('[name=mode]:checked')].map((x) => x.value).join(',') };
    const r = await get('/api/search', next);
    ctx = next; result = r; sureOnly = true;
    draw();
  } catch (err) { $('error').textContent = err.message; }
  $('status').textContent = '';
  submit.disabled = false;
});

/* ---------- shortlist ---------- */
// Each entry: { o: option, ctx: { date, pax }, seen: { app: price typed by the user }, offers: [live prices], at }
const KEY = 'travel-shortlist-v1';
let shortlist = [];
try { shortlist = JSON.parse(localStorage.getItem(KEY)) ?? []; } catch { /* start empty */ }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(shortlist)); } catch { /* private window: keep in memory */ } };
function toggle(o) {
  const had = shortlist.some((s) => s.o.id === o.id);
  shortlist = had ? shortlist.filter((s) => s.o.id !== o.id) : [...shortlist, { o, ctx: { date: ctx.date, pax: ctx.pax }, seen: {}, offers: null, at: result.checkedAt }];
  save();
}

function payButton(offer) {
  if (!offer.url) return null;
  if (!offer.post) return bookLink(offer, 'Book');
  return el('form', { method: 'post', action: offer.url, target: '_blank', rel: 'noopener' }, [...new URLSearchParams(offer.post)].map(([k, v]) => el('input', { type: 'hidden', name: k, value: v })), el('button', { type: 'submit', class: 'book' }, 'Book'));
}

const HINT = {
  train: 'Railway fares are the same everywhere. Apps differ in the fees they add, so note the final price from each payment page.',
  flight: 'Open each site and note its final price to compare.',
  bus: 'Open each site and note its final price to compare.',
};
const OPENS = { search: '', route: 'pick the date there', home: 'enter the route there' };

function entry(s) {
  const { o } = s;
  const rows = [
    ...(s.offers ?? []).map((f) => ({ app: f.app, sub: ['live price', f.fare].filter(Boolean).join(' · '), price: f.price, act: payButton(f), live: true })),
    ...o.links.filter((l) => !s.offers?.some((f) => f.app.toLowerCase().startsWith(l.app.toLowerCase()))).map((l) => ({ app: l.app, sub: [l.note, OPENS[l.opens]].filter(Boolean).join(' · '), price: s.seen[l.app] ?? null, act: bookLink(l, 'Open') })),
  ];
  const prices = rows.map((r) => r.price).filter((p) => p > 0);
  const low = prices.length > 1 ? Math.min(...prices) : null;
  const status = el('span', { class: 'soft', role: 'status' });
  const compare = o.token && el('button', { type: 'button', onclick: async (e) => {
    e.target.disabled = true; status.textContent = 'Getting prices from booking sites…';
    try {
      s.offers = await get('/api/flight-prices', { token: o.token, from: o.from.code, to: o.to.code, date: s.ctx.date, pax: s.ctx.pax });
      s.offersAt = new Date().toISOString();
      if (!s.offers.length) { status.textContent = 'No booking site prices came back for this flight.'; e.target.disabled = false; return; }
      save(); drawShortlist();
    } catch (err) { status.textContent = err.message; e.target.disabled = false; }
  } }, s.offers ? 'Refresh site prices' : 'Compare site prices');
  const when = (t) => new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

  return el('article', { class: 'trip' },
    el('div', { class: 'top' }, el('div', {}, summary(o)), el('div', { class: 'money num' }, el('b', {}, o.price === null ? '–' : about(o, o.price)), el('span', { class: 'soft' }, `${nice(s.ctx.date)} · ${people(s.ctx.pax)}`))),
    el('div', { class: 'tags' }, seatTag(o), el('span', { class: 'tag' }, `checked ${when(s.at)}`)),
    el('table', {}, el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Book on'), el('th', { class: 'r', scope: 'col' }, 'Final price'), el('th', {}, el('span', { class: 'sr' }, 'Action')))),
      el('tbody', {}, rows.map((r) => el('tr', { class: low !== null && r.price === low && 'low' },
        el('td', {}, r.app, r.sub && el('div', { class: 'soft' }, r.sub), low !== null && r.price === low && el('div', { class: 'save' }, 'Lowest')),
        el('td', { class: 'r' }, r.live ? rs(r.price) : el('input', { type: 'number', min: 1, inputmode: 'numeric', placeholder: '₹', value: r.price, 'aria-label': `Final price on ${r.app}`, onchange: (e) => { const v = Number(e.target.value); if (v > 0) s.seen[r.app] = v; else delete s.seen[r.app]; save(); drawShortlist(); } })),
        el('td', { class: 'r' }, r.act))))),
    el('p', { class: 'soft' }, s.offers?.length ? `Live prices checked ${when(s.offersAt)}. They can change before you pay.` : HINT[o.mode]),
    el('div', { class: 'acts' }, compare, status, el('button', { type: 'button', onclick: () => { shortlist = shortlist.filter((x) => x !== s); save(); drawShortlist(); draw(); } }, 'Remove')));
}
function drawShortlist() {
  $('shortlist-body').replaceChildren(...(shortlist.length ? shortlist.map(entry) : [el('p', { class: 'soft' }, 'Nothing here yet. Add trips from the search results to compare booking sites and pay.')]));
}
$('open-list').addEventListener('click', () => { drawShortlist(); $('shortlist').showModal(); });
$('close-list').addEventListener('click', () => $('shortlist').close());

/* ---------- keys ---------- */
const showSaved = (s) => { $('has-rail').textContent = s.train ? '✓ saved' : ''; $('has-air').textContent = s.flight ? '✓ saved' : ''; };
$('open-keys').addEventListener('click', () => $('keys').showModal());
$('close-keys').addEventListener('click', () => $('keys').close());
$('show-keys').addEventListener('change', (e) => { for (const k of ['rail', 'air']) $(`key-${k}`).type = e.target.checked ? 'text' : 'password'; });
$('keys-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const button = e.target.querySelector('.primary');
  const SAID = { ok: 'Works. Saved.', refused: 'Not accepted, so not saved. Copy it again from the website.', unchecked: 'Saved, but it could not be checked just now. Try a search.' };
  $('keys-error').textContent = ''; for (const k of ['rail', 'air']) $(`said-${k}`).textContent = '';
  button.disabled = true; button.textContent = 'Checking…';
  try {
    const res = await fetch('/api/keys', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rail: $('key-rail').value, air: $('key-air').value }) });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error);
    for (const [k, state] of Object.entries(body)) { $(`said-${k}`).textContent = SAID[state]; if (state !== 'refused') $(`key-${k}`).value = ''; }
    showSaved(await get('/api/status'));
  } catch (err) { $('keys-error').textContent = err.message; }
  button.disabled = false; button.textContent = 'Check and save';
});

/* ---------- start ---------- */
draw();
get('/api/status').then((s) => {
  showSaved(s);
  $('open-keys').hidden = s.hosted;
  $('demo').hidden = !s.demo;
  const plus = (n) => new Date(Date.parse(s.today) + n * 86400000).toISOString().slice(0, 10);
  $('date').min = s.today; $('date').max = plus(330); $('date').value ||= plus(7);
}).catch((e) => { $('error').textContent = e.message; });
