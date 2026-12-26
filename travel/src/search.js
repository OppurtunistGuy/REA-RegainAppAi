import { getStation, getAirport, nearbyStations, nearbyAirports, cityOf } from './places.js';
import { km, roadKm } from './geo.js';
import { directTrains } from './timetable.js';
import { BOOKING_WINDOW_DAYS, addDays, clock, daysBetween, toMin, todayInIndia } from './dates.js';
import * as est from './estimates.js';
import { trainLinks, flightLinks, busLinks } from './links.js';
import { pool } from './cache.js';
import { compareStations, pickClass, rank } from './rank.js';

const DEFAULTS = { searchCalls: 6, seatCalls: 16, today: todayInIndia };
const MAX_TIMETABLE = 40;

function access(from, to, a, b, pax) {
  const x = est.access(a ? roadKm(from, a) : 0, pax);
  const y = est.access(b ? roadKm(b, to) : 0, pax);
  return { cost: x.cost + y.cost, minutes: x.minutes + y.minutes, fromCost: x.cost, toCost: y.cost };
}
const spot = (p, place) => ({ code: p.code, name: p.name, km: Math.round(km(p, place) * 10) / 10 });

function finish(o, q) {
  o.access = access(q.from, q.to, o.fromPlace, o.toPlace, q.pax);
  delete o.fromPlace; delete o.toPlace;
  o.total = o.price === null ? null : o.price + o.access.cost;
  o.doorMinutes = o.minutes + o.access.minutes + est.BUFFER[o.mode];
  return o;
}

/* ---------- trains ---------- */

/** Puts pairs of stations with the most direct trains first, spreading across stations. */
function choosePairs(froms, tos, known, limit) {
  const count = new Map();
  for (const t of known) for (const c of t.combos) count.set(`${c.from}|${c.to}`, (count.get(`${c.from}|${c.to}`) ?? 0) + 1);
  const value = (s) => s.trains / (1 + s.km / 15);
  const pairs = froms.slice(0, 8).flatMap((a) => tos.slice(0, 8).map((b) => ({
    a, b, v: ((count.get(`${a.code}|${b.code}`) ?? 0) + 0.5) * Math.sqrt(value(a) * value(b)),
  }))).filter((p) => p.a.code !== p.b.code);
  const used = new Map();
  const picked = [];
  while (picked.length < limit && pairs.length) {
    const worth = (p) => p.v / ((1 + (used.get(p.a.code) ?? 0)) * (1 + (used.get(p.b.code) ?? 0)));
    const i = pairs.reduce((m, p, k) => (worth(p) > worth(pairs[m]) ? k : m), 0);
    const [p] = pairs.splice(i, 1);
    for (const c of [p.a.code, p.b.code]) used.set(c, (used.get(c) ?? 0) + 1);
    picked.push(p);
  }
  return picked;
}

function trainOption(q, t, classes, data) {
  const best = pickClass(classes, q.cls);
  if (!best) return null;
  const dep = toMin(t.dep);
  return finish({
    id: `train|${t.number}|${t.a.code}|${t.b.code}|${q.date}`, mode: 'train', data, title: t.name, number: t.number,
    from: spot(t.a, q.from), to: spot(t.b, q.to), fromPlace: t.a, toPlace: t.b,
    dep: t.dep, arr: clock(dep + t.minutes), dayOffset: Math.floor((dep + t.minutes) / 1440), minutes: t.minutes,
    classes: classes.map((c) => ({ ...c, price: c.fare === null ? null : c.fare * q.pax })),
    cls: best.code, quota: best.quota, seat: best.seat, seatText: best.text, chance: best.chance,
    price: best.fare === null ? null : best.fare * q.pax, priceKind: best.fareKind,
    links: trainLinks(t.a.code, t.b.code, q.date),
  }, q);
}

function timetableTrains(q, known, stationsBy) {
  const options = known.map((t) => {
    // One row per train, boarding wherever the whole trip is quickest.
    const c = t.combos.map((x) => {
      const a = stationsBy.from.get(x.from); const b = stationsBy.to.get(x.to);
      return { ...x, a, b, door: x.minutes + access(q.from, q.to, a, b, q.pax).minutes };
    }).reduce((m, x) => (x.door < m.door ? x : m));
    const listed = t.classes.length ? t.classes : ['SL', '3A', '2A'];
    const classes = listed.map((code) => ({ code, quota: 'GN', seat: 'unknown', text: 'Not checked', left: null, chance: null, fare: est.railFare(code, c.km, t.type), fareKind: 'estimate' }));
    return trainOption(q, { number: t.number, name: t.name, dep: clock(c.dep), minutes: c.minutes, a: c.a, b: c.b }, classes, 'timetable');
  }).filter(Boolean);
  return options.sort((x, y) => x.doorMinutes - y.doorMinutes).slice(0, MAX_TIMETABLE);
}

