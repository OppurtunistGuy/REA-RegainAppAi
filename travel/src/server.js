import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { suggest, getPlace, getAirport } from './places.js';
import { search } from './search.js';
import { railkit } from './providers/railkit.js';
import { serpapi } from './providers/serpapi.js';
import { checkKey, looksLikeKey, saveKeys } from './keys.js';
import { login, page, MIN_PASSWORD } from './login.js';
import { fromEnv } from './config.js';
import { cached } from './cache.js';
import { daysBetween, isDate, todayInIndia } from './dates.js';

const FILES = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'], '/icon-192.png': ['icon-192.png', 'image/png'], '/icon-512.png': ['icon-512.png', 'image/png'] };
const OPEN = new Set(['/style.css', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png']); // needed by the sign-in page
const HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self' https://www.google.com",
};
const MINUTE = 60000;

class BadRequest extends Error {}
const need = (ok, message) => { if (!ok) throw new BadRequest(message); };

function common(p) {
  const date = p.get('date');
  need(isDate(date), 'Choose a travel date.');
  const days = daysBetween(todayInIndia(), date);
  need(days >= 0, 'That date has passed. Choose today or later.');
  need(days <= 330, 'Choose a date within the next 11 months.');
  const pax = Number(p.get('pax') ?? 1);
  need(Number.isInteger(pax) && pax >= 1 && pax <= 6, 'Choose between 1 and 6 travellers.');
  return { date, pax };
}

function readSearch(p) {
  const [from, to] = [getPlace(p.get('from')), getPlace(p.get('to'))];
  need(from, 'Pick a starting place from the list.');
  need(to, 'Pick a destination from the list.');
  need(from.id !== to.id, 'Start and destination are the same.');
  const radius = Number(p.get('radius') ?? 40);
  need(radius >= 5 && radius <= 150, 'Choose a nearby distance between 5 and 150 km.');
  const modes = new Set((p.get('modes') ?? 'train,flight,bus').split(',').filter((m) => ['train', 'flight', 'bus'].includes(m)));
  need(modes.size, 'Choose at least one of train, flight or bus.');
  return { from, to, radius, modes, cls: p.get('cls') === 'ac' ? 'ac' : 'any', ...common(p) };
}

const LOCAL = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
/** Keys may only be set from this computer, by this app's own page (not by another website). */
function fromOwnPage(req) {
  const host = req.headers.host ?? '';
  return LOCAL.has(req.socket.remoteAddress) && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)
    && req.headers.origin === `http://${host}` && req.headers['content-type'] === 'application/json';
}
async function readText(req) {
  let text = '';
  for await (const part of req) { text += part; need(text.length < 2000, 'Too much data.'); }
  return text;
}
async function readJson(req) {
  const text = await readText(req);
  try { return JSON.parse(text) ?? {}; } catch { throw new BadRequest('That request could not be read.'); }
}

/**
 * The request handler. `hosted` means it is on the internet: it then refuses to work without a
 * password, and keys come only from the host's settings.
 */
