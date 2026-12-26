// Entry point on Vercel: every request comes here (see vercel.json).
import { handler } from '../src/server.js';
import { fromEnv } from '../src/config.js';

export default handler({ ...(await fromEnv(process.env)), hosted: true });
