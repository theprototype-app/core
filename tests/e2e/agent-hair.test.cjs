// HAIR through the agent package: a REAL MCP stdio client (tools/agent/src/cli.js) gives a head a hair look and long hair with
// update_objects, and every result is read back on the HOST page.
// Run: e2e-slot --dev <tree> 7208 -- node tests/e2e/agent-hair.test.cjs
const h = require('./helpers.cjs');
const { startBridge, call, json, bounded } = require('./lib/agentBridge.cjs');
const BASE = h.URL.replace(/\/+$/, '');
const short = (v) => JSON.stringify(v ?? null).slice(0, 300);

const onHost = (page, uuid) =>
	page.evaluate((u) => {
		const s = window.__tp.test.v1;
		let g;
		s.objectsGroup.subscribe((x) => (g = x))();
		return { hair: g?.getObjectByProperty('uuid', u)?.userData?.hair ?? null, strands: s.hairRuntime?.strandsDebug?.() ?? [], look: s.hairRuntime?.hairDebug?.().length ?? 0 };
	}, uuid);

setTimeout(() => {
	console.error('SCRIPT FAILED: agent-hair passed its 10 min cap');
	process.exit(2);
}, 600000).unref();

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'host');
	/** @type {string[]} */
	const shaderErrors = [];
	A.page.on('console', (m) => /THREE.*(Shader|Program)|shader error/i.test(m.text()) && shaderErrors.push(m.text().slice(0, 600)));
	let changed = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => changed++);
	await h.approveButton(A.page).click({ timeout: 120000 });
	await h.eventually(async () => changed, (n) => n > 0, 'the host tools arrived', 60000);
	let st = null;
	for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
		st = json(await call(B.client, 'status'));
		if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
	}
	h.check(st?.joined === true, 'premise: the agent joined');
	const made = json(await call(B.client, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Sphere', params: [0.5, 32, 24], name: 'Head', position: [0, 1.5, 0] }] }));
	const head = made.created?.[0]?.uuid;
	h.check(!!head, 'premise: the agent made a head: ' + short(made));
	const set = async (fields) => json(await call(B.client, 'update_objects', { updates: [{ uuid: head, set: Object.fromEntries(Object.entries(fields).map(([k, v]) => ['object.' + k, v])) }] }));

	const look = await set({ hair: 'silky' });
	h.check(!look.error, '1. update_objects takes a hair look: ' + short(look));
	await h.eventually(() => onHost(A.page, head), (w) => w.hair?.shine === 0.85 && w.look === 1 && !w.strands.length, '1. the host draws it, without strands', 30000);

	await A.page.evaluate(() => {
		window.__said = [];
		new MutationObserver(() => { const t = document.getElementById('light-note')?.textContent; if (t) window.__said.push(t); }).observe(document.body, { childList: true, subtree: true });
	});
	const long = await set({ hairStyle: 'long' });
	h.check(!long.error, '2. and long hair: ' + short(long));
	await h.eventually(() => onHost(A.page, head), (w) => w.hair?.length === 2 && w.strands[0]?.strands > 1000 && w.strands[0].broken === 0, '2. strands grow on the host', 30000);
	h.check((await A.page.evaluate(() => window.__said)).some((t) => t === 'Preparing hair'), '2. the host said "Preparing hair" meanwhile, as for a press');
	await h.eventually(() => onHost(A.page, head), (w) => w.strands[0]?.low < 1, '2. they hang below the head', 20000);
	const tuned = await set({ hairCurl: 0.6, hairColor: '#aa3311', hairSway: 0, hairSpring: 0.8 });
	h.check(!tuned.error, '2. the fields tune it: ' + short(tuned));
	await h.eventually(() => onHost(A.page, head), (w) => w.hair?.curl === 0.6 && w.hair?.color === '#aa3311' && w.hair?.sway === 0 && w.hair?.spring === 0.8, '2. the host has the curl, the colour, no wind and the spring', 20000);
	const read = json(await call(B.client, 'list_scene', { describe: head, paths: ['object.hairStyle'] }));
	h.check(JSON.stringify(read).includes('custom (long, tuned)'), '2. a tuned style is named after the one it came from: ' + short(read));
	const bad = await set({ hairCurl: 40 });
	h.check((await onHost(A.page, head)).hair?.curl === 0.6, '2. a value out of range changes nothing: ' + short(bad));

	const colours = await set({ hairColours: 'tips #e6397c; inside #2f6fe0 60%' });
	h.check(!colours.error, '2. parts of the hair take colours in words: ' + short(colours));
	await h.eventually(() => onHost(A.page, head), (w) => typeof w.hair?.map === 'string' && w.hair.curl === 0.6, '2. the host has them, the rest of the hair as it was', 20000);
	const fine = await set({ hairColours: 'highlights front #f0dcae 40%; balayage #c49a55; under #19b5b0; strand left front #2f6fe0; all #3a2417 #c49a55 change 65%' });
	h.check(!fine.error, '2. highlights, the hair under the rest and one strand in words: ' + short(fine));
	await h.eventually(() => onHost(A.page, head), (w) => /^h2\./.test(w.hair?.map ?? ''), '2. the host has their layers', 20000);
	const wrong = await set({ hairColours: 'elbows #e6397c' });
	h.check(/no part/.test(JSON.stringify(wrong)), '2. a part there is not is refused, with the parts there are: ' + short(wrong));
	const byHand = (await onHost(A.page, head)).hair.map, worn = await set({ hairColours: 'look galaxy' });
	h.check(!worn.error, '2. a ready look by its name: ' + short(worn));
	await h.eventually(() => onHost(A.page, head), (w) => typeof w.hair?.map === 'string' && w.hair.map !== byHand, '2. the host wears it', 20000);
	const noLook = await set({ hairColours: 'look beige' });
	h.check(/no look/.test(JSON.stringify(noLook)) && /mermaid/.test(JSON.stringify(noLook)), '2. a look there is not is refused, with the looks there are: ' + short(noLook));
	const off = await set({ hairColours: 'none' });
	h.check(!off.error, '2. none takes all colours off: ' + short(off));
	await h.eventually(() => onHost(A.page, head), (w) => w.hair && !w.hair.map, '2. they are gone on the host', 20000);
	for (const what of ['the look is back', 'the layers before it are back', 'the two parts before them', 'and gone with one more']) {
		const back = json(await call(B.client, 'history', { action: 'undo' }));
		h.check(!back.error, '2. undo: ' + what + ' ' + short(back));
	}
	await h.eventually(() => onHost(A.page, head), (w) => w.hair && !w.hair.map && w.hair.curl === 0.6, '2. four steps back is before the colours', 20000);
	const tall = (await onHost(A.page, head)).hair.length;
	await set({ hairLength: 0.25 });
	await h.eventually(() => onHost(A.page, head), (w) => w.hair?.length === 0.25, '2. the hair is short now', 20000);
	const beside = await set({ hairColours: 'highlights face #f0dcae 40%' });
	h.check(/use front/.test(JSON.stringify(beside)) && !(await onHost(A.page, head)).hair.map, '2. short hair has no locks beside the face, and it is told so: ' + short(beside));
	const locks = await set({ hairColours: 'look front locks' });
	h.check(/no locks beside the face/.test(JSON.stringify(locks)) && !(await onHost(A.page, head)).hair.map, '2. nor does it wear the look that colours them: ' + short(locks));
	h.check(!json(await call(B.client, 'history', { action: 'undo' })).error, '2. the length is taken back');
	await h.eventually(() => onHost(A.page, head), (w) => w.hair?.length === tall, '2. and long again', 20000);

	const undo = json(await call(B.client, 'history', { action: 'undo' }));
	h.check(!undo.error, '3. the agent takes one step back: ' + short(undo));
	await h.eventually(() => onHost(A.page, head), (w) => w.hair?.length === 2 && w.hair?.curl === 0.22, '3. the curl is as it was', 20000);

	// ---- a computer grows strands on 6 heads: a seventh, smaller one is told so
	const more = json(await call(B.client, 'create_objects', { objects: Array.from({ length: 6 }, (_, i) => ({ kind: 'primitive', primitive: 'Sphere', params: [i === 5 ? 0.2 : 0.5, 24, 16], name: 'Head ' + i, position: [1.5 * (i + 1), 1.5, 0] })) }));
	const heads = more.created.map((c) => c.uuid);
	const all = json(await call(B.client, 'update_objects', { updates: heads.map((uuid) => ({ uuid, set: { 'object.hairStyle': 'bob' } })) }));
	h.check(/on 6 heads at most on this device, this one shows the painted look/.test(JSON.stringify(all)), '3. a head over the limit of this device is told that it shows the painted look: ' + short(all));
	await call(B.client, 'delete_objects', { uuids: heads });

	const none = await set({ hair: 'none' });
	h.check(!none.error, '3. none takes it all off: ' + short(none));
	await h.eventually(() => onHost(A.page, head), (w) => !w.hair && !w.look && !w.strands.length, '3. nothing is left on the host', 20000);

	h.check(shaderErrors.length === 0, `no shader error (${shaderErrors[0] ?? 'none'})`);
	await bounded(h.finish(browser), 30000);
	process.exit(2);
});
