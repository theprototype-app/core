// The pieces that came loose, flying: a small physics world of this device's own. Things of the scene and people push
// rubble, rubble never pushes them, so how it lies may differ a little between people; which pieces are out does not.

import * as THREE from 'three';
import { createQueryWorld, syncRows, followMoving, setGround, freeQueryWorld } from '../sim/queryWorld.js';
import { GROUND_THICK } from '../sim/groundHoles.js';
import { random } from './fractureCore.js';

/** bodies in the air or lying about at once, collider shapes, steps a second @type {Record<string, {bodies: number, shapes: number, hz: number, low: boolean}>} */
export const BUDGET = {
	desktop: { bodies: 160, shapes: 320, hz: 60, low: false },
	phone: { bodies: 48, shapes: 90, hz: 30, low: true },
	xr: { bodies: 40, shapes: 80, hz: 30, low: true }
};
/** it shrinks away over this long at the end */
const FADE_S = 0.8;
/** a chunk whose speed changes by this much in one step has hit something: it comes apart */
const CRACK = 2.2;
/** a few pieces that hang together take more */
const SMALL = 7;
const CRACK_SMALL = 3.6;
const FELL = -80;
/** rubble meets the scene and other rubble */
const GROUPS = 0x0001ffff;

/**
 * Pieces that hang together, in lists of about `size`.
 * @param {number[]} ids @param {Map<number, number[]>} links @param {number} size @returns {number[][]}
 */
export function clusters(ids, links, size) {
	if (size <= 1) return ids.map((id) => [id]);
	const left = new Set(ids);
	/** @type {number[][]} */
	const out = [];
	for (const id of ids) {
		if (!left.delete(id)) continue;
		const list = [id];
		for (let i = 0; i < list.length && list.length < size; i++)
			for (const to of links.get(list[i]) ?? []) if (list.length < size && left.delete(to)) list.push(to);
		out.push(list);
	}
	return out;
}

/**
 * @typedef {{it: any, ids: number[], body: any, at: number[], born: number, life: number, volume: number, radius: number, shapes: number,
 *   was: number[], now: number[], still: boolean, speed: number[], done: boolean, drawn: number, worn?: (to: number) => boolean, turn?: number[],
 *   on?: {c?: any, body?: any, ground?: any, at: number[]}[] | null}} Chunk at = its middle, in the thing's own axes; on = what it lay on when it became a picture
 */

