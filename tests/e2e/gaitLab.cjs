// 108 K2 gait spike — the page-side lab, injected as SOURCE (page.evaluate of a string runs through
// the devtools protocol, so the page's CSP does not apply). Builds the cases' ground locally (never
// sent), spawns bugs from gaitFixtures.buildBug, drives their bodies once a frame, follows one with
// the camera, and measures frames. A body's motion is a pure function of `sessionNow()` seconds, the
// way Follow Path moves an object on every peer from the synced clock.

function gaitLab() {
	const t = window.__tp.test.v1;
	const THREE = t.THREE;
	const get = (s) => {
		let v;
		s.subscribe((x) => (v = x))();
		return v;
	};
	const group = () => get(t.objectsGroup);
	const lab = { drivers: [], extras: [], bugs: [], follow: null, camOffset: [2.2, 1.6, 2.6], time: 0, push: null };
	const add = (o) => {
		group().add(o);
		lab.extras.push(o);
		return o;
	};
	const mat = (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85 });
	lab.box = (w, h, d, pos, color, rot) => {
		const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color ?? 0x9a9a9a));
		m.position.set(...pos);
		if (rot) m.rotation.set(...rot);
		m.name = 'lab box';
		return add(m);
	};
	lab.clear = () => {
		for (const o of lab.extras) o.parent?.remove(o);
		lab.extras = [];
		lab.drivers = [];
		lab.bugs = [];
		lab.follow = null;
	};
	lab.bug = (opts) => {
		const b = window.__buildBug(THREE, opts);
		add(b);
		lab.bugs.push(b);
		return b;
	};
	const yawOf = (dx, dz) => Math.atan2(dx, dz);
	/** a closed smooth loop through waypoints at `speed` m/s @returns {(s: number) => {x, z, yaw}} */
	lab.loop = (points, speed, phase = 0) => {
		const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(p[0], 0, p[1])), true, 'centripetal');
		const len = curve.getLength();
		return (s) => {
			const u = (((phase + s * speed) / len) % 1 + 1) % 1;
			const p = curve.getPointAt(u);
			const d = curve.getTangentAt(u);
			return { x: p.x, z: p.z, yaw: yawOf(d.x, d.z) };
		};
	};
	lab.circle = (cx, cz, r, speed, phase = 0) => (s) => {
		const a = phase + (s * speed) / r;
		return { x: cx + r * Math.cos(a), z: cz + r * Math.sin(a), yaw: yawOf(-Math.sin(a), Math.cos(a)) };
	};
	/** drive `root` by `fn(s)` (s = session seconds); `frame` = an object whose matrix the pose is in */
	lab.drive = (root, fn, frame = null) => lab.drivers.push({ root, fn, frame });
	/** a scripted "player": a list of [until s, forward m/s, turn rad/s, strafe m/s]; accel-limited */
	lab.player = (root, script) => {
		const st = { x: root.position.x, z: root.position.z, yaw: root.rotation.y, v: 0, w: 0, sv: 0, last: null, t0: null };
		lab.drivers.push({
			root,
			step(s) {
				if (st.t0 === null) st.t0 = s;
				const dt = st.last === null ? 0 : Math.min(0.1, s - st.last);
				st.last = s;
				const e = s - st.t0;
				const row = script.find((r) => e < r[0]) ?? [0, 0, 0, 0];
				const ap = (cur, want, rate) => cur + Math.max(-rate * dt, Math.min(rate * dt, want - cur));
				st.v = ap(st.v, row[1], 1.5);
				st.w = ap(st.w, row[2], 4);
				st.sv = ap(st.sv, row[3] ?? 0, 1.5);
				st.yaw += st.w * dt;
				st.x += (Math.sin(st.yaw) * st.v + Math.cos(st.yaw) * st.sv) * dt;
				st.z += (Math.cos(st.yaw) * st.v - Math.sin(st.yaw) * st.sv) * dt;
				return { x: st.x, z: st.z, yaw: st.yaw };
			}
		});
	};
	/** a physics-style shove: a velocity kick that the ground's friction bleeds off (applied on top of any driver) */
	lab.shove = (root, vx, vz, spin = 0) => {
		lab.push = { root, vx, vz, spin };
	};
	const tmp = new THREE.Vector3();
	const tick = () => {
		const sAbs = t.sessionClock ? t.sessionClock.sessionNow() / 1000 : Date.now() / 1000;
		// films start each path at its beginning; the sync rows keep the shared clock (both tabs agree)
		if (lab.relative && lab.s0 === undefined) lab.s0 = sAbs;
		const s = lab.relative ? sAbs - lab.s0 : sAbs;
		const now = performance.now() / 1000;
		const dt = lab.lastTick ? Math.min(0.1, now - lab.lastTick) : 0;
		lab.lastTick = now;
		for (const d of lab.drivers) {
			const p = d.step ? d.step(s) : d.fn(s);
			if (d.frame) {
				d.frame.updateWorldMatrix(true, false);
				tmp.set(p.x, 0, p.z).applyMatrix4(d.frame.matrixWorld);
				const fy = new THREE.Euler().setFromQuaternion(d.frame.getWorldQuaternion(new THREE.Quaternion()), 'YXZ').y;
				d.root.position.copy(tmp);
				d.root.rotation.set(0, p.yaw + fy, 0);
			} else {
				d.root.position.set(p.x, d.root.position.y, p.z);
				d.root.rotation.set(0, p.yaw, 0);
			}
		}
		if (lab.push) {
			const P = lab.push;
			P.root.position.x += P.vx * dt;
			P.root.position.z += P.vz * dt;
			P.root.rotation.y += P.spin * dt;
			const k = Math.max(0, 1 - 2.5 * dt);
			P.vx *= k;
			P.vz *= k;
			P.spin *= k;
		}
		if (lab.tickExtra) lab.tickExtra(s, dt);
		if (lab.follow) {
			const cam = get(t.editorCam), orbit = get(t.orbitControls);
			const f = lab.follow.getWorldPosition(new THREE.Vector3());
			const tgt = orbit?.target ?? new THREE.Vector3();
			tgt.lerp(f, lab.snap ? 1 : 0.06);
			lab.snap = false;
			cam.position.set(tgt.x + lab.camOffset[0], tgt.y + lab.camOffset[1], tgt.z + lab.camOffset[2]);
			cam.lookAt(tgt);
			orbit?.update?.();
		}
		lab.raf = requestAnimationFrame(tick);
	};
	lab.start = () => {
		if (!lab.raf) lab.raf = requestAnimationFrame(tick);
	};
	lab.look = (p, tg) => {
		const cam = get(t.editorCam), orbit = get(t.orbitControls);
		cam.position.set(...p);
		orbit?.target?.set(...tg);
		orbit?.update?.();
		cam.lookAt(...tg);
	};
	/** frames over `ms`: p50 / p95 frame ms, and the gait / constraint pass ms per frame */
	lab.perf = async (ms) => {
		const c = t.constraints;
		c.resetGaitStats();
		const frames = [];
		let last = performance.now();
		const end = last + ms;
		await new Promise((done) => {
			const f = () => {
				const n = performance.now();
				frames.push(n - last);
				last = n;
				if (n < end) requestAnimationFrame(f);
				else done();
			};
			requestAnimationFrame(f);
		});
		frames.sort((a, b) => a - b);
		const st = c.gaitStats;
		const q = (p) => frames[Math.min(frames.length - 1, Math.floor(frames.length * p))];
		return {
			frames: frames.length,
			p50: q(0.5),
			p95: q(0.95),
			gaitMs: st.frames ? st.ms / st.frames : 0,
			passMs: st.frames ? st.passMs / st.frames : 0,
			raysPerFrame: st.frames ? st.rays / st.frames : 0,
			bodies: st.bodies,
			legs: st.legs,
			// 65: the governor (walkers walking / dropped to legs at rest, its cap) and the probe's meshes tested a frame
			active: st.active,
			dropped: st.dropped,
			maxActive: Number.isFinite(st.maxActive) ? st.maxActive : null,
			passEma: st.passEma,
			budgetMs: st.budgetMs,
			testedPerFrame: st.frames && c.groundStats ? c.groundStats.tested / st.frames : 0
		};
	};
	window.__gaitLab = lab;
	return true;
}

module.exports = { gaitLab };
