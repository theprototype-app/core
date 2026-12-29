// A PLAY LINK THAT ONLY JOINS A SESSION SHOWS HOW FAR THE HOST'S OBJECTS ARE (play-join-progress).
// Such a link has no scene file, so the loading screen ends at once and the host's objects come after it, once the host let
// the player in. The play page shows them as the editor's slim loading line, in real numbers.
//   1. B opens /play#<A>: the line counts A's objects, only rises, reaches the player before they all stand, then goes
//   2. the full screen does not come back over a page that may be playing, and Play works
//   3. a LATE joiner C, after more objects were made: the same, with the new total; B, already in, sees no line for C's join
//   4. a play link with a scene file and no session: no line, before or after the start (its screen shows the load)
// LJL_SHOTS=<folder> keeps a picture of the line, upright on a phone and wide.
// Run: APP_URL='https://localhost:5203/' npm run e2e -- play-join-line
const path = require('path');
const h = require('./helpers.cjs');
const { check } = h;

const SHOTS = process.env.LJL_SHOTS || '';
const FIRST = 60;
const MORE = 20;

/** in the page from its first moment: every text the line shows, and whether the full screen was up with it */
const WATCH = () => {
	const w = /** @type {any} */ (window);
	w.__line = [];
	const look = () => {
		const el = document.querySelector('#scene-load-bar .scene-load-text');
		const screen = document.getElementById('tp-load');
		const now = { text: el ? el.textContent : null, screen: !!screen && !screen.hidden };
		const last = w.__line[w.__line.length - 1];
		if (!last || last.text !== now.text || last.screen !== now.screen) w.__line.push(now);
	};
	setInterval(look, 25);
};

