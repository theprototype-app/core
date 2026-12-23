// 57 M6 + M2 map editor — the Skeleton view on a Mixamo-named rig, two peers. The humanoid map fix
// is a replicated CONFIG (bytes unchanged); every bone / weight edit rewrites the GLB and replaces
// it on the other peer ONCE when the operation ends; undo puts the old file back everywhere. The rig
// code loads only when the view opens.
const h = require('./helpers.cjs');
const { mixamoGlb, FULL_RESOURCE_TIMING } = require('./characterFixtures.cjs');

const uuidOf = (page, name) =>
	page.evaluate(
		(name) =>
			new Promise((r) =>
				window.__tp.test.v1.objectsGroup.subscribe((g) =>
					r(g?.children.find((c) => c.name === name)?.uuid ?? null)
				)()
			),
		name
	);
const loaded = (page, re) =>
	page.evaluate(
		(src) => performance.getEntriesByType('resource').some((e) => new RegExp(src).test(e.name)),
		re
	);
const digest = (page, uuid) =>
	page.evaluate((uuid) => {
		const b = window.__tp.test.v1.animatedImports.animatedImportPayload(uuid);
		if (!b) return null;
		const u = new Uint8Array(b);
		let x = 0;
		for (let i = 0; i < u.length; i++) x = (x * 31 + u[i]) >>> 0;
		return u.length + ':' + x;
	}, uuid);
const boneNames = (page, uuid) =>
	page.evaluate(
		(u) =>
			window.__tp.test.v1.animatedImports
				.restRowsOf(u)
				.filter((r) => r.bone)
				.map((r) => r.name),
		uuid
	);
const boneWorld = (page, uuid, bone) =>
	page.evaluate(
		({ uuid, bone }) =>
			new Promise((r) =>
				window.__tp.test.v1.objectsGroup.subscribe((g) => {
					const b = g?.getObjectByProperty('uuid', uuid)?.getObjectByName(bone);
					if (!b) return r(null);
					b.updateWorldMatrix(true, false);
					r(new window.__tp.test.v1.THREE.Vector3().setFromMatrixPosition(b.matrixWorld).toArray());
				})()
			),
		{ uuid, bone }
	);
