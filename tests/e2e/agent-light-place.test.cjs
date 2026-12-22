// A lamp made by a connected AI: its light must stand in the lamp on the person's screen too, and move with it.
// The light went out with the matrix of the last drawn frame, so one placed and given an intensity in one call stood at
// the world origin for everyone but the AI (and stayed that far behind when the lamp was moved).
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
		/** where the person's page has an object, in the world @param {string} uuid */
		const at = (uuid) =>
			A.page.evaluate((id) => {
				const s = window.__tp.test.v1;
				let g;
				s.objectsGroup.subscribe((v) => (g = v))();
				g.updateMatrixWorld(true);
				const o = g.getObjectByProperty('uuid', id);
				return o ? o.getWorldPosition(new s.THREE.Vector3()).toArray().map((n) => +n.toFixed(2)).join(',') : 'none';
			}, uuid);
		/** @param {string} name @param {string} uuid @param {string} want */
		const stands = async (name, uuid, want) => {
			let got = '';
			for (let i = 0; i < 20 && (got = await at(uuid)) !== want; i++) await sleep(250);
			h.check(got === want, name + ' (' + got + ', wanted ' + want + ')');
		};
		const make = async (objects) => json(await call(B.client, 'create_objects', { objects })).created.map((c) => c.uuid);
		const light = { kind: 'light', light: 'point', color: '#ffc26a', intensity: 5, distance: 8 };
		const [lamp] = await make([{ kind: 'group', name: 'Lantern', position: [2, 0, 2] }]);
		const [inside, alone] = await make([
			{ ...light, name: 'Lantern light', parentUuid: lamp, position: [0, 0.6, 0] },
			{ ...light, name: 'Fire light', position: [-3, 1, 1] }
		]);
		await stands('a light made inside the lantern stands in it on the other screen', inside, '2,0.6,2');
		await stands('a light made on its own stands where it was put', alone, '-3,1,1');
		await call(B.client, 'update_objects', { updates: [{ uuid: alone, position: [-3, 2, 1], intensity: 9 }] });
		await stands('moved and set in one step: the new place', alone, '-3,2,1');
		await call(B.client, 'update_objects', { updates: [{ uuid: lamp, move: [3, 0, 0] }] });
		await stands('the lantern is moved', lamp, '5,0,2');
		await stands('and its light went with it', inside, '5,0.6,2');
	} finally {
		await B.client.close().catch(() => {});
	}
	await h.finish(browser);
});