/** make `n` objects heavy enough that their arrival is seen */
const make = (/** @type {any} */ p, /** @type {number} */ n, /** @type {string} */ tag) =>
	p.page.evaluate(
		(/** @type {{n: number, tag: string}} */ o) => {
			const s = window.__tp.test.v1;
			/** @type {any} */ let g;
			s.objectsGroup.subscribe((/** @type {any} */ v) => (g = v))();
			const T = s.THREE;
			for (let i = 0; i < o.n; i++) {
				const m = new T.Mesh(new T.TorusKnotGeometry(0.3, 0.1, 160, 24), new T.MeshStandardMaterial({ color: 0x4488cc }));
				m.name = o.tag + i;
				m.position.set((i % 10) - 5, 0.5, -Math.floor(i / 10) - 2);
				g.add(m);
			}
			s.pokeScene();
		},
		{ n, tag }
	);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	await make(A, FIRST, 'First');

	/** @param {string} name @param {string} query @param {any} context */
	const play = async (name, query, context) => {
		const ctx = await browser.newContext({ ignoreHTTPSErrors: true, ...context });
		await ctx.addInitScript((cfg) => {
			localStorage.setItem('debugStores', 'true');
			localStorage.setItem('tp.testRun', 'true');
			localStorage.setItem('hasSeenDisclaimer', 'true');
			localStorage.setItem('hasSeenWelcome', 'true');
			if (cfg) localStorage.setItem('peerServerConfig', cfg);
		}, process.env.PEER_CONFIG ?? '');
		await ctx.addInitScript(WATCH);
		const page = await ctx.newPage();
		/** @type {string[]} */
		const errors = [];
		page.on('pageerror', (e) => errors.push(e.message));
		await page.goto(h.URL + query, { waitUntil: 'domcontentloaded', timeout: 90000 });
		return { name, ctx, page, errors };
	};
	const count = (/** @type {any} */ p) =>
		p.page.evaluate(() => {
			/** @type {any} */ let g;
			window.__tp?.test?.v1?.objectsGroup?.subscribe((/** @type {any} */ v) => (g = v))();
			return g?.children?.length ?? 0;
		});
	const lines = (/** @type {any} */ p) => p.page.evaluate(() => /** @type {any} */ (window).__line);
	const approveNext = async (/** @type {string} */ who) => {
		const asks = () =>
			A.page.evaluate(() => {
				/** @type {any} */ let v;
				window.__tp.test.v1.pendingApprovals.subscribe((/** @type {any} */ x) => (v = x))();
				return (v ?? []).map((/** @type {any} */ a) => a.peerId);
			});
		await h.eventually(asks, (ids) => ids.length > 0, `premise: ${who} asks to join`, 60000);
		for (const id of await asks())
			await A.page.evaluate((i) => {
				const s = window.__tp.test.v1;
				/** @type {any} */ let p;
				s.peers.subscribe((/** @type {any} */ v) => (p = v))();
				// A NETWORK, not one machine's burst: this player's messages leave in order, 50 ms after each object
				const pace = (/** @type {any} */ conn) => {
					if (!conn || conn.peer !== i || conn.__paced) return conn;
					conn.__paced = true;
					const send = conn.send.bind(conn);
					let last = Promise.resolve();
					conn.send = (/** @type {any[]} */ ...args) => {
						last = last.then(() => {
							send(...args);
							if (args[0]?.type === 'object') return new Promise((r) => setTimeout(r, 50));
						});
					};
					return conn;
				};
				// the link is made after the yes, by either side
				const connect = p.peer.connect.bind(p.peer);
				p.peer.connect = (/** @type {any[]} */ ...args) => pace(connect(...args));
				p.peer.on('connection', pace);
				s.peerApproval.approvePeer(i);
			}, id);
	};

	/** @param {string} n @param {any} P @param {number} total */
	const joins = async (n, P, total) => {
		await h.eventually(() => P.page.evaluate(() => /** @type {any} */ (window).tpPlay?.state === 'ready' && !!window.__tp?.test?.v1), (v) => v === true, `premise: ${P.name}'s play page is ready`, 90000);
		await approveNext(P.name);
		await h.eventually(() => P.page.evaluate(() => document.querySelector('#scene-load-bar')?.textContent ?? ''), (t) => /Loading objects \d+ of \d+/.test(t), `${n}.1 the line counts the host's objects`, 60000);
		if (SHOTS) await P.page.screenshot({ path: path.join(SHOTS, `play-join-${P.name}.png`) }).catch(() => {});
		await h.eventually(() => count(P), (c) => c === total, `${n}.2 all ${total} objects arrive`, 120000);
		await h.eventually(() => P.page.evaluate(() => !document.querySelector('#scene-load-bar')), (v) => v === true, `${n}.3 the line goes by itself`, 20000);
		const all = await lines(P);
		const nums = all.map((/** @type {any} */ x) => /^Loading objects (\d+) of (\d+)$/.exec(x.text ?? '')).filter(Boolean).map((/** @type {any} */ m) => [Number(m[1]), Number(m[2])]);
		console.log(`  ${P.name}: ${nums.length} counts, ${JSON.stringify(nums[0])} .. ${JSON.stringify(nums.at(-1))}`);
		check(nums.length >= 3 && nums[0][0] < total && nums.every((/** @type {number[]} */ x) => x[1] === total), `${n}.4 real numbers of ${total}, in steps, seen before all stand (${nums.length})`);
		check(nums.every((/** @type {number[]} */ x, /** @type {number} */ i) => !i || x[0] >= nums[i - 1][0]), `${n}.5 the count never falls`);
		const up = all.findIndex((/** @type {any} */ x) => x.text !== null);
		check(up > 0 && all.slice(up).every((/** @type {any} */ x) => !x.screen), `${n}.6 the full screen does not come back once the line is there`);
	};

	const UPRIGHT = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
	const B = await play('B', 'play#' + A.id, UPRIGHT);
	await joins('1', B, FIRST);
	await B.page.evaluate(() => window.__tp.test.v1.playMode.requestPlay({ flat: true }));
	// (it waited for the 60 s limit of a batch that never finished: nothing on this page ticked the arrived objects off)
	await h.eventually(() => B.page.evaluate(() => /** @type {any} */ (window).tpPlay.state), (v) => v === 'playing', '2.1 one press of Play starts it: the scene counts as here', 5000);

	await make(A, MORE, 'More');
	await A.page.waitForTimeout(1000);
	const before = (await lines(B)).length;
	const C = await play('C', 'play#' + A.id, { viewport: { width: 1280, height: 720 } });
	const inC = await A.page.evaluate(() => { /** @type {any} */ let g; window.__tp.test.v1.objectsGroup.subscribe((/** @type {any} */ v) => (g = v))(); return g.children.length; });
	check(inC === FIRST + MORE, `premise: the host holds ${FIRST + MORE} objects now (${inC})`);
	await joins('3', C, FIRST + MORE);
	check((await lines(B)).slice(before).every((/** @type {any} */ x) => x.text === null), "3.7 a player already in sees no line for somebody else's join");
	check(B.errors.length + C.errors.length === 0, `no page error (${[...B.errors, ...C.errors].slice(0, 2).join(' | ') || 'none'})`);
	await C.ctx.close();
	await B.ctx.close();

	// 4: the scene file is what A holds, saved
	const file = Buffer.from(
		await A.page.evaluate(async () => {
			const s = window.__tp.test.v1.sessions;
			const zip = await s.exportSessionZip(s.buildSessionPayload('Join line', { thumbnail: false }), { assets: false, packs: false, flow: true });
			const bytes = new Uint8Array(await new Response(zip).arrayBuffer());
			let out = '';
			for (let i = 0; i < bytes.length; i += 32768) out += String.fromCharCode(...bytes.subarray(i, i + 32768));
			return btoa(out);
		}),
		'base64'
	);
	const D = await play('D', 'play', {});
	await D.ctx.route('**/e2e-scenes/*.tpscene', (route) => route.fulfill({ status: 200, contentType: 'application/octet-stream', body: file }));
	await D.page.goto(h.URL + 'play?scene=' + encodeURIComponent('/e2e-scenes/join.tpscene'), { waitUntil: 'domcontentloaded', timeout: 90000 });
	await h.eventually(() => count(D), (c) => c === FIRST + MORE, '4.0 (premise) the scene file is open', 90000);
	await D.page.waitForTimeout(2000);
	const alone = await lines(D);
	check(alone.some((/** @type {any} */ x) => x.screen) && alone.every((/** @type {any} */ x) => x.text === null), '4.1 a play link with its own scene shows its screen and no line');
	await D.ctx.close();

	await h.finish(browser);
});
