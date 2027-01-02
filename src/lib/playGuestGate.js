// A VIEWER PLAYS THE HOST'S GAME — the pure half (imports one leaf, touches no store).
//
// A viewer's `kitreq` and `nodetrigger` are refused by the roles gate, and stay refused. While THIS
// peer is in Play, a refused one gets a second look here. The rule is one sentence: a play guest
// never says what happens, it only says "I touched X". This peer checks the touch against its own
// copy of the world and then runs its own authored consequence (its pickup registry, its own
// graph). Amounts, player ids, respawn times and wiring are never read from the wire.
//
//   NO DEFAULT ALLOW   an unknown message type, kit piece, op or node type is a refusal. The two
//                      tables below name every kit op and every event node there is; the unit
//                      table fails when a new one appears in neither column.
//   REBUILT            what comes out is a NEW message made of the fields named here. Nothing
//                      else a guest put on the message reaches a handler.
//   CHARGED FIRST      every look spends one token of the sender's rate bucket before any scene
//                      read, so a flood costs the cheap path only.
//   STOP               closes the gate at once and empties the retry queue and the contact state.
//
// Wired in playGuest.js (the stores, the scene, the kit); rules decided in the lane's design note.

import { bodyDistance } from './playReach.js';

/** the only message types that ever get the second look */
import { PLAY_GUEST_TYPES } from './playGuestTypes.js';
export { PLAY_GUEST_TYPES };

/** EVERY kit op, `piece.op` -> verdict. `touch` = a registered pickup the sender stands at. */
export const KIT_VERDICTS = /** @type {Record<string, 'touch' | 'deny'>} */ ({
	'pickups.collect': 'touch',
	// the authority's own tick returns a pickup; a guest has nothing to ask
	'pickups.respawn': 'deny',
	'pickups.configureReset': 'deny',
	'pickups.resetPickups': 'deny',
	// the score moves only as this peer's own consequence (a pickup's grant, its own graph)
	'score.add': 'deny',
	'score.set': 'deny',
	'score.reset': 'deny',
	'score.configure': 'deny',
	// round control
	'round.configure': 'deny',
	'round.start': 'deny',
	'round.restart': 'deny',
	'round.go': 'deny',
	'round.pause': 'deny',
	'round.resume': 'deny',
	'round.win': 'deny',
	'round.lose': 'deny',
	'round.extend': 'deny',
	'round.results': 'deny',
	'round.toMenu': 'deny',
	// saved progress and the level table
	'levels.select': 'deny',
	'levels.next': 'deny',
	'levels.complete': 'deny',
	'levels.setMode': 'deny',
	// roadmap 112: the start rule, teams and starts are the game's (a guest is dealt a team like anyone)
	'starts.setRule': 'deny',
	'starts.setTeam': 'deny',
	'starts.setStart': 'deny',
	// gaps G2: a race is the session's own players' (a guest's gate pass needs its own distance check first)
	'race.start': 'deny',
	'race.enter': 'deny',
	'race.gate': 'deny',
	'chase.start': 'deny',
	'chase.stop': 'deny',
	'chase.run': 'deny',
	'chase.back': 'deny', // the authority gives a guest room by itself (chaseHost)
	// the game's own rules
	'rules.setReach': 'deny',
	'rules.setJump': 'deny',
	'rules.setBounds': 'deny',
	'rules.clearRules': 'deny',
	// entities: a spawn happens only when this peer's own graph reaches an authored spawner
	'spawner.spawn': 'deny',
	'spawner.despawn': 'deny',
	'spawner.clear': 'deny',
	'spawner.clearOwned': 'deny',
	'spawner.setTags': 'deny',
	'spawner.setData': 'deny',
	// other players' and entities' rows
	'health.damage': 'deny',
	'health.damageArea': 'deny',
	'health.heal': 'deny',
	'health.revive': 'deny',
	'mover.seek': 'deny',
	'mover.arrive': 'deny',
	'mover.patrol': 'deny',
	'mover.stop': 'deny',
	'mover.knock': 'deny',
	'mover.setSpeed': 'deny',
	'mover.chase': 'deny',
	'mover.halt': 'deny'
});