export function handler({ rail = null, air = null, demo = false, hosted = false, password = null, check = checkKey, save = saveKeys, ...limits } = {}) {
  // Seats and fares move, so keep them only briefly. This also protects API quotas on repeat searches.
  const wrap = {
    rail: (p) => p && { trains: cached(p.trains, 60 * MINUTE), seats: cached(p.seats, 5 * MINUTE) },
    air: (p) => p && { flights: cached(p.flights, 10 * MINUTE), offers: cached(p.offers, 5 * MINUTE) },
  };
  let railC = wrap.rail(rail);
  let airC = wrap.air(air);

  const locked = hosted && (password?.length ?? 0) < MIN_PASSWORD;
  const gate = password && !locked ? login(password, { secure: hosted }) : null;

  async function setKeys(req) {
    need(!demo, 'Demo mode does not use keys. Stop it, run npm start, then add them.');
    const body = await readJson(req);
    const given = Object.fromEntries(['rail', 'air'].filter((k) => body[k]).map((k) => [k, String(body[k]).trim()]));
    need(Object.keys(given).length, 'Enter at least one key.');
    const kinds = Object.keys(given);
    const states = await Promise.all(kinds.map((k) => (looksLikeKey(given[k]) ? check(k, given[k]) : 'refused')));
    const result = Object.fromEntries(kinds.map((k, i) => [k, states[i]]));
    const good = Object.fromEntries(kinds.filter((k) => result[k] !== 'refused').map((k) => [k, given[k]]));
    if (Object.keys(good).length) await save(good);
    if (good.rail) railC = wrap.rail(railkit(good.rail));
    if (good.air) airC = wrap.air(serpapi(good.air));
    return result; // never the keys themselves
  }

  const api = {
    '/api/places': (p) => suggest(p.get('q') ?? ''),
    '/api/status': () => ({ demo, train: Boolean(railC), flight: Boolean(airC), hosted, today: todayInIndia() }),
    '/api/search': (p) => search(readSearch(p), { rail: railC, air: airC, ...limits }),
    '/api/flight-prices': (p) => {
      need(airC, 'Flight prices need a SERPAPI_KEY.');
      const [token, from, to] = ['token', 'from', 'to'].map((k) => p.get(k) ?? '');
      need(token && token.length < 6000 && getAirport(from) && getAirport(to), 'That flight can no longer be looked up. Search again.');
      const { date, pax } = common(p);
      return airC.offers(token, from, to, date, pax);
    },
  };

  return async (req, res) => {
    const send = (status, body, type = 'application/json', extra = {}) => {
      res.writeHead(status, { ...HEADERS, ...extra, 'Content-Type': type.startsWith('image/') ? type : `${type}; charset=utf-8`, 'Cache-Control': 'no-store' });
      res.end(type === 'application/json' ? JSON.stringify(body) : body);
    };
    try {
      const url = new URL(req.url, 'http://localhost');
      const isApi = url.pathname.startsWith('/api');
      if (locked && !OPEN.has(url.pathname)) {
        const message = `Not set up yet. In your hosting settings, add APP_PASSWORD with at least ${MIN_PASSWORD} characters, then redeploy.`;
        return isApi ? send(503, { error: message }) : send(503, page(message, false), 'text/html');
      }
      if (gate && !OPEN.has(url.pathname)) {
        if (url.pathname === '/login' && req.method === 'POST') {
          const given = new URLSearchParams(await readText(req)).get('password') ?? '';
          const address = (hosted && req.headers['x-real-ip']) || req.socket?.remoteAddress || 'unknown';
          const outcome = gate.attempt(given, address);
          if (outcome === 'ok') return send(303, '', 'text/html', { Location: '/', 'Set-Cookie': gate.cookie() });
          return outcome === 'wait' ? send(429, page('Too many tries. Wait 15 minutes.'), 'text/html') : send(401, page('That password is not right.'), 'text/html');
        }
        if (!gate.signedIn(req)) return isApi ? send(401, { error: 'You are signed out. Reload the page to sign in.' }) : send(200, page(), 'text/html');
      }
      if (req.method === 'POST' && url.pathname === '/api/keys') {
        if (hosted || !fromOwnPage(req)) return send(403, { error: 'Keys can only be added on the computer running the app, at http://localhost.' });
        return send(200, await setKeys(req));
      }
      if (req.method !== 'GET') return send(405, { error: 'Method not allowed' });
      if (Object.hasOwn(FILES, url.pathname)) {
        const [file, type] = FILES[url.pathname];
        return send(200, await readFile(new URL(`../web/${file}`, import.meta.url)), type);
      }
      if (Object.hasOwn(api, url.pathname)) return send(200, await api[url.pathname](url.searchParams));
      return send(404, { error: 'Not found' });
    } catch (e) {
      if (e instanceof BadRequest) return send(400, { error: e.message });
      console.error(e);
      return send(502, { error: 'Something went wrong while searching. Try again in a minute.' });
    }
  };
}

export const app = (options) => createServer(handler(options));

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const demo = process.argv.includes('--demo');
  const { HOST = '127.0.0.1', PORT = 4000 } = process.env;
  const options = await fromEnv(process.env, { demo });
  app(options).listen(PORT, HOST, () => {
    console.log(`Travel finder on http://${HOST}:${PORT}${demo ? ' (demo: invented prices)' : ''}`);
    if (!options.rail) console.log('  Train seats: off (add a key with the Keys button)');
    if (!options.air) console.log('  Flight prices: off (add a key with the Keys button)');
  });
}
