import test from 'node:test';
import assert from 'node:assert/strict';
import { getPlace, nearbyStations, suggest } from '../src/places.js';
import { search } from '../src/search.js';
import { compareStations, pickClass, rank } from '../src/rank.js';
import { parseSeats, parseTrains, railkit } from '../src/providers/railkit.js';
import { parseFlights, parseOffers, serpapi } from '../src/providers/serpapi.js';
import { demoProviders } from '../src/demo.js';
import { app } from '../src/server.js';
import { isDate, todayInIndia } from '../src/dates.js';

const today = () => '2027-01-10';
const q = (over = {}) => ({ from: getPlace('city:Mumbai,Maharashtra'), to: getPlace('city:Delhi,Delhi'), date: '2027-01-20', pax: 1, radius: 40, cls: 'any', modes: new Set(['train', 'flight', 'bus']), ...over });
const train = (no, from, to, extra = {}) => ({ train_no: no, train_name: `T${no}`, from_stn_code: from, to_stn_code: to, from_time: '16:55', to_time: '08:35', travel_time: '15:40 hrs', distance: '1384', ...extra });
const seat = (travelClass, status, availabilityText, totalFare, predictionPercentage = null) => ({ travelClass, status, rawStatus: availabilityText, availabilityText, totalFare, predictionPercentage });

test('places: old and new names both work', () => {
  for (const [typed, id] of [['bang', 'city:Bengaluru,Karnataka'], ['bombay', 'city:Mumbai,Maharashtra'], ['allahabad', 'city:Prayagraj,Uttar Pradesh'], ['NDLS', 'stn:NDLS'], ['goa', 'city:Goa,Goa']]) assert.equal(suggest(typed)[0].id, id);
  assert.ok(nearbyStations(getPlace('city:Mumbai,Maharashtra'), 40).some((s) => s.code === 'MMCT'));
});

test('dates: invalid ones are refused, today follows India', () => {
  assert.equal(isDate('2027-02-30'), false);
  assert.equal(isDate('2028-02-29'), true);
  assert.equal(todayInIndia(Date.parse('2027-01-01T19:00:00Z')), '2027-01-02');
});

test('seats: available, RAC and waitlist are told apart', () => {
  const [a, r, w] = parseSeats({ quota: 'GN', availability: [seat('3A', 'AVAILABLE', 'AVAILABLE-0042', 1900), seat('SL', 'RAC', 'RAC 12', 700), seat('2A', 'WAITLIST', 'GNWL12/WL4', 2700, 81)] }, 2);
  assert.deepEqual([a.seat, a.left, r.seat, w.seat, w.chance], ['confirmed', 42, 'rac', 'waitlist', 81]);
});

test('seats: fewer seats than travellers is not a confirmed ticket', () => {
  const [c] = parseSeats({ availability: [seat('3A', 'AVAILABLE', 'AVAILABLE-0002', 1900)] }, 3);
  assert.equal(c.seat, 'waitlist');
  assert.equal(c.text, 'Only 2 left');
});

test('pickClass prefers a dearer confirmed seat to a cheaper waitlist', () => {
  const classes = [{ code: 'SL', seat: 'waitlist', fare: 700, chance: 95 }, { code: '3A', seat: 'confirmed', fare: 1900 }];
  assert.equal(pickClass(classes).code, '3A');
  assert.equal(pickClass([{ code: 'SL', seat: 'confirmed', fare: 700 }], 'ac'), null);
});

test('without keys nothing is called confirmed, live or a deal', async () => {
  const r = await search(q(), { today });
  assert.ok(r.options.some((o) => o.mode === 'train'));
  for (const o of r.options) { assert.equal(o.seat, 'unknown'); assert.notEqual(o.priceKind, 'live'); assert.equal(o.steal, null); }
  assert.equal(r.winners.best, null);
  assert.equal(r.notes.filter((n) => n.level === 'setup').length, 2);
});

test('live seats: fare is per person, call budget holds, failures are reported', async () => {
  let seatCalls = 0; let searches = 0;
  const rail = railkit('k', async (call, no, from) => {
    if (call === 'trains') { searches++; return { success: true, data: Array.from({ length: 9 }, (_, i) => train(String(12000 + i), 'MMCT', 'NDLS')) }; }
    seatCalls++;
    if (no === '12003') return { success: false, error: 'Usage limit exceeded' };
    return { success: true, data: { quota: 'GN', availability: [seat('3A', 'AVAILABLE', 'AVAILABLE-0042', 1900)] } };
  });
  const r = await search(q({ pax: 2, modes: new Set(['train']) }), { rail, today, searchCalls: 3, seatCalls: 5 });
  assert.equal(searches, 3);
  assert.equal(seatCalls, 5);
  assert.equal(r.options.length, 4);
  assert.equal(r.options[0].price, 3800);
  assert.ok(r.notes.some((n) => /1 of 5 trains \(Usage limit exceeded\)/.test(n.text)));
});

test('live trains down: falls back to the timetable and says so', async () => {
  const rail = railkit('k', async () => ({ success: false, error: 'Invalid API key' }));
  const r = await search(q({ modes: new Set(['train']) }), { rail, today });
  assert.ok(r.options.length > 0 && r.options.every((o) => o.data === 'timetable'));
  assert.match(r.notes[0].text, /Invalid API key/);
});

