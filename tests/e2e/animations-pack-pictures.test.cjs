// 206 A2: the Motion pack's small moving pictures. The pack's clips are 6 MB; the pictures of all come from one small file.
//   1. many pack movements in view: their pictures move on the figure, and not one whole clip was fetched;
//   2. the chosen one is shown large from its whole clip: exactly that one is fetched;
//   3. a pack without the small file (an older one): the pictures are made from the whole clips, as before.
// Counterfactual: on the base part 1 fetches a whole clip per picture.
// The pack is made here, so no packs checkout is needed. PACKS_LOCAL=<packs checkout> shows the real one instead (SHOTS=<folder> for pictures).
// Run: APP_URL='https://localhost:7480/' node tests/e2e/animations-pack-pictures.test.cjs
const fs = require('fs'), path = require('path');
const h = require('./helpers.cjs');
const { PACKS_LOCAL, SHOTS } = process.env;

const BONES = ['hips', 'spine', 'head', 'leftUpperArm', 'leftLowerArm', 'leftHand', 'rightUpperArm', 'rightLowerArm', 'rightHand', 'leftUpperLeg', 'leftLowerLeg', 'leftFoot', 'rightUpperLeg', 'rightLowerLeg', 'rightFoot'];
const UP = [-1, 0, 1, 1, 3, 4, 1, 6, 7, 0, 9, 10, 0, 12, 13];
const AT = [[0, 1, 0], [0, 0.2, 0], [0, 0.4, 0], [0.2, 0.3, 0], [0.3, 0, 0], [0.3, 0, 0], [-0.2, 0.3, 0], [-0.3, 0, 0], [-0.3, 0, 0], [0.1, 0, 0], [0, -0.45, 0], [0, -0.45, 0], [-0.1, 0, 0], [0, -0.45, 0], [0, -0.45, 0]];
const NAMES = Array.from({ length: 24 }, (_, i) => 'Wave_' + String.fromCharCode(65 + i));
/** arms up and down, each clip a little further */
function madePack() {
	const keys = 16, clips = {};
	NAMES.forEach((name, n) => {
		const turn = new Int8Array(2 * keys * 4);
		[1, -1].forEach((side, b) => { const was = [0, 0, 0, 0]; for (let k = 0; k < keys; k++) { const a = side * (0.6 + n * 0.03) * Math.sin((2 * Math.PI * k) / (keys - 1)); [0, 0, Math.sin(a / 2), Math.cos(a / 2)].forEach((v, d) => { const q = Math.round(v * 127); turn[(b * 4 + d) * keys + k] = q - was[d]; was[d] = q; }); } });
		clips[name] = { rig: 0, seconds: 1, keys, turns: [3, 6], turn: Buffer.from(turn.buffer).toString('base64') };
	});
	return {
		'clips.json': JSON.stringify(NAMES.map((name) => ({ name, file: 'x/' + name + '.tpanim', duration: 1, loop: true, bytes: 1000 }))),
		'previews.json': JSON.stringify({ format: 1, fps: 15, rigs: [{ nodes: BONES.map((n, i) => [n, UP[i], AT[i], [0, 0, 0, 1], [1, 1, 1]]), humanoid: Object.fromEntries(BONES.map((n, i) => [n, i])) }], clips })
	};
}

/** @param {any} page @param {{small: boolean}} o @returns {Promise<string[]>} what is asked of the pack, in order */
async function servePack(page, o) {
	const asked = [], made = madePack();
	await page.route(/\/motion-kit\//, (route) => {
		const rel = new URL(route.request().url()).pathname.split('/motion-kit/')[1], cors = { 'access-control-allow-origin': '*' };
		asked.push(rel);
		if (rel === 'previews.json' && !o.small) return route.fulfill({ status: 404, body: '', headers: cors });
		const file = PACKS_LOCAL && path.join(PACKS_LOCAL, 'motion-kit', rel), body = file ? (fs.existsSync(file) ? fs.readFileSync(file) : null) : made[rel];
		return body ? route.fulfill({ status: 200, body, headers: cors }) : route.fulfill({ status: 404, body: '', headers: cors });
	});
	return asked;
}
const whole = (asked) => asked.filter((r) => r.endsWith('.tpanim'));

