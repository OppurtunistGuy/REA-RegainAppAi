// Rebuilds data/places.json and data/timetable.json.gz from open data.
// Usage: node scripts/build-data.mjs <dir with stations.json trains.json schedules.json airports.csv in-cities.json>
// Sources and licences are listed in ../README.md.
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';
import { km } from '../src/geo.js';

const dir = process.argv[2];
if (!dir) throw new Error('Pass the directory holding the source files');
const load = (f) => JSON.parse(readFileSync(join(dir, f), 'utf8'));
const out = (f) => new URL(`../data/${f}`, import.meta.url);
const plain = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const round = (n) => Math.round(n * 1e4) / 1e4;

// Station codes changed by Indian Railways since the timetable was collected (2016).
const RENAMED = { BCT: 'MMCT', CSTM: 'CSMT', ALD: 'PRYJ', MGS: 'DDU', HBJ: 'RKMP', JHS: 'VGLJ', FD: 'AYC' };
const RENAMED_NAMES = {
  MMCT: 'Mumbai Central', CSMT: 'Mumbai CSM Terminus', PRYJ: 'Prayagraj Jn', DDU: 'Pt Deen Dayal Upadhyaya Jn',
  RKMP: 'Rani Kamlapati', VGLJ: 'Virangana Lakshmibai Jhansi Jn', AYC: 'Ayodhya Cantt',
};
// Opened after 2016, so absent from the source.
const EXTRA_STATIONS = [['SMVB', 'SMVT Bengaluru', 12.9965, 77.6425, 60]];
const code = (c) => RENAMED[c] ?? c;
const title = (s) => plain(s).toLowerCase().replace(/(^|[\s.(-])([a-z])/g, (_, a, b) => a + b.toUpperCase());

// Trains people can reserve a seat on. Passenger, MEMU, DEMU and suburban services are left out.
const RESERVED = new Set(['Exp', 'SF', 'GR', 'Raj', 'Drnt', 'SKr', 'JShtb', 'Shtb', 'Mail', 'Hyd', 'Klkt', '']);
const NOT_SUBURBAN = (t) => t.type !== 'Hyd' && !/mmts|local|passenger|memu|demu/i.test(t.name);

const trains = new Map(load('trains.json').features.map((f) => f.properties)
  .filter((t) => RESERVED.has(t.type) && NOT_SUBURBAN(t)).map((t) => [t.number, t]));

const stops = new Map();
for (const s of load('schedules.json')) {
  if (!trains.has(s.train_number)) continue;
  if (s.arrival !== 'None' && s.arrival === s.departure) continue; // passes without stopping
  if (s.arrival === 'None' && s.departure === 'None') continue;
  if (!stops.has(s.train_number)) stops.set(s.train_number, []);
  stops.get(s.train_number).push(s);
}

const stations = new Map();
for (const f of load('stations.json').features) {
  if (!f.geometry || /^(XX|YY)-/.test(f.properties.code)) continue;
  const c = code(f.properties.code);
  const [lon, lat] = f.geometry.coordinates;
  stations.set(c, { code: c, name: RENAMED_NAMES[c] ?? title(f.properties.name), lat: round(lat), lon: round(lon), trains: 0 });
}

const mins = (t) => (t === 'None' ? null : Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)));
const table = [];
for (const [number, list] of stops) {
  list.sort((a, b) => a.id - b.id);
  let clock = -1;
  const advance = (m) => { // the source's day numbers are patchy, so roll over at midnight instead
    if (m === null) return null;
    while (m < clock) m += 1440;
    return (clock = m);
  };
  const rows = [];
  let dist = 0;
  let prev = null;
  for (const s of list) {
    const arr = advance(mins(s.arrival));
    const dep = advance(mins(s.departure));
    const st = stations.get(code(s.station_code));
    if (!st) continue;
    if (prev) dist += km(prev, st);
    prev = st;
    rows.push([st.code, arr ?? dep, dep ?? arr, dist]);
  }
  if (rows.length < 2 || dist === 0) continue;
  const t = trains.get(number);
  // Scale straight-line hops so the total matches the published route length.
  const scale = t.distance ? Math.min(2, Math.max(1, t.distance / dist)) : 1.2;
  for (const r of rows) { r[3] = Math.round(r[3] * scale); stations.get(r[0]).trains++; }
  const classes = [t.sleeper && 'SL', t.third_ac && '3A', t.second_ac && '2A', t.first_ac && '1A', t.chair_car && 'CC'].filter(Boolean);
  table.push([number, plain(t.name), t.type, classes, rows]);
}
for (const [c, name, lat, lon, n] of EXTRA_STATIONS) stations.set(c, { code: c, name, lat, lon, trains: n });

// Airports
const csv = (line) => [...line.matchAll(/("([^"]|"")*"|[^,]*)(,|$)/g)].map((m) => m[1].replace(/^"|"$/g, '').replace(/""/g, '"'));
const [head, ...lines] = readFileSync(join(dir, 'airports.csv'), 'utf8').split('\n');
const cols = csv(head);
const airports = lines.filter((l) => l.includes('"IN"')).map((l) => Object.fromEntries(csv(l).map((v, i) => [cols[i], v])))
  .filter((a) => a.iso_country === 'IN' && a.scheduled_service === 'yes' && /_airport$/.test(a.type) && /^[A-Z]{3}$/.test(a.iata_code))
  .map((a) => ({ code: a.iata_code, name: plain(a.name), city: plain(a.municipality), lat: round(+a.latitude_deg), lon: round(+a.longitude_deg), big: a.type === 'large_airport' }));

// Cities
const STATES = {
  '01': 'Andaman & Nicobar', '02': 'Andhra Pradesh', '03': 'Assam', '05': 'Chandigarh', '06': 'Dadra & Nagar Haveli', '07': 'Delhi',
  '09': 'Gujarat', 10: 'Haryana', 11: 'Himachal Pradesh', 12: 'Jammu & Kashmir', 13: 'Kerala', 14: 'Lakshadweep', 16: 'Maharashtra',
  17: 'Manipur', 18: 'Meghalaya', 19: 'Karnataka', 20: 'Nagaland', 21: 'Odisha', 22: 'Puducherry', 23: 'Punjab', 24: 'Rajasthan',
  25: 'Tamil Nadu', 26: 'Tripura', 28: 'West Bengal', 29: 'Sikkim', 30: 'Arunachal Pradesh', 31: 'Mizoram', 32: 'Daman & Diu',
  33: 'Goa', 34: 'Bihar', 35: 'Madhya Pradesh', 36: 'Uttar Pradesh', 37: 'Chhattisgarh', 38: 'Jharkhand', 39: 'Uttarakhand', 40: 'Telangana', 41: 'Ladakh',
};
const cities = load('in-cities.json').map(([name, , adm, pop, lon, lat]) => ({ name: plain(name), state: STATES[adm] ?? '', pop, lat: round(lat), lon: round(lon) }));
cities.push(
  { name: 'Goa', state: 'Goa', pop: 1450000, lat: 15.4, lon: 73.95 },
  { name: 'Manali', state: 'Himachal Pradesh', pop: 40000, lat: 32.2396, lon: 77.1887 },
);
cities.sort((a, b) => b.pop - a.pop);

writeFileSync(out('places.json'), JSON.stringify({ stations: [...stations.values()].filter((s) => s.trains > 0), airports, cities }));
writeFileSync(out('timetable.json.gz'), gzipSync(JSON.stringify(table), { level: 9 }));
console.log({ trains: table.length, stations: stations.size, airports: airports.length, cities: cities.length });