/** EVERY event node type -> verdict. Only a sensor contact can be checked against the world. */
export const NODE_VERDICTS = /** @type {Record<string, 'enter' | 'exit' | 'deny'>} */ ({
	onenter: 'enter',
	onexit: 'exit',
	// everything else is "run a flow by id": no fact in this peer's world can vouch for it
	ongamestate: 'deny',
	onscreenshape: 'deny', // 2.11: a reading of the sender's own screen, never sent
	onplaystart: 'deny',
	onarea: 'deny', // gaps-logic-nodes: a distance reading on the sender's own device, not a contact this peer saw
	onpageevent: 'deny', // 102b-embed: only this tab's own page fires it, never a peer
	onplaystop: 'deny',
	onrestart: 'deny',
	allplayers: 'deny',
	onclap: 'deny',
	hudbutton: 'deny',
	dialogue: 'deny',
	delay: 'deny',
	onlightning: 'deny', // derived from the scene's storm on every device, never sent
	onbeat: 'deny', // sound-nodes-a: the shared transport's beat, not a contact
	euclid: 'deny', // sound-nodes-a: the same
	sequence: 'deny',
	once: 'deny',
	onclick: 'deny', // a reach-checked click is a later change
	onhover: 'deny',
	ongrab: 'deny',
	keypress: 'deny',
	onhit: 'deny',
	onrest: 'deny',
	ontear: 'deny',
	onbreak: 'deny',
	gamepadbutton: 'deny',
	onpathevent: 'deny',
	animfinished: 'deny',
	animmarker: 'deny',
	onanimstate: 'deny',
	onseqevent: 'deny',
	jointreached: 'deny',
	onimpact: 'deny',
	onstep: 'deny' // world sounds: nothing here can vouch for a step
});

/** how far past a pickup's radius or a sensor's box a body may be (m): the pose stream trails the event */
export const TOUCH_SLACK_M = 1.5;
/** a pose older than this proves nothing (ms) */
export const POSE_MAX_AGE_MS = 2000;
/** a contact stamp may be this old (s), and this far ahead (clock skew) */
export const STAMP_MAX_AGE_S = 5;
export const STAMP_AHEAD_S = 1;
/** a contact refused ONLY for distance waits this long for the sender's next pose (ms), this many per peer */
export const RETRY_MS = 400;
export const RETRY_PER_PEER = 4;
/** request ids remembered per peer (a replayed one is refused wherever the sender stands) */
export const RID_MEMORY = 128;
/** peers the gate keeps state for (an id is whatever a dialler says) */
const PEER_CAP = 64;
/** sensors remembered per peer */
const SENSOR_CAP = 64;

const own = (/** @type {any} */ table, /** @type {string} */ key) => (Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined);
const isVec = (/** @type {any} */ v) => Array.isArray(v) && v.length === 3 && v.every((n) => Number.isFinite(n));

/**
 * Distance (m) from a standing body (the feet..eye segment, straight up) to an axis-aligned box.
 * @param {number[]} eye @param {number} feetY @param {number[]} min @param {number[]} max
 */
