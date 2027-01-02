// agent-tooling-l2 (b): the per-agent session-end line. Run: node test/tally.test.mjs
import { createTally } from '../src/sessionTally.js';
let pass = 0, fail = 0;
const check = (n, c) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n); };
const t = createTally();
check('b: a fresh tally is all zero', JSON.stringify(t.stats()) === '{"calls":0,"sent":0,"received":0,"errors":0}');
t.note({ a: 1 }, { content: [{ type: 'text', text: 'hello' }] });
t.note(undefined, { content: [{ type: 'text', text: '{}' }], isError: true });
const s = t.stats();
check('b: calls and errors are counted', s.calls === 2 && s.errors === 1);
check('b: bytes sent are the arguments, received the answer content', s.sent === 7 + 2 && s.received === Buffer.byteLength(JSON.stringify([{ type: 'text', text: 'hello' }])) + Buffer.byteLength(JSON.stringify([{ type: 'text', text: '{}' }])));
check('b: the line names the agent and all four numbers', t.line('Ada') === 'Ada session: 2 calls, ' + s.sent + ' B sent, ' + s.received + ' B received, 1 errors');
console.log(pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