async function trains(q, rail, cfg, notes) {
  const froms = nearbyStations(q.from, q.radius);
  const tos = nearbyStations(q.to, q.radius);
  const by = { from: new Map(froms.map((s) => [s.code, s])), to: new Map(tos.map((s) => [s.code, s])) };
  const known = directTrains([...by.from.keys()], [...by.to.keys()]);
  const offline = () => timetableTrains(q, known, by);
  const days = daysBetween(cfg.today(), q.date);

  if (days > BOOKING_WINDOW_DAYS) {
    notes.push({ level: 'info', text: `Train booking for this date opens on ${addDays(q.date, -BOOKING_WINDOW_DAYS)}, so seats can't be checked yet.` });
    return offline();
  }
  if (!rail) {
    notes.push({ level: 'setup', text: 'Train seats are not being checked. Add a RailKit key (Keys button) to see confirmed tickets and real fares. Trains below come from a 2016 timetable with estimated fares.' });
    return offline();
  }

  const pairs = choosePairs(froms, tos, known, cfg.searchCalls);
  const found = await pool(pairs.map((p) => () => rail.trains(p.a.code, p.b.code, q.date)), 4);
  const failed = found.filter((r) => !r.ok);
  if (found.length && failed.length === found.length) {
    notes.push({ level: 'warn', text: `Live train data is unavailable (${failed[0].error.message}). Showing the 2016 timetable with estimated fares.` });
    return offline();
  }

  const combos = new Map();
  for (const r of found) {
    if (!r.ok) continue;
    for (const t of r.value) {
      const near = (code, place, map) => {
        const s = map.get(code) ?? getStation(code);
        return s && km(s, place) <= Math.max(q.radius, 200) ? s : null;
      };
      const a = near(t.from, q.from, by.from); const b = near(t.to, q.to, by.to);
      if (!a || !b) continue;
      combos.set(`${t.number}|${t.from}|${t.to}`, { ...t, a, b, door: t.minutes + access(q.from, q.to, a, b, q.pax).minutes });
    }
  }
  // Check each train once from its handiest stations, then use what is left on its other stations.
  const seen = new Map();
  const queue = [...combos.values()].sort((x, y) => x.door - y.door)
    .map((t) => { const n = seen.get(t.number) ?? 0; seen.set(t.number, n + 1); return { t, n }; })
    .sort((x, y) => x.n - y.n || x.t.door - y.t.door);
  // Keep a third of the checks for alternative stations, which is where the savings hide.
  const first = queue.filter((x) => x.n === 0);
  const rest = queue.filter((x) => x.n > 0);
  const main = Math.max(cfg.seatCalls - rest.length, Math.ceil((cfg.seatCalls * 2) / 3));
  const picked = [...first.slice(0, main), ...rest].slice(0, cfg.seatCalls).map((x) => x.t);

  const checked = await pool(picked.map((t) => async () => {
    let classes = await rail.seats(t.number, t.a.code, t.b.code, q.date, 'GN', q.pax);
    if (days <= 1 && !classes.some((c) => c.seat === 'confirmed')) {
      const tatkal = await rail.seats(t.number, t.a.code, t.b.code, q.date, 'TQ', q.pax).catch(() => []);
      classes = [...classes, ...tatkal];
    }
    return trainOption(q, t, classes, 'live');
  }), 4);

  const bad = checked.filter((r) => !r.ok);
  if (bad.length) notes.push({ level: 'warn', text: `Seats could not be checked on ${bad.length} of ${picked.length} trains (${bad[0].error.message}).` });
  if (failed.length) notes.push({ level: 'warn', text: `${failed.length} of ${pairs.length} nearby station searches failed, so some trains may be missing.` });
  const skipped = new Set([...combos.values()].map((t) => t.number)).size - new Set(picked.map((t) => t.number)).size;
  if (skipped > 0) notes.push({ level: 'info', text: `${skipped} slower trains were found but their seats were not checked, to save API calls.` });
  return checked.flatMap((r) => (r.ok && r.value ? [r.value] : []));
}

