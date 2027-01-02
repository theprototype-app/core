// 35 TARGET TOSS — throw balls at tin cans, swinging targets, pop-ups and a moving cart.
// A CORE module (the towers precedent: it reaches core internals through PRIMED dynamic imports),
// dormant in every scene that does not carry the `Target Toss game` marker object.
//
// 36 (U10) THE RULES are the "Target Toss rules" behaviour on the Main graph
// (scripts/templates/rules/target-toss.rules.js): the stage table, what a hit is worth, combos,
// when a stage is cleared, stars, and the menu buttons. This file is the ENGINE they drive through
// the `toss` piece: `kit.toss.setStage(def)` (deal it), `setVars` (the replicated state the
// targets/HUD draw from), and the events `toss.hit` / `toss.timeUp`.
//
// WHO DECIDES (golden rule 8): ONE authority — the physics initiator, else the lowest peer id —
// deals the balls and cans (transient duplicates of the templates parked under the floor) and
// measures hits ~every frame; the rules (on the kit's authority, the same peer) score them. Everything
// else is DERIVED per peer: the swinging/pop-up/cart targets are module EFFECTS (kinematic, a pure
// function of the clock and the replicated game variables), the HUD words come from one value
// node. Two messages: `throw` (a desktop charge-throw forwarded to the authority) and `fx` (the
// authority's hit moment, so every peer bursts and plays the sound where it happened).
//
// THROWING: VR grabs a ball from the shelf with the grip and throws it (core's grip release
// velocity). Desktop: grab a ball the same way, or HOLD the mouse to charge and RELEASE to throw
// one from the shelf along the view — the authority moves a resting ball to your hand and gives
// it the velocity (physics.applyThrow, the peer-throw path).

import {
	POPUP_COUNT, SWING_COUNT, BALL_SLOTS, pyramid, canCount, targetCount, starsText, formatTime, popupsUp, swingOffset, cartOffset
} from './stages.js';
/** the stage buttons the rules' inputs answer (the template wires them) */
const STAGE_COUNT = 5;

const MARKER = 'Target Toss game';
const BALL_TEMPLATE = 'Ball template';
const CAN_TEMPLATE = 'Can template';
const SHELF = 'Ball shelf';
/** the hit test: a ball this close to a target's centre, moving at least this fast */
const HIT_RADIUS = { swing: 0.42, popup: 0.36, cart: 0.5 };
const HIT_SPEED = 1.2;
/** a ball off the shelf that has rested this long (or fell out of the world) goes back */
const BALL_RETURN_AFTER = 1.6;
/** the desktop charge: full power after this many seconds */
const CHARGE_FULL = 0.9;
const THROW_MIN = 6.5;
const THROW_MAX = 16;
/** game variables (the replicated game singleton), written by the authority only */
const V = {
	stage: 'ttStage',
	def: 'ttDef', // the stage definition the rules handed over (an object)
	status: 'ttStatus', // 0 none, 1 playing, 2 won, 3 lost
	dealt: 'ttDealt',
	cans: 'ttCans', // cans still on the tables
	swing: 'ttSwing', // bitmask of swinging targets hit
	pops: 'ttPops', // pop-ups hit
	popDown: 'ttPopDown', // slot * 16 + bitmask of pop-ups knocked down in this slot
	cart: 'ttCart', // cart hits
	combo: 'ttCombo',
	stars: 'ttStars',
	time: 'ttTime', // finishing time, tenths
	score: 'ttScore'
};
const STATUS = { none: 0, playing: 1, won: 2, lost: 3 };

// what the nodes in `provides` call: filled by register(), which runs right after core reads the list
/** @type {Record<string, any>} */
const live = {};