test('Tatkal is checked only when travel is within a day', async () => {
  const quotas = [];
  const rail = railkit('k', async (call, no, from, to, date, quota) => {
    if (call === 'trains') return { success: true, data: [train('12952', 'MMCT', 'NDLS')] };
    quotas.push(quota);
    return { success: true, data: { quota, availability: [quota === 'TQ' ? seat('3A', 'AVAILABLE', 'AVAILABLE-0003', 2500) : seat('3A', 'WAITLIST', 'GNWL90/WL60', 1900, 5)] } };
  });
  const run = (date) => search(q({ date, modes: new Set(['train']) }), { rail, today });
  assert.equal((await run('2027-01-11')).options[0].quota, 'TQ');
  assert.deepEqual(quotas, ['GN', 'TQ']);
  quotas.length = 0;
  assert.equal((await run('2027-01-20')).options[0].seat, 'waitlist');
  assert.deepEqual(quotas, ['GN']);
});

test('dates past the booking window do not spend API calls', async () => {
  const rail = railkit('k', async () => assert.fail('should not be called'));
  const r = await search(q({ date: '2027-04-10', modes: new Set(['train']) }), { rail, today });
  assert.match(r.notes[0].text, /opens on 2027-02-09/);
});

test('steals need a live confirmed price well under its peers', () => {
  const o = (id, total, over = {}) => ({ id, mode: 'train', cls: '3A', seat: 'confirmed', priceKind: 'live', price: total, total, doorMinutes: 600, chance: null, ...over });
  const { options } = rank([o('a', 1000), o('b', 2000), o('c', 2000), o('d', 2000), o('e', 2100), o('f', 500, { priceKind: 'estimate', seat: 'unknown' })], 1, null);
  assert.deepEqual(options.filter((x) => x.steal).map((x) => [x.id, x.steal.save]), [['a', 1000]]);
  const f = rank([o('x', 3000, { mode: 'flight' }), o('y', 5000, { mode: 'flight' })], 1, [4000, 6000]).options;
  assert.deepEqual(f.filter((x) => x.steal).map((x) => x.id), ['x']);
});

test('station comparison uses one class and counts transfers', () => {
  const o = (id, from, fromKm, cost, classes) => ({ id, mode: 'train', from: { code: from, km: fromKm }, to: { code: 'B', km: 1 }, access: { cost }, classes, price: 1 });
  const c = (code, seat, price) => ({ code, seat, price, fareKind: 'live' });
  const rows = compareStations([o('1', 'NEAR', 2, 50, [c('SL', 'confirmed', 900), c('2A', 'confirmed', 3000)]), o('2', 'FAR', 30, 300, [c('SL', 'confirmed', 400)])]);
  assert.deepEqual(rows.map((r) => [r.from.code, r.cls, r.total, r.saves]), [['FAR', 'SL', 700, 250], ['NEAR', 'SL', 950, null]]);
});

test('flights and seller offers are read, and odd links are dropped', async () => {
  const leg = (a, b, n) => ({ airline: 'IndiGo', flight_number: n, departure_airport: { id: a, time: '2027-01-20 23:00' }, arrival_airport: { id: b, time: '2027-01-21 01:10' } });
  const body = { other_flights: [{ flights: [leg('BOM', 'DEL', '6E 1')], total_duration: 130, price: 5000, booking_token: 'tok' }, { flights: [leg('BOM', 'DEL', '6E 2')], total_duration: 130 }], price_insights: { typical_price_range: [5500, 8000] } };
  assert.equal(parseFlights(body).flights.length, 1);
  const r = await search(q({ modes: new Set(['flight']) }), { air: serpapi('k', async () => body), today });
  assert.deepEqual([r.options[0].dayOffset, r.options[0].steal.save, r.options[0].token], [1, 500, 'tok']);
  const offers = parseOffers({ booking_options: [
    { together: { book_with: 'B', price: 5200, booking_request: { url: 'https://www.google.com/travel/clk/f', post_data: 'u=1' } } },
    { together: { book_with: 'A', price: 5100, booking_request: { url: 'https://evil.example/', post_data: 'u=1' } } }, { together: { book_with: 'C' } }] });
  assert.deepEqual(offers.map((x) => [x.app, x.url]), [['A', undefined], ['B', 'https://www.google.com/travel/clk/f']]);
  assert.deepEqual(parseTrains(null), []);
});

test('server: search works end to end and bad input gets a clear message', async (t) => {
  const server = app({ ...demoProviders(), demo: true }).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise((r) => server.once('listening', r));
  const get = async (p) => { const r = await fetch(`http://127.0.0.1:${server.address().port}${p}`); return [r.status, await r.json()]; };
  const date = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
  const base = `/api/search?from=city:Mumbai,Maharashtra&to=city:Delhi,Delhi`;
  const [status, body] = await get(`${base}&date=${date}&pax=2`);
  assert.equal(status, 200);
  assert.ok(body.winners.best && body.stations.length > 1);
  const flight = body.options.find((o) => o.token);
  const [, offers] = await get(`/api/flight-prices?${new URLSearchParams({ token: flight.token, from: flight.from.code, to: flight.to.code, date, pax: 2 })}`);
  assert.ok(offers.length > 1);
  for (const [path, message] of [[`${base}&date=2020-01-01`, /passed/], [`${base}&date=${date}&pax=9`, /1 and 6/], [`/api/search?from=x&date=${date}`, /starting place/]]) {
    const [s, b] = await get(path);
    assert.equal(s, 400); assert.match(b.error, message);
  }
  assert.equal((await get('/../.env'))[0], 404);
});