/** how many vertices of the body are NOT 100% on the hips (joint 0) */
const offHips = (page, uuid) =>
	page.evaluate(
		(uuid) =>
			new Promise((r) =>
				window.__tp.test.v1.objectsGroup.subscribe((g) => {
					let mesh = null;
					g?.getObjectByProperty('uuid', uuid)?.traverse((o) => o.isSkinnedMesh && (mesh = o));
					if (!mesh) return r(-1);
					const si = mesh.geometry.attributes.skinIndex.array;
					const sw = mesh.geometry.attributes.skinWeight.array;
					let n = 0;
					for (let i = 0; i < sw.length / 4; i++) if (!(si[i * 4] === 0 && sw[i * 4] > 0.999)) n++;
					r(n);
				})()
			),
		uuid
	);

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A', { init: FULL_RESOURCE_TIMING });
	const B = await h.setupPage(browser, 'B', { init: FULL_RESOURCE_TIMING });
	await h.connect(B, A);
	const { page } = A;

	const rig = await mixamoGlb(page);
	await page.evaluate(async (bytes) => {
		await window.__tp.test.v1.fileHandler.importFile(
			new File([new Uint8Array(bytes)], 'rig.glb'),
			'Rigged',
			undefined,
			[0, 0, 0]
		);
	}, rig);
	await h.eventually(
		() => uuidOf(page, 'Rigged'),
		(u) => !!u,
		'the rig is placed'
	);
	const u = await uuidOf(page, 'Rigged');
	await h.eventually(
		() => uuidOf(B.page, 'Rigged'),
		(x) => x === u,
		'B holds it'
	);
	h.check(!(await loaded(page, 'rigFixes|rigOps|weightsCore')), 'boot: no rig fix-up code loaded');

	// 1. open the view from the Inspector
	await page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u, true), u);
	await page.waitForSelector('#character-skeleton', { timeout: 15000 });
	await page.click('#character-skeleton');
	await page
		.waitForSelector('#skeleton-window #skeleton-map [data-vrm-bone="leftHand"] select', {
			timeout: 20000
		})
		.catch(async (e) => {
			// what is on screen instead (the window's chunk loads inside an {#await} with no catch)
			const dom = await page.evaluate(() => {
				const w = document.querySelector('#skeleton-window');
				return {
					window: !!w,
					open: w?.hasAttribute('open'),
					map: !!document.querySelector('#skeleton-map'),
					rows: document.querySelectorAll('#skeleton-map [data-vrm-bone]').length,
					text: (w?.textContent ?? '').replace(/\s+/g, ' ').slice(0, 300)
				};
			});
			console.log('skeleton window:', JSON.stringify(dom));
			console.log('page errors:', JSON.stringify(h.pageErrors(A).slice(-8)));
			console.log(
				'console:',
				JSON.stringify(
					(page.__console ?? [])
						.filter((m) => m.type === 'error' || /fail|error/i.test(m.text))
						.slice(-8)
				)
			);
			throw e;
		});
	h.check(await loaded(page, 'rigFixes'), 'the rig code loaded with the view');

	// 2. the map editor: unmap a required bone -> not a humanoid, on both peers; bytes untouched
	const bytes0 = await digest(page, u);
	await page.selectOption('#skeleton-map [data-vrm-bone="leftHand"] select', '__none');
	await h.eventually(
		() => page.evaluate((u) => window.__tp.test.v1.humanoidRig.humanoidOf(u)?.missing, u),
		(m) => Array.isArray(m) && m.includes('leftHand'),
		'map fix: leftHand unmapped -> missing on A'
	);
	await h.eventually(
		() => B.page.evaluate((u) => window.__tp.test.v1.humanoidRig?.humanoidOf(u)?.missing ?? null, u),
		(m) => Array.isArray(m) && m.includes('leftHand'),
		'map fix replicated to B'
	);
	await page.selectOption(
		'#skeleton-map [data-vrm-bone="leftHand"] select',
		'mixamorigLeftForeArm'
	);
	await h.eventually(
		() => page.evaluate((u) => window.__tp.test.v1.humanoidRig.humanoidOf(u)?.map.leftHand, u),
		(v) => v === 'mixamorigLeftForeArm',
		'map fix: a bone can be pointed anywhere'
	);
	await page.click('#skeleton-map-reset');
	await h.eventually(
		() => B.page.evaluate((u) => window.__tp.test.v1.humanoidRig.humanoidOf(u)?.map.leftHand, u),
		(v) => v === 'mixamorigLeftHand',
		'Reset fixes: back to the detected bone on B'
	);
	h.check((await digest(page, u)) === bytes0, 'map fixes never touch the bytes');

	// 3. Bones: rename the head (rewrite + resend), then undo
	await page.click('#skeleton-tab-bones');
	await page.click('#skeleton-bones [data-bone="mixamorigHead"]');
	await page.fill('#skeleton-rename', 'HeadBone');
	await page.click('#skeleton-window button:has-text("Rename")');
	await h.eventually(
		() => boneNames(page, u),
		(n) => n.includes('HeadBone'),
		'rename: A has HeadBone'
	);
	await h.eventually(
		() => boneNames(B.page, u),
		(n) => n.includes('HeadBone') && !n.includes('mixamorigHead'),
		'rename: B got the new file'
	);
	h.check((await digest(B.page, u)) === (await digest(page, u)), 'both peers hold the same bytes');
	h.check(
		(await page.evaluate((u) => window.__tp.test.v1.humanoidRig.humanoidOf(u)?.map.head, u)) ===
			'HeadBone',
		'the humanoid map follows the rename'
	);
	await page.evaluate(() => window.__tp.test.v1.history.undo());
	await h.eventually(
		() => boneNames(B.page, u),
		(n) => n.includes('mixamorigHead'),
		'undo: B is back on the old file'
	);

	// 4. move a bone in the rest pose; mirror puts the other side on it
	await page.click('#skeleton-bones [data-bone="mixamorigLeftArm"]');
	const w0 = await boneWorld(page, u, 'mixamorigLeftArm');
	await page.fill('#skeleton-rest input[aria-label="Rest x"]', '0.2');
	await page.click('#skeleton-rest button:has-text("Move")');
	await h.eventually(
		() => boneWorld(B.page, u, 'mixamorigLeftArm'),
		(w) => w && Math.abs(w[0] - w0[0]) > 0.05,
		'move: the left arm moved in the rest pose (B)'
	);
	await page.click('#skeleton-mirror-lr');
	await h.eventually(
		async () => [
			await boneWorld(B.page, u, 'mixamorigLeftArm'),
			await boneWorld(B.page, u, 'mixamorigRightArm')
		],
		([l, r]) => l && r && Math.abs(r[0] + l[0]) < 1e-3 && Math.abs(r[1] - l[1]) < 1e-3,
		'mirror left -> right: the right arm is the mirror of the moved left one (B)'
	);

	// 5. add + delete
	await page.click('#skeleton-bones [data-bone="mixamorigHead"]');
	await page.fill('#skeleton-child', 'Ponytail');
	await page.click('#skeleton-window button:has-text("Add child")');
	await h.eventually(
		() => boneNames(B.page, u),
		(n) => n.includes('Ponytail'),
		'add: B has the new bone'
	);
	await page.waitForSelector('#skeleton-bones [data-bone="mixamorigLeftToeBase"]');
	await page.click('#skeleton-bones [data-bone="mixamorigLeftToeBase"]');
	await page.click('#skeleton-window button:has-text("Delete")');
	await h.eventually(
		() => boneNames(B.page, u),
		(n) => !n.includes('mixamorigLeftToeBase'),
		'delete: the bone left the skeleton (B)'
	);

	// 6. Weights: automatic weights (worker) spread the body over the bones
	await page.click('#skeleton-tab-weights');
	const off0 = await offHips(page, u);
	h.check(off0 >= 0 && off0 < 24, `premise: the fixture body is mostly on the hips (${off0} off)`);
	await page.click('#skeleton-auto-weights');
	await h.eventually(
		() => offHips(B.page, u),
		(n) => n >= off0 + 8,
		'automatic weights: the body is spread over its bones (B)'
	);
	h.check(await loaded(page, 'weightsWorker'), 'the weights ran in a worker');

	// 7. the brush on the real canvas: paint the left thigh onto the upper body
	await page.click('#skeleton-bones [data-bone="mixamorigLeftUpLeg"]');
	await page.check('#skeleton-brush');
	const before = await digest(page, u);
	const target = await page.evaluate(
		(u) =>
			new Promise((r) =>
				window.__tp.test.v1.objectsGroup.subscribe((g) => {
					const root = g.getObjectByProperty('uuid', u);
					const v = new window.__tp.test.v1.THREE.Vector3(0.15, 1.2, 0.15);
					root.localToWorld(v);
					r(v.toArray());
				})()
			),
		u
	);
	await page.evaluate(() =>
		window.__tp.test.v1.objectActions.flyTo?.([-0.6, 1.2, 2.2], [0.4, 1.2, 0], 200)
	);
	await page.waitForTimeout(700);
	const px = await h.projectPoint(page, target);
	const onCanvas = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.tagName, px);
	h.check(
		onCanvas === 'CANVAS',
		`premise: the brush point is on the viewport, not under a panel (${onCanvas})`
	);
	await page.mouse.move(px.x, px.y);
	await page.mouse.down();
	await page.mouse.move(px.x + 6, px.y + 4, { steps: 4 });
	await page.mouse.up();
	await h.eventually(
		() => digest(page, u),
		(d) => d !== before,
		'brush: the stroke rewrote the file once it lifted'
	);
	await h.eventually(
		async () => (await digest(B.page, u)) === (await digest(page, u)),
		(v) => v === true,
		'brush: B got the painted file'
	);

	// 8. fingers (CDP touches on the same canvas): beside the model one does nothing; a second one drops the stroke and
	// both turn the view
	const camAt = () => page.evaluate(() => new Promise((r) => window.__tp.test.v1.globalCamera.subscribe((c) => r(c.position.toArray()))()));
	const far = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
	const weights = () =>
		page.evaluate((u) => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((g) => {
			let sum = 0;
			g.getObjectByProperty('uuid', u).traverse((o) => o.isSkinnedMesh && o.geometry.attributes.skinWeight.array.forEach((v, i) => (sum += v * ((i % 97) + 1))));
			r(sum);
		})()), u);
	const cdp = await A.ctx.newCDPSession(page);
	await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
	/** @type {Map<number, {x: number, y: number, id: number}>} */
	const glass = new Map();
	const touch = async (type, id, x, y) => {
		if (type === 'pointerup') {
			if (glass.size) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); // CDP lifts them all
			glass.clear();
		} else {
			glass.set(id, { x, y, id });
			await cdp.send('Input.dispatchTouchEvent', { type: type === 'pointerdown' ? 'touchStart' : 'touchMove', touchPoints: [...glass.values()] });
		}
		await page.waitForTimeout(40);
	};
	const painted = await digest(page, u);
	const side = await page.evaluate(({ x, y }) => [60, 100, 140, 180, -140, -180].map((d) => ({ x: x + d, y: y - 60 })).find((p) => document.elementFromPoint(p.x, p.y)?.tagName === 'CANVAS'), px);
	h.check(!!side, 'fingers: premise, a point beside the model on the viewport');
	const cam0 = await camAt();
	await touch('pointerdown', 11, side.x, side.y);
	for (let i = 1; i <= 6; i++) await touch('pointermove', 11, side.x, side.y - i * 10);
	await page.waitForTimeout(300);
	await touch('pointerup', 11, side.x, side.y - 60);
	h.check(far(cam0, await camAt()) < 1e-3, `fingers: one beside the model does not turn the view (${far(cam0, await camAt()).toFixed(4)} m)`);
	const before8 = await weights();
	await touch('pointerdown', 11, px.x, px.y);
	await touch('pointermove', 11, px.x + 3, px.y + 2);
	await page.waitForTimeout(200);
	const during8 = await weights();
	h.check(during8 !== before8, 'fingers: one on the model paints');
	await touch('pointerdown', 12, side.x, side.y);
	await page.waitForTimeout(200);
	h.check((await weights()) === before8, 'fingers: a second one drops the stroke, the weights are as before');
	for (let i = 1; i <= 6; i++) {
		await touch('pointermove', 11, px.x + 3 + i * 10, px.y + 2);
		await touch('pointermove', 12, side.x + i * 10, side.y);
	}
	await page.waitForTimeout(300);
	await touch('pointerup', 11, px.x + 63, px.y + 2);
	await touch('pointerup', 12, side.x + 60, side.y);
	h.check(far(cam0, await camAt()) > 0.05, `fingers: two turn the view (${far(cam0, await camAt()).toFixed(3)} m)`);
	await page.waitForTimeout(500);
	h.check((await digest(page, u)) === painted, 'fingers: and nothing was written');

	await h.finish(browser);
});
