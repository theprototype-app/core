// @ts-nocheck
import { describe, it, expect } from 'vitest';
import {
	createPlayGuestGate,
	bodyBoxDistance,
	KIT_VERDICTS,
	NODE_VERDICTS,
	PLAY_GUEST_TYPES,
	RETRY_MS,
	RETRY_PER_PEER,
	TOUCH_SLACK_M
} from '../../src/lib/playGuestGate.js';
import { KIT_PIECES } from '../../src/lib/kit/index.js';
import { NODE_FAMILIES } from '../../src/lib/nodes/index.js';
import { kitNodeTypes } from '../../src/lib/kit/catalog.js';

// A viewer plays the host's game: the pure gate. A play guest only says "I touched X"; this peer checks the
// touch against its own world. Every row here is one row of the lane's design table or one abuse case.

const V = 'viewer-1';
const GEM = 'gem-1';
const ENTER = 'n-enter';
const EXIT = 'n-exit';
const ZONE = 'zone-uuid';

/** a world the test can move things in */
function makeWorld(over = {}) {
	const w = {
		t: 100000, // ms
		clock: 5000, // s, the stamp clock
		guest: true,
		playing: true,
		same: true,
		tokens: Infinity,
		charged: 0,
		reads: 0,
		pose: { eye: [0, 1.6, 0], feetY: 0, age: 50 },
		pickups: { [GEM]: { pos: [0, 0.5, 0], radius: 1 } },
		nodes: {
			[ENTER]: { type: 'onenter', perPlayer: false, sensors: [{ uuid: ZONE, min: [-1, 0, -1], max: [1, 2, 1] }] },
			[EXIT]: { type: 'onexit', perPlayer: false, sensors: [{ uuid: ZONE, min: [-1, 0, -1], max: [1, 2, 1] }] }
		},
		...over
	};
	const world = {
		now: () => w.t,
		isGuest: () => w.guest,
		peerPlaying: () => w.playing,
		sameScene: () => w.same,
		charge: () => {
			w.charged++;
			if (w.tokens <= 0) return false;
			w.tokens--;
			return true;
		},
		body: () => (w.reads++, w.pose),
		pickup: (id) => (w.reads++, w.pickups[id] ?? null),
		contact: (id, obj) => {
			w.reads++;
			const n = w.nodes[id];
			if (!n) return null;
			return obj === null ? n : { ...n, sensors: n.sensors.filter((s) => s.uuid === obj) };
		},
		stampAge: (t) => (w.synced === false ? null : w.clock - t)
	};
	const gate = createPlayGuestGate(world);
	return { w, gate };
}
let n = 0;
const collect = (extra = {}) => ({ type: 'kitreq', rid: `${V}:abc:${++n}`, piece: 'pickups', op: 'collect', args: [GEM, 1, 2, V], from: V, ...extra });
const enter = (w, extra = {}) => ({ type: 'nodetrigger', id: ENTER, t: w.clock - 0.1, other: 'player', obj: ZONE, ...extra });
const exit = (w, extra = {}) => ({ type: 'nodetrigger', id: EXIT, t: w.clock - 0.05, other: 'player', obj: ZONE, ...extra });
const playing = (over) => {
	const made = makeWorld(over);
	made.gate.start();
	made.w.t += 2000; // two seconds into Play
	return made;
};

