// NODE-14 spike (not for merge) step 4: TWO-PEER DETERMINISM of code value nodes. The same code, the same
// wired inputs, the synced clock and the node's id must give the same value on both pages: plain math,
// the seeded Random reference (no interval, and a roll every 2 s), a `time` bucket. Last: the premise for
// a finding: `Math['random']` slips the word lint, and the peers then DISAGREE.
const h = require('./helpers.cjs');

const N = (id, type, x, y, data = {}) => ({ id, type, position: { x, y }, data: { type, label: id, ...data }, class: 'w-[150px]' });
const E = (s, t, th) => ({ id: 'e-' + s + '-' + t + (th ? '.' + th : ''), source: s, target: t, ...(th ? { targetHandle: th } : {}) });
const HASH = 'const hash = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h >>> 0; };';
const MB = 'const mulberry32 = (seed) => { let t = (seed + 0x6d2b79f5) >>> 0; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };';
const RANDOM = (interval) => `const params = { min: 0, max: 1000000, interval: ${interval} };\n${HASH}\n${MB}\nconst roll = params.interval > 0 ? Math.floor(time / params.interval) : 0;\nreturn { out: Math.floor(params.min + mulberry32(hash(api.self().id) + roll + inputs.seed) * (params.max - params.min)) };`;
const num = (name, value) => ({ name, type: 'number', value });
const OUT = [{ name: 'out', type: 'number' }];
const DOC = {
	scene: {
		nodes: [
			N('n1', 'number', 0, 0, { value: 3 }),
			N('n2', 'number', 0, 160, { value: 4 }),
			N('cm', 'script', 280, 0, { code: 'const { a, b } = inputs;\nreturn { out: a * b + 0.5 };', inputs: [num('a', 0), num('b', 0)], outputs: OUT }),
			N('cr', 'script', 280, 160, { code: RANDOM(0), inputs: [num('seed', 0)], outputs: OUT }),
			N('cr2', 'script', 280, 320, { code: RANDOM(0), inputs: [num('seed', 0)], outputs: OUT }),
			N('ct', 'script', 280, 480, { code: RANDOM(2), inputs: [num('seed', 7)], outputs: OUT }),
			N('cb', 'script', 280, 640, { code: 'return { out: Math.floor(time / 2) };', inputs: [], outputs: OUT }),
			N('cx', 'script', 280, 800, { code: "const r = Math['random'];\nreturn { out: Math.floor(r() * 1000000) };", inputs: [], outputs: OUT }),
			// consumers, so every code node is pulled each tick
			...['cm', 'cr', 'cr2', 'ct', 'cb', 'cx'].map((id, i) => N('k' + id, 'math', 560, i * 160, { op: 'add', a: 0, b: 0 }))
		],
		edges: [E('n1', 'cm', 'a'), E('n2', 'cm', 'b'), E('n1', 'cr', 'seed'), E('n2', 'cr2', 'seed'), ...['cm', 'cr', 'cr2', 'ct', 'cb', 'cx'].map((id) => E(id, 'k' + id, 'a'))]
	}
};
const value = (page, id) =>
	page.evaluate((id) => {
		let v;
		window.__tp.test.v1.flowValues.subscribe((x) => (v = x))();
		const r = v[id];
		return r && typeof r === 'object' && r.__handles ? r.__default : r;
	}, id);
