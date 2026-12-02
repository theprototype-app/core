// mac-play-sim-successor-3: one battery entry of play-sim-successor (split by case, each under 5 min on the Deck):
// the take-over refused while the stepper is present; a play link opened by two people. The cases themselves: tests/e2e/lib/playSimSuccessor.cjs.
//   APP_URL=https://localhost:7750/ node tests/e2e/play-sim-successor-play.test.cjs
process.env.SS_CASES = 'takeover,playlink';
require('./lib/playSimSuccessor.cjs');
