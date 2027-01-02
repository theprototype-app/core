// mac-play-sim-successor — A SHARED GAME SURVIVES THE PEER THAT RUNS ITS PHYSICS LEAVING.
// Only one peer steps the world (the initiator). Before this lane, when it left (closed its tab, lost its network,
// reloaded), nobody stepped the dynamic bodies any more: they froze where they were for every peer still playing
// (#719 kept the guests' walls, but the game was dead).
//
// The arena (gem-arena's walls, a gem, and two PERPETUAL bouncers: restitution 1 on a restitution-1 ground) — one
// ball bounces through a sensor whose On Enter (objects) counts up a Counter, so "the flow state continues" is a
// number that only grows while somebody steps the world. Every page runs a 200 ms recorder (ball heights, who
// steps, who it believes steps, the counter, its open links); the verdicts are read from those records.
// The host (A) is the initiator, in Play; B (and C) play too. Cases (SS_CASES, default all):
//   close    A closes its tab (page.close with its unload handlers: the goodbye a real tab close sends)
//   crash    A's context is closed (no goodbye at all: a crash, a powered-off phone)
//   offline  A loses its network for SS_OFF_MS (30 s): signaling and every peer link cut, then back
//   reload   A reloads (and comes back on its id: the host-reload relink)
//   three    close, with three peers (B and C remain)
//   starter  the topple-tower template (SCENES_DIR) + a bouncer, the run started with P; A closes
//   playlink a play link (/play, what /p/<id> frames) opened by two people; A closes
//   takeover A present: B asks to take the world over (the successor path and Play) -> refused
//   askinplay (mac-play-sim-successor-2) A hosts IN PLAY and B, holding work of its own, joins: A's share-or-stash
//            question must reach A in Play and be answerable there (until it is, A withholds the room from B)
//   gatedjoin (mac-play-sim-successor-3) A hosts in Play; B joins holding work, so B's OWN question (classic merge,
//            either answer order; or round 33's connect decision) holds A: released, B must know A steps, and on
//            Play adopt A's run (one world, no 29-F race). SS_GJ picks variants: merge, hostfirst, decision
// Per case, per remaining peer: when it noticed A was gone, when the bodies stopped and started again, who steps
// at the end, the counter before / after; for the return cases what A does once it is back.
//
//   APP_URL=https://localhost:7750/ SS_CASES=close,offline node tests/e2e/lib/playSimSuccessor.cjs
// mac-play-sim-successor-3: the BATTERY runs it split by case, one entry each (tests/e2e/play-sim-successor-<x>.test.cjs,
// a thin file that names its cases): the whole suite was past the Deck's 900 s cap. Run directly, SS_CASES picks.
const fs = require('fs');
const path = require('path');
const h = require('../helpers.cjs');

const ALL = ['close', 'crash', 'offline', 'reload', 'three', 'starter', 'playlink', 'takeover', 'askinplay', 'gatedjoin', 'away', 'awaysilent', 'frozen', 'frozensilent', 'awaypaused', 'frozenpaused', 'awaykit', 'frozenkit', 'frozensilentpaused', 'awayleave', 'awaysilentpaused', 'leavepaused', 'olderfrozen'];
// phone-host-handoff: THE HOST'S PAGE GOES AWAY WITHOUT LEAVING (a phone switching apps), three peers each:
//   away         A's tab is hidden (visibility emulated: the state, the event, and its frames held, as a hidden tab's
//                are; its timers run on) -> A hands the world over in its handler; A comes back and joins the run
//   awaysilent   the same with A's handoff switched off (a page that never got to run its handler): its frames stop,
//                so it stops beating; B and C notice the silence and one takes over; A yields to the higher epoch
//   frozen       A's page is FROZEN (its JS stopped by CDP's debugger pause, after the freeze event): the event hands the world over
//   frozensilent frozen with the handoff off: silence -> a successor; A thawed -> holds, yields, nothing rewinds
// host-away-followups:
//   awaypaused   A's run is PAUSED when its tab is hidden: the paused run moves to B or C, still paused; resumed there, it runs
//   frozenpaused the same with A frozen (the freeze event, then the debugger's pause)
//   awaykit      no run on: the kit authority's page (the smallest id) is hidden: the others stand it aside at once, and
//                it agrees; back, the room agrees on one authority again
//   frozenkit    the same with that page frozen (the freeze event says so before the JS stops)
// host-away-cards:
//   frozensilentpaused  A's run is PAUSED and A freezes with its handoff off (frozen before its handler ran): its timer
//                beats stop, B and C judge it silent like a running stepper, and the run moves to one of them PAUSED
//   awayleave    A leaves (its handoff off, so the successor rule decides) while the lower id of B and C is HIDDEN:
//                the visible one takes the run over and the game runs; the hidden one, back, watches it
// paused-handoff-edges:
//   awaysilentpaused  A's run is PAUSED and A is HIDDEN (not frozen) with its handoff off: its timers still beat, so
//                B and C judge it by its `linkaway` (hidden past SILENT_MS) and the run moves to one of them PAUSED
//   leavepaused  A's run is PAUSED and A leaves (its handoff off, so the leave path's succession decides): the run
//                moves to B PAUSED (before, B ran it); resumed there, it runs
//   olderfrozen  (paused-handoff-edges, the frozen case) A holds a PAUSED run. An OLDER build that never judged a frozen
//                stepper starts the run RUNNING from its own leave path, with no epoch: that start is sent here as the
//                message such a build sends (a page of this tree cannot be an older build). From a HIGHER id nothing
//                changes (A keeps the run, paused). From a LOWER id the room runs again, and A and the third page say
//                "the game is running again" once, not "is simulating too" / "is simulating physics".
const AWAY_CASES = ['away', 'awaysilent', 'frozen', 'frozensilent', 'awaypaused', 'frozenpaused', 'frozensilentpaused', 'awaysilentpaused'];
const KIT_CASES = ['awaykit', 'frozenkit'];
/** how long the room may take to agree on a new kit authority after its page went away (one linkaway on the wire) */
const KIT_AWAY_MS = 2000;
/** how long the others may take to have the bodies moving again: a handoff made in the handler / after the silence
 * rule (SILENT_MS 5 s + up to two 1.5 s rounds + the succession's settle + the recorder on a loaded page) */
const AWAY_HANDOFF_MS = 4000;
const AWAY_SILENT_MS = 16000;
/** emulates a hidden tab on the page: visibilityState / hidden, the visibilitychange event, and frames that do not
 * run while hidden (queued, released on show); timers keep running, as in a real hidden tab */
function awayShim() {
	const D = (window.__away = { hidden: false, queue: /** @type {any[]} */ ([]) });
	const raf = window.requestAnimationFrame.bind(window);
	window.requestAnimationFrame = (cb) => (D.hidden ? (D.queue.push(cb), 0) : raf(cb));
	Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (D.hidden ? 'hidden' : 'visible') });
	Object.defineProperty(document, 'hidden', { configurable: true, get: () => D.hidden });
	D.hide = () => {
		D.hidden = true;
		document.dispatchEvent(new Event('visibilitychange'));
	};
	D.show = () => {
		D.hidden = false;
		for (const cb of D.queue.splice(0)) raf(cb);
		document.dispatchEvent(new Event('visibilitychange'));
	};
}
const kitAuth = (P) => P.page.evaluate(() => window.__tp.test.v1.kit.kitAuthorityId()).catch((e) => 'error: ' + String(e?.message ?? e).split('\n')[0]);
const pausedState = (P) =>
	sub(P.page, `return { sim: get(s.physics.simulating) === true, paused: get(s.physics.simPaused) === true, remote: get(s.physics.remoteSimulating) ?? null, remotePaused: get(s.physics.remoteSimPaused) === true }`).catch((e) => ({ error: String(e?.message ?? e).split('\n')[0] }));
const awayDbg = (P) => P.page.evaluate(() => window.__tp.test.v1.physics.successionDebug?.()?.away ?? null).catch(() => null);
const CASES = (process.env.SS_CASES || ALL.join(',')).split(/[,+]/).filter(Boolean); // '+' too (a harness that splits on ',')
// mac-play-sim-successor-3: 30 s, was 20. This is the case's OWN outage, and the moment it judges "while A is away"
// (A comes back then), not a product window: B notices through the product's own link silence (LINK_SILENT_MS 7 s)
// and reconnect window (~15 s backoff), measured 17-18 s at load ~45 and 20.1 s at load ~60. An outage shorter than
// that is a blip B heals, a different case. The take-over has its own flat bound (RESUME_MS after B notices).
const OFF_MS = Number(process.env.SS_OFF_MS || 30000);
/** how long a remaining peer may take, from noticing the owner left, to see the bodies move again. A FLAT bound, kept
 * SEPARATE from the notice bound below and never folded into it (claude:9, mac-play-sim-successor-4): the Deck measured
 * 2.2 s, so 3 s; was 2 s */
const RESUME_MS = 3000;

// mac-play-sim-successor-4: HOW LONG A REMAINING PEER MAY TAKE TO NOTICE THE OWNER LEFT, computed from the product's own
// constants at test time (no copy of a number here), and printed. A flat 45 s could hide a regression of 20 s. When the
// goodbye is lost the noticing path is: the link-silence watch (peerDrop: read every LINK_POLL_MS, closes once nothing
// came for LINK_SILENT_MS, so at most one poll late), then the reconnect window (peerHandler.scheduleReconnect, the
// backoffDelay schedule it passes; the lower id's redial ends it early on no-such-peer, the higher id waits it out),
// then finalizeDisconnect, which is what the successor rule acts on. Not in the sum, on purpose: the ICE path (slower
// than silence, it only matters when silence is not read), the verdict's grace for a dial still negotiating (a dial to
// a gone id is answered no-such-peer and finalizes first; the higher id dials nothing), and the signaling hold (only
// when the REMAINING peer's own server link is down, which no case does). + 10 s for the recorder's own sampling on a
// loaded page. A notice past this bound is a red row: it is the regression the bound exists to catch.
const MARGIN_MS = 10000;
async function productNoticeBound() {
	const { pathToFileURL } = require('url');
	const src = path.resolve(__dirname, '../../../src/lib');
	const drop = await import(pathToFileURL(path.join(src, 'peerDrop.js')).href);
	const { backoffDelay } = await import(pathToFileURL(path.join(src, 'netBackoff.js')).href);
	const ph = fs.readFileSync(path.join(src, 'peerHandler.svelte.js'), 'utf8');
	const at = ph.indexOf('\tscheduleReconnect(peerId, attempt) {');
	const body = at < 0 ? '' : ph.slice(at, ph.indexOf('\n\t}\n', at));
	const used = [...body.matchAll(/backoffDelay\(attempt(?: \+ 1)?, \{([^}]*)\}\)/g)].map((m) => m[1].trim());
	if (!used.length || new Set(used).size !== 1)
		throw new Error(`the reconnect window's backoff options are not where this suite reads them (peerHandler.scheduleReconnect): ${JSON.stringify(used)}`);
	const opts = Object.fromEntries([...used[0].matchAll(/(\w+):\s*(\d+)/g)].map((m) => [m[1], Number(m[2])]));
	let windowMs = 0;
	for (let a = 1, d; (d = backoffDelay(a, opts)) != null; a++) windowMs += d;
	for (const [k, v] of Object.entries({ LINK_POLL_MS: drop.LINK_POLL_MS, LINK_SILENT_MS: drop.LINK_SILENT_MS, windowMs }))
		if (!(Number.isFinite(v) && v > 0)) throw new Error(`notice bound: ${k} unreadable (${v})`);
	const ms = drop.LINK_POLL_MS + drop.LINK_SILENT_MS + windowMs + MARGIN_MS;
	const text = `LINK_POLL_MS ${drop.LINK_POLL_MS} + LINK_SILENT_MS ${drop.LINK_SILENT_MS} + reconnect window ${windowMs} (backoffDelay {${used[0]}}, peerHandler.scheduleReconnect) + margin ${MARGIN_MS} = ${ms} ms`;
	return { ms, text };
}
/** @type {{ms: number, text: string}} */
let NOTICE = { ms: NaN, text: 'not read yet' };
/** the measured times, one row per remaining peer per judged case, printed as a table at the end */
const TIMES = [];

/** wait until every peer in `others` noticed the owner `gone` left (and `settle` ms more for the run), at most the
 * product's notice bound + settle */
async function waitNoticed(others, t0, gone, settle = 6000) {
	const W = others[0];
	for (const t1 = Date.now(); Date.now() - t1 < NOTICE.ms + settle; ) {
		await W.page.waitForTimeout(2000);
		const ss = await Promise.all(others.map(async (P) => story(await rows(P), t0, gone)));
		const last = Math.max(...ss.map((x) => x.notice ?? Infinity));
		if (Number.isFinite(last) && (await now(W)) - last >= settle) break;
	}
}
const STARTER = [
	process.env.STARTER_TPSCENE,
	process.env.SCENES_DIR && path.join(process.env.SCENES_DIR, 'templates/topple-tower/scene.tpscene'),
	path.resolve(__dirname, '../../../../scenes/templates/topple-tower/scene.tpscene')
].find((p) => p && fs.existsSync(p));