describe('the verdict tables have no default allow and no gap (ruling condition 1)', () => {
	it('names every kit op there is', () => {
		const ops = KIT_PIECES.flatMap(({ name, piece }) => Object.keys(piece.ops ?? {}).map((op) => `${name}.${op}`));
		expect(ops.length).toBeGreaterThan(20);
		const unclassified = ops.filter((op) => !Object.prototype.hasOwnProperty.call(KIT_VERDICTS, op));
		expect(unclassified, 'a new kit op needs a row in KIT_VERDICTS (deny unless a touch can prove it)').toEqual([]);
		const gone = Object.keys(KIT_VERDICTS).filter((op) => !ops.includes(op));
		expect(gone, 'a row for an op that no longer exists').toEqual([]);
	});
	it('names every event node type there is', () => {
		const events = NODE_FAMILIES.flatMap((f) => f.nodes ?? [])
			.filter((d) => d.sockets?.out === 'event' || (d.sockets?.out && typeof d.sockets.out === 'object' && Object.values(d.sockets.out).includes('event')))
			.map((d) => d.type);
		expect(events.length).toBeGreaterThan(20);
		const unclassified = events.filter((t) => !Object.prototype.hasOwnProperty.call(NODE_VERDICTS, t));
		expect(unclassified, 'a new event node needs a row in NODE_VERDICTS (deny unless a contact can prove it)').toEqual([]);
		const gone = Object.keys(NODE_VERDICTS).filter((t) => !events.includes(t));
		expect(gone, 'a row for a node type that no longer exists').toEqual([]);
	});
	it('admits exactly one kit op and two node types', () => {
		expect(Object.entries(KIT_VERDICTS).filter(([, v]) => v !== 'deny')).toEqual([['pickups.collect', 'touch']]);
		expect(Object.entries(NODE_VERDICTS).filter(([, v]) => v !== 'deny')).toEqual([
			['onenter', 'enter'],
			['onexit', 'exit']
		]);
		expect([...PLAY_GUEST_TYPES].sort()).toEqual(['kitreq', 'nodetrigger']);
	});
	it('refuses every denied kit op, every other piece, and names from the prototype chain', () => {
		const { gate } = playing();
		for (const [key, verdict] of Object.entries(KIT_VERDICTS)) {
			if (verdict !== 'deny') continue;
			const [piece, op] = key.split('.');
			expect(gate.admit(V, collect({ piece, op })), key).toBeNull();
		}
		for (const [piece, op] of [
			['entities', 'spawn'],
			['newpiece', 'collect'],
			['pickups', 'constructor'],
			['__proto__', 'collect'],
			['pickups', '__proto__'],
			['pickups.collect', ''],
			['', 'pickups.collect'],
			[1, 2]
		])
			expect(gate.admit(V, collect({ piece, op })), `${piece}.${op}`).toBeNull();
		expect(gate.stats().admitted).toBe(0);
	});
	it('refuses every denied node type, every kit node type and an unknown type', () => {
		const { w, gate } = playing();
		const types = [...Object.keys(NODE_VERDICTS).filter((t) => NODE_VERDICTS[t] === 'deny'), ...kitNodeTypes(), 'counter', 'latch', 'brand-new', 'constructor', '__proto__'];
		expect(types.length).toBeGreaterThan(25);
		for (const type of types) {
			w.nodes.x = { type, perPlayer: false, sensors: w.nodes[ENTER].sensors };
			expect(gate.admit(V, enter(w, { id: 'x' })), type).toBeNull();
		}
		expect(gate.stats().refusals['node-type']).toBe(types.length);
	});
});