export default {
	id: 'targettoss',
	name: 'Target Toss',
	version: '2.0.0',
	description: 'The Target Toss game: throw balls at tin-can pyramids, swinging targets, pop-ups and a moving cart. Five stages, combos, stars saved on this device.',

	sdk: 2,
	// the nodes this module adds; their run-time parts are set on `live` in register()
	provides: {
		nodes: [
			{
				type: 'tossinfo',
				group: 'Target Toss',
				label: 'Target Toss info',
				def: {
					outputs: { out: { id: 'out', type: 'any' } },
					params: { read: 'title', level: 1 },
					controls: [
						{ key: 'read', kind: 'select', options: ['title', 'targets', 'progress', 'score', 'combo', 'clock', 'charge', 'hint', 'result', 'resultStars', 'resultLine', 'best', 'levelStars', 'menuLine'] },
						{ key: 'level', kind: 'range', min: 1, max: STAGE_COUNT, step: 1 }
					],
					// an EMPTY string would reach HUD Text as an empty format, which prints the value ("0"); a space draws nothing
					eval: (/** @type {any} */ _inputs, /** @type {any} */ params) => {
						const out = live.info?.(params);
						return { out: out === '' ? ' ' : out };
					}
				}
			},
			{
				type: 'tossswing',
				group: 'Target Toss',
				label: 'Swinging target',
				def: {
					params: { index: 1 },
					controls: [{ key: 'index', kind: 'range', min: 1, max: SWING_COUNT, step: 1 }],
					run: (/** @type {any} */ _inputs, /** @type {any} */ params, /** @type {any} */ { object, base, time }) => live.tossswing?.(object, base, params, time)
				}
			},
			{
				type: 'tosspopup',
				group: 'Target Toss',
				label: 'Pop-up target',
				def: {
					params: { index: 1 },
					controls: [{ key: 'index', kind: 'range', min: 1, max: POPUP_COUNT, step: 1 }],
					run: (/** @type {any} */ _inputs, /** @type {any} */ params, /** @type {any} */ { object, base, time }) => live.tosspopup?.(object, base, params, time)
				}
			},
			{
				type: 'tosscart',
				group: 'Target Toss',
				label: 'Moving cart',
				def: {
					params: {},
					controls: [],
					run: (/** @type {any} */ _inputs, /** @type {any} */ params, /** @type {any} */ { object, base, time }) => live.tosscart?.(object, base, params, time)
				}
			}
		]
	},
	/** @param {any} api */
	register(api) {
		/** @type {any} */ let gs = null;
		/** @type {any} */ let actions = null;
		/** @type {any} */ let phys = null;
		/** @type {any} */ let transient = null;
		/** @type {any} */ let stores = null;
		Promise.all([
			import('../../lib/gameState'),
			import('../../lib/objectActions'),
			import('../../lib/physics'),
			import('../../lib/transientObjects'),
			import('svelte/store')
		]).then(([a, b, c, d, e]) => {
			gs = a;
			actions = b;
			phys = c;
			transient = d;
			stores = e;
		});
		const THREE = api.THREE;
		const kit = api.kit;
		kit.score.useGame('targettoss');

		/** authority-local: the cans already reported down, the last hit time, per-ball rest timers */
		/** @type {Set<string>} */ const scored = new Set();
		/** @type {Map<string, number>} */ const restSince = new Map();
		/** @type {Map<string, number>} */ const lastHitAt = new Map();
		let judgedRound = -1;
		let announcedRound = -1;
		let finishedRound = -1;
		/** desktop charge (local) */
		let chargeStart = 0;
		let charging = false;

		const group = () => api.objectsGroup();
		/** @param {string} name */
		const byName = (name) => group()?.getObjectByName(name) ?? null;
		const active = () => !!byName(MARKER);
		/** @param {string} name @param {number=} fallback */
		const v = (name, fallback = 0) => {
			const n = Number(api.game.getVar(name, fallback));
			return Number.isFinite(n) ? n : fallback;
		};
		/** @param {string} name @param {number} value */
		const setV = (name, value) => {
			if (v(name, NaN) !== value) api.game.setVar(name, value);
		};
		/** the stage in play: the definition the rules handed over (`kit.toss.setStage`) */
		const stage = () => {
			const def = api.game.getVar(V.def, null);
			return def && typeof def === 'object' && Number(def.id) === v(V.stage, 0) ? def : null;
		};
		const phase = () => String(kit.round.phase?.() ?? '');
		const roundNo = () => Number(kit.round.number?.() ?? 0) || 0;
		const elapsed = () => Number(kit.round.elapsed?.() ?? 0) || 0;
		const now = () => performance.now() / 1000;

		/** @param {any} object */
		const worldBox = (object) => {
			object.updateMatrixWorld(true);
			return new THREE.Box3().setFromObject(object);
		};
		/** @param {any} object @returns {number[]} */
		const worldPos = (object) => {
			object.updateMatrixWorld(true);
			const p = new THREE.Vector3().setFromMatrixPosition(object.matrixWorld);
			return [p.x, p.y, p.z];
		};
		/** live transient copies of a template @param {string} template */
		const copiesOf = (template) =>
			(group()?.children ?? []).filter(
				(/** @type {any} */ c) => c.userData?.transient && String(c.name ?? '').replace(/ copy$/, '') === template
			);
		const balls = () => copiesOf(BALL_TEMPLATE);
		const cans = () => copiesOf(CAN_TEMPLATE);

		const authority = () => {
			if (!phys || !stores) return false;
			if (stores.get(phys.simulating)) return phys.isInitiator();
			if (stores.get(phys.remoteSimulating)) return false;
			const me = api.peerId();
			if (!me) return true;
			const ids = [me, ...api.peerIds()].filter(Boolean).sort();
			return ids[0] === me;
		};
		const stepping = () => !!(phys && stores && stores.get(phys.simulating) && phys.isInitiator());

		// ---- the stage lifecycle (authority) ------------------------------------------------
		const clearCopies = () => {
			if (!transient || !phys) return;
			for (const o of [...balls(), ...cans()]) {
				phys.physicsRemoveBody?.(o.uuid);
				transient.removeTransientObject(o.uuid);
			}
		};
		// ---- the engine piece the rules drive -------------------------------------------------
		const toss = api.kit.provide(
			{
				piece: 'toss',
				group: 'Target Toss (engine)',
				calls: [
					{ name: 'setStage', kind: 'action', label: 'Set the stage up', doc: 'The stage definition to deal (cans on their tables, swingers, pop-ups, the cart). Every peer draws from it.', args: [{ key: 'stage', type: 'object' }], node: false },
					{ name: 'setVars', kind: 'action', label: 'Write the stage state', doc: 'Writes these fields (stage, status, cans, swing, pops, popDown, cart, combo, stars, time, score) into the replicated game variables.', args: [{ key: 'patch', type: 'object' }], node: false },
					{ name: 'tell', kind: 'action', label: 'Tell every player', doc: 'A banner on every screen.', args: [{ key: 'text', type: 'string' }, { key: 'sub', type: 'string' }], node: false },
					{ name: 'vars', kind: 'value', label: 'The stage state', vtype: 'any', node: false },
					{ name: 'hit', kind: 'event', label: 'On a target going down', node: false },
					{ name: 'timeUp', kind: 'event', label: 'On the clock running out', node: false }
				]
			},
			{
				setStage: (/** @type {any} */ def) => {
					if (!def || typeof def !== 'object') return;
					api.game.setVar(V.def, JSON.parse(JSON.stringify(def)));
					setV(V.dealt, -1);
					scored.clear();
					restSince.clear();
					lastHitAt.clear();
				},
				setVars: (/** @type {any} */ patch) => {
					for (const [k, value] of Object.entries(patch ?? {})) {
						const name = /** @type {any} */ (V)[k];
						const n = Number(value);
						if (name && k !== 'def' && Number.isFinite(n)) setV(name, n);
					}
					if (Number(patch?.status) === 0) clearCopies();
				},
				tell: (/** @type {any} */ text, /** @type {any} */ sub) => {
					const msg = { op: 'tell', text: String(text ?? ''), sub: String(sub ?? '') };
					api.send(msg);
					tellHere(msg);
				},
				vars: () => Object.fromEntries(Object.entries(V).filter(([k]) => k !== 'def').map(([k, name]) => [k, v(name)]))
			}
		);
		/** @param {any} msg */
		const tellHere = (msg) => {
			if (msg?.text) api.announce(String(msg.text), { sub: String(msg.sub ?? ''), ms: 2400, color: '#ffd45e' });
		};
		/** the rules node on Main (the suites call its methods) */
		const rulesNode = () => api.flow.nodes('behaviour').find((/** @type {any} */ n) => /Target Toss rules/.test(String(n.data?.name ?? n.data?.label ?? '')))?.id ?? null;
		/** @param {string} method @param {any[]} args */
		const callRules = async (method, ...args) => {
			const m = await import('../../lib/behaviours/app.js');
			return m.behavioursDebug?.().call(rulesNode(), method, ...args);
		};

		/** @param {string} templateName @param {number[]} at */
		const spawnCopy = (templateName, at) => {
			const template = byName(templateName);
			if (!template || !actions || !phys) return null;
			const clone = actions.duplicateObject(template.uuid, { select: false, history: false, transient: true, at });
			if (clone) phys.physicsAddBody(clone.uuid);
			return clone;
		};
		/** the shelf slot positions (world) */
		const shelfSlots = () => {
			const shelf = byName(SHELF);
			if (!shelf) return BALL_SLOTS.map((x) => [x, 1.12, 1.8]);
			const b = worldBox(shelf);
			const cx = (b.min.x + b.max.x) / 2;
			const cz = (b.min.z + b.max.z) / 2;
			return BALL_SLOTS.map((x) => [cx + x, b.max.y + 0.115, cz]);
		};
		/** deal the stage: the cans on their tables, six balls on the shelf (initiator only) */
		/** @param {any} s @param {number} round */
		const deal = (s, round) => {
			if (!stepping()) return false;
			clearCopies();
			for (const stack of s.cans) {
				const table = byName(stack.table);
				if (!table) continue;
				const b = worldBox(table);
				for (const p of pyramid(stack.rows, (b.min.x + b.max.x) / 2, b.max.y, (b.min.z + b.max.z) / 2)) spawnCopy(CAN_TEMPLATE, p);
			}
			for (const p of shelfSlots()) spawnCopy(BALL_TEMPLATE, p);
			setV(V.dealt, round);
			setV(V.cans, canCount(s));
			return true;
		};

		// ---- the judge (authority, the stepping peer) ----------------------------------------
		/** a target went down: the moment on every screen, the rules score it (authority copy)
		 * @param {string} kind @param {number} index @param {number[]} at @param {number} [slot] */
		const reportHit = (kind, index, at, slot = -1) => {
			const fx = { op: 'fx', kind, at };
			api.send(fx);
			moment(fx);
			toss.emit('hit', { kind, index, at, slot });
		};
		/** @param {any} s */
		const judge = (s) => {
			if (!stepping()) return;
			const bodies = new Map((phys.physicsDebug?.() ?? []).map((/** @type {any} */ b) => [b.uuid, b]));
			const t = now();
			// the cans: on a table = inside its box in x/z and above its top; anything else is down
			const tables = s.cans.map((/** @type {any} */ c) => byName(c.table)).filter(Boolean).map((/** @type {any} */ o) => worldBox(o));
			let standing = 0;
			/** @type {number[][]} */ const down = [];
			for (const can of cans()) {
				const p = can.position;
				const on = tables.some((/** @type {any} */ b) => p.x >= b.min.x - 0.02 && p.x <= b.max.x + 0.02 && p.z >= b.min.z - 0.02 && p.z <= b.max.z + 0.02 && p.y > b.max.y);
				// a can knocked OVER counts as down too (lying on the table is not standing)
				const q = can.quaternion;
				const upright = 1 - 2 * (q.x * q.x + q.z * q.z) > 0.6;
				if (on && upright && !scored.has(can.uuid)) standing++;
				else if (!scored.has(can.uuid)) {
					scored.add(can.uuid);
					down.push([p.x, p.y, p.z]);
				}
			}
			// what still stands is a measurement; the rules score each can that went down
			setV(V.cans, standing);
			down.forEach((at, i) => reportHit('can', i, at));
			// the balls: hits on the moving targets, and the return to the shelf
			const slots = shelfSlots();
			const live = balls();
			/** @type {Set<number>} */ const taken = new Set();
			for (const ball of live) {
				const p = ball.position;
				const b = bodies.get(ball.uuid);
				const lv = b?.linvel;
				const speed = lv ? Math.hypot(lv.x, lv.y, lv.z) : 0;
				const held = !!b?.hold;
				// which slot is this ball resting in?
				const slot = slots.findIndex((q) => Math.hypot(p.x - q[0], p.z - q[2]) < 0.14 && Math.abs(p.y - q[1]) < 0.12);
				if (slot >= 0) taken.add(slot);
				if (speed >= HIT_SPEED && !held) hitTest(s, ball, [p.x, p.y, p.z]);
				// back to the shelf: out of the world, or resting off the shelf
				if (slot >= 0 || held) {
					restSince.delete(ball.uuid);
					continue;
				}
				if (p.y < -1.5) restSince.set(ball.uuid, -99);
				else if (speed < 0.35) {
					if (!restSince.has(ball.uuid)) restSince.set(ball.uuid, t);
				} else restSince.delete(ball.uuid);
				const since = restSince.get(ball.uuid);
				if (since !== undefined && t - since >= BALL_RETURN_AFTER) {
					restSince.delete(ball.uuid);
					phys.physicsRemoveBody?.(ball.uuid);
					transient.removeTransientObject(ball.uuid);
				}
			}
			// refill empty slots up to six balls
			let count = balls().length;
			for (let i = 0; i < slots.length && count < slots.length; i++) {
				if (taken.has(i)) continue;
				const q = slots[i];
				const blocked = balls().some((/** @type {any} */ o) => Math.hypot(o.position.x - q[0], o.position.y - q[1], o.position.z - q[2]) < 0.24);
				if (blocked) continue;
				spawnCopy(BALL_TEMPLATE, q);
				count++;
			}
		};
		/** @param {any} s */
		const remaining = (s) => {
			const swingLeft = Math.max(0, s.swing - bitCount(v(V.swing) & ((1 << s.swing) - 1)));
			return v(V.cans) + swingLeft + Math.max(0, s.popups - v(V.pops)) + Math.max(0, s.cart - v(V.cart));
		};
		/** @param {number} n */
		const bitCount = (n) => {
			let c = 0;
			for (let k = n >>> 0; k; k >>>= 1) c += k & 1;
			return c;
		};
		/** @param {any} s @param {any} ball @param {number[]} p */
		const hitTest = (s, ball, p) => {
			const t = now();
			/** @param {string} key */
			const cooled = (key) => t - (lastHitAt.get(key) ?? -99) > 0.6;
			// swinging targets
			const swungMask = v(V.swing);
			for (let i = 0; i < Math.min(s.swing, SWING_COUNT); i++) {
				if (swungMask & (1 << i)) continue;
				const o = byName('Swing target ' + (i + 1));
				if (!o) continue;
				const c = worldPos(o);
				if (Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) > HIT_RADIUS.swing) continue;
				reportHit('swing', i, c);
			}
			// pop-ups: only the ones up right now
			if (s.popups && v(V.pops) < s.popups) {
				const { slot, up } = popupsUp(s, roundNo(), elapsed());
				const downWord = v(V.popDown);
				const downMask = Math.floor(downWord / 64) === slot ? downWord % 64 : 0;
				for (const i of up) {
					if (downMask & (1 << i)) continue;
					const o = byName('Popup target ' + (i + 1));
					if (!o) continue;
					const c = worldPos(o);
					if (Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) > HIT_RADIUS.popup) continue;
					reportHit('popup', i, c, slot);
					break;
				}
			}
			// the cart
			if (s.cart && v(V.cart) < s.cart && cooled('cart')) {
				const o = byName('Cart target');
				if (o) {
					const c = worldPos(o);
					if (Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) <= HIT_RADIUS.cart) {
						lastHitAt.set('cart', t);
						reportHit('cart', 0, c);
					}
				}
			}
			void ball;
		};
		// ---- the moments (every peer) ---------------------------------------------------------
		/** @param {any} fx */
		const moment = (fx) => {
			const at = Array.isArray(fx?.at) ? fx.at : [0, 1, 0];
			const kind = String(fx?.kind ?? 'can');
			api.effects?.burst?.(at, { kind: kind === 'can' ? 'sparks' : 'confetti', count: kind === 'can' ? 28 : 56, color: kind === 'cart' ? '#ffd45e' : '' });
			api.playSound?.(kind === 'can' ? 'hit' : kind === 'cart' ? 'coin' : 'ring', at);
			api.hapticPattern?.('tap');
		};
		api.onMessage((/** @type {any} */ msg) => {
			if (!active()) return;
			if (msg?.op === 'fx') moment(msg);
			else if (msg?.op === 'tell') tellHere(msg);
			else if (msg?.op === 'throw' && stepping()) doThrow(msg);
		});
		const watchPhases = () => {
			const s = stage();
			const g = gs && stores ? stores.get(gs.gameState) : null;
			const p = phase();
			const r = roundNo();
			if (s && (p === 'intro' || p === 'playing') && announcedRound !== r) {
				announcedRound = r;
				finishedRound = -1;
				api.announce('Stage ' + s.id + ' · ' + s.name, { sub: s.intro, ms: 3600, color: '#ffd45e' });
				api.playSound?.('whistle');
			}
			if (s && g?.state === 'over' && finishedRound !== r) {
				finishedRound = r;
				if (v(V.status) === STATUS.won) {
					api.playSound?.('levelup');
					api.hapticPattern?.('success');
					const shelf = byName(SHELF);
					const at = shelf ? worldPos(shelf) : [0, 1.5, 0];
					api.effects?.burst?.([at[0], at[1] + 1.2, at[2] - 3], { kind: 'confetti', count: 96 });
				} else {
					api.playSound?.('fail');
					api.hapticPattern?.('fail');
				}
			}
		};

		// ---- desktop charge-throw -------------------------------------------------------------
		/** @param {any} msg {pos, dir, speed} */
		const doThrow = (msg) => {
			if (!phys?.applyThrow) return;
			const pos = msg.pos;
			const dir = msg.dir;
			if (!Array.isArray(pos) || !Array.isArray(dir)) return;
			const speed = Math.max(THROW_MIN, Math.min(THROW_MAX, Number(msg.speed) || THROW_MIN));
			const bodies = new Map((phys.physicsDebug?.() ?? []).map((/** @type {any} */ b) => [b.uuid, b]));
			const slots = shelfSlots();
			// a ball resting in a shelf slot, not held
			const ball = balls().find((/** @type {any} */ o) => {
				const b = bodies.get(o.uuid);
				if (b?.hold) return false;
				return slots.some((q) => Math.hypot(o.position.x - q[0], o.position.z - q[2]) < 0.16 && Math.abs(o.position.y - q[1]) < 0.15);
			});
			if (!ball) return;
			phys.applyThrow({ uuid: ball.uuid, pos, rot: [0, 0, 0], linvel: [dir[0] * speed, dir[1] * speed + 0.6, dir[2] * speed], angvel: [0, 0, 0] });
		};
		const canCharge = () => active() && api.isPlaying() && !api.isVR() && phase() === 'playing';
		/** does the crosshair point at a ball close enough to grab? (then the grab owns the press) */
		const aimingAtBall = () => {
			const rc = api.pointerRay?.();
			if (!rc) return false;
			const hits = rc.intersectObjects(balls(), true);
			return hits.length > 0 && hits[0].distance < 2.2;
		};
		/** @param {MouseEvent} e */
		const onDown = (e) => {
			// a press on the HUD or the menu is not a throw: only a press on the viewport canvas
			const target = /** @type {any} */ (e.target);
			if (e.button !== 0 || target?.tagName !== 'CANVAS' || !canCharge() || aimingAtBall()) return;
			charging = true;
			chargeStart = now();
		};
		/** @param {MouseEvent} e */
		const onUp = (e) => {
			if (e.button !== 0 || !charging) return;
			charging = false;
			if (!canCharge()) return;
			throwNow(Math.min(1, (now() - chargeStart) / CHARGE_FULL));
		};
		/** throw one ball from the shelf along the view @param {number} power 0..1 */
		const throwNow = (power) => {
			const rc = api.pointerRay?.();
			if (!rc) return false;
			const o = rc.ray.origin;
			const d = rc.ray.direction;
			const msg = {
				op: 'throw',
				pos: [o.x + d.x * 0.45, o.y + d.y * 0.45 - 0.12, o.z + d.z * 0.45],
				dir: [d.x, d.y, d.z],
				speed: THROW_MIN + (THROW_MAX - THROW_MIN) * power
			};
			api.playSound?.('whoosh');
			if (stepping()) doThrow(msg);
			else api.send(msg);
			return true;
		};
		api.listen(window, 'mousedown', onDown, true);
		api.listen(window, 'mouseup', onUp, true);

		// ---- the moving targets: module effects (kinematic, LOCAL pose per peer) ---------------
		const HIDDEN_DROP = 30;
		live.tossswing = (/** @type {any} */ object, /** @type {any} */ base, /** @type {any} */ data, /** @type {number} */ time) => {
			const s = stage();
			const i = Math.max(0, (Number(data?.index) || 1) - 1);
			const pos = base?.pos ?? [0, 0, 0];
			const rot = base?.rot ?? [0, 0, 0];
			const on = !!s && i < s.swing && !(v(V.swing) & (1 << i)) && v(V.status) === STATUS.playing;
			const off = swingOffset(i, time, s?.swingSpeed ?? 1);
			object.position.set(pos[0] + off.x, (on ? pos[1] : pos[1] - HIDDEN_DROP) + off.y, pos[2]);
			object.rotation.set(rot[0], rot[1], rot[2] + off.rz);
		};
		live.tosspopup = (/** @type {any} */ object, /** @type {any} */ base, /** @type {any} */ data) => {
			const s = stage();
			const i = Math.max(0, (Number(data?.index) || 1) - 1);
			const pos = base?.pos ?? [0, 0, 0];
			let up = false;
			if (s && s.popups && v(V.status) === STATUS.playing && phase() === 'playing' && v(V.pops) < s.popups) {
				const { slot, up: ups } = popupsUp(s, roundNo(), elapsed());
				const downWord = v(V.popDown);
				const downMask = Math.floor(downWord / 64) === slot ? downWord % 64 : 0;
				up = ups.includes(i) && !(downMask & (1 << i));
			}
			object.position.set(pos[0], up ? pos[1] : pos[1] - 1.1, pos[2]);
		};
		live.tosscart = (/** @type {any} */ object, /** @type {any} */ base, /** @type {any} */ data, /** @type {number} */ time) => {
			const s = stage();
			const pos = base?.pos ?? [0, 0, 0];
			const on = !!s && s.cart > 0 && v(V.status) === STATUS.playing;
			const done = on && v(V.cart) >= s.cart;
			const x = cartOffset(time, s?.cartSpeed || 0.7);
			object.position.set(pos[0] + x, on ? pos[1] - (done ? 0.6 : 0) : pos[1] - HIDDEN_DROP, pos[2]);
			void data;
		};

		// ---- the HUD's words ----------------------------------------------------------------
		/** @param {any} data */
		const info = (data) => {
			const read = String(data?.read ?? 'title');
			const s = stage();
			const table = kit.levels.table?.() ?? [];
			if (read === 'levelStars') {
				const row = table.find((/** @type {any} */ r) => r.id === String(Number(data?.level) || 0));
				if (!row) return '';
				return row.locked ? 'Locked' : starsText(row.stars);
			}
			if (read === 'menuLine') {
				const total = table.reduce((/** @type {number} */ a, /** @type {any} */ r) => a + (r.stars || 0), 0);
				return 'Stars earned: ' + total + ' / ' + (table.length || STAGE_COUNT) * 3;
			}
			if (read === 'charge') return charging ? Math.min(1, (now() - chargeStart) / CHARGE_FULL) : 0;
			// LOCAL words: a headset grips and throws, a desktop holds and releases
			if (read === 'hint') return api.isVR() ? 'Grip a ball · throw it' : 'Hold to charge · release to throw · Esc menu';
			if (!s) return read === 'progress' ? 0 : '';
			switch (read) {
				case 'title':
					return 'Stage ' + s.id + ' · ' + s.name;
				case 'targets': {
					/** @type {string[]} */ const parts = [];
					const nc = canCount(s);
					if (nc) parts.push('Cans ' + (nc - v(V.cans)) + '/' + nc);
					if (s.swing) parts.push('Swingers ' + bitCount(v(V.swing) & ((1 << s.swing) - 1)) + '/' + s.swing);
					if (s.popups) parts.push('Pop-ups ' + v(V.pops) + '/' + s.popups);
					if (s.cart) parts.push('Cart ' + v(V.cart) + '/' + s.cart);
					return parts.join(' · ');
				}
				case 'progress': {
					const all = targetCount(s);
					return all ? 1 - remaining(s) / all : 0;
				}
				case 'score':
					return 'Score ' + v(V.score);
				case 'combo': {
					const c = v(V.combo);
					return c >= 2 && elapsed() - lastComboSeen() <= 2.5 ? 'Combo x' + c : ' ';
				}
				case 'clock':
					return formatTime(Number(kit.round.remaining?.() ?? 0));
				case 'result':
					return v(V.status) === STATUS.won ? 'Stage cleared!' : 'Time is up';
				case 'resultStars':
					return starsText(v(V.status) === STATUS.won ? v(V.stars) : 0);
				case 'resultLine':
					return v(V.status) === STATUS.won
						? 'Score ' + v(V.score) + '  ·  time ' + formatTime(v(V.time) / 10) + ' of ' + formatTime(s.limit)
						: 'Score ' + v(V.score) + '  ·  ' + remaining(s) + ' target' + (remaining(s) === 1 ? '' : 's') + ' left standing';
				case 'best': {
					const best = Number(kit.score.best?.() ?? 0) || 0;
					return best > 0 ? 'Best score on this stage: ' + best : ' ';
				}
				default:
					return '';
			}
		};
		/** the combo label fades when no hit came for a while: every peer tracks when the combo
		 * variable last CHANGED (local), which is close enough for a label */
		let comboSeen = { value: 0, at: -99 };
		const lastComboSeen = () => {
			const c = v(V.combo);
			if (c !== comboSeen.value) comboSeen = { value: c, at: elapsed() };
			return comboSeen.at;
		};
		live.info = info;

		const HELP = [
			'Knock down every target before the clock runs out: tin cans (off the table or over), swinging targets, pop-ups and a moving cart.',
			'VR: grab a ball from the shelf with the grip and throw it. Desktop: HOLD the mouse to charge, RELEASE to throw (or grab a ball and flick it). Touch: drag to aim, HOLD the Throw button to charge, let go to throw.',
			'Hits in quick succession build a COMBO (up to x5). Balls come back to the shelf by themselves.',
			'Stars: clear the stage for one, with half the clock left for three. A star opens the next stage.'
		];
		/** @type {null | (() => void)} */ let helpOff = null;
		/** 36 U8: the touch Throw button — the desktop charge (hold, release) on a button, aimed
		 * by the look drag (the whole screen looks: there is nothing to walk to) */
		/** @type {null | (() => void)} */ let touchOff = null;
		const touchActions = () =>
			api.input?.actions?.(
				[
					{
						id: 'fire',
						label: 'Throw',
						icon: 'fire',
						onPress: () => {
							if (!canCharge()) return;
							charging = true;
							chargeStart = now();
						},
						onRelease: () => {
							if (!charging) return;
							charging = false;
							if (canCharge()) throwNow(Math.min(1, (now() - chargeStart) / CHARGE_FULL));
						}
					}
				],
				{ preset: 'toss' }
			) ?? null;

		// ---- the frame ----------------------------------------------------------------------
		let wasActive = false;
		let spawnMode = '';
		const DESK_SPAWN = [0, 0, 3.25];
		api.registerFrameTask(() => {
			if (!gs || !stores) return;
			const on = active();
			if (on !== wasActive) {
				wasActive = on;
				// the rules set the reach; leaving the game clears it
				if (!on) kit.rules.clearRules();
				if (on && typeof api.game?.setHelp === 'function') helpOff = api.game.setHelp(HELP);
				if (on) touchOff = touchActions();
				if (!on && touchOff) {
					touchOff();
					touchOff = null;
				}
				if (!on && helpOff) {
					helpOff();
					helpOff = null;
				}
			}
			// the scene's spawn (at the counter) is for a headset, where the shelf must be in arm's
			// reach; a desktop player throws from half a metre further back, which keeps the six
			// balls from filling the bottom of a wide desktop view (a LOCAL runtime spawn)
			const want = on && !api.isVR() ? 'desk' : '';
			if (want !== spawnMode) {
				spawnMode = want;
				api.setSpawn?.(want ? DESK_SPAWN : null, 0);
			}
			if (!on) return;
			const s = stage();
			const p = phase();
			if (s && authority() && v(V.status) === STATUS.playing) {
				const r = roundNo();
				if ((p === 'intro' || p === 'playing') && (v(V.dealt, -1) !== r || (stepping() && balls().length === 0))) deal(s, r);
				else if (p === 'playing') judge(s);
				else if ((p === 'lost' || p === 'results') && judgedRound !== r) {
					judgedRound = r;
					toss.emit('timeUp', { round: r });
				}
			}
			watchPhases();
		});
		api.onSceneClear(() => {
			if (helpOff) {
				helpOff();
				helpOff = null;
			}
			if (touchOff) {
				touchOff();
				touchOff = null;
			}
			scored.clear();
			restSince.clear();
			announcedRound = -1;
			finishedRound = -1;
			wasActive = false;
			if (spawnMode) api.setSpawn?.(null);
			spawnMode = '';
		});

		/** the suites' window onto the module */
		/** @type {any} */ (globalThis).__targetToss = {
			stages: () => kit.levels.table?.() ?? [],
			rulesNode,
			vars: () => Object.fromEntries(Object.values(V).map((k) => [k, api.game.getVar(k, null)])),
			authority,
			stepping,
			startStage: (/** @type {number} */ id, /** @type {boolean} */ force = false) => callRules('startStage', id, force),
			toMenu: () => callRules('toMenu'),
			info,
			balls: () => balls().map((/** @type {any} */ o) => ({ uuid: o.uuid, pos: o.position.toArray() })),
			cans: () => cans().map((/** @type {any} */ o) => ({ uuid: o.uuid, pos: o.position.toArray() })),
			/** a scripted throw (power 0..1) along the current view */
			throwNow,
			/** a scripted throw from a point at a point */
			throwAt: (/** @type {number[]} */ from, /** @type {number[]} */ to, /** @type {number} */ speed = 12) => {
				const d = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
				const len = Math.hypot(d[0], d[1], d[2]) || 1;
				const msg = { op: 'throw', pos: from, dir: [d[0] / len, d[1] / len, d[2] / len], speed };
				if (stepping()) doThrow(msg);
				else api.send(msg);
			},
			/** knock every can off its table (the judge then scores them): evidence + suites */
			sweepCans: () => {
				if (!stepping()) return 0;
				let n = 0;
				for (const can of cans()) {
					phys.applyThrow({ uuid: can.uuid, pos: [can.position.x, can.position.y + 0.05, can.position.z + 0.6], rot: [0, 0, 0], linvel: [0, 1, 3], angvel: [0, 0, 0] });
					n++;
				}
				return n;
			},
			/** a suite's short clock: the running stage's limit becomes `seconds` (the kit's time-up) */
			shortenClock: (/** @type {number} */ seconds) => kit.round.configure(2, seconds, 'lose', 2),
			finishNow: (/** @type {boolean} */ won) => {
				const s = stage();
				if (s) return callRules('finish', s, won !== false, false);
			}
		};
	}
};