export function bodyBoxDistance(eye, feetY, min, max) {
	const top = eye[1];
	const bottom = Math.min(Number.isFinite(feetY) ? feetY : top, top);
	const dx = Math.max(min[0] - eye[0], 0, eye[0] - max[0]);
	const dz = Math.max(min[2] - eye[2], 0, eye[2] - max[2]);
	const dy = Math.max(min[1] - top, 0, bottom - max[1]);
	return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * What the gate reads of this peer's world. Every answer is this peer's own: nothing here comes
 * from the message.
 * @typedef {Object} PlayGuestWorld
 * @property {() => number} now ms (deadlines and ages)
 * @property {(peerId: string) => boolean} isGuest the roles plugin says this peer may play as a guest
 * @property {(peerId: string) => boolean} peerPlaying its play presence
 * @property {(peerId: string) => boolean} sameScene
 * @property {(peerId: string) => boolean} charge one token of its rate bucket; false = over
 * @property {(peerId: string) => {eye: number[], feetY: number, age: number} | null} body the pose held for it (age in ms)
 * @property {(id: string) => {pos: number[], radius: number} | null} pickup a REGISTERED pickup, where it is
 * @property {(nodeId: string, obj: string | null) => {type: string, perPlayer: boolean, sensors: {uuid: string, min: number[], max: number[]}[]} | null} contact
 *   the node and the sensors it hears a PLAYER on (`obj` named: that one or none)
 * @property {(t: number) => number | null} stampAge seconds since a trigger stamp on this peer's clock; null = not comparable
 */

/** @param {PlayGuestWorld} world */
export function createPlayGuestGate(world) {
	/** null = this peer is not in Play: nothing is ever admitted @type {{at: number} | null} */
	let session = null;
	/** per peer, per sensor: is its body inside, and which nodes already heard this visit
	 * @type {Map<string, Map<string, {inside: boolean, enters: Set<string>, exits: Set<string>, last: Map<string, number>, at: number, box: {min: number[], max: number[]} | null}>>} */
	const contacts = new Map();
	/** request ids admitted, per peer. Kept across Stop (a replay in the next Play is still a replay) @type {Map<string, string[]>} */
	const rids = new Map();
	/** contacts waiting for a pose @type {Map<string, {data: any, retry: () => void, until: number}[]>} */
	const waiting = new Map();
	/** the messages on their second and last look @type {WeakSet<object>} */
	const second = new WeakSet();
	/** @type {Record<string, number>} */
	const refusals = Object.create(null);
	const stats = { asked: 0, admitted: 0, refused: 0, queued: 0, retried: 0, left: 0, last: /** @type {string} */ ('') };

	const refuse = (/** @type {string} */ why) => {
		stats.refused++;
		stats.last = why;
		refusals[why] = (refusals[why] ?? 0) + 1;
		return null;
	};
	/** @template T @param {Map<string, T>} map @param {string} key @param {() => T} make */
	const row = (map, key, make) => {
		let v = map.get(key);
		if (v === undefined) {
			if (map.size >= PEER_CAP) map.delete(/** @type {string} */ (map.keys().next().value));
			v = make();
			map.set(key, v);
		}
		return v;
	};

	/** @param {string} peerId @returns {{eye: number[], feetY: number} | string} the body, or why not */
	const bodyOf = (peerId) => {
		const b = world.body(peerId);
		if (!b || !isVec(b.eye) || !Number.isFinite(b.age)) return 'no-pose';
		if (b.age > POSE_MAX_AGE_MS || b.age < -POSE_MAX_AGE_MS) return 'stale-pose';
		return { eye: b.eye, feetY: Number.isFinite(b.feetY) ? b.feetY : b.eye[1] - 1.6 };
	};

	/** @param {string} peerId @param {any} data */
	const touch = (peerId, data) => {
		const rid = data.rid;
		if (typeof rid !== 'string' || !rid || rid.length > 128) return refuse('rid');
		// a node action's request: this peer's own graph asks it itself, with the same id
		if (rid.startsWith('node:')) return refuse('node-rid');
		const id = Array.isArray(data.args) && typeof data.args[0] === 'string' ? data.args[0] : '';
		if (!id || id.length > 64) return refuse('pickup-id');
		const seen = row(rids, peerId, () => /** @type {string[]} */ ([]));
		if (seen.includes(rid)) return refuse('replayed-rid');
		const pickup = world.pickup(id);
		if (!pickup || !isVec(pickup.pos) || !Number.isFinite(pickup.radius)) return refuse('unregistered-pickup');
		const body = bodyOf(peerId);
		if (typeof body === 'string') return refuse(body);
		const d = bodyDistance({ x: pickup.pos[0], y: pickup.pos[1], z: pickup.pos[2] }, { x: body.eye[0], y: body.eye[1], z: body.eye[2] }, body.feetY);
		if (!(d <= Math.max(0, pickup.radius) + TOUCH_SLACK_M)) return refuse('far-pickup');
		seen.push(rid);
		if (seen.length > RID_MEMORY) seen.shift();
		// the registry's score and respawn apply; the taker is the connection
		return { type: 'kitreq', rid, piece: 'pickups', op: 'collect', args: [id], from: peerId };
	};

	/** @param {string} peerId @param {any} data @param {(() => void) | undefined} retry */
	const contact = (peerId, data, retry) => {
		const id = data.id;
		if (typeof id !== 'string' || !id || id.length > 128 || id.includes('#')) return refuse('node-id');
		const t = data.t;
		if (!Number.isFinite(t)) return refuse('stamp');
		if (data.other !== 'player') return refuse('not-the-player');
		const obj = data.obj === undefined || data.obj === null ? null : data.obj;
		if (obj !== null && (typeof obj !== 'string' || !obj || obj.length > 64)) return refuse('obj');
		const age = world.stampAge(t);
		if (age === null || !Number.isFinite(age)) return refuse('clock');
		const sessionAge = (world.now() - /** @type {{at: number}} */ (session).at) / 1000;
		// strictly inside THIS Play: a stamp made before it began is a replay, however fresh
		if (age > STAMP_MAX_AGE_S || age < -STAMP_AHEAD_S || age > sessionAge) return refuse('old-stamp');
		const facts = world.contact(id, obj);
		if (!facts) return refuse('unknown-node');
		const verdict = own(NODE_VERDICTS, String(facts.type));
		if (verdict !== 'enter' && verdict !== 'exit') return refuse('node-type');
		if (facts.perPlayer) return refuse('per-player');
		const sensors = (Array.isArray(facts.sensors) ? facts.sensors : []).filter((s) => s && typeof s.uuid === 'string' && isVec(s.min) && isVec(s.max));
		if (!sensors.length) return refuse('no-sensor');
		const mine = row(contacts, peerId, () => new Map());
		/** @param {string} uuid */
		const visit = (uuid) => {
			let v = mine.get(uuid);
			if (!v) {
				if (mine.size >= SENSOR_CAP) mine.delete(/** @type {string} */ (mine.keys().next().value));
				v = { inside: false, enters: new Set(), exits: new Set(), last: new Map(), at: -Infinity, box: null };
				mine.set(uuid, v);
			}
			return v;
		};
		const out = () => (obj === null ? { type: 'nodetrigger', id, t, other: 'player' } : { type: 'nodetrigger', id, t, other: 'player', obj });
		if (verdict === 'exit') {
			// leaving is being away: no distance, but there must be a visit this node has not closed yet
			for (const s of sensors) {
				const v = mine.get(s.uuid);
				if (!v || !v.enters.size || v.exits.has(id)) continue;
				if (!(t > (v.last.get(id) ?? -Infinity)) || !(t >= v.at)) continue;
				v.inside = false;
				v.exits.add(id);
				v.last.set(id, t);
				v.at = t;
				return out();
			}
			return refuse('no-open-enter');
		}
		const body = bodyOf(peerId);
		if (typeof body === 'string') return refuse(body);
		let near = false;
		for (const s of sensors) {
			if (!(bodyBoxDistance(body.eye, body.feetY, s.min, s.max) <= TOUCH_SLACK_M)) continue;
			near = true;
			const v = visit(s.uuid);
			if (v.inside && v.enters.has(id)) continue; // this node already heard this visit
			if (!(t > (v.last.get(id) ?? -Infinity)) || !(t >= v.at)) continue;
			v.at = t;
			if (!v.inside) {
				v.inside = true;
				v.enters = new Set();
				v.exits = new Set();
			}
			v.box = { min: [s.min[0], s.min[1], s.min[2]], max: [s.max[0], s.max[1], s.max[2]] };
			v.enters.add(id);
			v.last.set(id, t);
			return out();
		}
		if (near) return refuse('already-inside');
		// the pose stream can trail the event: one more look when the sender's next pose lands
		if (retry && !second.has(data)) {
			const list = row(waiting, peerId, () => /** @type {{data: any, retry: () => void, until: number}[]} */ ([]));
			const now = world.now();
			for (let i = list.length - 1; i >= 0; i--) if (now > list[i].until) list.splice(i, 1);
			if (list.length < RETRY_PER_PEER) {
				second.add(data);
				list.push({ data, retry, until: now + RETRY_MS });
				stats.queued++;
				stats.last = 'queued';
				return null;
			}
		}
		return refuse('far-sensor');
	};

	return {
		/** this peer entered Play */
		start() {
			if (!session) session = { at: world.now() };
		},
		/** this peer left Play: closed at once; nothing waits, no visit stays open */
		stop() {
			session = null;
			waiting.clear();
			contacts.clear();
		},
		/** a peer left the session */
		leave(/** @type {string} */ peerId) {
			waiting.delete(peerId);
			contacts.delete(peerId);
			rids.delete(peerId);
		},
		open: () => !!session,
		/**
		 * The second look at a message the roles gate refused. Returns the REBUILT message to apply,
		 * or null (dropped, or kept for one retry: `retry` is then called once, later, and must send
		 * the SAME object through the receive chain again).
		 * @param {string} peerId @param {any} data @param {() => void} [retry]
		 * @returns {any | null}
		 */
		admit(peerId, data, retry) {
			if (!session || !data || typeof data !== 'object' || typeof peerId !== 'string' || !peerId) return null;
			if (!PLAY_GUEST_TYPES.has(data.type)) return null;
			if (!world.isGuest(peerId)) return null;
			const again = second.has(data);
			if (!again) {
				stats.asked++;
				// before any scene read: a flood costs this line
				if (!world.charge(peerId)) return refuse('over-rate');
			}
			if (!world.peerPlaying(peerId)) return refuse('sender-not-playing');
			if (!world.sameScene(peerId)) return refuse('other-scene');
			/** @type {any} */
			let rebuilt = null;
			if (data.type === 'kitreq') {
				if (typeof data.piece !== 'string' || typeof data.op !== 'string') return refuse('kit-shape');
				if (own(KIT_VERDICTS, data.piece + '.' + data.op) !== 'touch') return refuse('kit-op');
				rebuilt = touch(peerId, data);
			} else rebuilt = contact(peerId, data, retry);
			if (rebuilt) stats.admitted++;
			return rebuilt;
		},
		/** a pose of this peer landed: the contacts that waited for it get their second look */
		poseArrived(/** @type {string} */ peerId) {
			// The receiver's own look at who LEFT. A graph with no On Exit node never says so, and the visit would
			// stay open until Stop: the second honest walk into a zone would not count. A visit ends when the pose
			// this peer holds for the sender is clearly away from the box it entered (past the same slack an enter
			// must be within, so no pose is both). An unreadable pose ends nothing. The nodes that heard the visit
			// stay recorded: a late On Exit for it is still admitted, and stamps still only move forward.
			const mine = session ? contacts.get(peerId) : undefined;
			if (mine) {
				/** @type {{eye: number[], feetY: number} | string | undefined} */
				let body;
				for (const v of mine.values()) {
					if (!v.inside || !v.box) continue;
					body ??= bodyOf(peerId);
					if (typeof body === 'string') break;
					if (bodyBoxDistance(body.eye, body.feetY, v.box.min, v.box.max) > TOUCH_SLACK_M) {
						v.inside = false;
						stats.left++;
					}
				}
			}
			const list = waiting.get(peerId);
			if (!list) return;
			waiting.delete(peerId);
			const now = world.now();
			for (const entry of list) {
				if (now > entry.until) {
					refuse('far-sensor');
					continue;
				}
				stats.retried++;
				try {
					entry.retry();
				} catch {
					/* a link that went down has nothing to retry on */
				}
			}
		},
		/** a test seam and the diagnostics line */
		stats: () => ({ ...stats, open: !!session, waiting: [...waiting.values()].reduce((n, l) => n + l.length, 0), peers: contacts.size, refusals: { ...refusals } })
	};
}