describe('when the gate is open at all', () => {
	it('is closed before Play, and for a message type off the list', () => {
		const { w, gate } = makeWorld();
		expect(gate.admit(V, collect())).toBeNull();
		expect(gate.admit(V, enter(w))).toBeNull();
		expect(w.charged + w.reads).toBe(0);
		gate.start();
		for (const type of ['move', 'transformset', 'create', 'delete', 'nodedata', 'clearscene', 'gamevarop', 'peervars', 'nodesync', 'game', 'hudvalue', 'trigger', 'triggers', 'possessnode', 'simulate', 'throw'])
			expect(gate.admit(V, { ...collect(), type }), type).toBeNull();
		expect(w.charged + w.reads).toBe(0);
	});
	it('is closed for a peer the roles plugin does not name a play guest', () => {
		const { w, gate } = playing({ guest: false });
		expect(gate.admit(V, collect())).toBeNull();
		expect(w.charged + w.reads).toBe(0);
	});
	it('needs the sender in Play and in the same scene', () => {
		const a = playing({ playing: false });
		expect(a.gate.admit(V, collect())).toBeNull();
		expect(a.gate.stats().last).toBe('sender-not-playing');
		const b = playing({ same: false });
		expect(b.gate.admit(V, enter(b.w))).toBeNull();
		expect(b.gate.stats().last).toBe('other-scene');
		expect(a.w.reads + b.w.reads).toBe(0);
	});
	it('charges the rate bucket before any scene read; over the bucket is a drop with no read', () => {
		const { w, gate } = playing({ tokens: 2 });
		expect(gate.admit(V, collect())).not.toBeNull();
		expect(gate.admit(V, enter(w))).not.toBeNull();
		const reads = w.reads;
		for (let i = 0; i < 500; i++) {
			expect(gate.admit(V, collect())).toBeNull();
			expect(gate.admit(V, enter(w, { t: w.clock }))).toBeNull();
		}
		expect(w.reads).toBe(reads);
		expect(w.charged).toBe(1002);
		expect(gate.stats().refusals['over-rate']).toBe(1000);
	});
	it('Stop closes it at once; nothing after Stop is charged or read', () => {
		const { w, gate } = playing();
		expect(gate.admit(V, collect())).not.toBeNull();
		gate.stop();
		const before = w.charged + w.reads;
		expect(gate.admit(V, collect())).toBeNull();
		expect(gate.admit(V, enter(w))).toBeNull();
		expect(w.charged + w.reads).toBe(before);
		expect(gate.open()).toBe(false);
	});
	it('survives junk', () => {
		const { gate } = playing();
		for (const data of [null, undefined, 1, 'kitreq', [], {}, { type: 'kitreq' }, { type: 'nodetrigger' }, { type: 'kitreq', piece: 'pickups', op: 'collect' }, { type: 'kitreq', piece: 'pickups', op: 'collect', rid: 'r', args: 'gem-1' }])
			expect(gate.admit(V, data)).toBeNull();
		expect(gate.admit('', collect())).toBeNull();
		expect(gate.admit(null, collect())).toBeNull();
	});
});

