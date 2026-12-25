// Invented upstream responses, in the same shape the real services return, so every feature can be
// tried without API keys. Used by `npm run demo` and the tests. The UI shows a banner in this mode.
import { railkit } from './providers/railkit.js';
import { serpapi } from './providers/serpapi.js';
import { directTrains } from './timetable.js';
import { railFare } from './estimates.js';
import { clock } from './dates.js';
import { getAirport, getStation } from './places.js';
import { km } from './geo.js';

const hash = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0) / 2 ** 32; };

function railCall(call, ...a) {
  if (call === 'trains') {
    const [from, to] = a;
    return { success: true, data: directTrains([from], [to]).map((t) => {
      const c = t.combos[0];
      return {
        train_no: t.number, train_name: t.name, from_stn_code: from, to_stn_code: to,
        from_stn_name: getStation(from).name, to_stn_name: getStation(to).name, from_time: clock(c.dep), to_time: clock(c.dep + c.minutes),
        travel_time: `${String(Math.floor(c.minutes / 60)).padStart(2, '0')}:${String(c.minutes % 60).padStart(2, '0')} hrs`, running_days: '1111111', distance: String(c.km),
      };
    }) };
  }
  const [no, from, to, date, quota] = a;
  const t = directTrains([from], [to]).find((x) => x.number === no);
  if (!t) return { success: false, error: 'Train does not run between these stations' };
  const availability = (t.classes.length ? t.classes : ['SL', '3A']).map((cls) => {
    const h = hash(no + from + cls + date + quota);
    const n = Math.ceil(h * 100);
    const [status, text, pct] = h < 0.5 ? ['AVAILABLE', `AVAILABLE-${String(n).padStart(4, '0')}`, null]
      : h < 0.62 ? ['RAC', `RAC ${n - 45}`, null] : ['WAITLIST', `GNWL${n}/WL${n - 40}`, Math.round(110 - n)];
    return { travelClass: cls, status, rawStatus: text, availabilityText: text, totalFare: railFare(cls, t.combos[0].km, t.type), prediction: null, predictionPercentage: pct, canBook: true };
  });
  return { success: true, data: { trainNo: no, from, to, date, quota, availability } };
}

const AIRLINES = [['IndiGo', '6E'], ['Air India', 'AI'], ['Akasa Air', 'QP'], ['SpiceJet', 'SG']];
function flightGet(p) {
  if (p.booking_token) {
    const price = Number(p.booking_token.split(':')[1]);
    const seller = (book_with, extra, airline = false) => ({ together: { book_with, airline, price: price + extra, booking_request: { url: 'https://www.google.com/travel/flights', post_data: 'u=demo' } } });
    return { booking_options: [seller('Airline site (demo)', 180, true), seller('Cleartrip (demo)', 0), seller('MakeMyTrip (demo)', 349), seller('Yatra (demo)', 520)] };
  }
  const flights = [];
  for (const from of p.departure_id.split(',')) for (const to of p.arrival_id.split(',')) {
    const d = km(getAirport(from), getAirport(to));
    AIRLINES.forEach(([airline, code], i) => {
      const h = hash(from + to + code + p.outbound_date);
      const start = 330 + Math.round(h * 180) * 5; const dur = Math.round(45 + d / 12);
      const price = Math.round((2400 + d * 2.1) * (0.7 + h * 0.9)) * Number(p.adults);
      flights.push({ flights: [{ airline, flight_number: `${code} ${200 + Math.round(h * 700)}`, departure_airport: { id: from, time: `${p.outbound_date} ${clock(start)}` }, arrival_airport: { id: to, time: `${p.outbound_date} ${clock(Math.min(start + dur, 1439))}` } }], total_duration: dur, price, booking_token: `demo:${price}:${i}` });
    });
  }
  const prices = flights.map((f) => f.price).sort((a, b) => a - b);
  return { best_flights: flights.slice(0, 2), other_flights: flights.slice(2), price_insights: { typical_price_range: [prices[Math.floor(prices.length / 4)], prices.at(-2)] } };
}

export const demoProviders = () => ({ rail: railkit('demo', async (...a) => railCall(...a)), air: serpapi('demo', async (p) => flightGet(p)) });
