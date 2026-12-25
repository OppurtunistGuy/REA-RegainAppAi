import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { km } from './geo.js';

const read = (f) => readFileSync(new URL(`../data/${f}`, import.meta.url));
const { stations, airports, cities } = JSON.parse(read('places.json'));

/** [number, name, type, classes, [[station, arriveMin, departMin, km], ...]] — collected in 2016. */
export const timetable = JSON.parse(gunzipSync(read('timetable.json.gz')));

// Names in the source that people no longer use: [source, shown, other spellings].
const RESPELL = [
  ['Haora', 'Howrah'], ['Cochin', 'Kochi', 'Ernakulam'], ['Allahabad', 'Prayagraj'], ['Gurgaon', 'Gurugram'],
  ['Lonavla', 'Lonavala'], ['Mysore', 'Mysuru'], ['Mangalore', 'Mangaluru'], ['Bengaluru', 'Bengaluru', 'Bangalore'],
  ['Mumbai', 'Mumbai', 'Bombay'], ['Kolkata', 'Kolkata', 'Calcutta'], ['Chennai', 'Chennai', 'Madras'],
  ['Thiruvananthapuram', 'Thiruvananthapuram', 'Trivandrum'], ['Kozhikode', 'Kozhikode', 'Calicut'],
  ['Puducherry', 'Puducherry', 'Pondicherry'], ['Vadodara', 'Vadodara', 'Baroda'], ['Varanasi', 'Varanasi', 'Banaras Kashi'],
  ['Visakhapatnam', 'Visakhapatnam', 'Vizag'], ['Bhubaneshwar', 'Bhubaneswar'], ['Dehra Dun', 'Dehradun'],
];
const respell = new Map(RESPELL.map(([src, shown, extra = '']) => [src, { shown, also: `${src} ${extra}` }]));

const all = new Map();
const add = (p) => { if (!all.has(p.id)) all.set(p.id, p); };
for (const c of cities) {
  const r = respell.get(c.name);
  const name = r?.shown ?? c.name;
  add({ id: `city:${name},${c.state}`, kind: 'city', name, detail: c.state, also: r?.also ?? '', weight: c.pop / 1000, lat: c.lat, lon: c.lon });
}
for (const a of airports) {
  add({ id: `air:${a.code}`, kind: 'airport', code: a.code, name: a.name, detail: `${a.code}, ${a.city}`, also: a.city, weight: a.big ? 90 : 20, lat: a.lat, lon: a.lon, big: a.big });
}
for (const s of stations) {
  add({ id: `stn:${s.code}`, kind: 'station', code: s.code, name: s.name, detail: s.code, also: '', weight: s.trains, lat: s.lat, lon: s.lon, trains: s.trains });
}
const list = [...all.values()];
const cityList = list.filter((p) => p.kind === 'city');
const stationList = list.filter((p) => p.kind === 'station');
const airportList = list.filter((p) => p.kind === 'airport');

export const getPlace = (id) => all.get(id);
export const getStation = (code) => all.get(`stn:${code}`);
export const getAirport = (code) => all.get(`air:${code}`);

/** Autocomplete over cities, stations and airports. */
export function suggest(query, limit = 8) {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const hits = [];
  for (const p of list) {
    const name = p.name.toLowerCase();
    let match = 0;
    if (p.code?.toLowerCase() === q) match = 4;
    else if (name === q) match = 4;
    else if (name.startsWith(q)) match = 3;
    else if (p.also.toLowerCase().split(' ').some((w) => w && w.startsWith(q))) match = p.kind === 'city' ? 3 : 2.5;
    else if (q.length > 2 && name.includes(` ${q}`)) match = 1.5;
    if (match) hits.push([match * 1000 + (p.kind === 'city' ? 600 : 0) + Math.min(p.weight, 5000) / 10, p]);
  }
  return hits.sort((a, b) => b[0] - a[0]).slice(0, limit)
    .map(([, { id, kind, name, detail }]) => ({ id, kind, name, detail }));
}

const within = (from, place, radius) => from
  .map((p) => ({ ...p, km: km(place, p) }))
  .filter((p) => p.km <= radius);

/** Stations near a place, most useful first: many trains, not too far. */
export function nearbyStations(place, radius, limit = 40) {
  let near = within(stationList, place, radius);
  if (!near.length) near = within(stationList, place, 200).filter((s) => s.trains >= 5).sort((a, b) => a.km - b.km).slice(0, 3);
  return near.sort((a, b) => b.trains / (1 + b.km / 15) - a.trains / (1 + a.km / 15)).slice(0, limit);
}

export function nearbyAirports(place, radius, limit = 3) {
  let near = within(airportList, place, Math.max(radius, 80));
  if (!near.length) near = within(airportList, place, 300);
  return near.sort((a, b) => (a.km - (a.big ? 40 : 0)) - (b.km - (b.big ? 40 : 0))).slice(0, limit);
}

/** The city a bus passenger would type for this place. */
export function cityOf(place) {
  if (place.kind === 'city') return place.name;
  const near = within(cityList, place, 40).sort((a, b) => b.weight / (3 + b.km) - a.weight / (3 + a.km));
  return near[0]?.name ?? place.name;
}