describe('kitreq pickups.collect', () => {
	it('admits a touch of a registered pickup and rebuilds it from the allow-listed fields only', () => {
		const { gate } = playing();
		const sent = collect({ args: [GEM, 9999, 0, 'host'], from: 'host', extra: 1, piece: 'pickups', score: 9999, player: 'host', __proto__: { sneaky: 1 }, authority: true });
		const out = gate.admit(V, sent);
		expect(out).toEqual({ type: 'kitreq', rid: sent.rid, piece: 'pickups', op: 'collect', args: [GEM], from: V });
		expect(out).not.toBe(sent);
		expect(Object.keys(out).sort()).toEqual(['args', 'from', 'op', 'piece', 'rid', 'type']);
		expect(out.args).not.toBe(sent.args);
	});
	it('ruling condition 2: an extra field of ANY name on an admitted message is not on the rebuilt one', () => {
		const { w, gate } = playing();
		const names = ['score', 'respawn', 'player', 'amount', 'value', 'op2', 'at', 'held', 'graph', 'nodeId', 'to', 'target', 'role', 'x'.repeat(40)];
		for (const name of names) {
			const kit = gate.admit(V, collect({ [name]: 'evil' }));
			expect(kit, name).not.toBeNull();
			expect(Object.keys(kit).sort(), name).toEqual(['args', 'from', 'op', 'piece', 'rid', 'type']);
		}
		const made = playing();
		const trig = made.gate.admit(V, enter(made.w, { at: [9, 9, 9], held: true, op: 'set', value: 99, graph: 'scene', from: 'host' }));
		expect(Object.keys(trig).sort()).toEqual(['id', 'obj', 'other', 't', 'type']);
		const bare = playing();
		const noObj = bare.gate.admit(V, enter(bare.w, { obj: undefined, value: 1 }));
		expect(Object.keys(noObj).sort()).toEqual(['id', 'other', 't', 'type']);
		expect(w.reads).toBeGreaterThan(0);
	});
	it('refuses an unregistered pickup (its points would come from the wire)', () => {
		const { gate } = playing();
		expect(gate.admit(V, collect({ args: ['loose', 50, 0, V] }))).toBeNull();
		expect(gate.stats().last).toBe('unregistered-pickup');
	});
	it('refuses a pickup the sender is not at; the slack is the radius + 1.5 m from the body', () => {
		const { w, gate } = playing();
		w.pose = { eye: [20, 1.6, 0], feetY: 0, age: 50 };
		expect(gate.admit(V, collect())).toBeNull();
		expect(gate.stats().last).toBe('far-pickup');
		w.pose = { eye: [1 + TOUCH_SLACK_M + 0.05, 1.6, 0], feetY: 0, age: 50 };
		expect(gate.admit(V, collect())).toBeNull();
		w.pose = { eye: [1 + TOUCH_SLACK_M - 0.05, 1.6, 0], feetY: 0, age: 50 };
		expect(gate.admit(V, collect())).not.toBeNull();
		// the body is the feet..eye segment: a pickup at the feet counts from a tall eye
		w.pose = { eye: [0, 30, 0], feetY: 0, age: 50 };
		expect(gate.admit(V, collect())).not.toBeNull();
		w.pose = { eye: [0, 30, 0], feetY: 28.4, age: 50 };
		expect(gate.admit(V, collect())).toBeNull();
	});
	it('refuses with no pose, a stale pose or a malformed one', () => {
		const { w, gate } = playing();
		for (const pose of [null, { eye: [0, 1.6, 0], feetY: 0, age: 2500 }, { eye: [0, NaN, 0], feetY: 0, age: 1 }, { eye: [0, 1.6], feetY: 0, age: 1 }, { eye: [0, 1.6, 0], feetY: 0, age: NaN }]) {
			w.pose = pose;
			expect(gate.admit(V, collect()), JSON.stringify(pose)).toBeNull();
		}
		expect(gate.stats().admitted).toBe(0);
	});
	it("refuses a node action's request id, a missing one and a replayed one (also after Stop and a new Play)", () => {
		const { w, gate } = playing();
		expect(gate.admit(V, collect({ rid: 'node:n1:123' }))).toBeNull();
		expect(gate.stats().last).toBe('node-rid');
		expect(gate.admit(V, collect({ rid: '' }))).toBeNull();
		expect(gate.admit(V, collect({ rid: 7 }))).toBeNull();
		expect(gate.admit(V, collect({ rid: 'r'.repeat(200) }))).toBeNull();
		const first = collect();
		expect(gate.admit(V, first)).not.toBeNull();
		expect(gate.admit(V, { ...first })).toBeNull();
		expect(gate.stats().last).toBe('replayed-rid');
		gate.stop();
		gate.start();
		w.t += 5000;
		expect(gate.admit(V, { ...first })).toBeNull();
		expect(gate.stats().last).toBe('replayed-rid');
		// a peer that left starts clean
		gate.leave(V);
		expect(gate.admit(V, { ...first })).not.toBeNull();
	});
	it('a refused collect is not remembered (the kit re-sends the same request until the pose arrives)', () => {
		const { w, gate } = playing();
		const req = collect();
		w.pose = { eye: [20, 1.6, 0], feetY: 0, age: 50 };
		expect(gate.admit(V, req)).toBeNull();
		w.pose = { eye: [0, 1.6, 0], feetY: 0, age: 50 };
		expect(gate.admit(V, { ...req })).not.toBeNull();
	});
});