/* ---------- flights ---------- */

async function flights(q, air, notes) {
  const froms = nearbyAirports(q.from, q.radius);
  const tos = nearbyAirports(q.to, q.radius).filter((b) => !froms.some((a) => a.code === b.code));
  if (!froms.length || !tos.length || km(q.from, q.to) < 200) return { options: [], typical: null };

  if (air) {
    try {
      const { flights: list, typical } = await air.flights(froms.map((a) => a.code), tos.map((a) => a.code), q.date, q.pax);
      const options = list.flatMap((f) => {
        const a = getAirport(f.from); const b = getAirport(f.to);
        if (!a || !b) return [];
        return [finish({
          id: `flight|${f.number}|${f.depAt}|${f.price}`, mode: 'flight', data: 'live', title: f.name, number: f.number,
          from: spot(a, q.from), to: spot(b, q.to), fromPlace: a, toPlace: b,
          dep: f.depAt.slice(11, 16), arr: f.arrAt.slice(11, 16), dayOffset: daysBetween(f.depAt.slice(0, 10), f.arrAt.slice(0, 10)),
          minutes: f.minutes, stops: f.stops, classes: [], cls: 'Economy', seat: 'confirmed', seatText: 'Confirmed when you pay', chance: null,
          price: f.price, priceKind: 'live', token: f.token, links: flightLinks(a.code, b.code, q.date, q.pax),
        }, q)];
      });
      if (!options.length) notes.push({ level: 'info', text: 'No flights were found for this route and date.' });
      return { options, typical };
    } catch (e) {
      notes.push({ level: 'warn', text: `Live flight prices are unavailable (${e.message}).` });
    }
  } else {
    notes.push({ level: 'setup', text: 'Flight prices are not being checked. Add a SerpApi key (Keys button) to see live fares and compare booking sites.' });
  }
  const [a] = froms; const [b] = tos;
  return { typical: null, options: [finish({
    id: `flight|any|${a.code}|${b.code}|${q.date}`, mode: 'flight', data: 'none', title: 'Flights on this route', number: '',
    from: spot(a, q.from), to: spot(b, q.to), fromPlace: a, toPlace: b, dep: null, arr: null, dayOffset: 0,
    minutes: est.flightMinutes(km(a, b)), classes: [], cls: 'Economy', seat: 'unknown', seatText: 'Not checked', chance: null,
    price: null, priceKind: 'none', links: flightLinks(a.code, b.code, q.date, q.pax),
  }, q)] };
}

/* ---------- buses ---------- */

function buses(q) {
  const road = roadKm(q.from, q.to);
  if (road > 1500 || road < 15) return [];
  const e = est.bus(road);
  const [a, b] = [cityOf(q.from), cityOf(q.to)];
  if (a === b) return [];
  return [finish({
    id: `bus|${a}|${b}|${q.date}`, mode: 'bus', data: 'none', title: 'Buses on this route', number: '',
    from: { name: a, km: 0 }, to: { name: b, km: 0 }, dep: null, arr: null, dayOffset: 0, minutes: e.minutes,
    classes: [], cls: 'Bus', seat: 'unknown', seatText: 'Not checked', chance: null,
    price: ((e.low + e.high) / 2) * q.pax, range: [e.low * q.pax, e.high * q.pax], priceKind: 'estimate', links: busLinks(a, b),
  }, q)];
}

/** q: { from, to (places), date, pax, radius, cls: 'any'|'ac', modes: Set } */
export async function search(q, { rail = null, air = null, ...overrides } = {}) {
  const cfg = { ...DEFAULTS, ...overrides };
  const notes = [];
  const [t, f] = await Promise.all([
    q.modes.has('train') ? trains(q, rail, cfg, notes) : [],
    q.modes.has('flight') ? flights(q, air, notes) : { options: [], typical: null },
  ]);
  const b = q.modes.has('bus') ? buses(q) : [];
  if (b.length) notes.push({ level: 'info', text: 'No bus company offers open price data, so the bus fare is an estimate. Check seats and prices on the linked sites.' });
  const ranked = rank([...t, ...f.options, ...b], q.pax, f.typical);
  for (const o of ranked.options) if (o.score === Infinity) o.score = null;
  return { ...ranked, stations: compareStations(ranked.options, q.cls), notes, checkedAt: new Date().toISOString() };
}