/** @param {any} RAPIER */
export function createRubble(RAPIER) {
	const qw = createQueryWorld(RAPIER);
	/** @type {Set<Chunk>} */
	const chunks = new Set();
	/** @type {any[]} */
	const people = [];
	let owed = 0;
	let shapes = 0;
	/** chunks that still have a body: the others lie where they came to rest, only drawn */
	let bodies = 0;
	/** this world's own clock: it stands still when the run is paused */
	let time = 0;
	let looked = 0;
	const _v = new THREE.Vector3();
	const _q = new THREE.Quaternion();
	const stats = { steps: 0, stepMs: 0 };

	/** @param {Chunk} c */
	const poseOf = (c) => {
		const [t, r] = [c.body.translation(), c.body.rotation()];
		return [t.x, t.y, t.z, r.x, r.y, r.z, r.w];
	};
	/** @param {Chunk} c */
	function remove(c) {
		if (!chunks.delete(c)) return;
		c.done = true;
		c.it.gonePieces(c.ids);
		unbody(c);
	}
	/** @param {Chunk} c */
	function unbody(c) {
		if (!c.body) return;
		shapes -= c.shapes;
		bodies--;
		try {
			qw.world.removeRigidBody(c.body);
		} catch {}
		c.body = null;
	}
	/** what a chunk lies on now: what it touches that is no part of the rubble, or lies lower @param {Chunk} c */
	function lies(c) {
		/** @type {NonNullable<Chunk['on']>} */
		const on = [];
		for (let i = 0; i < c.body.numColliders(); i++) {
			const mine = c.body.collider(i);
			qw.world.contactPairsWith(mine, (/** @type {any} */ other) => {
				const body = other.parent();
				if (body && (people.includes(body) || on.some((o) => o.body === body || o.c?.body === body))) return;
				let meets = false;
				qw.world.contactPair(mine, other, (/** @type {any} */ m) => (meets ||= m.numContacts() > 0));
				if (!meets) return;
				// (the ground has no body)
				if (!body) return void on.push({ ground: other, at: [] });
				const under = body.userData?.chunk;
				// (one that sleeps rests, wedged between others too)
				if (under && under.now[1] >= c.now[1] && !c.body.isSleeping()) return;
				const t = body.translation();
				on.push(under ? { c: under, at: under.now.slice(0, 3) } : { body, at: [t.x, t.y, t.z] });
			});
		}
		return on;
	}
	/** is one of the things it lay on still there @param {Chunk} c */
	const rests = (c) =>
		(c.on ?? []).some(({ c: under, body, ground, at }) => {
			if (ground) return ground.isValid();
			if (under) return chunks.has(under) && Math.hypot(under.now[0] - at[0], under.now[1] - at[1], under.now[2] - at[2]) < 0.08;
			if (!body.isValid()) return false;
			const t = body.translation();
			return Math.hypot(t.x - at[0], t.y - at[1], t.z - at[2]) < 0.08;
		});
	/** it stays where it lies without a body, and so does what lies on it, or that would fall into it @param {Chunk} c @param {NonNullable<Chunk['on']>} on @param {number} slow */
	function picture(c, on, slow) {
		/** @type {Set<Chunk>} */
		const above = new Set();
		for (let i = 0; i < c.body.numColliders(); i++)
			qw.world.contactPairsWith(c.body.collider(i), (/** @type {any} */ other) => {
				const o = other.parent()?.userData?.chunk;
				if (o && o !== c && o.body && o.now[1] > c.now[1] && Math.hypot(...o.speed) <= slow) above.add(o);
			});
		const next = [...above].map((o) => ({ o, on: lies(o) })).filter((n) => n.on.some((l) => l.c === c));
		c.on = on;
		unbody(c);
		c.was = c.now;
		c.still = true;
		for (const n of next) if (n.o.body) picture(n.o, n.on, slow);
	}
	/** pictures whose hold is gone fall again, a few at a time @param {any} b */
	function drop(b) {
		let few = 6;
		for (const c of [...chunks]) {
			if (c.body || c.done || rests(c)) continue;
			if (few-- <= 0) return;
			// no room without taking one out of the air: it waits for the next look
			if (!room(Math.min(c.ids.length, b.low ? 10 : 36), b, false)) return;
			chunks.delete(c);
			c.done = true;
			add(c.it, c.ids, { v: [0, 0, 0], w: [0, 0, 0] }, b, c.now, c.at, time - c.born);
		}
	}
	/** make room: what lies still stays there as a picture, the oldest first; only then does one in the air go @param {number} more shapes @param {any} b the budget @param {boolean} [hard] no = nothing is taken out of the air */
	function room(more, b, hard = true) {
		const free = () => bodies + 1 <= b.bodies && shapes + more <= b.shapes;
		for (const slow of hard ? [0.02, 0.4, Infinity] : [0.02, 0.4])
			for (const c of chunks) {
				if (free()) return true;
				if (!c.body || (!c.still && (time - c.born < 0.4 || Math.hypot(...c.speed) > slow) && slow < Infinity)) continue;
				if (slow === Infinity) remove(c);
				else {
					// (at the top of its way it is slow too, but lies on nothing)
					const on = lies(c);
					if (on.length) picture(c, on, slow);
				}
			}
		return free();
	}

	/**
	 * @param {any} it the broken thing: {cut (id -> Cut), pose: {position, quaternion}, cfg}
	 * @param {number[]} ids one chunk @param {{v: number[], w: number[]}} move @param {any} b @param {number[]} [pose] of the chunk it was part of, with `from` = that one's middle
	 * @param {number[]} [from] @param {number} [age] seconds since it broke
	 */
	function add(it, ids, move, b, pose, from, age = 0) {
		const parts = ids.map((id) => it.cut.get(id)).filter(Boolean);
		if (!parts.length) return null;
		const volume = parts.reduce((n, p) => n + p.volume, 0) || 1e-9;
		const at = [0, 1, 2].map((k) => parts.reduce((n, p) => n + p.center[k] * (p.volume || 1e-12), 0) / volume);
		if (!at.every(Number.isFinite)) return null;
		if (pose) {
			_q.set(pose[3], pose[4], pose[5], pose[6]);
			_v.set(at[0] - /** @type {number[]} */ (from)[0], at[1] - /** @type {number[]} */ (from)[1], at[2] - /** @type {number[]} */ (from)[2]).applyQuaternion(_q);
			_v.x += pose[0];
			_v.y += pose[1];
			_v.z += pose[2];
		} else {
			_q.copy(it.pose.quaternion);
			_v.fromArray(at).applyQuaternion(_q).add(it.pose.position);
		}
		// a big chunk is felt by some of its pieces only
		const most = Math.max(1, Math.min(parts.length, b.low ? 10 : 36));
		const felt = parts.length <= most ? parts : parts.slice().sort((p, q) => q.volume - p.volume).slice(0, most);
		room(felt.length, b);
		const body = qw.world.createRigidBody(
			RAPIER.RigidBodyDesc.dynamic().setTranslation(_v.x, _v.y, _v.z).setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w })
				.setLinvel(move.v[0], move.v[1], move.v[2]).setAngvel({ x: move.w[0], y: move.w[1], z: move.w[2] }).setLinearDamping(0.08).setAngularDamping(0.6)
		);
		let radius = 0;
		let made = 0;
		for (const p of felt) {
			const pts = new Float32Array(p.hull.length);
			for (let i = 0; i < pts.length; i += 3)
				for (let k = 0; k < 3; k++) {
					// a little smaller than it is drawn: neighbours that fit exactly would push each other away
					pts[i + k] = (p.hull[i + k] - p.center[k]) * 0.94 + p.center[k] - at[k];
				}
			const desc = RAPIER.ColliderDesc.convexHull(pts);
			try {
				if (!desc) continue;
				qw.world.createCollider(desc.setCollisionGroups(GROUPS).setMass(Math.max(0.01, p.volume * 400)).setFriction(0.8).setRestitution(it.cfg.pattern === 'glass' ? 0.05 : 0.12), body);
				made++;
			} catch {
				// a sliver with no body to it: the ball below, or its neighbours, do for it
			}
		}
		for (const p of parts) for (let k = 0; k < 3; k++) radius = Math.max(radius, Math.abs(p.min[k] - at[k]), Math.abs(p.max[k] - at[k]));
		if (!made) {
			const r = Math.max(0.005, Math.min(...[0, 1, 2].map((k) => parts[0].max[k] - parts[0].min[k])) / 2);
			qw.world.createCollider(RAPIER.ColliderDesc.ball(r).setCollisionGroups(GROUPS).setMass(0.05), body);
			made = 1;
		}
		shapes += made;
		bodies++;
		/** @type {Chunk} */
		const c = { it, ids, body, at, born: time - age, life: it.cfg.debris * (0.8 + 0.4 * random(it.cfg.seed + ids[0] * 7)()), volume, radius: radius * 1.75, shapes: made, was: [], now: [], still: false, speed: [0, 0, 0], done: false, drawn: NaN };
		body.userData = { chunk: c };
		c.was = c.now = poseOf(c);
		c.speed = move.v;
		c.turn = move.w;
		chunks.add(c);
		return c;
	}

	/** it hit something: smaller chunks, each with what it had @param {Chunk} c @param {any} b */
	function crack(c, b) {
		const free = Math.max(1, b.bodies - bodies);
		const lists = clusters(c.ids, c.it.web.links, Math.max(1, Math.ceil(c.ids.length / 14), Math.ceil(c.ids.length / free)));
		if (lists.length < 2) return;
		const pose = poseOf(c);
		const spin = c.body.angvel();
		const v = c.body.linvel();
		chunks.delete(c);
		c.done = true;
		unbody(c);
		for (const [i, ids] of lists.entries()) {
			const rnd = random(c.it.cfg.seed + ids[0] * 31 + i);
			const push = () => (rnd() - 0.5) * 1.2;
			add(c.it, ids, { v: [v.x + push(), v.y + rnd() * 0.5, v.z + push()], w: [spin.x + push() * 2, spin.y + push(), spin.z + push() * 2] }, b, pose, c.at, time - c.born);
		}
	}

	/** @param {Chunk} c @returns {string | null} the thing of the scene it touches */
	function touching(c) {
		/** @type {string | null} */
		let uuid = null;
		for (let i = 0; i < c.body.numColliders() && !uuid; i++)
			qw.world.contactPairsWith(c.body.collider(i), (/** @type {any} */ other) => {
				const handle = other.parent()?.handle;
				if (handle !== undefined && !uuid) for (const [id, row] of qw.rows) if (row.body?.handle === handle) uuid = id;
			});
		return uuid;
	}

	return {
		chunks, stats, add,
		/** how many are more than a picture */
		get bodies() {
			return bodies;
		},
		get world() {
			return qw.world;
		},
		/** the scene around it @param {any[]} rows @param {{enabled?: boolean, height?: number} | null} ground */
		around(rows, ground) {
			const before = qw.builds;
			const had = qw.rows.size;
			syncRows(qw, rows);
			const h = ground?.height ?? 0;
			setGround(qw, ground?.enabled ? 'g' + h : 'off', ground?.enabled ? [{ cx: 0, cz: 0, hx: 2000, hz: 2000, top: h }] : [], GROUND_THICK);
			if (qw.builds !== before || qw.rows.size !== had) for (const c of chunks) c.body?.wakeUp();
		},
		/** a capsule for everybody @param {number[][]} at eye places */
		people(at) {
			while (people.length > at.length) qw.world.removeRigidBody(people.pop());
			at.forEach((p, i) => {
				const to = { x: p[0], y: p[1] - 0.8, z: p[2] };
				if (!people[i]) {
					people[i] = qw.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(to.x, to.y, to.z));
					qw.world.createCollider(RAPIER.ColliderDesc.capsule(0.5, 0.24).setCollisionGroups(GROUPS), people[i]);
					return;
				}
				const was = people[i].translation();
				if (Math.hypot(was.x - to.x, was.y - to.y, was.z - to.z) > 2) people[i].setTranslation(to, true);
				people[i].setNextKinematicTranslation(to);
			});
		},
		/**
		 * @param {number} dt seconds @param {number} gravity @param {any} b the budget
		 * @param {(c: Chunk, dv: number, uuid: string | null) => void} landed something hit something
		 */
		step(dt, gravity, b, landed) {
			if (qw.world.gravity.y !== gravity) qw.world.gravity = { x: 0, y: gravity, z: 0 };
			followMoving(qw);
			const tick = 1 / b.hz;
			owed = Math.min(owed + dt, tick * 3);
			while (owed >= tick) {
				owed -= tick;
				time += tick;
				const t0 = performance.now();
				qw.world.timestep = tick;
				qw.world.step();
				stats.steps++;
				stats.stepMs = stats.stepMs * 0.95 + (performance.now() - t0) * 0.05;
				for (const c of [...chunks]) {
					if (c.done || !c.body) continue;
					const v = c.body.linvel();
					const slowed = Math.hypot(v.x - c.speed[0], v.y - c.speed[1] - gravity * tick, v.z - c.speed[2]);
					// a column that tips over hits with its end, its middle hardly slows down
					const w = c.body.angvel();
					const was = c.turn ?? [0, 0, 0];
					const tip = c.ids.length < SMALL ? 0 : Math.hypot(w.x - was[0], w.y - was[1], w.z - was[2]) * c.radius * 0.4;
					c.turn = [w.x, w.y, w.z];
					c.speed = [v.x, v.y, v.z];
					c.was = c.now;
					c.now = poseOf(c);
					c.still = c.body.isSleeping();
					const dv = Math.max(slowed, tip);
					if (dv > CRACK * 0.5 && time - c.born > 0.05) {
						landed(c, dv, dv > CRACK ? touching(c) : null);
						if (dv > (c.ids.length < SMALL ? CRACK_SMALL : CRACK) && c.ids.length > 1 && !c.done && c.body) crack(c, b);
					}
					if (!c.done && (c.now[1] < FELL || !c.now.every(Number.isFinite))) remove(c);
				}
			}
			for (const c of [...chunks]) if (time - c.born > c.life + FADE_S) remove(c);
			if (time - looked > 0.12) {
				looked = time;
				drop(b);
			}
			return owed / tick;
		},
		/** the height of what lies under a place, null = nothing near @param {number[]} p @returns {number | null} */
		under(p) {
			const hit = qw.world.castRay(new RAPIER.Ray({ x: p[0], y: p[1] + 0.2, z: p[2] }, { x: 0, y: -1, z: 0 }), 30, true, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS);
			return hit ? p[1] + 0.2 - hit.timeOfImpact : null;
		},
		/** its size now, 1 until it goes @param {Chunk} c */
		sizeOf: (c) => Math.min(1, Math.max(0, 1 - (time - c.born - c.life) / FADE_S)),
		/** the thing is whole again, or gone @param {any} it */
		forget(it) {
			for (const c of [...chunks]) if (c.it === it) remove(c);
		},
		free() {
			for (const c of [...chunks]) remove(c);
			freeQueryWorld(qw);
		}
	};
}