/** the pack's pictures in sight: how many are drawn, and how many changed a moment later */
const pictures = (page) =>
	page.evaluate(async () => {
		const read = () => (read.inSight = 0, read.blank = [], [...document.querySelectorAll('[data-move^="motion:"] canvas')].map((c) => {
			const r = c.getBoundingClientRect();
			const box = c.closest('[data-move]');
			// in sight = its middle can be seen: not behind the large picture, the head or the foot of the window
			const seen = box.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
			if (seen) read.inSight++;
			if (!c.width || r.top > innerHeight || r.bottom < 0 || r.left > innerWidth || r.right < 0) return void (seen && read.blank.push(box.dataset.move)) ?? null;
			const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
			let ink = 0, sum = 0;
			for (let i = 3; i < d.length; i += 4) if (d[i] > 40) ink++, (sum = (sum * 31 + i + d[i - 3]) % 1000000007);
			if (seen && !ink) read.blank.push(box.dataset.move);
			return ink ? sum : null;
		}));
		const a = read(), changed = new Set();
		for (let n = 0; n < 10; n++) { await new Promise((r) => setTimeout(r, 200)); read().forEach((s, i) => s !== null && a[i] !== null && s !== a[i] && changed.add(i)); }
		return { inSight: read.inSight, blank: read.blank, drawn: a.filter((s) => s !== null).length, moving: changed.size };
	});

h.run(async () => {
	const browser = await h.launch();
	const pages = [];
	for (const small of [true, false]) {
		const P = await h.setupPage(browser, small ? 'A' : 'OLD');
		pages.push(P);
		const asked = await servePack(P.page, { small });
		const knight = await P.page.evaluate(async () => {
			const bytes = await (await fetch('/avatars/knight.glb')).arrayBuffer(), s = window.__tp.test.v1;
			await s.fileHandler.importFile(new File([bytes], 'knight.glb'), 'Knight', undefined, [0, 0, 0]);
			localStorage.setItem('animations:layout', '{"place":"page","group":"source"}');
			return new Promise((r) => s.objectsGroup.subscribe((g) => r(g.children.find((c) => c.name === 'Knight')?.uuid ?? ''))());
		});
		h.check(!!knight, 'premise: a knight');
		await P.page.evaluate((u) => window.__tp.test.v1.characterUi.openAnimations({ targets: [u] }), knight);
		const first = PACKS_LOCAL ? 'motion:Walk_Loop' : 'motion:Wave_A';
		await P.page.waitForSelector(`[data-move="${first}"]`, { state: 'attached', timeout: 30000 });
		if (!PACKS_LOCAL) await P.page.fill('#animations-find', 'wave');
		await P.page.locator(`[data-move="${first}"]`).scrollIntoViewIfNeeded();
		if (small) {
			console.log('\n=== 1. many small pictures, no whole clip ===');
			await h.eventually(() => pictures(P.page), (p) => p.drawn >= 6 && !p.blank.length && p.moving >= 6, '1. every picture of the pack in sight is drawn, and they move', 30000);
			// the chosen one is another movement, or the first of the list: at most that one is whole
			const chosen = await P.page.$$eval('[data-move][aria-pressed="true"], [data-move][aria-selected="true"]', (l) => l.map((e) => e.dataset.move));
			h.check(whole(asked).every((r) => chosen.some((id) => r.endsWith('/' + id.split(':')[1] + '.tpanim'))), '1. no whole clip was fetched, but for the one shown large (chosen: ' + chosen.join() + '; asked: ' + asked.join(', ') + ')');
			h.check(asked.filter((r) => r === 'previews.json').length === 1, '1. the small file was fetched once');
			if (SHOTS) await P.page.screenshot({ path: SHOTS + '/pack-page.png' });
			console.log('\n=== 2. the large picture is the whole clip ===');
			const next = PACKS_LOCAL ? 'Jog_Fwd_Loop' : 'Wave_C', had = whole(asked).length;
			await P.page.click(`[data-move="motion:${next}"]`);
			await h.eventually(async () => whole(asked).slice(had), (l) => l.length === 1 && l[0].includes(next), '2. the pressed one is fetched whole, and only that one', 15000);
			await h.eventually(() => pictures(P.page), (p) => p.drawn >= 6 && !p.blank.length, '2. and no picture in sight is empty after the press', 20000);
			if (SHOTS) await P.page.waitForTimeout(100).then(() => P.page.screenshot({ path: SHOTS + '/pack-chosen.png' }));
		} else {
			console.log('\n=== 3. a pack without the small file ===');
			await h.eventually(async () => whole(asked).length, (n) => n >= 6, '3. the pictures ask for the whole clips, as before', 30000);
		}
	}
	await h.finish(browser);
});