/** runs before any app code on the page that will go offline: its network can be cut and given back. What a real
 * network loss looks like FROM THAT PAGE (net-drop's HARD shape, one-sided): its signaling socket dies, its ICE reports
 * `disconnected` (so its own link layer sees the drop and runs its reconnect window), nothing reaches it, and a second
 * later its peer connections close (so the far side sees the drop too); while it is off nothing new can connect. */
function offShim() {
	const D = (window.__off = { off: false, pcs: /** @type {any[]} */ ([]) });
	const RealWS = window.WebSocket;
	// @ts-ignore
	window.WebSocket = function (url, protocols) {
		return new RealWS(D.off ? 'wss://127.0.0.1:9/' : url, protocols);
	};
	window.WebSocket.prototype = RealWS.prototype;
	Object.setPrototypeOf(window.WebSocket, RealWS);
	const Real = window.RTCPeerConnection;
	// @ts-ignore
	window.RTCPeerConnection = function (...args) {
		const pc = new Real(...args);
		D.pcs.push(pc);
		if (D.off) setTimeout(() => pc.close(), 0);
		return pc;
	};
	window.RTCPeerConnection.prototype = Real.prototype;
	Object.setPrototypeOf(window.RTCPeerConnection, Real);
	// nothing reaches a page that is offline
	const proto = RTCDataChannel.prototype;
	const wrap = (/** @type {Function} */ fn) =>
		function (/** @type {any} */ event) {
			if (D.off) return;
			// @ts-ignore
			return fn.call(this, event);
		};
	const desc = /** @type {PropertyDescriptor} */ (Object.getOwnPropertyDescriptor(proto, 'onmessage'));
	Object.defineProperty(proto, 'onmessage', {
		configurable: true,
		get() {
			return this.__onmsg ?? null;
		},
		set(fn) {
			this.__onmsg = fn;
			desc.set?.call(this, typeof fn === 'function' ? wrap(fn) : fn);
		}
	});
	const add = proto.addEventListener;
	proto.addEventListener = function (/** @type {string} */ type, /** @type {any} */ fn, /** @type {any} */ opts) {
		return add.call(this, type, type === 'message' && typeof fn === 'function' ? wrap(fn) : fn, opts);
	};
	// @ts-ignore
	D.cut = () => {
		D.off = true;
		try {
			/** @type {any} */ let p;
			window.__tp.test.v1.peers.subscribe((v) => (p = v))();
			const ws = p?.peer?._socket?._socket;
			ws?.close();
			ws?.onclose?.(new CloseEvent('close', { code: 1006, reason: 'offline' }));
		} catch {}
		const pcs = D.pcs.filter((pc) => pc.signalingState !== 'closed');
		for (const pc of pcs) {
			Object.defineProperty(pc, 'iceConnectionState', { configurable: true, get: () => 'disconnected' });
			pc.dispatchEvent(new Event('iceconnectionstatechange'));
			// @ts-ignore
			pc.oniceconnectionstatechange?.(new Event('iceconnectionstatechange'));
		}
		setTimeout(() => {
			for (const pc of pcs) {
				try {
					pc.close();
				} catch {}
			}
		}, 1000);
	};
	// @ts-ignore
	D.back = () => {
		D.off = false;
		window.dispatchEvent(new Event('online'));
	};
}

/** the arena, built on the page that hosts it */
const buildArena = (page, opts = {}) =>
	page.evaluate((opts) => {
		const s = window.__tp?.test.v1;
		const cmd = s.commandsHandler.sceneCommand;
		/** @type {any} */ let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const make = (c, name, at, physics) => {
			cmd(c);
			const o = g.children[g.children.length - 1];
			o.name = name;
			o.position.set(at[0], at[1], at[2]);
			if (physics) o.userData.physics = physics;
			else delete o.userData.physics;
			o.updateMatrixWorld(true);
			return o.uuid;
		};
		const wall = { mode: 'static' };
		const bouncy = { mode: 'dynamic', mass: 1, restitution: 1, friction: 0 };
		const ids = {
			walls: opts.walls === false ? [] : [
				make('/create Box 12 1.5 0.3', 'Wall N', [0, 0.75, -6], wall),
				make('/create Box 12 1.5 0.3', 'Wall S', [0, 0.75, 6], wall),
				make('/create Box 0.3 1.5 12', 'Wall W', [-6, 0.75, 0], wall),
				make('/create Box 0.3 1.5 12', 'Wall E', [6, 0.75, 0], wall)
			],
			gem: opts.walls === false ? null : make('/create Box 0.4 0.4 0.4', 'Gem', [-3, 0.3, 0]),
			ball: make('/create Sphere 0.3', 'Bouncer', [0, 3, -2], bouncy),
			ball2: make('/create Sphere 0.3', 'Bouncer 2', [3, 4, 2], bouncy),
			sensor: make('/create Box 1.2 0.6 1.2', 'Counter gate', [0, 1, -2], { mode: 'static', sensor: true })
		};
		const prev = s.scenePhysics ? undefined : undefined;
		s.scenePhysics.setScenePhysics({
			ground: { enabled: true, height: 0, restitution: 1 },
			play: { grounded: true, simOnPlay: true, spawn: { position: [0, 0.1, 3], yaw: 0 } }
		});
		void prev;
		const N = (id, type, data, x = 0, y = 0) => ({ id, type, position: { x, y }, data: { label: id, ...data } });
		s.flowGraphs.update((m) => ({
			...m,
			...(ids.gem
				? { [ids.gem]: { nodes: [N('collect', 'kit-pickups-collect', { label: 'Collect pickup', score: 1, respawn: 0 })], edges: [] } }
				: {}),
			scene: {
				nodes: [
					...((m.scene?.nodes ?? []).filter((n) => !['ss-oe', 'ss-sel', 'ss-count'].includes(n.id))),
					N('ss-oe', 'onenter', { label: 'On Enter', pulse: 0.1, who: 'objects' }, 0, 400),
					N('ss-sel', 'objectselector', { label: 'Object', selected: ids.sensor }, -300, 400),
					N('ss-count', 'counter', { label: 'Counter', op: 'up', step: 1 }, 300, 400)
				],
				edges: [
					...(m.scene?.edges ?? []).filter((e) => !String(e.id).startsWith('ss-')),
					{ id: 'ss-e1', source: 'ss-oe', target: 'ss-sel' },
					{ id: 'ss-e2', source: 'ss-oe', target: 'ss-count' }
				]
			}
		}));
		s.objectsGroup.update((v) => v);
		return ids;
	}, opts);

/** a 200 ms recorder on the page (idempotent; survives nothing but the page) */
const record = (P, ids) =>
	trail(P).catch(() => {}).then(() => P.page.evaluate((ids) => {
		const w = /** @type {any} */ (window);
		if (w.__ssRec) return;
		const s = w.__tp.test.v1;
		const rows = (w.__ssRec = []);
		const sub = (st) => {
			let v;
			st.subscribe((x) => (v = x))();
			return v;
		};
		w.__ssTimer = setInterval(() => {
			const g = sub(s.objectsGroup);
			const y = (u) => g?.getObjectByProperty('uuid', u)?.position?.y ?? NaN;
			const p = sub(s.peers);
			const t = sub(s.flowTriggers);
			let score = null;
			try {
				score = s.kit?.kitDebug?.()?.doc?.slices?.score?.total ?? null;
			} catch {}
			rows.push({
				t: Date.now(),
				y1: y(ids.ball),
				y2: y(ids.ball2),
				sim: sub(s.physics.simulating) === true,
				remote: sub(s.physics.remoteSimulating) ?? null,
				count: t?.['ss-count']?.count ?? 0,
				open: [...(p?.openedPeers ?? [])],
				me: p?.peer?.id ?? null,
				play: sub(s.isLocked) === true,
				handoffs: s.physics.physicsPace?.()?.handoffs ?? 0,
				score
			});
			if (rows.length > 2000) rows.splice(0, 500);
		}, 200);
	}, ids));
const rows = (P) => P.page.evaluate(() => /** @type {any} */ (window).__ssRec ?? []).catch(() => []);

// mac-play-sim-successor-3 — THE TRAIL: per page, what its link layer and its successor rule did, in order, so a peer
// that never notices the stepper left can say where it stopped. Wraps the live PeerConnection's own methods (nothing in
// the app changes): the goodbye (gracefulLeft.add), the conn close, each reconnect-window timer armed (attempt n, the
// next arm means the previous fired), finalize; and samples every 200 ms: ICE + data-channel state per link, our
// signalling, who we believe steps, the successor verdict (physics.successionDebug().last). Printed for a peer on a miss.
const trail = (P) =>
	P.page.evaluate(() => {
		const w = /** @type {any} */ (window);
		if (w.__ssTrail) return;
		const s = w.__tp.test.v1;
		const out = (w.__ssTrail = []);
		const ev = (e, d) => {
			out.push({ t: Date.now(), e, ...(d || {}) });
			if (out.length > 600) out.splice(0, 100);
		};
		/** @type {any} */ let p;
		s.peers.subscribe((v) => (p = v))();
		if (!p) return;
		const wrap = (name, fn) => {
			const orig = p[name];
			if (typeof orig !== 'function') return ev('no-method', { name });
			p[name] = function (...a) {
				try {
					fn(...a);
				} catch {}
				return orig.apply(this, a);
			};
		};
		wrap('onConnClose', (id, conn) => ev('conn-close', { peer: id, current: p.connections?.[id] === conn, goodbye: !!p.gracefulLeft?.has?.(id) }));
		wrap('scheduleReconnect', (id, n) => ev('reconnect-arm', { peer: id, attempt: n, hold: p.signalingHoldMs?.(id) ?? null }));
		wrap('finalizeDisconnect', (id, relay) => ev('finalize', { peer: id, relay }));
		wrap('restoreConnection', (id) => ev('redial', { peer: id }));
		const gl = p.gracefulLeft;
		if (gl && typeof gl.add === 'function') {
			const add = gl.add.bind(gl);
			gl.add = (id) => (ev('goodbye', { peer: id }), add(id));
		}
		let last = {};
		setInterval(() => {
			const cur = {};
			for (const [id, c] of Object.entries(p.connections ?? {}))
				cur['link ' + id] = `${c?.open ? 'open' : 'shut'} ice=${c?.peerConnection?.iceConnectionState ?? '-'} dc=${c?.dataChannel?.readyState ?? '-'}`;
			cur.signalling = p.peer?.open ? 'up' : 'down';
			cur.away = [...(p.awayPeers?.keys?.() ?? [])].join(',') || '-'; // peers whose last linkaway said hidden
			let r;
			s.physics.remoteSimulating.subscribe((v) => (r = v))();
			cur.believes = r ?? 'nobody';
			let sim;
			s.physics.simulating.subscribe((v) => (sim = v))();
			cur.steps = String(sim === true);
			const dbg = s.physics.successionDebug?.();
			cur.succession = dbg?.last ? `${dbg.last.verdict}/${dbg.last.why ?? '-'} pick ${dbg.last.pick ?? '-'}${dbg.last.took != null ? ' took ' + dbg.last.took : ''}` : '-';
			cur.pending = dbg?.pending ? `from ${dbg.pending.from} tries ${dbg.pending.tries}` : '-';
			for (const k of new Set([...Object.keys(last), ...Object.keys(cur)])) if (last[k] !== cur[k]) ev('state', { k, v: cur[k] ?? 'gone' });
			last = cur;
		}, 200);
	});
const trailText = async (P, t0) => {
	const tr = await P.page.evaluate(() => /** @type {any} */ (window).__ssTrail ?? null).catch(() => null);
	if (!tr) return `  ${P.name}: no trail`;
	const s = (t) => ((t - t0) / 1000).toFixed(1).padStart(6) + ' s';
	return tr
		.filter((r) => r.t >= t0 - 3000)
		.map((r) => {
			const { t, e, ...d } = r;
			return `  ${P.name} ${s(t)} ${e === 'state' ? d.k + ' = ' + d.v : e + ' ' + JSON.stringify(d)}`;
		})
		.join('\n');
};
// SS_THROTTLE=<n>: the non-host pages (with SS_THROTTLE_HOST=1 the host too) run under CDP CPU throttling (Emulation.setCPUThrottlingRate), the slow page a
// phone or a starved headless runner is, so the trail shows what a slow peer's link layer does
const THROTTLE = Number(process.env.SS_THROTTLE || 0);
const throttle = async (P) => {
	if (!(THROTTLE > 1)) return;
	const cdp = await P.ctx.newCDPSession(P.page);
	await cdp.send('Emulation.setCPUThrottlingRate', { rate: THROTTLE });
	console.log(`  ${P.name}: CPU throttled ${THROTTLE}x`);
};
const now = (P) => P.page.evaluate(() => Date.now());

/** is anything bouncing in the two seconds before `t`. Two, not one: the recorder is a 200 ms timer, and on a loaded
 * machine (measured: load 48-55 on 30 cores beside a load-test lane) the page's timers stretch to ~1 s, so a one-second
 * window held under three samples and read "unknown" while the counter it watched kept counting */