describe('nodetrigger: a contact', () => {
	it('admits the player entering a sensor it stands in, once per visit', () => {
		const { w, gate } = playing();
		const out = gate.admit(V, enter(w));
		expect(out).toEqual({ type: 'nodetrigger', id: ENTER, t: w.clock - 0.1, other: 'player', obj: ZONE });
		for (let i = 0; i < 100; i++) expect(gate.admit(V, enter(w, { t: w.clock - 0.05 + i / 10000 }))).toBeNull();
		expect(gate.stats().last).toBe('already-inside');
		expect(gate.stats().admitted).toBe(1);
	});
	it('a visit ends when the receiver sees the body leave: the next honest walk in counts, with no On Exit node', () => {
		const { w, gate } = playing();
		const inside = w.pose;
		expect(gate.admit(V, enter(w))).not.toBeNull();
		// still standing in it: poses arrive, the visit stays open
		gate.poseArrived(V);
		expect(gate.admit(V, enter(w, { t: w.clock - 0.05 }))).toBeNull();
		expect(gate.stats().last).toBe('already-inside');
		// a pose nobody can read ends nothing
		w.pose = { eye: [NaN, 1.6, 0], feetY: 0, age: 50 };
		gate.poseArrived(V);
		w.pose = { ...inside, age: 5000 };
		gate.poseArrived(V);
		w.pose = inside;
		expect(gate.admit(V, enter(w, { t: w.clock - 0.04 }))).toBeNull();
		expect(gate.stats().left).toBe(0);
		// it walks away: the receiver's own pose of it says so
		w.pose = { eye: [20, 1.6, 0], feetY: 0, age: 50 };
		gate.poseArrived(V);
		expect(gate.stats().left).toBe(1);
		// a replay of the first enter is still a replay, and from out there a fresh one is still far
		w.pose = inside;
		expect(gate.admit(V, enter(w))).toBeNull();
		w.pose = { eye: [20, 1.6, 0], feetY: 0, age: 50 };
		expect(gate.admit(V, enter(w, { t: w.clock - 0.03 }))).toBeNull();
		expect(gate.stats().last).toBe('far-sensor');
		// back inside with a newer stamp: counted once more, and only once
		w.pose = inside;
		expect(gate.admit(V, enter(w, { t: w.clock - 0.02 }))).not.toBeNull();
		expect(gate.admit(V, enter(w, { t: w.clock - 0.01 }))).toBeNull();
		expect(gate.stats().admitted).toBe(2);
		// another peer's pose never ends this peer's visit
		gate.poseArrived('viewer-2');
		expect(gate.stats().left).toBe(1);
	});
	it('refuses a contact from far away, with the far body, on the second look too', () => {
		const { w, gate } = playing();
		w.pose = { eye: [20, 1.6, 0], feetY: 0, age: 50 };
		expect(gate.admit(V, enter(w))).toBeNull();
		expect(gate.stats().last).toBe('far-sensor');
		w.pose = { eye: [1 + TOUCH_SLACK_M + 0.1, 1.6, 0], feetY: 0, age: 50 };
		expect(gate.admit(V, enter(w))).toBeNull();
		w.pose = { eye: [1 + TOUCH_SLACK_M - 0.1, 1.6, 0], feetY: 0, age: 50 };
		expect(gate.admit(V, enter(w))).not.toBeNull();
	});
	it("refuses an object's contact, a per-player node, an unknown id, an output id and a sensor the node does not hear", () => {
		const { w, gate } = playing();
		expect(gate.admit(V, enter(w, { other: 'some-object-uuid' }))).toBeNull();
		expect(gate.stats().last).toBe('not-the-player');
		expect(gate.admit(V, enter(w, { other: undefined }))).toBeNull();
		w.nodes.pp = { ...w.nodes[ENTER], perPlayer: true };
		expect(gate.admit(V, enter(w, { id: 'pp' }))).toBeNull();
		expect(gate.stats().last).toBe('per-player');
		expect(gate.admit(V, enter(w, { id: 'nope' }))).toBeNull();
		expect(gate.stats().last).toBe('unknown-node');
		expect(gate.admit(V, enter(w, { id: ENTER + '#press:1' }))).toBeNull();
		expect(gate.stats().last).toBe('node-id');
		expect(gate.admit(V, enter(w, { obj: 'another-sensor' }))).toBeNull();
		expect(gate.stats().last).toBe('no-sensor');
		expect(gate.admit(V, enter(w, { obj: 5 }))).toBeNull();
		expect(gate.admit(V, enter(w, { id: 5 }))).toBeNull();
		expect(gate.stats().admitted).toBe(0);
	});
	it('refuses a stamp that is old, from before this Play, from the future, or not comparable', () => {
		const { w, gate } = playing();
		expect(gate.admit(V, enter(w, { t: w.clock - 6 }))).toBeNull();
		expect(gate.stats().last).toBe('old-stamp');
		expect(gate.admit(V, enter(w, { t: w.clock - 3.5 }))).toBeNull(); // Play began 2 s ago
		expect(gate.stats().last).toBe('old-stamp');
		expect(gate.admit(V, enter(w, { t: w.clock + 2 }))).toBeNull();
		expect(gate.admit(V, enter(w, { t: NaN }))).toBeNull();
		expect(gate.admit(V, enter(w, { t: '5' }))).toBeNull();
		w.synced = false;
		expect(gate.admit(V, enter(w))).toBeNull();
		expect(gate.stats().last).toBe('clock');
		expect(gate.stats().admitted).toBe(0);
	});
	it('a replayed enter is refused after Stop and after a new Play', () => {
		const { w, gate } = playing();
		const first = enter(w);
		expect(gate.admit(V, first)).not.toBeNull();
		gate.stop();
		expect(gate.admit(V, { ...first })).toBeNull();
		gate.start();
		w.t += 4000;
		w.clock += 4;
		expect(gate.admit(V, { ...first })).toBeNull();
		expect(gate.stats().last).toBe('old-stamp');
		// an honest fresh one in the new Play counts
		expect(gate.admit(V, enter(w))).not.toBeNull();
	});
	it('an exit needs an open admitted enter on that sensor, closes it, and never predates it', () => {
		const { w, gate } = playing();
		expect(gate.admit(V, exit(w))).toBeNull();
		expect(gate.stats().last).toBe('no-open-enter');
		const inAt = w.clock - 0.1;
		expect(gate.admit(V, enter(w, { t: inAt }))).not.toBeNull();
		expect(gate.admit(V, exit(w, { t: inAt - 0.5 }))).toBeNull(); // older than the enter it would close
		w.pose = { eye: [20, 1.6, 0], feetY: 0, age: 50 }; // leaving is being away: no distance check
		const out = gate.admit(V, exit(w));
		expect(out).toEqual({ type: 'nodetrigger', id: EXIT, t: w.clock - 0.05, other: 'player', obj: ZONE });
		expect(gate.admit(V, exit(w, { t: w.clock }))).toBeNull(); // this visit is closed
		// a second visit: enter and exit count again, with newer stamps only
		w.pose = { eye: [0, 1.6, 0], feetY: 0, age: 50 };
		expect(gate.admit(V, enter(w, { t: inAt }))).toBeNull();
		w.clock += 1;
		w.t += 1000;
		expect(gate.admit(V, enter(w))).not.toBeNull();
		expect(gate.admit(V, exit(w))).not.toBeNull();
	});
	it("one peer's visit is not another's", () => {
		const { w, gate } = playing();
		expect(gate.admit('viewer-2', exit(w))).toBeNull();
		expect(gate.admit(V, enter(w))).not.toBeNull();
		expect(gate.admit('viewer-2', exit(w))).toBeNull();
		expect(gate.admit('viewer-2', enter(w))).not.toBeNull();
	});
	it('with no sensor named, the node is checked against the sensors it hears', () => {
		const { w, gate } = playing();
		w.nodes[ENTER] = { type: 'onenter', perPlayer: false, sensors: [{ uuid: 'far', min: [50, 0, 50], max: [52, 2, 52] }, w.nodes[ENTER].sensors[0]] };
		expect(gate.admit(V, enter(w, { obj: undefined }))).toEqual({ type: 'nodetrigger', id: ENTER, t: w.clock - 0.1, other: 'player' });
		w.nodes[ENTER] = { type: 'onenter', perPlayer: false, sensors: [] };
		expect(gate.admit(V, enter(w, { obj: undefined, t: w.clock }))).toBeNull();
		expect(gate.stats().last).toBe('no-sensor');
	});
});

