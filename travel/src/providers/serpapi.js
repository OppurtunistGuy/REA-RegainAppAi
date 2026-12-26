// Google Flights results through SerpApi.
const MAX_FLIGHTS = 25;

async function httpGet(params) {
  const res = await fetch(`https://serpapi.com/search?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(45000) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok && !body.error) throw new Error(`Flight search failed (HTTP ${res.status})`);
  return body;
}

export function parseFlights(body) {
  const range = body.price_insights?.typical_price_range;
  const flights = [...(body.best_flights ?? []), ...(body.other_flights ?? [])].flatMap((f) => {
    const legs = f.flights ?? [];
    if (!legs.length || !(f.price > 0)) return [];
    const first = legs[0].departure_airport;
    const last = legs.at(-1).arrival_airport;
    return [{
      name: [...new Set(legs.map((l) => l.airline))].join(' + '), number: legs.map((l) => l.flight_number).join(', '),
      from: first.id, to: last.id, depAt: first.time, arrAt: last.time, minutes: f.total_duration,
      stops: legs.length - 1, price: f.price, token: f.booking_token ?? null,
    }];
  });
  return { flights: flights.sort((a, b) => a.price - b.price).slice(0, MAX_FLIGHTS), typical: Array.isArray(range) ? range : null };
}

const GOOGLE = /^https:\/\/www\.google\.com\//;
export function parseOffers(body) {
  return (body.booking_options ?? []).flatMap(({ together: t }) => {
    if (!t?.book_with || !(t.price > 0)) return [];
    const req = t.booking_request;
    return [{
      app: t.book_with, price: t.price, airline: Boolean(t.airline), fare: t.option_title ?? null,
      ...(req && GOOGLE.test(req.url) && { url: req.url, post: req.post_data ?? null }),
    }];
  }).sort((a, b) => a.price - b.price);
}

export function serpapi(key, get = httpGet) {
  const ask = async (params) => {
    const body = await get({ engine: 'google_flights', type: '2', currency: 'INR', gl: 'in', hl: 'en', api_key: key, ...params });
    // "No results" arrives as an error string; that is an answer, not a failure.
    if (body.error && !/hasn't returned any results/i.test(body.error)) throw new Error(`Flight search: ${body.error}`);
    return body;
  };
  const base = (from, to, date, pax) => ({ departure_id: from, arrival_id: to, outbound_date: date, adults: String(pax) });
  return {
    flights: async (from, to, date, pax) => parseFlights(await ask(base(from.join(','), to.join(','), date, pax))),
    offers: async (token, from, to, date, pax) => parseOffers(await ask({ ...base(from, to, date, pax), booking_token: token })),
  };
}

/** Throws if SerpApi does not accept the key. Does not use up a search. */
export async function accountCheck(key) {
  const res = await fetch(`https://serpapi.com/account.json?${new URLSearchParams({ api_key: key })}`, { signal: AbortSignal.timeout(20000) });
  if (res.status === 401) throw new Error('Invalid API key');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}