function movingAt(rs, t) {
	const win = rs.filter((r) => r.t <= t && r.t > t - 2000);
	if (win.length < 2) return null;
	const span = (k) => {
		const v = win.map((r) => r[k]).filter(Number.isFinite);
		return v.length ? Math.max(...v) - Math.min(...v) : 0;
	};
	return span('y1') > 0.05 || span('y2') > 0.05;
}

/** one remaining peer's story after the cut at `t0` (the gone owner's id `gone`) */
function story(rs, t0, gone) {
	const after = rs.filter((r) => r.t >= t0);
	const s = (t) => (t == null ? '-' : ((t - t0) / 1000).toFixed(1) + ' s');
	// noticed = the game moved on without the gone owner: we follow ANOTHER live peer's run (a peer whose own window on
	// the owner still runs adopts the successor's start before it finalizes the owner), or we dropped the owner's link
	const notice = after.find((r) => r.remote !== gone && (r.remote ? r.open.includes(r.remote) : !r.open.includes(gone)))?.t ?? null;
	let frozen = null;
	let resumed = null;
	const stepsFrom = after.find((r) => r.sim)?.t ?? null;
	for (const r of after) {
		const m = movingAt(rs, r.t);
		if (m === false && frozen == null) frozen = r.t;
		if (m === true && frozen != null && resumed == null) resumed = r.t;
	}
	const last = after[after.length - 1] ?? rs[rs.length - 1];
	const before = rs.filter((r) => r.t < t0).pop();
	return {
		notice,
		stepsFrom,
		frozen,
		resumed,
		movingAtEnd: last ? movingAt(rs, last.t) : null,
		stepsAtEnd: !!last?.sim,
		believes: last?.remote ?? null,
		countBefore: before?.count ?? null,
		countEnd: last?.count ?? null,
		handoffs: last?.handoffs ?? 0,
		text: `noticed ${s(notice)}, bodies stopped ${s(frozen)}, moving again ${s(resumed)}, at the end: ${last?.sim ? 'STEPS' : 'watches ' + (last?.remote ? last.remote.slice(0, 6) : 'nobody')}, moving ${last ? movingAt(rs, last.t) : '?'}, counter ${before?.count ?? '?'} -> ${last?.count ?? '?'}, F25 handoffs ${last?.handoffs ?? 0}`
	};
}

const sub = (page, expr) =>
	page.evaluate((expr) => {
		const s = window.__tp.test.v1;
		return new Function('s', 'get', expr)(s, (st) => {
			let v;
			st.subscribe((x) => (v = x))();
			return v;
		});
	}, expr);
const state = (P) =>
	sub(
		P.page,
		`const p = get(s.peers); return { me: p?.peer?.id ?? null, sim: get(s.physics.simulating) === true, remote: get(s.physics.remoteSimulating) ?? null, open: [...(p?.openedPeers ?? [])], play: get(s.isLocked) === true }`
	).catch((e) => ({ error: String(e?.message ?? e).split('\n')[0] }));

const play = async (P) => {
	await P.page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
	await P.page.waitForTimeout(1500);
};

/** host-away-followups (b): A's run was paused when A went away (t0). The paused run moves to B or C, still paused (one
 * owner, nothing moves, everybody sees it paused); the owner resumes it and the game runs; A back steps nothing. */
async function pausedAwayJudge(label, A, others, t0, cdp, matrix, bound = AWAY_HANDOFF_MS + 2000, opts = {}) {
	const st = async () => Promise.all(others.map(pausedState));
	const took = await h.eventually(st, (rs) => rs.some((r) => r.sim), `${label}: B or C takes the paused run within ${bound / 1000} s`, bound);
	void took;
	const tTook = await now(others[0]);
	await others[0].page.waitForTimeout(3000);
	const s1 = await st();
	const i = s1.findIndex((r) => r.sim);
	const owner = i >= 0 ? others[i] : null;
	const rest = others.filter((P) => P !== owner);
	console.log(`  [${label}] after the handoff (+${((tTook - t0) / 1000).toFixed(1)} s): ${others.map((P, k) => P.name + ' ' + JSON.stringify(s1[k])).join('; ')}`);
	matrix[`${label} handoff`] = `owner ${owner?.name ?? '-'} at ${((tTook - t0) / 1000).toFixed(1)} s; ${others.map((P, k) => `${P.name} sim ${s1[k].sim} paused ${s1[k].paused} remotePaused ${s1[k].remotePaused}`).join('; ')}`;
	h.check(tTook - t0 <= bound, `${label}: the paused run moved within ${bound / 1000} s of A going away (${((tTook - t0) / 1000).toFixed(1)} s)`);
	// host-away-cards: with A's handoff off the move is the silence rule's, judged on a paused stepper
	if (label.includes('silent')) h.check((await Promise.all(others.map(awayDbg))).some((d) => d?.silent >= 1 && d?.last?.paused === true), `${label}: B or C judged the PAUSED stepper A silent (its timer beats stopped) and handed the run over paused`);
	h.check(s1.filter((r) => r.sim).length === 1, `${label}: exactly one of B and C holds the run (${s1.filter((r) => r.sim).length})`);
	h.check(owner != null && s1[i].paused === true, `${label}: the run is still PAUSED on its new owner ${owner?.name ?? '-'}`);
	for (const P of rest) {
		const r = s1[others.indexOf(P)];
		h.check(r.remote === owner?.id && r.remotePaused === true, `${label}: ${P.name} believes ${owner?.name ?? '-'} holds the run, paused (${JSON.stringify(r)})`);
	}
	for (const P of others) {
		const rs = await rows(P);
		const t = rs[rs.length - 1]?.t ?? 0;
		h.check(movingAt(rs, t) === false, `${label}: nothing moves on ${P.name} while the run is paused (moving ${movingAt(rs, t)})`);
	}
	if (owner) {
		await owner.page.evaluate(() => window.__tp.test.v1.physics.pauseSimulation(false));
		await owner.page.waitForTimeout(3000);
		for (const P of others) {
			const rs = await rows(P);
			const t = rs[rs.length - 1]?.t ?? 0;
			h.check(movingAt(rs, t) === true, `${label}: resumed by ${owner.name}, the game runs on ${P.name} (moving ${movingAt(rs, t)})`);
		}
		const s2 = await st();
		h.check(s2[i].sim && !s2[i].paused && rest.every((P) => s2[others.indexOf(P)].remotePaused === false), `${label}: resumed: the owner steps unpaused and the others see it running (${JSON.stringify(s2)})`);
	}
	if (opts.gone) return; // paused-handoff-edges: A left for good (leavepaused)
	// A COMES BACK: it steps nothing and believes the owner
	if (cdp) {
		await cdp.send('Debugger.resume').catch(() => {});
		await cdp.send('Debugger.disable').catch(() => {});
		await A.page.evaluate(() => document.dispatchEvent(new Event('resume'))).catch(() => {});
	} else await A.page.evaluate(() => /** @type {any} */ (window).__away.show());
	await A.page.waitForTimeout(8000);
	const a = await pausedState(A);
	console.log(`  [${label}] A back 8 s: ${JSON.stringify(a)}`);
	matrix[`${label} A after it is back`] = `steps ${a.sim}, believes ${a.remote ? (a.remote === owner?.id ? owner.name : a.remote.slice(0, 6)) : 'nobody'}`;
	h.check(a.sim === false, `${label}: A back from away does not step a second world`);
	if (!cdp) h.check(a.remote === owner?.id, `${label}: A back believes ${owner?.name ?? '-'} holds the run (${a.remote})`);
	else if (a.remote !== owner?.id) console.log(`  INFO [${label}] A woke believing ${a.remote} (its links may have run out while frozen)`);
}

/** paused-handoff-edges (1): A's run is PAUSED and A leaves with its away handoff off, so the run moves by the leave
 * path (physicsPeerDisconnected -> the succession). Before, that path armed the succession without the paused flag
 * and the successor started the run RUNNING. Now it moves paused, and the new owner's resume runs it. */
async function leavePausedCase(label, A, others, matrix) {
	await A.page.evaluate(() => window.__tp.test.v1.physics.setSimHandoffEnabled(false));
	await A.page.evaluate(() => window.__tp.test.v1.physics.pauseSimulation(true));
	for (const P of others) await h.eventually(() => pausedState(P), (r) => r.remotePaused === true, `${label} premise: ${P.name} sees A's run paused`, 10000);
	await A.page.waitForTimeout(2000);
	const t0 = await now(others[0]);
	await A.page.close({ runBeforeUnload: true });
	await pausedAwayJudge(label, A, others, t0, null, matrix, 15000, { gone: true });
	const dbg = await Promise.all(others.map((P) => P.page.evaluate(() => { const d = window.__tp.test.v1.physics.successionDebug?.(); return d ? { last: d.last, silent: d.away?.silent } : null; }).catch(() => null)));
	console.log(`  [${label}] succession: ${JSON.stringify(dbg)}`);
	h.check(dbg.some((d) => d?.last?.from === A.id && d?.last?.paused === true) && dbg.every((d) => !(d?.silent >= 1)), `${label}: the run moved by the leave path with the paused flag, not by silence (${JSON.stringify(dbg.map((d) => ({ paused: d?.last?.paused, silent: d?.silent })))})`);
}

/** paused-handoff-edges, the frozen case: an older build's epoch-less RUNNING start against the paused run A holds.
 * The sender is a real page; the HIGHER id is a made-up one (nothing is adopted from it), the LOWER id is the sender's
 * own when it is below A's, else a made-up one (said in the row). */
async function olderFrozenCase(label, A, others) {
	await A.page.evaluate(() => window.__tp.test.v1.physics.setSimHandoffEnabled(false));
	await A.page.evaluate(() => window.__tp.test.v1.physics.pauseSimulation(true));
	for (const P of others) await h.eventually(() => pausedState(P), (r) => r.remotePaused === true, `${label} premise: ${P.name} sees A's run paused`, 10000);
	const resumed = (P) => P.page.evaluate(() => window.__tp.test.v1.physics.successionDebug?.()?.resumedByOlder ?? null).catch(() => null);
	const SAID = 'so the game is running again';
	// the pages are in Play: the toast stack is hidden there and the line shows on the Play notice surface, so read the
	// words from both (present in the page, visible or not), not `toastShown` (visible only: always false in Play)
	const says = (P, text) => P.page.evaluate((t) => [...document.querySelectorAll('#play-notice, .tp-toast')].some((el) => (el.textContent || '').includes(t)), text).catch(() => false);

	// Protocol 2: the link names the sender, so a message cannot claim a made-up id any more. Each half runs from a page
	// whose OWN id is on that side of A's (ids are random: one half always runs, both when the two pages straddle A)
	const olderStart = (P) => sub(P.page, `get(s.peers).send({ type: 'simulate', running: true }); return true`);
	const high = others.find((P) => P.id > A.id);
	const low = others.find((P) => P.id < A.id);

	// 1. the higher id: A keeps its paused run, the third page goes on watching A, nobody says anything
	if (high) {
		const W = others.find((P) => P !== high);
		await olderStart(high);
		await A.page.waitForTimeout(1500);
		const [a1, w1] = [await pausedState(A), await pausedState(W)];
		h.check(a1.sim === true && a1.paused === true, `${label} higher id (${high.name}): A keeps the run, still paused (${JSON.stringify(a1)})`);
		h.check(w1.remote === A.id && w1.remotePaused === true, `${label} higher id: ${W.name} still watches A's paused run (${JSON.stringify(w1)})`);
		h.check((await resumed(A)) === 0 && (await resumed(W)) === 0 && !(await says(A, SAID)) && !(await says(W, SAID)), `${label} higher id: nothing ran again, no notice`);
	} else console.log(`     ${label}: no page has a higher id than A, the higher-id half is not run`);

	// 2. the lower id: the room runs again under it, and the two newer pages say so
	if (low) {
		const W = others.find((P) => P !== low);
		await olderStart(low);
		await h.eventually(() => pausedState(A), (r) => r.sim === false && r.remote === low.id && r.remotePaused === false, `${label} lower id (${low.name}): A gives the run up and watches it running`, 10000);
		await h.eventually(() => pausedState(W), (r) => r.remote === low.id && r.remotePaused === false, `${label} lower id: ${W.name} watches it running`, 10000);
		for (const P of [A, W]) {
			await h.eventually(() => says(P, SAID), (v) => v === true, `${label} lower id: ${P.name} says the game is running again`, 5000);
			h.check((await resumed(P)) === 1, `${label} lower id: ${P.name} counted it once (resumedByOlder ${await resumed(P)})`);
		}
		h.check(!(await says(A, 'is simulating too')), `${label} lower id: A does not call it a race ("is simulating too")`);
		h.check(!(await says(W, 'is simulating physics')), `${label} lower id: ${W.name} shows no "is simulating physics" beside the notice`);
	} else console.log(`     ${label}: no page has a lower id than A, the lower-id half is not run`);
}

/** host-away-cards (2): the stepper LEAVES (its away handoff off, so the successor rule picks) while the lower id of the
 * two players is HIDDEN. Before, pickSuccessor read no `away`: the hidden page was the pick, started a run its stopped
 * frames never stepped, and the game stood still for the visible player. Now the visible one takes it over. */