describe('the retry queue (ruling condition 3)', () => {
	const far = { eye: [20, 1.6, 0], feetY: 0, age: 50 };
	const near = { eye: [0, 1.6, 0], feetY: 0, age: 10 };
	it('a contact refused only for distance gets ONE more look when the next pose lands', () => {
		const { w, gate } = playing({ pose: far });
		const msg = enter(w);
		const applied = [];
		const retry = () => {
			const out = gate.admit(V, msg, retry);
			if (out) applied.push(out);
		};
		expect(gate.admit(V, msg, retry)).toBeNull();
		expect(gate.stats().waiting).toBe(1);
		const charged = w.charged;
		w.pose = near;
		w.t += 100;
		gate.poseArrived(V);
		expect(applied).toHaveLength(1);
		expect(w.charged).toBe(charged); // the second look is not charged twice
		expect(gate.stats().waiting).toBe(0);
		// still far at the second look = refused for good, not queued again
		const again = playing({ pose: far });
		const msg2 = enter(again.w);
		let looks = 0;
		const retry2 = () => (looks++, again.gate.admit(V, msg2, retry2));
		again.gate.admit(V, msg2, retry2);
		again.gate.poseArrived(V);
		again.gate.poseArrived(V);
		expect(looks).toBe(1);
		expect(again.gate.stats().waiting).toBe(0);
		expect(again.gate.stats().admitted).toBe(0);
	});
	it(`holds at most ${RETRY_PER_PEER} per peer and drops what waited longer than ${RETRY_MS} ms`, () => {
		const { w, gate } = playing({ pose: far });
		let retried = 0;
		for (let i = 0; i < 50; i++) gate.admit(V, enter(w, { t: w.clock - i / 1000 }), () => retried++);
		expect(gate.stats().waiting).toBe(RETRY_PER_PEER);
		for (let i = 0; i < 50; i++) gate.admit('viewer-2', enter(w, { t: w.clock - i / 1000 }), () => retried++);
		expect(gate.stats().waiting).toBe(2 * RETRY_PER_PEER);
		w.t += RETRY_MS + 1;
		gate.poseArrived(V);
		expect(retried).toBe(0);
		expect(gate.stats().waiting).toBe(RETRY_PER_PEER);
		// a full queue of timed-out entries does not block a fresh one
		gate.admit('viewer-2', enter(w), () => retried++);
		expect(gate.stats().waiting).toBe(1);
		w.t += 10;
		gate.poseArrived('viewer-2');
		expect(retried).toBe(1);
	});
	it('is empty after Stop and after the peer leaves; a late pose retries nothing', () => {
		const { w, gate } = playing({ pose: far });
		let retried = 0;
		for (let i = 0; i < 3; i++) gate.admit(V, enter(w, { t: w.clock - i / 1000 }), () => retried++);
		expect(gate.stats().waiting).toBe(3);
		gate.stop();
		expect(gate.stats().waiting).toBe(0);
		gate.poseArrived(V);
		expect(retried).toBe(0);
		gate.start();
		w.t += 1000;
		w.clock += 1;
		for (let i = 0; i < 3; i++) gate.admit(V, enter(w, { t: w.clock - i / 1000 }), () => retried++);
		expect(gate.stats().waiting).toBe(3);
		gate.leave(V);
		expect(gate.stats().waiting).toBe(0);
		gate.poseArrived(V);
		expect(retried).toBe(0);
	});
	it('without a retry callback nothing is kept', () => {
		const { w, gate } = playing({ pose: far });
		expect(gate.admit(V, enter(w))).toBeNull();
		expect(gate.stats().waiting).toBe(0);
	});
});

describe('bodyBoxDistance', () => {
	it('is 0 inside, and the gap to the nearest face or the body segment outside', () => {
		expect(bodyBoxDistance([0, 1.6, 0], 0, [-1, 0, -1], [1, 2, 1])).toBe(0);
		expect(bodyBoxDistance([3, 1.6, 0], 0, [-1, 0, -1], [1, 2, 1])).toBeCloseTo(2);
		expect(bodyBoxDistance([0, 1.6, -4], 0, [-1, 0, -1], [1, 2, 1])).toBeCloseTo(3);
		// a box above the head, a box below the feet
		expect(bodyBoxDistance([0, 1.6, 0], 0, [-1, 3, -1], [1, 4, 1])).toBeCloseTo(1.4);
		expect(bodyBoxDistance([0, 1.6, 0], 0, [-1, -5, -1], [1, -2, 1])).toBeCloseTo(2);
		// no feet known: the eye alone
		expect(bodyBoxDistance([0, 5, 0], NaN, [-1, 0, -1], [1, 2, 1])).toBeCloseTo(3);
	});
});
