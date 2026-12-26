import { railkit } from './providers/railkit.js';
import { serpapi } from './providers/serpapi.js';

/** Builds the app's options from environment variables. */
export async function fromEnv(env, { demo = false } = {}) {
  const providers = demo ? (await import('./demo.js')).demoProviders()
    : { rail: env.RAILKIT_API_KEY ? railkit(env.RAILKIT_API_KEY.trim()) : null, air: env.SERPAPI_KEY ? serpapi(env.SERPAPI_KEY.trim()) : null };
  const options = { ...providers, demo, password: env.APP_PASSWORD || null };
  if (Number(env.RAIL_SEARCH_CALLS) > 0) options.searchCalls = Number(env.RAIL_SEARCH_CALLS);
  if (Number(env.RAIL_SEAT_CALLS) > 0) options.seatCalls = Number(env.RAIL_SEAT_CALLS);
  return options;
}