async function awayLeaveCase(label, A, others, matrix) {
	await A.page.evaluate(() => window.__tp.test.v1.physics.setSimHandoffEnabled(false));
	await A.page.waitForTimeout(3000);
	const [low, high] = [...others].sort((x, y) => (x.id < y.id ? -1 : 1));
	await low.page.evaluate(() => /** @type {any} */ (window).__away.hide());
	// every page has heard the hidden page's `linkaway` (one message on an open link)
	for (const P of [A, high])
		await h.eventually(() => P.page.evaluate((id) => { /** @type {any} */ let p; window.__tp.test.v1.peers.subscribe((v) => (p = v))(); return !!p?.awayPeers?.has(id); }, low.id), (x) => x === true, `${label} premise: ${P.name} hears ${low.name} is away`, 8000);
	const t0 = await now(high);
	await A.page.close({ runBeforeUnload: true });
	await h.eventually(() => state(high), (r) => r.sim === true, `${label}: ${high.name} (visible, the higher id) takes the run over, not the hidden ${low.name}`, 15000).catch(() => {});
	await high.page.waitForTimeout(4000);
	const [hs, ls] = [await state(high), await state(low)];
	const hDbg = await high.page.evaluate(() => window.__tp.test.v1.physics.successionDebug?.()?.last ?? null).catch(() => null);
	const rs = await rows(high);
	const last = rs[rs.length - 1];
	const st = story(rs, t0, A.id);
	console.log(`  [${label}] ${high.name} (visible): ${JSON.stringify(hs)}; ${low.name} (hidden): ${JSON.stringify(ls)}; ${high.name}'s succession ${JSON.stringify(hDbg)}; ${st.text}`);
	matrix[`${label}`] = `hidden ${low.name} (lower id), visible ${high.name}: ${high.name} steps ${hs.sim}, ${low.name} steps ${ls.sim}; ${st.text}`;
	h.check(hs.sim === true && ls.sim === false, `${label}: the visible ${high.name} runs the game and the hidden ${low.name} does not (${high.name} ${hs.sim}, ${low.name} ${ls.sim})`);
	h.check(hDbg?.pick === high.id, `${label}: the successor rule passed the away page over (pick ${hDbg?.pick === high.id ? high.name : hDbg?.pick === low.id ? low.name : hDbg?.pick})`);
	h.check(movingAt(rs, last?.t ?? 0) === true && last?.count > (st.countBefore ?? Infinity), `${label}: the game runs on ${high.name} after A left (moving ${movingAt(rs, last?.t ?? 0)}, counter ${st.countBefore} -> ${last?.count})`);
	// the hidden page comes back: it watches the run and the game runs there too
	await low.page.evaluate(() => /** @type {any} */ (window).__away.show());
	await low.page.waitForTimeout(5000);
	const lb = await state(low);
	const lrs = await rows(low);
	console.log(`  [${label}] ${low.name} back: ${JSON.stringify(lb)}`);
	h.check(!lb.sim && lb.remote === high.id, `${label}: ${low.name} back watches ${high.name}'s run (steps ${lb.sim}, believes ${lb.remote === high.id ? high.name : lb.remote})`);
	h.check(movingAt(lrs, lrs[lrs.length - 1]?.t ?? 0) === true, `${label}: the game runs on ${low.name} once it is back`);
}

/** host-away-followups (a): NO RUN ON. The kit authority's page goes away (hidden, or frozen after its freeze event):
 * the other pages agree on a visible authority within KIT_AWAY_MS (and the hidden one agrees it is not it); back, the
 * whole room agrees on one authority again. */
async function kitAwayCase(label, pages, frozen, matrix) {
	for (const P of pages) await h.eventually(() => state(P), (r) => (r.open?.length ?? 0) === pages.length - 1, `${label} premise: ${P.name} is linked to both others`, 30000);
	const sim = await Promise.all(pages.map(state));
	h.check(sim.every((r) => !r.sim && !r.remote), `${label} premise: no physics run on (${JSON.stringify(sim.map((r) => [r.sim, r.remote]))})`);
	const before = await Promise.all(pages.map(kitAuth));
	h.check(before.every((x) => x === before[0]) && !!before[0], `${label} premise: the three pages agree on the kit authority (${before.join(', ')})`);
	const X = pages.find((P) => P.id === before[0]) ?? null;
	h.check(X != null, `${label} premise: the authority is one of the three pages`);
	if (!X) return;
	const rest = pages.filter((P) => P !== X);
	/** @type {any} */ let cdp = null;
	if (frozen) {
		cdp = await X.ctx.newCDPSession(X.page);
		await cdp.send('Debugger.enable');
	}
	const t0 = Date.now();
	if (frozen) {
		await X.page.evaluate(() => document.dispatchEvent(new Event('freeze')));
		await cdp.send('Debugger.pause');
	} else await X.page.evaluate(() => /** @type {any} */ (window).__away.hide());
	const agreed = await h
		.eventually(() => Promise.all(rest.map(kitAuth)), (ys) => ys.every((y) => y === ys[0]) && !!ys[0] && ys[0] !== X.id, `${label}: the others agree on a new authority`, KIT_AWAY_MS + 3000)
		.catch(() => null);
	const took = Date.now() - t0;
	const after = await Promise.all(rest.map(kitAuth));
	const Y = pages.find((P) => P.id === after[0]);
	console.log(`  [${label}] authority ${X.name} away: the others say ${after.map((y) => pages.find((P) => P.id === y)?.name ?? y).join(', ')} after ${(took / 1000).toFixed(1)} s`);
	matrix[`${label}`] = `authority ${X.name} away -> ${after.map((y) => pages.find((P) => P.id === y)?.name ?? y).join('/')} in ${(took / 1000).toFixed(1)} s`;
	void agreed;
	h.check(after.every((y) => y === after[0]) && after[0] !== X.id && rest.includes(/** @type {any} */ (Y)), `${label}: with ${X.name} away the others agree on a visible authority (${after.join(', ')})`);
	h.check(took <= KIT_AWAY_MS + 500, `${label}: the stand-aside lands within ${KIT_AWAY_MS / 1000} s (${(took / 1000).toFixed(1)} s)`);
	if (!frozen) {
		const self = await kitAuth(X);
		h.check(self === after[0], `${label}: the hidden page agrees it stands aside (${X.name} says ${pages.find((P) => P.id === self)?.name ?? self})`);
		// a kit write through the stand-in reaches the room (the stand-in decides, nobody waits on the hidden page)
	}
	await X.page.waitForTimeout(3000);
	const held = await Promise.all(rest.map(kitAuth));
	h.check(held.every((y) => y === after[0]), `${label}: the stand-in holds while ${X.name} stays away (${held.join(', ')})`);
	// BACK
	if (frozen) {
		await cdp.send('Debugger.resume').catch(() => {});
		await cdp.send('Debugger.disable').catch(() => {});
		await X.page.evaluate(() => document.dispatchEvent(new Event('resume'))).catch(() => {});
	} else await X.page.evaluate(() => /** @type {any} */ (window).__away.show());
	const back = await h
		.eventually(() => Promise.all(pages.map(kitAuth)), (ys) => ys.every((y) => y === ys[0]) && !!ys[0], `${label}: back, the room agrees on one authority`, 8000)
		.catch(() => null);
	const end = await Promise.all(pages.map(kitAuth));
	console.log(`  [${label}] ${X.name} back: ${pages.map((P, k) => P.name + '->' + (pages.find((Q) => Q.id === end[k])?.name ?? end[k])).join(' ')}`);
	matrix[`${label} back`] = pages.map((P, k) => P.name + '->' + (pages.find((Q) => Q.id === end[k])?.name ?? end[k])).join(' ');
	void back;
	h.check(end.every((y) => y === end[0]) && pages.some((P) => P.id === end[0]), `${label}: ${X.name} back, the three pages agree on one authority (${end.join(', ')})`);
	for (const P of [...pages].reverse()) {
		h.check(h.pageErrors(P).length === 0, `${label}: no page error on ${P.name}`);
		await P.ctx.close().catch(() => {});
	}
}

/** the room is up: A steps, every other page watches A, and the bodies move on all of them */
async function premise(label, A, others) {
	await h.eventually(() => state(A), (r) => r.sim, `${label} premise: A steps the world`, 20000);
	for (const P of others)
		await h.eventually(
			() => state(P),
			(r) => r.remote === A.id && !r.sim,
			`${label} premise: ${P.name} watches A's run`,
			20000
		);
	await A.page.waitForTimeout(2500);
	// mac-play-sim-successor-3: LOOKED AT FOR UP TO 8 s, was one look. A page whose main thread is busy (the Deck's
	// headless pages at ~4 fps) runs the 200 ms recorder too rarely for one 2 s window to hold two samples (movingAt
	// null): the premise is that the bodies move, not that the recorder kept up at one instant
	for (const P of [A, ...others]) {
		let m = null;
		for (const t1 = Date.now(); Date.now() - t1 < 8000 && m !== true; ) {
			const rs = await rows(P);
			m = movingAt(rs, rs[rs.length - 1]?.t ?? 0);
			if (m !== true) await P.page.waitForTimeout(1000);
		}
		h.check(m === true, `${label} premise: the bouncers move on ${P.name}`);
	}
}

/** the verdicts for the peers that remain, after the owner went at t0 */
async function judgeRemaining(label, remaining, t0, gone, matrix) {
	const stories = [];
	for (const P of remaining) {
		const st = story(await rows(P), t0, gone);
		stories.push(st);
		matrix[`${label} ${P.name}`] = st.text;
		console.log(`  [${label}] ${P.name}: ${st.text}`);
	}
	for (const [i, P] of remaining.entries()) {
		const st = stories[i];
		// the successor rule's own verdict on this peer (takeOverVerdict + pickSuccessor's why), always
		const dbg = await P.page.evaluate(() => window.__tp.test.v1.physics.successionDebug?.() ?? null).catch(() => null);
		console.log(`  [${label}] ${P.name} succession: last ${JSON.stringify(dbg?.last ?? null)}; pending ${JSON.stringify(dbg?.pending ?? null)}; takeOvers ${dbg?.takeOvers ?? '?'}`);
		const back = st.frozen == null ? st.notice : st.resumed;
		const ok = st.notice != null && back != null && back - st.notice <= RESUME_MS && st.movingAtEnd === true;
		if (!ok || process.env.SS_TRAIL === '1') console.log(`  [${label}] ${P.name} ${ok ? 'trail' : 'MISSED; its trail'} from the owner going (t0):\n${await trailText(P, t0)}`);
		const sec = (t) => (t == null ? '-' : ((t - t0) / 1000).toFixed(1));
		const resume = st.notice != null && back != null ? ((back - st.notice) / 1000).toFixed(1) : '-';
		TIMES.push({ label, peer: P.name, notice: sec(st.notice), resume, steps: sec(st.stepsFrom), ok });
		console.log(`  INFO [${label}] ${P.name}: (a) noticed ${sec(st.notice)} s after the owner went (bound ${(NOTICE.ms / 1000).toFixed(1)} s, the product's constants + 10 s); (b) bodies moving again ${resume} s after noticing (bound ${RESUME_MS / 1000} s, flat); steps itself from ${sec(st.stepsFrom)} s`);
		h.check(
			st.notice != null && st.notice - t0 <= NOTICE.ms,
			`${label}: ${P.name} notices the owner left within the product's bound (${sec(st.notice)} s <= ${(NOTICE.ms / 1000).toFixed(1)} s)`
		);
		h.check(
			ok,
			`${label}: the bodies move on ${P.name} within ${RESUME_MS / 1000} s of it noticing (${st.text})`
		);
		h.check(
			st.countEnd != null && st.countBefore != null && st.countEnd > st.countBefore + 1,
			`${label}: the flow counter keeps counting on ${P.name} (${st.countBefore} -> ${st.countEnd})`
		);
	}
	const steppers = stories.filter((s) => s.stepsAtEnd).length;
	h.check(steppers === 1, `${label}: exactly one remaining peer steps the world (${steppers})`);
	const owner = remaining.find((P, i) => stories[i].stepsAtEnd);
	if (owner)
		for (const [i, P] of remaining.entries())
			if (P !== owner)
				h.check(
					stories[i].believes === owner.id,
					`${label}: ${P.name} believes ${owner.name} steps the world (${stories[i].believes})`
				);
	return { stories, owner };
}