const both = async (A, B, id) => { const [a, b] = await Promise.all([value(A.page, id), value(B.page, id)]); return { a, b }; };
const hash = (page) => page.evaluate(() => window.__tp.test.v1.nodesHandler.graphHash());
const dedupe = (list) => list.filter((v, i) => i === 0 || v !== list[i - 1]);
/** two peers sampled a stepping value at slightly different instants: each must hold the same SEQUENCE where they overlap */
function sameSequence(sa, sb) {
	const a = dedupe(sa), b = dedupe(sb);
	const start = a.indexOf(b[0]) !== -1 ? [a.indexOf(b[0]), 0] : [0, b.indexOf(a[0])];
	if (start[1] === -1) return { ok: false, overlap: 0, a, b };
	let n = 0;
	for (let i = start[0], j = start[1]; i < a.length && j < b.length; i++, j++, n++) if (a[i] !== b[j]) return { ok: false, overlap: n, a, b };
	return { ok: n >= 2, overlap: n, a, b };
}

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	await A.page.evaluate((doc) => window.__tp.test.v1.restoreGraphs(JSON.parse(JSON.stringify(doc))), DOC);
	await A.page.evaluate((id) => window.__tp.test.v1.nodesHandler.sendNodes(id), B.id);
	await h.eventually(async () => ({ ha: await hash(A.page), hb: await hash(B.page) }), (s) => !!s.ha && s.ha === s.hb, 'both peers hold the same graph (equal hashes)');

	console.log('\n=== 1. the same inputs give the same outputs on both pages ===');
	await h.eventually(() => both(A, B, 'cm'), (s) => s.a === 12.5 && s.b === 12.5, 'code math (a * b + 0.5 over two wires): 12.5 on A and on B', 20000);
	await h.eventually(() => both(A, B, 'kcm'), (s) => s.a === 12.5 && s.b === 12.5, 'and its consumer reads 12.5 on both');

	console.log('\n=== 2. seeded random: node id + seed input, no clock ===');
	await h.eventually(() => both(A, B, 'cr'), (s) => Number.isInteger(s.a) && s.a === s.b, 'code random (seed wired = 3): one integer, equal on A and B', 20000);
	const r1 = await both(A, B, 'cr');
	const r2 = await both(A, B, 'cr2');
	h.check(Number.isInteger(r2.a) && r2.a === r2.b, `a second code random (other id, seed 4) is equal on both too (${r2.a} / ${r2.b})`);
	h.check(r1.a !== r2.a, `and it is a DIFFERENT number from the first (${r1.a} vs ${r2.a}): the id and the seed are in the roll, not a constant`);
	await A.page.waitForTimeout(2500);
	const r1b = await both(A, B, 'cr');
	h.check(r1b.a === r1.a && r1b.b === r1.a, 'no interval: the number holds over 2.5 s on both');

	console.log('\n=== 3. random with a roll every 2 s, and a time bucket: the synced clock ===');
	// each page reads the bucket and the roll in ONE evaluate (the same store snapshot), so a slow relay call
	// cannot pair a roll with the wrong bucket; the pages are then compared bucket by bucket
	const pair = (page) => page.evaluate(() => {
		let v;
		window.__tp.test.v1.flowValues.subscribe((x) => (v = x))();
		const d = (r) => (r && typeof r === 'object' && r.__handles ? r.__default : r);
		return [d(v.cb), d(v.ct)];
	});
	const seen = { A: new Map(), B: new Map() };
	let torn = 0;
	for (let i = 0; i < 14; i++) {
		const [a, b] = await Promise.all([pair(A.page), pair(B.page)]);
		for (const [k, [bucket, roll]] of [['A', a], ['B', b]]) { if (seen[k].has(bucket) && seen[k].get(bucket) !== roll) torn++; seen[k].set(bucket, roll); }
		await A.page.waitForTimeout(900);
	}
	const common = [...seen.A.keys()].filter((k) => seen.B.has(k));
	const diff = common.filter((k) => seen.A.get(k) !== seen.B.get(k));
	console.log('   A ' + JSON.stringify([...seen.A]) + '\n   B ' + JSON.stringify([...seen.B]));
	h.check(common.length >= 3, `both pages were sampled in the same 2 s clock bucket ${common.length} times (the synced clock: floor(time / 2) is the same integer on A and B)`);
	h.check(common.length >= 3 && diff.length === 0, `rolling code random: in every shared bucket A and B hold the SAME roll (${common.length} buckets, ${diff.length} differ)`);
	h.check(new Set(seen.A.values()).size >= 3, `and it did roll (${new Set(seen.A.values()).size} different numbers on A)`);
	h.check(torn === 0, `one bucket never shows two rolls on a page (${torn} torn reads)`);

	console.log('\n=== 4. the premise for the finding: Math["random"] slips the word lint ===');
	const x = [];
	for (let i = 0; i < 4; i++) { x.push(await both(A, B, 'cx')); await A.page.waitForTimeout(300); }
	console.log('   cx samples: ' + JSON.stringify(x));
	const ran = x.some((s) => Number.isInteger(s.a) || Number.isInteger(s.b));
	h.check(ran, 'the node RUNS (the lint did not stop `Math["random"]`)');
	h.check(ran && x.every((s) => s.a !== s.b), 'and the two peers DISAGREE on its value every time (premise of finding D-1: the guest must not carry an unseeded Math.random)');
	await h.finish(browser);
});
