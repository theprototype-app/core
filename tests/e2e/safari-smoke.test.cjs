// SAFARI SMOKE (mac-safari) — the app in REAL Safari on macOS, through safaridriver (tests/e2e/lib/safari.cjs).
// Playwright's `webkit` is a WebKit build, not Safari; no desk ran Safari before this suite. What it holds:
//
//   A. the app boots in Safari (through the helper's HTTP/1.1 front: Safari cannot load the dev app's ~2,000
//      modules from vite's HTTP/2 server, see safari.cjs; a build is unaffected)
//   P. TWO PREMISES, each a check of its own: P1 the Safari page is visible and draws frames; P2 WebDriver's native
//      input (a click) reaches the page. A locked or sleeping Mac console gives neither (measured: visibility
//      'hidden', 0 frames in 2 s, every native click "element not interactable"), and then the suite is RED on the
//      premise with that reason: it never passes by not looking.
//   B. the starter scene draws: the renderer canvas is not blank (a WebDriver screenshot of the canvas element)   [P1]
//   C. add a box, and undo it with Cmd+Z
//   D. save and reload keeps it: the autosave snapshot (IndexedDB) brings the box back after a reload
//   E. a two-tab session connects: a second tab dials the first, the first approves, both hold an open link, and a
//      sphere made in one tab arrives in the other
//   F. Play starts (the Play button) and stops (Escape)
//   G. console errors: every error and warning each tab logged, LISTED (WebDriver has no console stream: the app's
//      diagnostics ring holds window errors and rejections from the first frame, the helper's tap the rest); a render
//      crash (helpers' FATAL rule) fails the run in finish, as in every Chromium suite
//
// C-F are USER ACTIONS. With P2 they are native (a click, a key); without it each runs through the app's own entry
// point for that action (history.undo, autosave.restoreSnapshot, peerApproval, playMode.requestPlay/exitPlay), the
// row's label says which path ran, and the native half prints SKIP. So a locked Mac still proves Safari's engine,
// storage and WebRTC, and an unlocked one proves Safari's input on top.
//
// Darwin only (Safari exists nowhere else): on another host it prints one SKIP line and exits 0; the desk's hostOnly
// list keeps it out of Linux batteries. Screenshots: SAFARI_SHOTS (default test-results/safari-smoke).
// Run: APP_URL=https://localhost:<port>/ node tests/e2e/safari-smoke.test.cjs (one Safari at a time: a lock).
const h = require('./helpers.cjs');
const safari = require('./lib/safari.cjs');
const fs = require('fs');
const path = require('path');

const { check } = h;
const SUITE = 'safari-smoke';
const SHOTS =
	process.env.SAFARI_SHOTS || path.resolve(__dirname, '../../test-results/safari-smoke');
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const PATIENT = 30000;

/** the page errors finish() judges by its FATAL rule (it reads page.__errors through the shim) @type {string[]} */
const pageErrors = [];

/** the renderer's canvas as a selector (null before the renderer exists) */
const canvasSel = (/** @type {any} */ s) =>
	s.pick(() => {
		/** @type {any} */ let c = null;
		/** @type {any} */ (window).__tp.test.v1.globalRenderer.subscribe(
			(/** @type {any} */ r) => (c = r?.domElement ?? null)
		)();
		return c;
	});

/**
 * How much picture a PNG holds: luminance spread and distinct colours over a 64x64 downsample.
 * @param {Buffer} png @returns {Promise<{std: number, colours: number, mean: number}>}
 */
async function pictureOf(png) {
	const sharp = require('sharp');
	const { data, info } = await sharp(png)
		.removeAlpha()
		.resize(64, 64, { fit: 'fill' })
		.raw()
		.toBuffer({ resolveWithObject: true });
	const lum = [];
	const colours = new Set();
	for (let i = 0; i < data.length; i += info.channels) {
		lum.push(0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]);
		colours.add(((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3));
	}
	const mean = lum.reduce((a, b) => a + b, 0) / lum.length;
	const std = Math.sqrt(lum.reduce((a, b) => a + (b - mean) ** 2, 0) / lum.length);
	return { std: Math.round(std * 10) / 10, colours: colours.size, mean: Math.round(mean) };
}

