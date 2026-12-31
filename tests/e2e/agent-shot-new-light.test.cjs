// The AI adds a light and looks at once: the picture must have the light in it. A new light is kept out of the drawing
// until its programs are made (geometries.svelte.js holdLight), and the screenshot did not wait for that, so an AI saw
// no light and could add a second one. Six lamps, each over its own part of the floor; the picture asked for right after
// each is compared with one taken when all is at rest: the same picture. On the bridge's own page.
// Counterfactual: without lightsShown in agent/screenshot.js some of the six are pictures without their lamp.
const h = require('./helpers.cjs');
const { startBridge, call, json } = require('./lib/agentBridge.cjs');
const BASE = h.URL.replace(/\/+$/, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1000, height: 700 } } });
	const B = await startBridge([BASE + '/#' + A.id]);
	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => { try { return json(await call(B.client, 'status')); } catch { return null; } }, (st) => st?.joined && !st.loading, 'premise: the agent is in the session', 90000);
		await call(B.client, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', params: [12, 0.2, 8], name: 'Floor', position: [0, 0, 0], color: '#c8b48a' }] });
		const shot = async () => {
			const r = await call(B.client, 'screenshot', { view: 'free', position: [0, 9, 6], target: [0, 0, 0], width: 384, height: 256 });
			const img = (r.content ?? []).find((/** @type {any} */ c) => c.type === 'image');
			return { url: 'data:' + img.mimeType + ';base64,' + img.data, text: JSON.stringify(json(r)) };
		};
		/** the share (%) of pixels that differ clearly between two pictures @param {string} a @param {string} b */
		const differ = (a, b) =>
			A.page.evaluate(async (urls) => {
				const [p, q] = await Promise.all(urls.map(async (src) => {
					const i = new Image();
					i.src = src;
					await i.decode();
					const c = document.createElement('canvas');
					c.width = i.width;
					c.height = i.height;
					const x = c.getContext('2d');
					x.drawImage(i, 0, 0);
					return x.getImageData(0, 0, c.width, c.height).data;
				}));
				let n = 0;
				for (let k = 0; k < p.length; k += 4) if (Math.abs(p[k] - q[k]) + Math.abs(p[k + 1] - q[k + 1]) + Math.abs(p[k + 2] - q[k + 2]) > 24) n++;
				return (n / (p.length / 4)) * 100;
			}, [a, b]);
		await shot();
		await sleep(2000);
		for (let i = 0; i < 6; i++) {
			const before = await shot();
			const made = await call(B.client, 'create_objects', { objects: [{ kind: 'light', light: 'point', name: 'lamp ' + (i + 1), position: [(i % 3) * 4 - 4, 0.9, i < 3 ? -2 : 2], intensity: 6 }] });
			const atOnce = await shot();
			await sleep(4500);
			const later = await shot();
			const [lamp, missing] = [await differ(before.url, later.url), await differ(atOnce.url, later.url)];
			h.check(!made.isError && lamp > 2, `lamp ${i + 1}: premise: it changes the picture (${lamp.toFixed(1)} % of the pixels)`);
			h.check(missing < lamp * 0.1, `lamp ${i + 1}: the picture taken at once has it (${missing.toFixed(1)} % differ from the later one)`);
			h.check(!/still being prepared/.test(atOnce.text), `lamp ${i + 1}: and the answer does not say that a light is missing`);
		}
	} finally {
		await B.client.close().catch(() => {});
	}
	await h.finish(browser);
});
