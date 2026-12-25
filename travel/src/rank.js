const RUPEES_PER_HOUR = 150; // what an hour of a traveller's time is worth when ranking "best"
const MIN_PEERS = 4;
const STEAL = 0.8;

const SEAT_ORDER = { confirmed: 0, rac: 1, waitlist: 2, unknown: 3 };
const AC = new Set(['3E', '3A', '2A', '1A', 'CC', 'EC']);

/** The class to headline: a confirmed seat first, then the lowest fare. */
export function pickClass(classes, want = 'any') {
  const ok = classes.filter((c) => want === 'any' || AC.has(c.code));
  return ok.sort((a, b) => SEAT_ORDER[a.seat] - SEAT_ORDER[b.seat]
    || (a.seat === 'waitlist' ? (b.chance ?? 0) - (a.chance ?? 0) : 0)
    || (a.fare ?? Infinity) - (b.fare ?? Infinity))[0] ?? null;
}

export function score(o, pax) {
  if (o.total === null) return Infinity;
  const risk = { confirmed: 0, rac: 300, waitlist: 600 + 20 * (100 - (o.chance ?? 0)), unknown: 500 }[o.seat];
  return o.total + pax * ((RUPEES_PER_HOUR * o.doorMinutes) / 60 + risk);
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const live = (o) => o.priceKind === 'live' && o.seat === 'confirmed';

/** Marks steals (live, confirmed options only) and the winners, and sorts best first. */
export function rank(options, pax, typical) {
  for (const o of options) {
    o.score = score(o, pax);
    o.steal = null;
    if (!live(o)) continue;
    if (o.mode === 'flight' && typical && o.price < typical[0]) {
      o.steal = { save: Math.round(typical[0] - o.price), why: `below the usual ₹${typical[0].toLocaleString('en-IN')}–${typical[1].toLocaleString('en-IN')} for this route` };
      continue;
    }
    const peers = options.filter((p) => p !== o && live(p) && p.mode === o.mode && p.cls === o.cls).map((p) => p.total);
    if (o.mode === 'train' && peers.length >= MIN_PEERS && o.total <= STEAL * median(peers)) {
      o.steal = { save: Math.round(median(peers) - o.total), why: `under the typical ${o.cls} trip here, transfers included` };
    }
  }
  options.sort((a, b) => (a.score === b.score ? 0 : a.score - b.score));
  const sure = options.filter(live);
  const least = (f) => sure.reduce((m, o) => (m === null || f(o) < f(m) ? o : m), null)?.id ?? null;
  return { options, winners: { best: least((o) => o.score), cheapest: least((o) => o.total), fastest: least((o) => o.doorMinutes) } };
}

/** The cheapest ticket from every pair of stations or airports, in one class so that rows compare fairly. */
export function compareStations(options, want = 'any') {
  const rows = [];
  for (const mode of ['train', 'flight']) {
    const tickets = options.filter((o) => o.mode === mode).flatMap((o) => (o.classes.length ? o.classes : [{ code: o.cls, seat: o.seat, price: o.price, fareKind: o.priceKind }])
      .filter((c) => c.price !== null && (mode === 'flight' || want === 'any' || AC.has(c.code)))
      .map((c) => ({ pair: `${o.from.code}|${o.to.code}`, o, cls: c.code, seat: c.seat, price: c.price, priceKind: c.fareKind, total: c.price + o.access.cost })));
    if (!tickets.length) continue;

    // Use the class that is confirmed from the most places; failing that, listed from the most places.
    const reach = (cls, sure) => new Set(tickets.filter((t) => t.cls === cls && (!sure || t.seat === 'confirmed')).map((t) => t.pair)).size;
    const cheapest = (cls) => Math.min(...tickets.filter((t) => t.cls === cls).map((t) => t.price));
    const [cls] = [...new Set(tickets.map((t) => t.cls))]
      .sort((a, b) => reach(b, true) - reach(a, true) || reach(b, false) - reach(a, false) || cheapest(a) - cheapest(b));

    const best = new Map();
    for (const t of tickets) {
      if (t.cls !== cls) continue;
      const m = best.get(t.pair);
      if (!m || SEAT_ORDER[t.seat] < SEAT_ORDER[m.seat] || (t.seat === m.seat && t.total < m.total)) best.set(t.pair, t);
    }
    const list = [...best.values()].sort((a, b) => SEAT_ORDER[a.seat] - SEAT_ORDER[b.seat] || a.total - b.total);
    const far = (t) => t.o.from.km + t.o.to.km;
    const closest = list.reduce((m, t) => (far(t) < far(m) ? t : m));
    rows.push(...list.slice(0, 8).map((t) => ({
      mode, from: t.o.from, to: t.o.to, cls, seat: t.seat, price: t.price, priceKind: t.priceKind, transfer: t.o.access.cost, total: t.total, optionId: t.o.id,
      closest: t === closest, saves: t !== closest && t.seat === closest.seat ? closest.total - t.total : null,
    })));
  }
  return rows;
}