/** the newest top-level object's uuid after a create command @param {any} s @param {string} cmd */
const create = (s, cmd) =>
	s.eval((/** @type {string} */ c) => {
		const v1 = /** @type {any} */ (window).__tp.test.v1;
		v1.commandsHandler.sceneCommand(c);
		/** @type {any} */ let g;
		v1.objectsGroup.subscribe((/** @type {any} */ x) => (g = x))();
		return g.children[g.children.length - 1].uuid;
	}, cmd);

/** wait until the scene does (want=true) or does not hold this uuid or name @param {any} s @param {string} key @param {boolean} want */
const sceneHas = (s, key, want, timeout = PATIENT, label = '') =>
	s
		.waitFor(
			(/** @type {string} */ k, /** @type {boolean} */ w) => {
				/** @type {any} */ let g;
				/** @type {any} */ (window).__tp.test.v1.objectsGroup.subscribe(
					(/** @type {any} */ x) => (g = x)
				)();
				const has = !!(g?.getObjectByProperty('uuid', k) || g?.getObjectByName(k));
				return has === w;
			},
			[key, want],
			{ timeout, label }
		)
		.then((/** @type {any} */ v) => !!v);

/** the facade's store value, in the page */
const storeIs = (
	/** @type {any} */ s,
	/** @type {string} */ name,
	/** @type {any} */ want,
	timeout = 10000
) =>
	s
		.waitFor(
			(/** @type {string} */ n, /** @type {any} */ w) => {
				/** @type {any} */ let v;
				/** @type {any} */ (window).__tp.test.v1[n].subscribe((/** @type {any} */ x) => (v = x))();
				return w === '!true' ? v !== true : v === w;
			},
			[name, want],
			{ timeout }
		)
		.then((/** @type {any} */ v) => !!v);

/** this tab's peer id once its signaling link is open, else null @param {any} s */
const openId = (s) =>
	s.waitFor(
		() => {
			/** @type {any} */ let p;
			/** @type {any} */ (window).__tp.test.v1.peers.subscribe((/** @type {any} */ v) => (p = v))();
			return p?.peer?.open && p.peer.id ? p.peer.id : false;
		},
		[],
		{ timeout: PATIENT, label: 'the signaling link' }
	);

/** an open data link to this peer id in the current tab @param {any} s @param {string} id */
const linkedTo = (s, id, timeout = 60000) =>
	s
		.waitFor(
			(/** @type {string} */ peerId) => {
				/** @type {any} */ let p;
				/** @type {any} */ (window).__tp.test.v1.peers.subscribe(
					(/** @type {any} */ v) => (p = v)
				)();
				return !!p?.connections?.[peerId]?.open;
			},
			[id],
			{ timeout, label: `an open link to ${id}` }
		)
		.then((/** @type {any} */ v) => !!v);

/** is the restore question up in this tab @param {any} s */
const restoreAsked = (s, timeout = 15000) =>
	s
		.waitFor(
			() => {
				const m = /** @type {any} */ (window).__tp?.test?.v1?.autosave;
				if (!m?.restoreAvailable) return false;
				/** @type {any} */ let v;
				m.restoreAvailable.subscribe((/** @type {any} */ x) => (v = x))();
				return !!v;
			},
			[],
			{ timeout }
		)
		.then((/** @type {any} */ v) => !!v);

/** the restore question has been answered and its modal is gone @param {any} s */
const restoreClosed = (s) =>
	s
		.waitFor(
			() => {
				const m = /** @type {any} */ (window).__tp.test.v1.autosave;
				/** @type {any} */ let v;
				m.restoreAvailable.subscribe((/** @type {any} */ x) => (v = x))();
				return !v && !document.querySelector('#restore-session-modal[open]');
			},
			[],
			{ timeout: 60000, label: 'the restore question to close' }
		)
		.then((/** @type {any} */ v) => !!v);