const SUITE_T0 = Date.now();
h.run(async () => {
	NOTICE = await productNoticeBound();
	console.log(`INFO notice bound: ${NOTICE.text}`);
	const browser = await h.launch();
	{
		const warm = await h.setupPage(browser, 'warm');
		await warm.page.evaluate(() => window.__tp.test.v1.physics.warmup().catch(() => {}));
		await warm.page.waitForTimeout(2000);
		await warm.ctx.close();
	}
	/** @type {Record<string, string>} */
	const matrix = {};
	const view = { context: { viewport: { width: 960, height: 600 } } };

	for (const kase of CASES) {
		if (kase === 'playlink' || kase === 'askinplay' || kase === 'gatedjoin') continue;
		// #814 rule (191-int): a missing fixture is RED. play-sim-successor-starter runs this case alone, so without the
		// scene it proved nothing; in a whole-matrix run by hand it stops there too, saying what to set
		if (kase === 'starter' && !STARTER) h.fixtureMissing('starter: the topple-tower scene (STARTER_TPSCENE or SCENES_DIR)');
		const label = kase;
		console.log(`\n--- ${label}  [suite +${Math.round((Date.now() - SUITE_T0) / 1000)} s]`);
		const A = await h.setupPage(browser, 'A', kase === 'offline' ? { ...view, init: offShim } : kase.startsWith('away') || KIT_CASES.includes(kase) ? { ...view, init: awayShim } : view);
		A.name = 'A';
		let ids;
		if (kase === 'starter') {
			await A.page.evaluate(
				async (arr) => {
					const s = window.__tp?.test.v1;
					const payload = await s.sessions.readSessionZip(new Uint8Array(arr).buffer);
					// the scene starts its simulation when it opens, a moment later on a slow machine: A's P below then
					// STOPPED that run, or started one, whichever came first. This case is about the run a person starts
					delete payload.physics.simOnLoad;
					await s.sessions.applySession(payload, { backup: false });
				},
				Array.from(fs.readFileSync(STARTER))
			);
			await A.page.waitForTimeout(1500);
			ids = await buildArena(A.page, { walls: false });
			// the starter's own choice stays: it does not start on Play, so A presses P (below)
			await A.page.evaluate(() => window.__tp.test.v1.scenePhysics.setScenePhysics({ play: { simOnPlay: false } }));
		} else ids = await buildArena(A.page);
		await A.page.waitForTimeout(800);
		const shimmed = KIT_CASES.includes(kase) || kase === 'awayleave'; // the pages that may be hidden
		const B = await h.setupPage(browser, 'B', shimmed ? { ...view, init: awayShim } : view);
		B.name = 'B';
		await h.connect(B, A);
		const C = kase === 'three' || kase === 'awayleave' || kase === 'olderfrozen' || AWAY_CASES.includes(kase) || KIT_CASES.includes(kase) ? await h.setupPage(browser, 'C', shimmed ? { ...view, init: awayShim } : view) : null;
		if (C) {
			C.name = 'C';
			await h.connect(C, A);
		}
		const others = [B, C].filter(Boolean);
		if (KIT_CASES.includes(kase)) {
			await kitAwayCase(label, [A, ...others], kase === 'frozenkit', matrix);
			continue;
		}
		for (const P of others) await throttle(P);
		if (process.env.SS_THROTTLE_HOST === '1') await throttle(A); // the leaver slow too, as on the Deck (all pages headless)
		for (const P of [A, ...others]) await record(P, ids);
		await play(A);
		if (kase === 'starter') await A.page.evaluate(() => window.__tp.test.v1.physics.toggleSimulation());
		// A's run first, watched by everyone, THEN the others play (two Play presses inside the start-up window are a
		// 29-F race, and the lower id would keep the world: the case would then be about the wrong peer)
		await h.eventually(() => state(A), (r) => r.sim, `${label} premise: A's run starts`, 20000);
		for (const P of others)
			await h.eventually(() => state(P), (r) => r.remote === A.id, `${label} premise: ${P.name} hears A's run`, 20000);
		for (const P of others) await play(P);
		await premise(label, A, others);
		const aId = A.id;

		if (kase === 'leavepaused') {
			await leavePausedCase(label, A, others, matrix);
			for (const P of others) await P.ctx.close().catch(() => {});
			continue;
		}
		if (kase === 'olderfrozen') {
			await olderFrozenCase(label, A, others);
			for (const P of [A, ...others]) await P.ctx.close().catch(() => {});
			continue;
		}
		if (kase === 'awayleave') {
			await awayLeaveCase(label, A, others, matrix);
			for (const P of others) await P.ctx.close().catch(() => {});
			continue;
		}

		if (kase === 'takeover') {
			// A is here and steps: B asks for the world (Play again, P) — refused; A keeps it, one stepper
			await h.leavePlay(B);
			await play(B);
			await B.page.evaluate(() => window.__tp.test.v1.physics.toggleSimulation().catch(() => {}));
			const succ = await B.page.evaluate(() => {
				const p = window.__tp.test.v1.physics;
				return typeof p.maybeTakeOverSimulation === 'function' ? p.maybeTakeOverSimulation('test') : 'no successor path';
			});
			await B.page.waitForTimeout(4000);
			const a = await state(A);
			const b = await state(B);
			console.log(`  [${label}] B's take-over: ${JSON.stringify(succ)}; A ${JSON.stringify(a)}; B ${JSON.stringify(b)}`);
			matrix[`${label}`] = `successor path: ${JSON.stringify(succ)}; A steps ${a.sim}, B steps ${b.sim}, B watches ${b.remote === aId ? 'A' : b.remote}`;
			h.check(a.sim && !b.sim && b.remote === aId, `${label}: A present -> B's take-over is refused, A keeps the world`);
			for (const P of [B, A]) await P.ctx.close().catch(() => {});
			continue;
		}

		// SS_LOSE_GOODBYE=1: A's pagehide goodbye never leaves (a dying tab whose last message did not flush): what
		// the remaining peers' link layer does without it
		// SS_LOSE_GOODBYE=all: nothing A says from the close on leaves (the goodbye AND the linkaway visibilitychange sends
		// after it: Chromium fires pagehide, then visibilitychange, then unload, on one ordered link)
		if (process.env.SS_LOSE_GOODBYE)
			await A.page.evaluate((all) => {
				/** @type {any} */ let p;
				window.__tp.test.v1.peers.subscribe((v) => (p = v))();
				const b = p.broadcast.bind(p);
				p.broadcast = (payload, o) => (all || payload?.type === 'disconnected' ? undefined : b(payload, o));
				if (all)
					addEventListener('pagehide', () => {
						for (const c of Object.values(p.connections ?? {})) {
							/** @type {any} */ (c).send = () => {};
							for (const dc of [c?.dataChannel, c?.__fast, c?.fastChannel]) if (dc) dc.send = () => {};
						}
					}, { capture: true });
			}, process.env.SS_LOSE_GOODBYE === 'all');
		/** @type {any} */ let cdp = null;
		if (AWAY_CASES.includes(kase)) {
			// the votes A picks its target from: every other peer has voted (a vote round is 1.5 s)
			await A.page.waitForTimeout(4000);
			if (kase.includes('silent')) await A.page.evaluate(() => window.__tp.test.v1.physics.setSimHandoffEnabled(false));
			if (kase.endsWith('paused')) {
				await A.page.evaluate(() => window.__tp.test.v1.physics.pauseSimulation(true));
				for (const P of others) await h.eventually(() => pausedState(P), (r) => r.remotePaused === true, `${label} premise: ${P.name} sees A's run paused`, 10000);
				await A.page.waitForTimeout(2000); // the votes go on while paused (a round is 1.5 s)
			}
			if (kase.startsWith('frozen')) {
				cdp = await A.ctx.newCDPSession(A.page);
				// enabled BEFORE t0: on a dev server the enable alone took ~6 s (it lists every parsed script), and A stepped
				// on through it, so the takeover read 12 s where the page had been silent for 6
				await cdp.send('Debugger.enable');
			}
		}
		const t0 = await now(B);
		if (kase.startsWith('away')) await A.page.evaluate(() => /** @type {any} */ (window).__away.hide());
		else if (cdp) {
			// A FROZEN PAGE: its JS stops, its links stay up (the browser process keeps them). CDP's
			// Page.setWebLifecycleState 'frozen' did nothing to these pages on the 4090 (measured: no freeze event, A
			// stepped on; a page with live peer connections is not frozen that way), so the stop is the debugger's pause,
			// and the `freeze` event a browser fires first is dispatched by hand in the case that has the handler
			if (kase === 'frozen' || kase === 'frozenpaused') await A.page.evaluate(() => document.dispatchEvent(new Event('freeze')));
			await cdp.send('Debugger.pause');
		}
		if (kase === 'close' || kase === 'three' || kase === 'starter') await A.page.close({ runBeforeUnload: true });
		else if (kase === 'crash') await A.ctx.close();
		else if (kase === 'offline') await A.page.evaluate(() => /** @type {any} */ (window).__off.cut());
		else if (kase === 'reload') await A.page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});

		if (kase === 'offline') {
			await B.page.waitForTimeout(OFF_MS);
			const tBack = await now(B);
			await A.page.evaluate(() => /** @type {any} */ (window).__off.back());
			const during = await judgeRemaining(label + ' (while A is away)', others, t0, aId, matrix);
			void during;
			// A's own window holds while its signalling is down and then gives a redial a grace (peerDrop.signalingHold), so
			// its view settles up to ~60 s after the cut: linked both ways again, or B gone from A's list too
			const mutual = async () => {
				const [x, y] = [await state(A), await state(B)];
				return { both: (x.open ?? []).includes(B.id) && (y.open ?? []).includes(A.id), aHasB: (x.open ?? []).includes(B.id) };
			};
			await h
				.eventually(mutual, (m) => m.both || !m.aHasB, `${label}: A's view of B settles after it is back`, 75000)
				.catch(() => {});
			const settled = await mutual();
			matrix[`${label} relinked by itself`] = `${settled.both} (${((Date.now() - tBack) / 1000).toFixed(0)} s after A is back)`;
			console.log(`  [${label}] relinked by itself: ${settled.both}; A's succession state then: ${JSON.stringify(await A.page.evaluate(() => window.__tp.test.v1.physics.successionDebug?.() ?? null).catch(() => null))}`);
			if (!settled.both) {
				// an outage longer than the reconnect window ends both links for good (net-drop's teardown, by design):
				// coming back to the game is the player reconnecting, the ordinary way (A dials, B lets A in)
				// (the approval card lives in the editor's chrome, which Play hides: B steps out to let A in; leaving Play
				// never stops a run, sim-on-play only starts one)
				await h.leavePlay(A);
				await h.leavePlay(B);
				await h.connect(A, B);
				// both pages hold unsaved work of their own, so the joiner is asked first (round 33's connect decision:
				// nothing of the room's moves until it is answered). The returning player takes the room's game: Dismiss
				const asked = await A.page
					.locator('#confirm-dialog-dismiss')
					.waitFor({ state: 'visible', timeout: 8000 })
					.then(() => true, () => false);
				if (asked) await A.page.locator('#confirm-dialog-dismiss').click();
				// and the room's side (B, who lets A in) is asked the classic row-5 question while both hold work: "Share
				// your N objects with A, or stash them first?" -- an editor toast, so B answers it before going back to
				// Play: Share (one scene, the same objects on both sides). Until it is answered B withholds the room's
				// content from A (sessions.gateHolds), the game's moves included
				const share = B.page.getByRole('button', { name: 'Share', exact: true });
				const bAsked = await share.first().waitFor({ state: 'visible', timeout: 8000 }).then(() => true, () => false);
				if (bAsked) await share.first().click();
				console.log(`  [${label}] A reconnects to B${asked ? '; A answers the connect question: Dismiss' : ''}${bAsked ? '; B answers share-or-stash: Share' : ''}`);
				matrix[`${label} A reconnects`] = `${asked ? 'A asked (connect decision): Dismiss' : 'A not asked'}; ${bAsked ? 'B asked (share-or-stash): Share' : 'B not asked'}`;
				await A.page.waitForTimeout(2000);
				await play(B);
				await play(A);
			}
			await B.page.waitForTimeout(6000);
			const a = await state(A);
			const aRows = await rows(A);
			const aSt = story(aRows, t0, '');
			const bAfter = await state(B);
			console.log(`  [${label}] A back ${((Date.now() - tBack) / 1000).toFixed(0)} s: ${JSON.stringify(a)}; A while away: ${aSt.text}`);
			console.log(`  [${label}] B after A is back: ${JSON.stringify(bAfter)}`);
			matrix[`${label} A after it is back`] = `steps ${a.sim}, believes ${a.remote ? a.remote.slice(0, 6) : 'nobody'}, links ${a.open?.length ?? '?'}`;
			const steppers = [a, bAfter].filter((r) => r.sim).length;
			// one room again = each side has the other open (a half-open link is not a room yet)
			const linked = (a.open ?? []).includes(B.id) && (bAfter.open ?? []).includes(A.id);
			const who = a.sim ? 'A' : bAfter.sim ? 'B' : 'nobody';
			const dbg = await A.page.evaluate(() => window.__tp.test.v1.physics.successionDebug?.() ?? null).catch(() => null);
			const side = (P) =>
				P.page
					.evaluate(() => {
						const s = window.__tp.test.v1;
						/** @type {any} */ let pend, notes, p;
						s.pendingApprovals?.subscribe?.((v) => (pend = v))?.();
						s.notifications?.subscribe?.((v) => (notes = v))?.();
						s.peers.subscribe((v) => (p = v))();
						return {
							cards: (pend ?? []).map((c) => c.peerId),
							conns: Object.fromEntries(Object.entries(p?.connections ?? {}).map(([k, c]) => [k, !!c?.open])),
							signalling: !!p?.peer?.open,
							rooms: (() => {
								try {
									/** @type {any} */ let m;
									s.peerScenes.peerScenes.subscribe((v) => (m = v))();
									const other = Object.keys(p?.connections ?? {})[0];
									return { rows: m, sameRoom: other ? s.peerScenes.sameRoomOrUnknown(other) : null, held: other ? s.sessions.gateHolds?.(other) : null };
								} catch (e) {
									return String(e);
								}
							})(),
							notes: (notes ?? []).slice(-4).map((n) => String(n.text).slice(0, 90))
						};
					})
					.catch((e) => ({ error: String(e?.message ?? e).split('\n')[0] }));
			console.log(`  [${label}] A's side: ${JSON.stringify(await side(A))}\n  [${label}] B's side: ${JSON.stringify(await side(B))}`);
			console.log(`  [${label}] A's succession state: ${JSON.stringify(dbg)}`);
			matrix[`${label} room after A is back`] = `${steppers} stepping (${who}), linked both ways: ${linked}, A's id ${A.id < B.id ? 'lower' : 'higher'}, A gave its run up: ${dbg?.orphanYields ?? '?'}`;
			h.check(linked, `${label}: A and B are one room again after A is back (A ${JSON.stringify(a.open)}, B ${JSON.stringify(bAfter.open)})`);
			// A kept stepping its own run the whole time it was away; the room's run is B's now. The two meet as a 29-F
			// race (the lower id keeps the world) unless A gives its run up: "a player who was offline rejoins the game
			// the room kept running"
			h.check(linked && !a.sim && bAfter.sim && a.remote === B.id, `${label}: A coming back does not take the world back by itself (the world is ${who}'s; A's id is ${A.id < B.id ? 'lower' : 'higher'})`);
			h.check(steppers === 1, `${label}: one world in the room after A is back (${steppers} stepping)`);
			// and it is a live game on both: the bodies move and the counter counts, on A as on B
			const c0 = { A: (await rows(A)).pop()?.count ?? null, B: (await rows(B)).pop()?.count ?? null };
			await B.page.waitForTimeout(4000);
			for (const P of [A, B]) {
				const rs = await rows(P);
				const last = rs[rs.length - 1];
				const loop = await P.page
					.evaluate(
						() =>
							new Promise((res) => {
								let n = 0;
								const t0 = performance.now();
								const f = () => (performance.now() - t0 < 1000 ? (n++, requestAnimationFrame(f)) : res(n));
								requestAnimationFrame(f);
								setTimeout(() => res(n), 3000);
							})
					)
					.catch(() => -1);
				const ease = await P.page.evaluate(() => window.__tp.test.v1.moveSmoothing?.moveSmoothingDebug?.() ?? null).catch(() => null);
				console.log(`  [${label}] ${P.name}: ${loop} frames in 1 s, smoothing ${JSON.stringify(ease)}, page errors ${JSON.stringify(h.pageErrors(P).slice(0, 3).map((e) => String(e).slice(0, 160)))}`);
				console.log(`  [${label}] ${P.name}'s last samples (s, ball 1 y, ball 2 y): ${rs.slice(-12).map((r) => `${((r.t - (last?.t ?? 0)) / 1000).toFixed(1)}:${r.y1.toFixed(2)}/${r.y2.toFixed(2)}`).join(' ')}`);
				h.check(
					movingAt(rs, last?.t ?? 0) === true && last?.count > (c0[P.name] ?? Infinity),
					`${label}: after A is back the game runs on ${P.name} (moving ${movingAt(rs, last?.t ?? 0)}, counter ${c0[P.name]} -> ${last?.count})`
				);
			}
		} else if (kase.endsWith('paused')) {
			await pausedAwayJudge(label, A, others, t0, cdp, matrix, kase.includes('silent') ? AWAY_SILENT_MS : AWAY_HANDOFF_MS + 2000);
		} else if (AWAY_CASES.includes(kase)) {
			const silent = kase.endsWith('silent');
			const bound = silent ? AWAY_SILENT_MS : AWAY_HANDOFF_MS;
			const AWAY_FOR = silent ? 18000 : 12000; // past the link-silence watch (7 s) for a frozen page, on purpose
			await B.page.waitForTimeout(AWAY_FOR);
			const stories = [];
			for (const P of others) {
				const st = story(await rows(P), t0, aId);
				stories.push(st);
				matrix[`${label} ${P.name}`] = st.text;
				console.log(`  [${label}] ${P.name} while A is away: ${st.text}`);
				// the peer that TOOK the world never "notices" by the story's rule (it watches nobody): it noticed when it began to step
				st.notice = st.notice ?? st.stepsFrom;
				const back = st.frozen == null ? st.notice : (st.resumed ?? null);
				const sec = (t) => (t == null ? '-' : ((t - t0) / 1000).toFixed(1));
				TIMES.push({ label, peer: P.name, notice: sec(st.notice), resume: sec(back), steps: sec(st.stepsFrom), ok: back != null && back - t0 <= bound });
				h.check(st.notice != null && back != null && back - t0 <= bound, `${label}: while A is away the bodies move again on ${P.name} within ${bound / 1000} s (noticed ${sec(st.notice)} s, moving ${sec(back)} s)`);
				h.check(st.movingAtEnd === true, `${label}: the game runs on ${P.name} while A is away`);
				h.check(st.countEnd > st.countBefore, `${label}: the flow counter keeps counting on ${P.name} while A is away (${st.countBefore} -> ${st.countEnd})`);
				if (!silent) h.check(st.frozen == null || (st.resumed != null && st.resumed - st.frozen <= 2500), `${label}: no standstill on ${P.name} (stopped ${sec(st.frozen)} s, moving ${sec(st.resumed)} s)`);
			}
			// the bodies can read "moving" from the last eased moves: the real end of the standstill is the new owner's first step
			const took = Math.min(...stories.map((x) => x.stepsFrom ?? Infinity));
			h.check(took - t0 <= bound, `${label}: a peer steps the world within ${bound / 1000} s of A going away (${Number.isFinite(took) ? ((took - t0) / 1000).toFixed(1) : '-'} s)`);
			const steppers = stories.filter((x) => x.stepsAtEnd).length;
			h.check(steppers === 1, `${label}: exactly one of B and C steps the world while A is away (${steppers})`);
			const owner = others.find((P, i) => stories[i].stepsAtEnd) ?? null;
			for (const [i, P] of others.entries())
				if (owner && P !== owner) h.check(stories[i].believes === owner.id, `${label}: ${P.name} believes ${owner.name} steps the world (${stories[i].believes})`);
			const oDbg = owner ? await awayDbg(owner) : null;
			for (const P of others) console.log(`  [${label}] ${P.name} away state: ${JSON.stringify(await awayDbg(P))}`);
			for (const P of others) console.log(`  [${label}] ${P.name} succession: ${JSON.stringify(await P.page.evaluate(() => { const d = window.__tp.test.v1.physics.successionDebug?.(); return d ? { last: d.last, takenOverAt: d.takenOverAt, stepperSeenAt: d.stepperSeenAt, runMoveAt: d.runMoveAt } : null; }).catch(() => null))}`);
			if (silent) h.check(others.some((P, i) => stories[i].stepsAtEnd) && (await Promise.all(others.map(awayDbg))).some((d) => d?.silent >= 1), `${label}: B or C judged A silent (its link was up, its beat stopped)`);
			// A COMES BACK
			const tBack = await now(B);
			const cBack = Object.fromEntries(await Promise.all(others.map(async (P) => [P.name, (await rows(P)).pop()?.count ?? 0])));
			if (cdp) {
				await cdp.send('Debugger.resume').catch(() => {});
				await cdp.send('Debugger.disable').catch(() => {});
			}
			else await A.page.evaluate(() => /** @type {any} */ (window).__away.show());
			await B.page.waitForTimeout(10000);
			const a = await state(A);
			const aDbg = await awayDbg(A);
			const after = await Promise.all(others.map((P) => state(P)));
			console.log(`  [${label}] A back 10 s: ${JSON.stringify(a)}; away state ${JSON.stringify(aDbg)}`);
			for (const [i, P] of others.entries()) console.log(`  [${label}] ${P.name} after A is back: ${JSON.stringify(after[i])}`);
			matrix[`${label} A after it is back`] = `steps ${a.sim}, believes ${a.remote ? (a.remote === owner?.id ? owner.name : a.remote.slice(0, 6)) : 'nobody'}, links ${a.open?.length ?? '?'}, away ${JSON.stringify(aDbg)}`;
			h.check(a.sim === false, `${label}: A back from away does not step a second world`);
			h.check([a, ...after].filter((r) => r.sim).length === 1, `${label}: one world in the room after A is back (${[a, ...after].filter((r) => r.sim).length})`);
			if (owner) h.check(after[others.indexOf(owner)].sim === true, `${label}: ${owner.name} still runs the game after A is back (no take-back)`);
			if (silent) {
				h.check((aDbg?.epochYields ?? 0) >= 1, `${label}: A gave its stale run up to the higher epoch (epochYields ${aDbg?.epochYields})`);
				// the successor's claim can be read before A's first frame (then A yields with no step to hold) or after it
				// (then the hold covers it): either way no stale step goes out; the rows below prove nothing was rewound
				if (cdp) console.log(`  [${label}] A on waking: resumeHolds ${aDbg?.resumeHolds}, epochYields ${aDbg?.epochYields}`);
			} else h.check((aDbg?.handoffs ?? 0) === 1, `${label}: A handed the world over in its handler (${aDbg?.last?.why} -> ${aDbg?.last?.to === B.id ? 'B' : aDbg?.last?.to === C?.id ? 'C' : aDbg?.last?.to}; handoffs ${aDbg?.handoffs})`);
			if (oDbg && aDbg) h.check(oDbg.myEpoch > 1 && aDbg.seenEpoch >= oDbg.myEpoch, `${label}: the claims are ordered (the new owner's epoch ${oDbg.myEpoch}, A has seen ${aDbg.seenEpoch})`);
			// NOTHING REWOUND, on anyone: the counter only ever grows from the cut on, and the game runs on all three
			for (const P of others) {
				const rs = (await rows(P)).filter((r) => r.t >= t0);
				let dips = 0;
				for (let i = 1; i < rs.length; i++) if (rs[i].count < rs[i - 1].count) dips++;
				const last = rs[rs.length - 1];
				h.check(dips === 0, `${label}: the counter never went back on ${P.name} (${dips} dips over ${rs.length} samples)`);
				h.check(movingAt(rs, last?.t ?? 0) === true && last?.count > cBack[P.name], `${label}: after A is back the game runs on ${P.name} (counter ${cBack[P.name]} -> ${last?.count})`);
			}
			const linkedBack = owner ? (a.open ?? []).includes(owner.id) : false;
			if (linkedBack) {
				const rs = await rows(A);
				const last = rs[rs.length - 1];
				h.check(a.remote === owner.id, `${label}: A watches ${owner.name}'s run (${a.remote})`);
				h.check(movingAt(rs, last?.t ?? 0) === true, `${label}: after A is back the game runs on A too`);
			} else {
				// a page frozen past the link-silence watch lost its links: coming back is the ordinary reconnect (the
				// offline case's path), not this lane's; what must hold is above (no second world reaches the room)
				console.log(`  INFO [${label}] A is not linked to the owner 10 s after it woke (its links ran out while frozen: ${JSON.stringify(a.open)})`);
				matrix[`${label} A relink`] = 'not relinked 10 s after waking (links ran out while frozen)';
			}
			void tBack;
		} else if (kase === 'reload') {
			await A.page
				.waitForFunction(() => window.__tp?.test.v1 && !!window.__tp.test.v1.moduleSDK, null, { timeout: 90000 })
				.catch(() => {});
			// A's recorder went with its old page
			await B.page.waitForTimeout(25000);
			await judgeRemaining(label, others, t0, aId, matrix);
			const a = await state(A);
			const bAfter = await state(B);
			console.log(`  [${label}] A after its reload: ${JSON.stringify(a)}; B: ${JSON.stringify(bAfter)}`);
			matrix[`${label} A after its reload`] = `steps ${a.sim}, believes ${a.remote ? (a.remote === B.id ? 'B' : a.remote.slice(0, 6)) : 'nobody'}, linked to B ${(a.open ?? []).includes(B.id)}`;
			h.check(!a.sim, `${label}: A coming back from its reload does not take the world back`);
			h.check([a, bAfter].filter((r) => r.sim).length === 1, `${label}: one world in the room after A's reload`);
		} else {
			// mac-play-sim-successor-3: UNTIL EVERY REMAINING PEER HAS NOTICED (and 6 s more, for the run to settle), at
			// most the product's notice bound (mac-play-sim-successor-4; -3 had a literal 45 s); was a fixed 15 s for a close. The goodbye a closing tab sends at pagehide is best-effort (a page
			// torn down before its link flushed sends nothing, the Deck's starved pages measured); without it the
			// remaining peers notice through the product's own bound, link silence (7 s) + the reconnect window (B5, up
			// to ~15.5 s), the crash case's path. The trail prints which path a miss took.
			await waitNoticed(others, t0, aId);
			const { owner } = await judgeRemaining(label, others, t0, aId, matrix);
			if (kase === 'close') {
				// the 1.9 sim-on-play path: does B's Play again start a world in a room A has left?
				const before = await state(B);
				await h.leavePlay(B);
				await play(B);
				await B.page.waitForTimeout(2000);
				const after = await state(B);
				matrix[`${label} B Play again`] = `before: steps ${before.sim}; after Play again: steps ${after.sim}`;
				console.log(`  [${label}] B leaves Play and plays again: ${JSON.stringify(before)} -> ${JSON.stringify(after)}`);
			}
			void owner;
		}
		for (const P of [...others].reverse()) {
			h.check(h.pageErrors(P).length === 0, `${label}: no page error on ${P.name}`);
			await P.ctx.close().catch(() => {});
		}
		await A.ctx.close().catch(() => {});
	}

	if (CASES.includes('playlink')) {
		const label = 'playlink';
		console.log(`\n--- ${label}  [suite +${Math.round((Date.now() - SUITE_T0) / 1000)} s]`);
		const S = await h.setupPage(browser, 'S');
		const ids = await buildArena(S.page);
		const bytes = await S.page.evaluate(async () => {
			const s = window.__tp?.test.v1;
			const payload = s.sessions.buildSessionPayload('Bouncer arena');
			const blob = await s.sessions.exportSessionZip(payload, { assets: true, packs: false, flow: true });
			return Array.from(blob instanceof Uint8Array ? blob : new Uint8Array(await blob.arrayBuffer()));
		});
		await S.ctx.close();
		const scene = Buffer.from(bytes);
		const open = async (name, hash) => {
			const P = await h.setupPage(browser, name, {
				...view,
				route: ['**/e2e-scenes/*.tpscene', (route) => route.fulfill({ status: 200, contentType: 'application/octet-stream', body: scene })]
			});
			P.name = name;
			await P.page.goto(h.URL + 'play?scene=' + encodeURIComponent('/e2e-scenes/arena.tpscene') + (hash ? '#' + hash : ''), {
				waitUntil: 'domcontentloaded',
				timeout: 90000
			});
			await P.page.waitForFunction(() => !!window.tpPlay && !!window.__tp?.test.v1?.physics, null, { timeout: 90000 });
			await P.page.evaluate(() => Promise.race([window.tpPlay.loaded, new Promise((r) => setTimeout(r, 60000))]));
			return P;
		};
		const A = await open('A');
		A.id = await A.page
			.waitForFunction(
				() => {
					let p;
					window.__tp.test.v1.peers.subscribe((v) => (p = v))();
					return p?.peer?.open && p.peer.id;
				},
				null,
				{ timeout: 30000 }
			)
			.then((r) => r.jsonValue());
		await A.page.waitForTimeout(3000);
		const B = await open('B', A.id);
		await A.page.waitForTimeout(4000);
		await A.page
			.evaluate(() => {
				const s = window.__tp?.test.v1;
				/** @type {any} */ let pend;
				s.pendingApprovals?.subscribe?.((v) => (pend = v))?.();
				for (const card of pend ?? []) s.peerApproval?.approvePeer?.(card.peerId);
			})
			.catch(() => {});
		const approve = h.approveButton(A.page);
		if (await approve.isVisible().catch(() => false)) await approve.click().catch(() => {});
		await B.page.waitForTimeout(9000);
		B.id = await B.page.evaluate(() => {
			let p;
			window.__tp.test.v1.peers.subscribe((v) => (p = v))();
			return p?.peer?.id;
		});
		const joined = (await state(B)).open?.includes(A.id);
		h.check(!!joined, `${label} premise: B's play link joined A's game`);
		for (const P of [A, B]) {
			await record(P, ids);
			if (!(await state(P)).play) await play(P);
		}
		// the play page starts its world on its own when it is the first; make sure A is the one stepping
		const a0 = await state(A);
		const b0 = await state(B);
		console.log(`  [${label}] A ${JSON.stringify(a0)}\n  [${label}] B ${JSON.stringify(b0)}`);
		if (!a0.sim && !b0.sim) await A.page.evaluate(() => window.__tp.test.v1.physics.toggleSimulation());
		// two play pages can both start (sim-on-play late + our P): a 29-F race, the lower id keeps it. Pick the roles
		// once it has SETTLED (exactly one steps and the other watches it), not mid-race
		await h.eventually(
			async () => ({ a: await state(A), b: await state(B) }),
			(r) => r.a.sim !== r.b.sim && (r.a.sim ? r.b.remote === A.id : r.a.remote === B.id),
			`${label} premise: one play page steps and the other watches it`,
			20000
		);
		const stepper = (await state(B)).sim ? B : A;
		const watcher = stepper === A ? B : A;
		if (stepper === B) console.log(`  [${label}] B steps the play link's world: B is the one that leaves`);
		await h.eventually(() => state(watcher), (r) => r.remote === stepper.id, `${label} premise: ${watcher.name} watches ${stepper.name}'s run`, 20000);
		await watcher.page.waitForTimeout(2500);
		const t0 = await now(watcher);
		await stepper.page.close({ runBeforeUnload: true });
		// mac-play-sim-successor-4: until the watcher noticed, at most the product's notice bound (was a fixed 15 s,
		// which only the goodbye's path could meet)
		await waitNoticed([watcher], t0, stepper.id);
		await judgeRemaining(label, [watcher], t0, stepper.id, matrix);
		h.check(h.pageErrors(watcher).length === 0, `${label}: no page error on ${watcher.name}`);
		await watcher.ctx.close().catch(() => {});
		await stepper.ctx.close().catch(() => {});
	}

	if (CASES.includes('askinplay')) {
		// mac-play-sim-successor-2 — A QUESTION THAT BLOCKS PLAY REACHES THE PLAYER IN PLAY. The offline return showed
		// it: when somebody joins (or rejoins) a host who is IN PLAY while both hold work, the host is asked the
		// classic share-or-stash question (sessions row 5) and, until it is answered, withholds the room's content
		// from the joiner (sessions.gateHolds) -- the game's moves included, so the joiner sees a frozen game. The
		// question was an editor toast, and Play hides every toast: the host could neither see nor answer it without
		// leaving the game. It must come through #717's Play notice surface (#play-notice), with its own words and
		// buttons, and answering it there must release the room. What it decides is not this section's business:
		// Share here, as the offline return answers it.
		const label = 'askinplay';
		console.log(`\n--- ${label}  [suite +${Math.round((Date.now() - SUITE_T0) / 1000)} s]`);
		const A = await h.setupPage(browser, 'A', view);
		A.name = 'A';
		const ids = await buildArena(A.page);
		await A.page.waitForTimeout(800);
		await record(A, ids);
		await play(A);
		await h.eventually(() => state(A), (r) => r.sim && r.play, `${label} premise: A hosts in Play and steps the world`, 20000);
		// B holds work of its own (an unsaved scene with one box) and keeps it on joining: the classic merge
		// (`connect:mergeOnConnect`, the setting that opts out of round 33's save-or-dismiss decision). With that
		// decision B's Dismiss empties B first, its request then carries 0 objects and the host is never asked (the
		// row-5 fast path) -- the offline return reached the question because B's request had already gone out
		const B = await h.setupPage(browser, 'B', { ...view, storage: { 'connect:mergeOnConnect': 'true' } });
		B.name = 'B';
		await B.page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/create Box 1 1 1'));
		await B.page.waitForTimeout(500);
		B.id = await B.page
			.waitForFunction(
				() => {
					/** @type {any} */ let p;
					window.__tp.test.v1.peers.subscribe((v) => (p = v))();
					return p?.peer?.open && p.peer.id;
				},
				null,
				{ timeout: 30000 }
			)
			.then((r) => r.jsonValue());
		await (await h.openDial(B.page)).fill(A.id);
		await B.page.getByRole('button', { name: 'Connect', exact: true }).click();
		// A, in Play, is told somebody waits (92's join card); letting them in from Play is game-menus-92's business,
		// so the admit is the card's own function here
		const card = await A.page.locator('#play-join-card').waitFor({ state: 'visible', timeout: 30000 }).then(() => true, () => false);
		console.log(`  [${label}] A's join card in Play: ${card}`);
		await A.page.evaluate((id) => window.__tp.test.v1.peerApproval.approvePeer(id), B.id);
		// the host's question opens (its editor toast row), and A is still in Play
		const askedOn = (P) => sub(P.page, `return (get(s.toastStore) ?? []).some((t) => t && t.id === 'share-or-stash')`).catch(() => null);
		let askedA = false;
		for (const t1 = Date.now(); Date.now() - t1 < 30000 && !askedA; ) {
			askedA = (await askedOn(A)) === true;
			if (!askedA) await A.page.waitForTimeout(400);
		}
		// B, in its editor, is asked the same question about A's world (its own toast): Share there too, so the
		// game can land on B once A answers
		const bShare = B.page.locator('#editor-chrome').getByRole('button', { name: 'Share', exact: true });
		const bAsked = await bShare.first().waitFor({ state: 'visible', timeout: 10000 }).then(() => true, () => false);
		if (bAsked) await bShare.first().click().catch(() => {});
		console.log(`  [${label}] B (the joiner, in its editor) asked share-or-stash: ${bAsked}${bAsked ? ' -> Share' : ''}`);
		const heldBefore = await A.page.evaluate((id) => window.__tp.test.v1.sessions.gateHolds(id), B.id).catch(() => null);
		const aPlay = (await state(A)).play;
		console.log(`  [${label}] A asked: ${askedA}; A in Play: ${aPlay}; A withholds the room from B: ${heldBefore}`);
		h.check(askedA && aPlay === true, `${label} premise: A is asked share-or-stash (its toast row) while in Play`);
		h.check(heldBefore === true, `${label} premise: until it is answered A withholds the room from B (gateHolds)`);
		// THE ROW: the question is on A's screen in Play, with its buttons
		const notice = A.page.locator('#play-notice[data-notice="share-or-stash"]');
		const seen = await notice.waitFor({ state: 'visible', timeout: 10000 }).then(() => true, () => false);
		const shown = seen
			? await notice.evaluate((el) => ({
					text: el.querySelector('.pn-text')?.textContent ?? el.textContent,
					buttons: [...el.querySelectorAll('button')].map((b) => b.textContent?.trim() || b.getAttribute('aria-label')),
					role: el.getAttribute('role')
				}))
			: null;
		console.log(`  [${label}] A's Play notice: ${JSON.stringify(shown)}`);
		matrix[`${label} A in Play sees the question`] = shown ? `yes: "${String(shown.text).slice(0, 90)}" [${shown.buttons.join(' | ')}]` : 'NO (the editor toast only: hidden in Play)';
		h.check(seen, `${label}: A, in Play, sees the share-or-stash question (#play-notice)`);
		h.check(!!shown && /share/i.test(String(shown.text)) && /stash/i.test(String(shown.text)), `${label}: the notice says what it asks (${shown ? String(shown.text).slice(0, 80) : '-'})`);
		h.check(!!shown && shown.buttons.includes('Share') && shown.buttons.includes('Stash'), `${label}: the notice carries the question's own answers, Share and Stash (${shown?.buttons})`);
		h.check(!!shown && !shown.buttons.includes('Dismiss'), `${label}: and no close: an explicit answer only, as the toast (15-P2)`);
		// answered IN PLAY: Share, and the room reaches B
		const tShare = Date.now();
		const pressed = seen
			? await notice.getByRole('button', { name: 'Share', exact: true }).click({ timeout: 8000 }).then(() => true, () => false)
			: false;
		h.check(pressed, `${label}: A answers Share on the Play notice`);
		await A.page.waitForTimeout(1500);
		const heldAfter = await A.page.evaluate((id) => window.__tp.test.v1.sessions.gateHolds(id), B.id).catch(() => null);
		const aAfter = await state(A);
		const left = {
			notice: await notice.isVisible().catch(() => false),
			toast: await sub(A.page, `return (get(s.toastStore) ?? []).some((t) => t && t.id === 'share-or-stash')`).catch(() => null)
		};
		console.log(`  [${label}] after Share: A withholds ${heldAfter}; A in Play ${aAfter.play}; the question still up: ${JSON.stringify(left)}`);
		h.check(pressed && heldAfter === false, `${label}: answering in Play releases the room (gateHolds false)`);
		h.check(aAfter.play === true, `${label}: A never left Play`);
		h.check(!left.notice && left.toast === false, `${label}: answered once, the question is gone from Play and from the editor (${JSON.stringify(left)})`);
		// the room reaches B: A's world lands on B (its bodies, by uuid) once A has answered
		await record(B, ids);
		let bHas = false;
		for (const t1 = Date.now(); Date.now() - t1 < 20000 && !bHas; ) {
			bHas = (await B.page.evaluate((u) => {
				/** @type {any} */ let g;
				window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
				return !!g?.getObjectByProperty('uuid', u);
			}, ids.ball).catch(() => false)) === true;
			if (!bHas) await B.page.waitForTimeout(400);
		}
		h.check(bHas, `${label}: once A answers in Play, A's world reaches B (B holds A's bouncer)`);
		// OBSERVED, NOT JUDGED HERE (a card, pre-existing): B never learns that A's run is on. A's handshake pushes
		// `simulate`, but B's OWN share-or-stash gate (the joiner's question, answered in its editor) drops it as room
		// content, and nothing re-states it (push-only; the refetch re-states the scene singletons, not the run). So B
		// entering Play starts a world of its own (sim-on-play) and the 29-F race gives the world to the lower id. And
		// a starved editor page (4 fps under load) crawls the remote bodies (move smoothing, #722's card).
		await B.page.waitForTimeout(3000);
		const bRows = await rows(B);
		const bState = await state(B);
		const moving = movingAt(bRows, bRows[bRows.length - 1]?.t ?? 0);
		const fps = (P) =>
			P.page
				.evaluate(
					() =>
						new Promise((res) => {
							let n = 0;
							const t0 = performance.now();
							const f = () => (performance.now() - t0 < 1000 ? (n++, requestAnimationFrame(f)) : res(n));
							requestAnimationFrame(f);
						})
				)
				.catch(() => null);
		const bFps = await fps(B);
		const heights = (rs) => rs.slice(-12).map((r) => (Number.isFinite(r.y1) ? r.y1.toFixed(2) : '-')).join(' ');
		console.log(`  [${label}] B (editor, ${bFps} fps): believes ${bState.remote ?? 'nobody'} steps; bouncer moving ${moving}; heights ${heights(bRows)}`);
		matrix[`${label} B after A answers`] = `A's world on B ${bHas}; B believes ${bState.remote === A.id ? 'A' : bState.remote ?? 'nobody'} steps (card); moving ${moving} at ${bFps} fps`;
		await play(B);
		await B.page.waitForTimeout(6000);
		const aP = await state(A);
		const bP = await state(B);
		const bRows2 = await rows(B);
		const moving2 = movingAt(bRows2, bRows2[bRows2.length - 1]?.t ?? 0);
		console.log(`  [${label}] B in Play: A ${JSON.stringify(aP)}; B ${JSON.stringify(bP)}; moving on B ${moving2}; heights ${heights(bRows2)}`);
		matrix[`${label} B then plays`] = `steppers ${[aP, bP].filter((r) => r.sim).length} (${aP.sim ? 'A' : bP.sim ? 'B' : 'nobody'}), moving on B ${moving2}`;
		for (const P of [A, B]) h.check(h.pageErrors(P).length === 0, `${label}: no page error on ${P.name}`);
		await B.ctx.close().catch(() => {});
		await A.ctx.close().catch(() => {});
	}

	if (CASES.includes('gatedjoin')) {
		// mac-play-sim-successor-3 — A JOINER WHOSE OWN QUESTION HELD THE HOST STILL LEARNS THAT A RUN IS ON. A hosts
		// in Play and steps the arena; B joins holding work of its own, so B's OWN share-or-stash gate (or round 33's
		// connect decision) holds A until B answers. A's handshake pushes `simulate`, and B's gate drops it as room
		// content (ROOM_SCOPED + gateHolds). Before this commit nothing re-stated it: B got A's world and A's moves,
		// believed nobody steps, and on Play started a world of its own (sim-on-play), a 29-F race that moves the world
		// to the lower id. Now the peer that steps re-states the run with the objects reply every release ends in.
		// Variants (SS_GJ, default all): merge (classic merge, B answers first: the measured order), hostfirst (the
		// classic merge, A answers first: A's own release reaches B while B's gate still holds A), decision (round 33's
		// connect decision: B presses Dismiss changes). A's own question (both hold work in the merge) is not this
		// case's business (askinplay covers its Play surface): it is answered through the toast's own action.
		const VARIANTS = (process.env.SS_GJ || 'merge,hostfirst,decision').split(/[,+]/).filter(Boolean);
		for (const variant of VARIANTS) {
			const label = `gatedjoin:${variant}`;
			console.log(`\n--- ${label}  [suite +${Math.round((Date.now() - SUITE_T0) / 1000)} s]`);
			const merge = variant !== 'decision';
			const A = await h.setupPage(browser, 'A', view);
			A.name = 'A';
			const ids = await buildArena(A.page);
			await A.page.waitForTimeout(800);
			await record(A, ids);
			await play(A);
			await h.eventually(() => state(A), (r) => r.sim && r.play, `${label} premise: A hosts in Play and steps the world`, 20000);
			const B = await h.setupPage(browser, 'B', merge ? { ...view, storage: { 'connect:mergeOnConnect': 'true' } } : view);
			B.name = 'B';
			await B.page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/create Box 1 1 1'));
			await B.page.waitForTimeout(500);
			B.id = await B.page
				.waitForFunction(
					() => {
						/** @type {any} */ let p;
						window.__tp.test.v1.peers.subscribe((v) => (p = v))();
						return p?.peer?.open && p.peer.id;
					},
					null,
					{ timeout: 30000 }
				)
				.then((r) => r.jsonValue());
			await record(B, ids);
			await (await h.openDial(B.page)).fill(A.id);
			await B.page.getByRole('button', { name: 'Connect', exact: true }).click();
			await A.page.locator('#play-join-card').waitFor({ state: 'visible', timeout: 30000 }).catch(() => {});
			await A.page.evaluate((id) => window.__tp.test.v1.peerApproval.approvePeer(id), B.id);
			const bHolds = () => B.page.evaluate((id) => window.__tp.test.v1.sessions.gateHolds(id), A.id).catch(() => null);
			const answerA = () =>
				sub(
					A.page,
					`const t = (get(s.toastStore) ?? []).find((t) => t && t.id === 'share-or-stash'); const a = t?.actions?.find((x) => x.label === 'Share'); if (!a) return false; a.action(); return true;`
				).catch(() => false);
			const aAsked = () => sub(A.page, `return (get(s.toastStore) ?? []).some((t) => t && t.id === 'share-or-stash')`).catch(() => false);
			// B's gate opens on A's handshake request, ahead of A's `simulate` on the same ordered link
			let held = false;
			for (const t1 = Date.now(); Date.now() - t1 < 30000 && !held; ) {
				held = (await bHolds()) === true;
				if (!held) await B.page.waitForTimeout(300);
			}
			h.check(held, `${label} premise: B's own ${merge ? 'share-or-stash question' : 'connect decision'} holds A (gateHolds on B)`);
			await B.page.waitForTimeout(1500); // A's handshake push has landed on B by now (and was dropped)
			const bWhileHeld = await state(B);
			console.log(`  [${label}] while B's gate holds A, B believes ${bWhileHeld.remote === A.id ? 'A' : bWhileHeld.remote ?? 'nobody'} steps`);
			matrix[`${label} B while it decides`] = `believes ${bWhileHeld.remote === A.id ? 'A' : bWhileHeld.remote ?? 'nobody'} steps (A's push dropped by B's gate: ${bWhileHeld.remote == null})`;
			// THE ANSWERS, in the variant's order
			let aAnswered = null;
			if (variant === 'hostfirst') {
				await h.eventually(() => aAsked(), (v) => v === true, `${label} premise: A is asked too (both hold work)`, 20000);
				aAnswered = await answerA();
				await A.page.waitForTimeout(1500);
			}
			if (merge) {
				const bShare = B.page.locator('#editor-chrome').getByRole('button', { name: 'Share', exact: true }).first();
				const bAsked = await bShare.waitFor({ state: 'visible', timeout: 15000 }).then(() => true, () => false);
				if (bAsked) await bShare.click().catch(() => {});
				h.check(bAsked, `${label} premise: B is asked share-or-stash in its editor, and answers Share`);
			} else {
				const dismiss = B.page.locator('#confirm-dialog-dismiss');
				const bAsked = await dismiss.waitFor({ state: 'visible', timeout: 15000 }).then(() => true, () => false);
				if (bAsked) await dismiss.click().catch(() => {});
				h.check(bAsked, `${label} premise: B is put the connect decision, and presses Dismiss changes`);
			}
			if (variant === 'merge') {
				await h.eventually(() => aAsked(), (v) => v === true, `${label} premise: A is asked too (both hold work)`, 20000);
				aAnswered = await answerA();
			}
			if (merge) h.check(aAnswered === true, `${label} premise: A answers Share (the toast's own action)`);
			// Dismiss banks the backup first (persistSession), then releases: the gate ends a moment after the press
			let released = false;
			for (const t1 = Date.now(); Date.now() - t1 < 15000 && !released; ) {
				released = (await bHolds()) === false;
				if (!released) await B.page.waitForTimeout(300);
			}
			h.check(released, `${label} premise: B's gate released A`);
			// A's world reaches B
			let bHas = false;
			for (const t1 = Date.now(); Date.now() - t1 < 20000 && !bHas; ) {
				bHas = (await B.page.evaluate((u) => {
					/** @type {any} */ let g;
					window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
					return !!g?.getObjectByProperty('uuid', u);
				}, ids.ball).catch(() => false)) === true;
				if (!bHas) await B.page.waitForTimeout(400);
			}
			h.check(bHas, `${label} premise: A's world reaches B once the gates are answered`);
			// THE ROW: before B presses Play, B knows A steps
			let bKnows = null;
			for (const t1 = Date.now(); Date.now() - t1 < 10000; ) {
				bKnows = await state(B);
				if (bKnows.remote === A.id) break;
				await B.page.waitForTimeout(400);
			}
			console.log(`  [${label}] released, in its editor: B believes ${bKnows?.remote === A.id ? 'A' : bKnows?.remote ?? 'nobody'} steps`);
			matrix[`${label} B released`] = `believes ${bKnows?.remote === A.id ? 'A' : bKnows?.remote ?? 'nobody'} steps`;
			h.check(bKnows?.remote === A.id && !bKnows?.sim, `${label}: released, B knows A steps the run before it presses Play (remoteSimulating ${bKnows?.remote ?? 'null'})`);
			// B presses Play: it adopts A's run, ONE world, A keeps it (no 29-F race). A race the lower id wins inside one
			// recorder sample is invisible to the rows, but whoever yields says so (29-F's "is simulating too" notice)
			const yields = (P) =>
				sub(P.page, `return (get(s.notifications) ?? []).filter((n) => /is simulating too/.test(String(n?.text ?? ''))).length`).catch(() => null);
			const yieldsBefore = [await yields(A), await yields(B)];
			await play(B);
			await B.page.waitForTimeout(6000);
			const aP = await state(A);
			const bP = await state(B);
			const bRows = await rows(B);
			const moving = movingAt(bRows, bRows[bRows.length - 1]?.t ?? 0);
			const yieldsAfter = [await yields(A), await yields(B)];
			const yielded = yieldsAfter.some((n, i) => n == null || yieldsBefore[i] == null || n > yieldsBefore[i]);
			const tPlay = bRows.find((r) => r.play)?.t ?? Infinity;
			const bStepped = bRows.some((r) => r.t >= tPlay && r.sim === true); // a race the lower id won still shows here
			const aRows = await rows(A);
			const from = aRows.findIndex((r) => r.sim === true);
			const raced = from === -1 || aRows.slice(from).some((r) => r.sim === false); // A's run ended at some point
			console.log(`  [${label}] B in Play: A ${JSON.stringify(aP)}; B ${JSON.stringify(bP)}; moving on B ${moving}; A ever stopped stepping ${raced}; B ever stepped ${bStepped}; a yield notice ${yielded}`);
			matrix[`${label} B then plays`] = `steppers ${[aP, bP].filter((r) => r.sim).length} (${aP.sim ? 'A' : bP.sim ? 'B' : 'nobody'}), B watches ${bP.remote === A.id ? 'A' : bP.remote ?? 'nobody'}, moving on B ${moving}`;
			h.check(bP.play === true && !bP.sim && !bStepped, `${label}: B in Play does not start a world of its own (stepped at any point: ${bStepped})`);
			h.check(aP.sim === true && bP.remote === A.id, `${label}: one world: A still steps it and B watches A (A sim ${aP.sim}, B watches ${bP.remote ?? 'null'})`);
			h.check(!raced && !yielded, `${label}: no 29-F race (A never stopped stepping: ${!raced}; nobody yielded: ${!yielded}, A ${yieldsBefore[0]} -> ${yieldsAfter[0]}, B ${yieldsBefore[1]} -> ${yieldsAfter[1]})`);
			h.check(moving, `${label}: the bouncer moves on B (A's run, B in Play)`);
			for (const P of [A, B]) h.check(h.pageErrors(P).length === 0, `${label}: no page error on ${P.name}`);
			await B.ctx.close().catch(() => {});
			await A.ctx.close().catch(() => {});
		}
	}

	console.log(`\nINFO the measured times (s after the owner went; notice bound ${NOTICE.text})`);
	console.log(`INFO   bound (a) noticed <= ${(NOTICE.ms / 1000).toFixed(1)} s after the owner went; bound (b) moving again <= ${RESUME_MS / 1000} s after noticing`);
	console.log('INFO   case                         peer  (a) noticed  (b) moving again  steps from  verdict');
	for (const r of TIMES)
		console.log(`INFO   ${r.label.padEnd(28)} ${r.peer.padEnd(5)} ${String(r.notice).padStart(11)}  ${String(r.resume).padStart(16)}  ${String(r.steps).padStart(10)}  ${r.ok ? 'ok' : 'MISSED'}`);
	console.log(`\n=== the matrix  [suite +${Math.round((Date.now() - SUITE_T0) / 1000)} s]`);
	for (const [k, v] of Object.entries(matrix)) console.log(`  ${k.padEnd(36)} ${v}`);
	await h.finish(browser);
});
