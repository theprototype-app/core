// 96 P1 + P2 (PROTOTYPE) — guest source: BONES and IK inside the script sandbox.
//
// A script's `object` is a VIEW (69 T1), so its bones are views too: `api.bone(name)` hands back
// {name, position, quaternion, rotation, rest, reset(), rotateX/Y/Z(), worldPosition(),
// worldQuaternion()} built from ONE host call per script call (`bones`: local poses, plus the
// static rig — names, parents, bind pose — only the first time this guest sees that rig). After the
// script returns, only the bones whose local pose changed travel back (`bn` in the patch) and the
// host applies them to THAT object's bones only (scripts.js applyObjectPatch). Nothing replicates:
// every peer runs every effect script, so every peer poses its own copy (P9).
//
// `api.ik({chain, target, pole?, limits?, iterations?, fromRest?})` sends the chain's current poses to
// the host and applies the rotations it solves (rig/ikCore.js: analytic two-bone for [upper, lower,
// end] with a pole, CCD for longer chains, cone limits {boneName: degrees}, from rest by default).
// It ran in here first; the same maths in QuickJS cost ~0.35 ms a leg, enough to get a 4-leg walk
// paused by the script budget on a phone-class CPU.
//
// World space: the object's own view (position / rotation / scale as the script left them) on top
// of its parent's world transform from the host. Scale is taken as UNIFORM (x).

