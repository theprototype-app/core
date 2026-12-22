// screenshot {postEffects: true} must show the scene, with the effects. The composer's copy pass changed the number type
// of the target the shot is read from, so the read failed and the picture was black while the answer said "applied"; and
// the depth buffer the ambient occlusion reads kept the canvas size, so the shot had none.
// Reads pixels on the bridge's own page; a page that draws no post effects says so, and the rows are then void.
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
		for (let i = 0; i < 90; i++) {
			const st = json(await call(B.client, 'status'));
			if (st.joined && !st.loading) break;
			await sleep(1000);
		}
		await call(B.client, 'create_objects', {
			objects: [
				{ kind: 'primitive', primitive: 'Box', params: [6, 0.2, 6], name: 'Floor', position: [0, 0, 0], color: '#c8b48a' },
				{ kind: 'primitive', primitive: 'Box', params: [1, 1, 1], name: 'Crate', position: [0, 0.6, 0], color: '#d9803a' }
			]
		});
		/** the picture's mean brightness (0 to 255) and its share of black pixels @param {any} args */
		const shot = async (args) => {
			const r = await call(B.client, 'screenshot', { view: 'iso', ...args });
			const img = (r.content ?? []).find((/** @type {any} */ c) => c.type === 'image');
			const look = await A.page.evaluate(async (src) => {
				const i = new Image();
				i.src = src;
				await i.decode();
				const c = document.createElement('canvas');
				c.width = i.width;
				c.height = i.height;
				const x = c.getContext('2d');
				x.drawImage(i, 0, 0);
				const d = x.getImageData(0, 0, c.width, c.height).data;
				let sum = 0;
				let black = 0;
				for (let k = 0; k < d.length; k += 4) {
					const v = (d[k] + d[k + 1] + d[k + 2]) / 3;
					sum += v;
					if (v < 2) black++;
				}
				return { mean: sum / (d.length / 4), black: black / (d.length / 4) };
			}, 'data:' + img.mimeType + ';base64,' + img.data);
			return { ...look, post: json(r) };
		};
		const say = (s) => 'mean ' + s.mean.toFixed(1) + ', black ' + (s.black * 100).toFixed(1) + ' %';
		// a small shot, one of another shape, and one larger than the bridge's canvas may be
		for (const size of [{ width: 320, height: 200 }, { width: 512, height: 512 }, { width: 1280, height: 720 }]) {
			const tag = size.width + ' x ' + size.height + ': ';
			const plain = await shot(size);
			const post = await shot({ ...size, postEffects: true });
			h.check(plain.mean > 10, tag + 'the plain shot shows the scene (' + say(plain) + ')');
			if (post.post.postEffects !== 'applied') {
				h.check(!!post.post.reason, tag + 'VOID, this page draws no post effects: ' + post.post.reason);
				continue;
			}
			h.check(post.black < plain.black + 0.05 && Math.abs(post.mean - plain.mean) < plain.mean * 0.35, tag + 'the shot with post effects shows it too (' + say(post) + ', ' + post.post.detail + ')');
			if (/\bao\b/.test(post.post.detail ?? '')) h.check(post.mean < plain.mean - 0.1, tag + 'and the ambient occlusion darkens it (' + post.mean.toFixed(2) + ' < ' + plain.mean.toFixed(2) + ')');
		}
	} finally {
		await B.client.close().catch(() => {});
	}
	await h.finish(browser);
});
