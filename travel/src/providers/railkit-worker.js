// Runs the third-party RailKit SDK on its own. The parent starts this process with an empty
// environment and Node's permission model, so the SDK sees its own API key and nothing else.
import { configure, searchTrainBetweenStations, getAvailabilityV2 } from 'railkit';

const calls = { trains: searchTrainBetweenStations, seats: getAvailabilityV2 };
process.on('message', async ({ id, key, call, args }) => {
  if (key) return configure(key);
  try {
    process.send({ id, result: await calls[call](...args) });
  } catch (e) {
    process.send({ id, result: { success: false, error: String(e?.message ?? e) } });
  }
});
process.on('disconnect', () => process.exit());
