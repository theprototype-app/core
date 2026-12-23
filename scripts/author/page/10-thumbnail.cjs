// In-page section "thumbnail" of the author build. It runs INSIDE the app page: index.cjs sends its
// source text there, so it may use only its own locals and the shared bag `c` (no require, no outer names).
module.exports = async function sectionThumbnail(c) {
	const { T, s, d, kitPacks, group, fallbackSubs, build } = c;
	let thumb = null;
	/** @type {string | null} */ let thumbError = null;
	try {
		const T = s.THREE;
		/** @type {any} */ let liveScene;
		s.globalScene.subscribe((v) => (liveScene = v))();
		/** @type {any} */ let liveRenderer;
		s.globalRenderer.subscribe((v) => (liveRenderer = v))();
		const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
		renderer.setSize(480, 270);
		renderer.shadowMap.enabled = true;
		renderer.shadowMap.type = T.PCFShadowMap;
		/** @type {any} */ let post;
		s.scenePost?.scenePost?.subscribe((/** @type {any} */ v) => (post = v))();
		const tonemap = post?.enabled !== false ? (post?.effects ?? []).find((/** @type {any} */ fx) => fx.kind === 'tonemapping' && fx.enabled !== false) : null;
		const CURVES = { AGX: T.AgXToneMapping, ACES_FILMIC: T.ACESFilmicToneMapping, NEUTRAL: T.NeutralToneMapping, REINHARD: T.ReinhardToneMapping, CINEON: T.CineonToneMapping, LINEAR: T.LinearToneMapping };
		// what the DESKTOP frame shows: a composed frame (the default Shaded+AO view mode
		// keeps the composer running) never receives the renderer's own ACES — only a stack
		// Tone mapping entry maps it (the "renderer.toneMapping NEVER REACHES A COMPOSED
		// FRAME" gotcha). So: the stack's curve, else none. `thumb.toneMapping` overrides.
		const PICK = { agx: 'AGX', aces: 'ACES_FILMIC', neutral: 'NEUTRAL', reinhard: 'REINHARD', cineon: 'CINEON', linear: 'LINEAR' };
		const forced = d.thumb?.toneMapping;
		renderer.toneMapping =
			forced === 'none'
				? T.NoToneMapping
				: forced
					? (/** @type {any} */ (CURVES)[/** @type {any} */ (PICK)[forced] ?? ''] ?? T.NoToneMapping)
					: tonemap
						? (/** @type {any} */ (CURVES)[tonemap.params?.mode ?? 'AGX'] ?? T.AgXToneMapping)
						: T.NoToneMapping;
		renderer.toneMappingExposure = liveRenderer?.toneMappingExposure ?? 1;
		const scene = new T.Scene();
		const bg = liveScene?.background;
		// an HDRI sky is a texture of the app's own renderer: this one cannot read it, so the app draws the sky (below)
		const liveSky = bg?.isRenderTargetTexture ? bg : null;
		scene.background = liveSky ? null : bg?.isColor ? bg.clone() : bg ?? new T.Color('#232a33');
		if (liveScene?.fog) scene.fog = liveScene.fog.clone();
		const envRoot = liveScene?.getObjectByName('environment-root');
		if (envRoot) scene.add(envRoot.clone(true));
		// 30c: a level of kit pieces is CLONED, not round-tripped — toJSON writes every
		// piece's textures as PNG data URLs (7.9 MB for one wall), which is the very cost
		// the kit references exist to avoid. Every other def renders exactly as before.
		const clone = kitPacks(d.objects, new Set()).size ? group.clone(true) : await new T.ObjectLoader().parseAsync(group.toJSON()); // parse() returns before its pictures are there: textured things came out black
		scene.add(clone);
		// 40 F14: a FALLBACK LOD group draws its real model (a scene-root substitute the live
		// renderer swaps in per frame) — the card shows that model, not the stand-in
		for (const sub of fallbackSubs) {
			const twin = clone.getObjectByProperty('uuid', sub.uuid);
			if (!twin) continue;
			twin.traverse((/** @type {any} */ n) => {
				if (n.isMesh) n.visible = false;
			});
			const copy = sub.tree.clone(true);
			copy.matrixAutoUpdate = false;
			copy.matrix.copy(sub.world);
			copy.visible = true;
			scene.add(copy);
		}
		// 21-C C6-b: a module's WORLD lives at the scene root (golden rule 5), so a
		// card rendered from objectsGroup alone shows a dungeon template as a lone
		// arch. `thumb.sceneGroups` names scene-root groups to include — cloned into
		// the offscreen scene, never moved; absent, the picture is what it always was.
		for (const name of d.thumb?.sceneGroups ?? []) {
			const live = liveScene?.getObjectByName(name);
			if (live) clone.add(live.clone(true));
			else console.log('  WARN thumb.sceneGroups: no scene-root group named ' + name);
		}
		// 31-towers: CARD-ONLY dressing — objects built for the picture and never saved
		// (the scene was exported above). A Towers level deals its pieces at play time, so
		// an honest card of the FILE is an empty arena; the card shows a round in progress.
		for (const o of d.thumb?.dress ?? []) clone.add(build(o));
		// camera markers are chrome, not scenery
		clone.traverse((/** @type {any} */ n) => {
			if (n.userData?.camera) n.visible = false;
			// 36-water: the offscreen card has no water renderer — draw a water volume as a
			// translucent stand-in in its own colours (an opaque box otherwise hides the tank)
			if (n.isMesh && n.userData?.water) {
				const look = n.userData.water.look ?? {};
				const c = new T.Color(look.shallowColor ?? '#5fd3e6').lerp(new T.Color(look.deepColor ?? '#0b4f6c'), 0.55);
				const glow = Number(look.emissiveStrength) || 0;
				n.material = new T.MeshStandardMaterial({
					color: c,
					roughness: 0.08,
					metalness: 0,
					transparent: (look.opacity ?? 0.85) < 0.99 && !glow,
					opacity: glow ? 1 : 0.5,
					depthWrite: false,
					emissive: glow ? new T.Color(look.emissive ?? '#000000') : new T.Color(0),
					emissiveIntensity: glow
				});
				n.castShadow = false;
			}
		});
		scene.updateMatrixWorld(true);
		// a spot/directional shines along its -Z (24-E1) — lightHelpers seats its target
		// there every frame in the live app; nothing does in this offscreen scene
		let lights = 0;
		scene.traverse((/** @type {any} */ n) => {
			if (!n.isLight || !n.visible || !(n.intensity > 0)) return;
			let shown = true;
			for (let p = n.parent; p; p = p.parent) if (!p.visible) shown = false;
			if (!shown) return;
			lights++;
			if ((n.isSpotLight || n.isDirectionalLight) && n.parent !== scene.getObjectByName('environment-root')) {
				const at = n.getWorldPosition(new T.Vector3());
				const fwd = new T.Vector3(0, 0, -1).applyQuaternion(n.getWorldQuaternion(new T.Quaternion()));
				n.target.position.copy(at).add(fwd.multiplyScalar(10));
				scene.add(n.target);
				n.target.updateMatrixWorld(true);
			}
		});
		if (!lights) {
			scene.add(new T.HemisphereLight(0xffffff, 0x444466, 2.2));
			const sun = new T.DirectionalLight(0xffffff, 1.4);
			sun.position.set(6, 10, 4);
			scene.add(sun);
		}
		const box = new T.Box3().setFromObject(clone);
		// the CONTENT box: every visible mesh except floor-like slabs (thin, and covering
		// over a quarter of the whole footprint); the whole box when nothing else is left
		const whole = box.getSize(new T.Vector3());
		const footprint = Math.max(whole.x * whole.z, 1e-6);
		const content = new T.Box3();
		clone.traverse((/** @type {any} */ n) => {
			if (!n.isMesh || !n.visible || n.userData?.camera) return;
			const b = new T.Box3().setFromObject(n);
			if (b.isEmpty()) return;
			const sz = b.getSize(new T.Vector3());
			const slab = sz.y < 0.05 * Math.max(sz.x, sz.z) && (sz.x * sz.z) / footprint > 0.25;
			if (!slab) content.union(b);
		});
		const frame = content.isEmpty() ? box : content;
		// long hair and fur stand in world space beside the objects (hair/hairStrands.js, fur/furRuntime.js): in the picture, not in the fit
		for (const live of liveScene?.children ?? []) if (['hair-strands', 'fur-coat', 'fur-shells'].includes(live.name)) scene.add(live.clone(false));
		const center = frame.getCenter(new T.Vector3());
		// FIT the box to the 16:9 frame from the 3/4 direction: every corner q (relative
		// to the centre) needs |q.right| <= tanH * depth and |q.up| <= tanV * depth, where
		// depth = dist - q.dir — so the distance is the max over the eight corners (a
		// bounding sphere wastes the card's width on a box that is long and low)
		const fov = 40;
		const dir = new T.Vector3(0.55, 0.42, 0.72).normalize();
		const fwd = dir.clone().negate();
		const right = new T.Vector3().crossVectors(fwd, new T.Vector3(0, 1, 0)).normalize();
		const up = new T.Vector3().crossVectors(right, fwd);
		const tanV = Math.tan(((fov / 2) * Math.PI) / 180);
		const tanH = tanV * (480 / 270);
		let dist = 1;
		for (const x of [frame.min.x, frame.max.x])
			for (const y of [frame.min.y, frame.max.y])
				for (const z of [frame.min.z, frame.max.z]) {
					const q = new T.Vector3(x, y, z).sub(center);
					const along = q.dot(dir);
					dist = Math.max(dist, Math.abs(q.dot(right)) / tanH + along, Math.abs(q.dot(up)) / tanV + along);
				}
		dist *= 1.08;
		const span = Math.max(whole.length(), dist * 2);
		let camera = new T.PerspectiveCamera(fov, 480 / 270, Math.max(dist / 200, 0.01), dist + span * 4);
		camera.position.copy(center).add(dir.clone().multiplyScalar(dist));
		camera.lookAt(center);
		// 28-G: `thumb.camera` renders the card THROUGH a named camera object — the
		// hero shot the def already authored — instead of the fitted 3/4 view.
		const hero = d.thumb?.camera ? group.getObjectByName(d.thumb.camera) : null;
		if (hero) {
			group.updateMatrixWorld(true);
			const spec = hero.userData?.camera ?? {};
			camera = new T.PerspectiveCamera(spec.fov ?? 50, 480 / 270, spec.near ?? 0.1, spec.far ?? 1000);
			hero.getWorldPosition(camera.position);
			hero.getWorldQuaternion(camera.quaternion);
		} else if (d.view) {
			// the editor view the file opens on — the author already chose it
			/** @type {any} */ let editorCam;
			s.globalCamera.subscribe((v) => (editorCam = v))();
			camera = new T.PerspectiveCamera(editorCam?.fov ?? 50, 480 / 270, 0.1, 2000);
			camera.position.set(d.view.pos[0], d.view.pos[1], d.view.pos[2]);
			camera.lookAt(d.view.target[0], d.view.target[1], d.view.target[2]);
		}
		renderer.render(scene, camera);
		const card = document.createElement('canvas');
		card.width = 480;
		card.height = 270;
		const g = /** @type {CanvasRenderingContext2D} */ (card.getContext('2d'));
		const front = await createImageBitmap(renderer.domElement);
		if (liveSky) {
			const sky = new T.Scene();
			sky.background = liveSky;
			sky.backgroundRotation.copy(liveScene.backgroundRotation);
			sky.backgroundBlurriness = liveScene.backgroundBlurriness;
			const target = new T.WebGLRenderTarget(480, 270, { type: T.FloatType });
			const before = liveRenderer.getRenderTarget();
			liveRenderer.setRenderTarget(target);
			liveRenderer.render(sky, camera);
			const px = new Float32Array(480 * 270 * 4);
			liveRenderer.readRenderTargetPixels(target, 0, 0, 480, 270, px);
			liveRenderer.setRenderTarget(before);
			target.dispose();
			const image = g.createImageData(480, 270);
			const c = new T.Color();
			for (let y = 0; y < 270; y++)
				for (let x = 0; x < 480; x++) {
					const from = ((269 - y) * 480 + x) * 4;
					c.setRGB(Math.min(1, px[from]), Math.min(1, px[from + 1]), Math.min(1, px[from + 2])).convertLinearToSRGB();
					image.data.set([c.r * 255, c.g * 255, c.b * 255, 255], (y * 480 + x) * 4);
				}
			g.putImageData(image, 0, 0);
		}
		g.drawImage(front, 0, 0);
		thumb = card.toDataURL('image/webp', 0.82);
		renderer.dispose();
		renderer.forceContextLoss?.();
	} catch (e) {
		console.log('thumb failed', e);
		// 36-fb: say WHY in the runner's own output (the page console is not forwarded)
		thumbError = String(/** @type {any} */ (e)?.stack ?? e).slice(0, 600);
	}
	Object.assign(c, { thumb, thumbError });
};
