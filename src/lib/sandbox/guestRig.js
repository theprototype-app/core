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
// `api.ik({chain, target, pole?, limits?, iterations?, fromRest?})` solves IN the guest from the
// views (no host round trip): a 3-bone chain [upper, lower, end] is the analytic two-bone solve
// (pole = which way the knee points), a longer one is CCD; `limits` = {boneName: max degrees from its
// rest}. It starts from the rest pose by default, so the result is a function of the target alone
// (no twist creeping in frame after frame).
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
	function fromUnit(u, v) {
		const r = u.dot(v) + 1;
		if (r < 1e-6) return (Math.abs(u.x) > Math.abs(u.z) ? new Quaternion(-u.y, u.x, 0, 0) : new Quaternion(0, -u.z, u.y, 0)).normalize();
		const c = new Vector3().crossVectors(u, v);
		return new Quaternion(c.x, c.y, c.z, r).normalize();
	}
	const angleOf = (q) => 2 * Math.acos(Math.min(1, Math.abs(q.w)));

	const rigs = new Map(); // uuid -> static rig {id, n, par, base, rest, views}
	let now = null; // this call: {rig, loc, pw, object, memo}
	let cur = null; // {uuid, object}

	const BONE = {
		reset() {
			this.position.copy(this.rest.position);
			this.quaternion.copy(this.rest.quaternion);
			this.rotation.setFromQuaternion(this.quaternion);
			snap(this);
			return this;
		},
		rotateOnAxis(axis, a) { this.quaternion.copy(effQ(this)).multiply(new Quaternion().setFromAxisAngle(axis, a)); this.rotation.setFromQuaternion(this.quaternion); snap(this); return this; },
		rotateX(a) { return this.rotateOnAxis(new Vector3(1, 0, 0), a); },
		rotateY(a) { return this.rotateOnAxis(new Vector3(0, 1, 0), a); },
		rotateZ(a) { return this.rotateOnAxis(new Vector3(0, 0, 1), a); },
		worldPosition() { return worldOf(this.index).p.clone(); },
		worldQuaternion() { return worldOf(this.index).q.clone(); }
	};
	function snap(v) { v.__e[0] = v.rotation.x; v.__e[1] = v.rotation.y; v.__e[2] = v.rotation.z; v.__e[3] = v.rotation.order; now && (now.memo = []); }
	/** the bone's local rotation, taking a script's write to .rotation into account */
	function effQ(v) {
		const r = v.rotation, e = v.__e;
		if (r.x !== e[0] || r.y !== e[1] || r.z !== e[2] || r.order !== e[3]) {
			v.quaternion.setFromEuler(r);
			snap(v);
		}
		return v.quaternion;
	}
	function setQ(v, q) {
		v.quaternion.copy(q).normalize();
		v.rotation.setFromQuaternion(v.quaternion);
		snap(v);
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
				v.rotation = new Euler();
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
			v.rotation.setFromQuaternion(v.quaternion);
			v.__e[0] = v.rotation.x; v.__e[1] = v.rotation.y; v.__e[2] = v.rotation.z; v.__e[3] = v.rotation.order;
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
	const parentWorldQ = (rig, i) => (rig.par[i] >= 0 ? worldOf(rig.par[i]).q : tmul(rootWorld(), rig.base[i]).q);
	/** turn bone i so its world rotation becomes dq * (its world rotation) */
	function turnWorld(rig, i, dq) {
		const wq = dq.clone().multiply(worldOf(i).q);
		setQ(rig.views[i], parentWorldQ(rig, i).clone().invert().multiply(wq));
	}
	function limit(rig, i, maxDeg) {
		if (!(maxDeg >= 0)) return;
		const v = rig.views[i];
		const rel = v.rest.quaternion.clone().invert().multiply(v.quaternion);
		const a = angleOf(rel), max = (maxDeg * Math.PI) / 180;
		if (a > max && a > 1e-9) setQ(v, v.rest.quaternion.clone().slerp(v.quaternion, max / a));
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
		const idx = chainOf(rig, spec || {});
		const target = vecOf(spec.target);
		if (!target) throw new Error('ik: target = [x, y, z] in world space');
		const limits = spec.limits || {};
		if (spec.fromRest !== false) for (let k = 0; k < idx.length - 1; k++) rig.views[idx[k]].reset();
		const tip = idx[idx.length - 1];
		if (idx.length === 3 && spec.solver !== 'ccd') {
			const [a, b, c] = idx;
			const A = worldOf(a).p, Bp = worldOf(b).p, C = worldOf(c).p;
			const l1 = Bp.distanceTo(A), l2 = C.distanceTo(Bp);
			const dv = target.clone().sub(A);
			const full = dv.length();
			const d = Math.min(Math.max(full, Math.abs(l1 - l2) + 1e-4, 1e-4), (l1 + l2) * 0.9999);
			const dir = full > 1e-6 ? dv.clone().divideScalar(full) : new Vector3(0, -1, 0);
			const pole = vecOf(spec.pole);
			const h = pole ? pole.clone().sub(A) : Bp.clone().sub(A);
			let perp = h.clone().sub(dir.clone().multiplyScalar(h.dot(dir)));
			if (perp.lengthSq() < 1e-10) perp = Math.abs(dir.y) < 0.9 ? new Vector3(0, 1, 0).sub(dir.clone().multiplyScalar(dir.y)) : new Vector3(1, 0, 0);
			perp.normalize();
			const cosA = Math.max(-1, Math.min(1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d)));
			const sinA = Math.sqrt(1 - cosA * cosA);
			const knee = A.clone().add(dir.clone().multiplyScalar(l1 * cosA)).add(perp.clone().multiplyScalar(l1 * sinA));
			turnWorld(rig, a, fromUnit(Bp.clone().sub(A).normalize(), knee.clone().sub(A).normalize()));
			limit(rig, a, limits[rig.n[a]]);
			const B2 = worldOf(b).p, C2 = worldOf(c).p;
			const goal = A.clone().add(dir.clone().multiplyScalar(d));
			turnWorld(rig, b, fromUnit(C2.clone().sub(B2).normalize(), goal.clone().sub(B2).normalize()));
			limit(rig, b, limits[rig.n[b]]);
		} else {
			const iters = Math.max(1, Math.min(32, spec.iterations || 12));
			for (let it = 0; it < iters; it++) {
				for (let k = idx.length - 2; k >= 0; k--) {
					const j = idx[k];
					const J = worldOf(j).p, E = worldOf(tip).p;
					const u = E.clone().sub(J), w = target.clone().sub(J);
					if (u.lengthSq() < 1e-12 || w.lengthSq() < 1e-12) continue;
					turnWorld(rig, j, fromUnit(u.normalize(), w.normalize()));
					limit(rig, j, limits[rig.n[j]]);
				}
				if (worldOf(tip).p.distanceTo(target) < 1e-4) break;
			}
		}
		const miss = worldOf(tip).p.distanceTo(target);
		return { ok: true, miss, reached: miss < 0.01 };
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