export const GUEST_RIG = String.raw`
(function () {
	'use strict';
	const B = __bridge;
	const { Vector3, Quaternion, Euler } = __guestMath;
	const T = (p, q, s) => ({ p, q, s });
	const tmul = (a, b) => T(b.p.clone().multiplyScalar(a.s).applyQuaternion(a.q).add(a.p), a.q.clone().multiply(b.q), a.s * b.s);
	const tOf = (a) => T(new Vector3(a[0], a[1], a[2]), new Quaternion(a[3], a[4], a[5], a[6]), a[7]);
	const vecOf = (v) => {
		if (Array.isArray(v)) return new Vector3(+v[0] || 0, +v[1] || 0, +v[2] || 0);
		if (v && typeof v === 'object') return new Vector3(+v.x || 0, +v.y || 0, +v.z || 0);
		return null;
	};
	const rigs = new Map(); // uuid -> static rig {id, n, par, base, rest, views}
	let now = null; // this call: {rig, loc, pw, object, memo}
	let cur = null; // {uuid, object}

	const BONE = {
		reset() {
			this.position.copy(this.rest.position);
			setQ(this, this.rest.quaternion);
			return this;
		},
		rotateOnAxis(axis, a) { setQ(this, effQ(this).clone().multiply(new Quaternion().setFromAxisAngle(axis, a))); return this; },
		rotateX(a) { return this.rotateOnAxis(new Vector3(1, 0, 0), a); },
		rotateY(a) { return this.rotateOnAxis(new Vector3(0, 1, 0), a); },
		rotateZ(a) { return this.rotateOnAxis(new Vector3(0, 0, 1), a); },
		worldPosition() { return worldOf(this.index).p.clone(); },
		worldQuaternion() { return worldOf(this.index).q.clone(); }
	};
	// .rotation is an Euler made only when a script reads it (21 bones × asin/atan2 a frame was
	// measurable in the guest); once read, a write to it is noticed against the snapshot
	Object.defineProperty(BONE, 'rotation', {
		get() {
			if (!this.__rf) {
				this.__r.setFromQuaternion(this.quaternion);
				const e = this.__e;
				e[0] = this.__r.x; e[1] = this.__r.y; e[2] = this.__r.z; e[3] = this.__r.order;
				this.__rf = true;
			}
			return this.__r;
		}
	});
	/** the bone's local rotation, taking a script's write to .rotation into account */
	function effQ(v) {
		if (!v.__rf) return v.quaternion;
		const r = v.__r, e = v.__e;
		if (r.x !== e[0] || r.y !== e[1] || r.z !== e[2] || r.order !== e[3]) {
			v.quaternion.setFromEuler(r);
			e[0] = r.x; e[1] = r.y; e[2] = r.z; e[3] = r.order;
			if (now) now.memo = [];
		}
		return v.quaternion;
	}
	function setQ(v, q) {
		v.quaternion.copy(q).normalize();
		v.__rf = false;
		if (now) now.memo = [];
	}

	function load() {
		if (now) return now;
		if (!cur || !cur.uuid) throw new Error('bones need a script that runs ON an object (an effect script)');
		const have = rigs.get(cur.uuid);
		const d = B.call('bones', have ? have.id : -1);
		if (!d) return (now = { none: true });
		let rig = have;
		if (!have || have.id !== d.id) {
			rig = { id: d.id, n: d.n, par: d.par, base: d.base.map((b) => (b ? tOf(b) : null)), views: [], byName: new Map() };
			d.n.forEach((name, i) => {
				const v = Object.create(BONE);
				v.name = name;
				v.index = i;
				v.parent = d.par[i] >= 0 ? d.n[d.par[i]] : null;
				v.position = new Vector3();
				v.quaternion = new Quaternion();
				Object.defineProperty(v, '__r', { value: new Euler(), enumerable: false });
				Object.defineProperty(v, '__rf', { value: false, enumerable: false, writable: true });
				const r = d.rest.slice(i * 7, i * 7 + 7);
				v.rest = Object.freeze({ position: new Vector3(r[0], r[1], r[2]), quaternion: new Quaternion(r[3], r[4], r[5], r[6]) });
				Object.defineProperty(v, '__e', { value: [0, 0, 0, 'XYZ'], enumerable: false });
				Object.defineProperty(v, '__l', { value: new Array(7), enumerable: false, writable: true });
				rig.views.push(v);
				rig.byName.set(name, v);
				rig.byName.set(name.toLowerCase(), v);
			});
			if (rigs.size > 256) rigs.clear();
			rigs.set(cur.uuid, rig);
		}
		rig.views.forEach((v, i) => {
			const l = d.loc.slice(i * 7, i * 7 + 7);
			v.__l = l;
			v.position.set(l[0], l[1], l[2]);
			v.quaternion.set(l[3], l[4], l[5], l[6]);
			v.__rf = false;
		});
		return (now = { rig, pw: tOf(d.pw), memo: [] });
	}
	function rootWorld() {
		const o = cur.object;
		return tmul(now.pw, T(o.position.clone(), new Quaternion().setFromEuler(o.rotation), o.scale.x));
	}
	function worldOf(i) {
		const st = load();
		if (st.none) throw new Error('this object has no bones (create_bones gives it some)');
		const o = cur.object, key = o.position.x + ',' + o.position.y + ',' + o.position.z + ',' + o.rotation.x + ',' + o.rotation.y + ',' + o.rotation.z + ',' + o.scale.x;
		if (st.key !== key) { st.key = key; st.memo = []; } // the script moved the object since: start over
		if (st.memo[i]) return st.memo[i];
		const rig = st.rig, v = rig.views[i];
		const parent = rig.par[i] >= 0 ? worldOf(rig.par[i]) : tmul(rootWorld(), rig.base[i]);
		return (st.memo[i] = tmul(parent, T(v.position, effQ(v), 1)));
	}
	function chainOf(rig, spec) {
		let names = spec.chain;
		if (typeof names === 'string') {
			// a tip name + how many bones above it
			const out = [names];
			let v = rig.byName.get(names);
			for (let k = 0; v && k < (spec.length || 2); k++) {
				v = v.parent ? rig.byName.get(v.parent) : null;
				if (v) out.unshift(v.name);
			}
			names = out;
		}
		if (!Array.isArray(names) || names.length < 2) throw new Error('ik: chain = [upper, lower, end] bone names (root first), or a tip name with length');
		const idx = names.map((n) => {
			const v = rig.byName.get(String(n)) || rig.byName.get(String(n).toLowerCase());
			if (!v) throw new Error('ik: no bone "' + n + '"');
			return v.index;
		});
		for (let k = 1; k < idx.length; k++) if (rig.par[idx[k]] !== idx[k - 1]) throw new Error('ik: "' + names[k] + '" is not a child of "' + names[k - 1] + '"');
		return idx;
	}
	function ik(spec) {
		const st = load();
		if (st.none) throw new Error('this object has no bones');
		const rig = st.rig;
		spec = spec || {};
		const idx = chainOf(rig, spec);
		const target = vecOf(spec.target);
		if (!target) throw new Error('ik: target = [x, y, z] in world space');
		const pole = vecOf(spec.pole);
		// the chain and every bone above it, as they are now (the host solves: see rig/ikCore.js)
		const loc = {};
		const add = (i) => { const v = rig.views[i], q = effQ(v); loc[i] = [v.position.x, v.position.y, v.position.z, q.x, q.y, q.z, q.w]; };
		for (let i = rig.par[idx[0]]; i >= 0; i = rig.par[i]) add(i);
		idx.forEach(add);
		const lim = {};
		for (const [name, deg] of Object.entries(spec.limits || {})) { const v = rig.byName.get(name); if (v) lim[v.index] = +deg; }
		const r = rootWorld();
		const out = B.call('ik', {
			chain: idx, loc, limits: lim, target: [target.x, target.y, target.z], pole: pole ? [pole.x, pole.y, pole.z] : null,
			root: [r.p.x, r.p.y, r.p.z, r.q.x, r.q.y, r.q.z, r.q.w, r.s],
			fromRest: spec.fromRest !== false, solver: spec.solver || '', iterations: spec.iterations || 0
		});
		if (!out || out.error) throw new Error(out ? out.error : 'ik failed');
		for (const k of Object.keys(out.q)) { const a = out.q[k]; setQ(rig.views[+k], new Quaternion(a[0], a[1], a[2], a[3])); }
		return { ok: true, miss: out.miss, reached: out.miss < 0.01 };
	}

	Object.defineProperty(globalThis, '__rig', {
		value: Object.freeze({
			begin(uuid, object) { cur = uuid ? { uuid, object } : null; now = null; },
			bone(name) {
				const st = load();
				if (st.none) return null;
				return st.rig.byName.get(String(name)) || st.rig.byName.get(String(name).toLowerCase()) || null;
			},
			names() { const st = load(); return st.none ? [] : st.rig.n.slice(); },
			ik,
			uuid() { return cur ? cur.uuid : ''; },
			/** the changed bones as [[i, px, py, pz, qx, qy, qz, qw], …] or null */
			patch() {
				if (!now || now.none) { now = null; cur = null; return null; }
				const out = [];
				now.rig.views.forEach((v, i) => {
					const q = effQ(v), p = v.position, l = v.__l;
					if (p.x !== l[0] || p.y !== l[1] || p.z !== l[2] || q.x !== l[3] || q.y !== l[4] || q.z !== l[5] || q.w !== l[6]) out.push([i, p.x, p.y, p.z, q.x, q.y, q.z, q.w]);
				});
				now = null;
				cur = null;
				return out.length ? out : null;
			}
		})
	});
})();
`;