/** the first button whose label matches, as a selector @param {any} s @param {string} source a RegExp source */
const buttonLabelled = (s, source) =>
	s.pick((/** @type {string} */ src) => {
		const re = new RegExp(src);
		return (
			[...document.querySelectorAll('button')].find((b) =>
				re.test((b.getAttribute('aria-label') || b.textContent || '').trim())
			) ?? null
		);
	}, source);

const avail = safari.available();
if (!avail.ok) {
	// battery-host-skip.json keeps it off every other host (hostOnly darwin); run here anyway, it proved nothing
	h.fixtureMissing(`Safari for ${SUITE}: ${avail.why} (a darwin-only suite)`);
}

h.run(async () => {
	fs.mkdirSync(SHOTS, { recursive: true });
	const front = await safari.http1Front(h.URL);
	const s = await safari.launch({ width: 1440, height: 900 });
	const shim = {
		contexts: () => [{ pages: () => [{ __errors: pageErrors }] }],
		close: async () => {
			await s.quit();
			await front.close();
		}
	};
	const url = front.url;
	console.log(`[safari] Safari ${s.capabilities?.browserVersion}, app ${h.URL} through ${url}`);

	// ---- A. boot
	await safari.seedApp(s, url);
	const booted = await safari.bootApp(s, url, 'A');
	check(booted, 'A1. the app boots in Safari (the test facade is up within 90 s)');
	if (!booted) {
		await s.screenshot(path.join(SHOTS, 'boot-failed.png')).catch(() => {});
		console.log(
			'[safari] page text: ' +
				JSON.stringify(await s.eval(() => document.body?.innerText?.slice(0, 200)).catch(() => '?'))
		);
		return h.finish(shim);
	}
	const tabA = await s.current();
	const info = await s.eval(() => ({
		ua: navigator.userAgent,
		gpu: 'gpu' in navigator,
		gl2: !!document.createElement('canvas').getContext('webgl2'),
		dpr: devicePixelRatio
	}));
	console.log(
		`[safari] ${info.ua} | WebGPU object ${info.gpu} | WebGL2 ${info.gl2} | dpr ${info.dpr}`
	);

	// ---- P. the premises
	const d0 = await safari.drawing(s);
	const visible = d0.vis === 'visible' && d0.frames > 0;
	check(
		visible,
		`P1. premise: the Safari page is visible and drawing (visibility ${d0.vis}, ${d0.frames} frames in 1 s; a locked or sleeping Mac console draws nothing)`
	);
	const io = await safari.inputArrives(s);
	const native = io.ok;
	check(native, `P2. premise: WebDriver's native input reaches the page (${io.why})`);

	/**
	 * A user action: native when P2 holds, else the app's own entry point for it. Returns the path that ran.
	 * @param {string} row @param {() => Promise<any>} byHand @param {() => Promise<any>} byStore
	 */
	const act = async (row, byHand, byStore) => {
		if (native) {
			try {
				await byHand();
				return 'native';
			} catch (e) {
				console.log(
					`[safari] ${row}: the native action threw (${String(/** @type {any} */ (e).message).slice(0, 140)}); the store path runs instead`
				);
			}
		} else console.log(`SKIP ${row} (native input): premise P2`); // skip-ok: names the store path the row takes; the P2 premise check above is the red
		await byStore();
		return 'store path';
	};

	// ---- B. the starter scene draws
	const canvas = await canvasSel(s);
	check(!!canvas, 'B1. the renderer has a canvas in the page');
	if (canvas && visible) {
		await s.evalAsync(() => new Promise((r) => setTimeout(r, 1500)));
		const pic = await pictureOf(await s.screenshot(path.join(SHOTS, 'starter.png'), canvas));
		check(
			pic.std > 4 && pic.colours > 12,
			`B2. the starter scene draws: the canvas is not blank (luminance spread ${pic.std}, ${pic.colours} colours, mean ${pic.mean})`
		);
	} else console.log('SKIP B2. the starter scene draws: no frame is drawn (premise P1)'); // skip-ok: B2 needs frames; the P1 premise check above is already red

	// ---- C. add a box, undo it
	const box = await create(s, '/create box');
	check(await sceneHas(s, box, true, 5000), 'C1. /create box adds a box');
	if (canvas && visible) await s.screenshot(path.join(SHOTS, 'box.png'), canvas).catch(() => {});
	const undoPath = await act(
		'C2. undo',
		async () => {
			await s.eval(() => /** @type {any} */ (document.activeElement)?.blur?.());
			await s.keys('z', [MOD]);
		},
		() => s.eval(() => /** @type {any} */ (window).__tp.test.v1.history.undo())
	);
	check(
		await sceneHas(s, box, false, 8000),
		`C2. undo removes the box (${undoPath === 'native' ? `a native ${MOD}+Z` : 'history.undo, the store path'})`
	);

	// ---- D. save and reload keeps it
	const kept = await create(s, '/create box');
	await s.eval(
		(/** @type {string} */ k) =>
			/** @type {any} */ (window).__tp.test.v1.objectActions.renameObject(k, 'SafariKeeps'),
		kept
	);
	await s.evalAsync(async () => {
		const a = /** @type {any} */ (window).__tp.test.v1.autosave;
		a.saveNow();
		for (let i = 0; i < 300 && a.isSaving(); i++) await new Promise((r) => setTimeout(r, 100));
	});
	await safari.bootApp(s, url, 'A (reload)');
	const asked = await restoreAsked(s);
	let restorePath = 'not asked (auto-restore)';
	if (asked) {
		restorePath = await act(
			'D1. the Restore button',
			() => s.click('#restore-session-restore'),
			() => s.evalAsync(() => /** @type {any} */ (window).__tp.test.v1.autosave.restoreSnapshot())
		);
		await restoreClosed(s);
	}
	await s.consoleTap();
	check(
		await sceneHas(s, 'SafariKeeps', true, PATIENT, 'SafariKeeps after the reload'),
		`D1. save and reload keeps the box (autosave in IndexedDB; restore: ${restorePath})`
	);

	// ---- E. a two-tab session connects
	const idA = await openId(s);
	check(!!idA, 'E1. tab A has an open signaling link');
	const tabB = await s.newTab();
	await s.switchTo(tabB);
	const bootedB = await safari.bootApp(s, url, 'B');
	check(bootedB, 'E2. a second tab boots');
	// tab B shares this origin's IndexedDB, so it is offered A's autosave; B is the fresh joiner and declines
	if (bootedB && (await restoreAsked(s))) {
		await act(
			'E2. the Dismiss button',
			() => s.click('#restore-session-dismiss'),
			() => s.eval(() => /** @type {any} */ (window).__tp.test.v1.autosave.dismissRestore())
		);
		await restoreClosed(s);
	}
	const idB = bootedB ? await openId(s) : null;
	let linked = false;
	if (idA && idB) {
		const dialPath = await act(
			'E3. dialling',
			async () => {
				let field = await s.pick(() =>
					document.querySelector('input[placeholder="Enter peer ID to connect"]')
				);
				if (
					!(await s.eval(
						() =>
							/** @type {any} */ (
								document.querySelector('input[placeholder="Enter peer ID to connect"]')
							)?.offsetParent != null
					))
				) {
					await s.click('#connect-join');
					field = await s.pick(() =>
						document.querySelector('input[placeholder="Enter peer ID to connect"]')
					);
				}
				if (!field) throw new Error('no peer id field');
				await s.type(field, idA);
				const connect = await buttonLabelled(s, '^Connect$');
				if (!connect) throw new Error('no Connect button');
				await s.click(connect);
			},
			() =>
				s.evalAsync(
					(/** @type {string} */ id) =>
						/** @type {any} */ (window).__tp.test.v1.peerApproval.requestConnect(id),
					idA
				)
		);
		await s.switchTo(tabA);
		const card = await s.waitFor(
			() =>
				[...document.querySelectorAll('button')].some((b) =>
					/^(Approve|Editor access)$/.test(
						(b.getAttribute('aria-label') || b.textContent || '').trim()
					)
				),
			[],
			{ timeout: 60000, label: "tab A's approve card" }
		);
		check(!!card, `E3. tab A gets tab B's join request (dialled by ${dialPath})`);
		if (card) {
			const approvePath = await act(
				'E4. approving',
				async () => {
					const sel = await buttonLabelled(s, '^(Approve|Editor access)$');
					if (!sel) throw new Error('no approve button');
					await s.click(sel);
				},
				() =>
					s.eval(
						(/** @type {string} */ id) =>
							/** @type {any} */ (window).__tp.test.v1.peerApproval.approvePeer(id),
						idB
					)
			);
			const aSide = await linkedTo(s, idB);
			await s.switchTo(tabB);
			const bSide = await linkedTo(s, idA, PATIENT);
			linked = aSide && bSide;
			check(
				linked,
				`E4. the two tabs hold an open link both ways (A->B ${aSide}, B->A ${bSide}; approved by ${approvePath})`
			);
		}
	}
	if (linked) {
		await s.switchTo(tabA);
		const sphere = await create(s, '/create sphere');
		await s.switchTo(tabB);
		check(
			await sceneHas(s, sphere, true, PATIENT, 'the sphere in tab B'),
			'E5. a sphere made in tab A arrives in tab B'
		);
		await s.screenshot(path.join(SHOTS, 'two-tab-B.png')).catch(() => {});
	}

	// ---- F. Play starts and stops (tab A)
	await s.switchTo(tabA);
	const playPath = await act(
		'F1. the Play button',
		() => s.click('#play-button'),
		() => s.eval(() => /** @type {any} */ (window).__tp.test.v1.playMode.requestPlay())
	);
	const playing = await storeIs(s, 'isLocked', true);
	check(
		playing,
		`F1. Play starts (${playPath === 'native' ? 'the Play button, a native click' : 'playMode.requestPlay, the store path'})`
	);
	if (playing) {
		const inPlay = await safari.drawing(s);
		console.log(
			`[safari] in Play: visibility ${inPlay.vis}, ${inPlay.frames} frames in 1 s, pointer lock ${await s.eval(() => !!document.pointerLockElement)}`
		);
		await s.screenshot(path.join(SHOTS, 'play.png')).catch(() => {});
		const stopPath = await act(
			'F2. Escape',
			() => s.keys('Escape'),
			() => s.eval(() => /** @type {any} */ (window).__tp.test.v1.playMode.exitPlay())
		);
		check(
			await storeIs(s, 'isLocked', '!true'),
			`F2. Play stops (${stopPath === 'native' ? 'Escape, a native key' : 'playMode.exitPlay, the store path'})`
		);
	}

	// ---- G. console errors, listed
	const lines = [];
	for (const [tab, handle] of /** @type {[string, string][]} */ ([
		['A', tabA],
		...(bootedB ? [['B', tabB]] : [])
	])) {
		await s.switchTo(handle);
		const c = await safari.appConsole(s, tab);
		lines.push(...c.lines);
		pageErrors.push(...c.errors);
	}
	console.log(
		`[safari] console: ${lines.length} errors and warnings (${pageErrors.length} uncaught)`
	);
	for (const l of lines.slice(0, 60))
		console.log('  CONSOLE ' + l.replace(/\s+/g, ' ').slice(0, 260));
	if (lines.length > 60) console.log(`  CONSOLE ... ${lines.length - 60} more`);
	await h.finish(shim);
});
