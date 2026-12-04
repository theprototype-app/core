// mac-play-sim-successor-3: one battery entry of play-sim-successor (split by case, each under 5 min on the Deck):
// the stepper loses its network for SS_OFF_MS and comes back to the game the room kept. The cases themselves: tests/e2e/lib/playSimSuccessor.cjs.
//   APP_URL=https://localhost:7750/ node tests/e2e/play-sim-successor-offline.test.cjs
process.env.SS_CASES = 'offline';
require('./lib/playSimSuccessor.cjs');
