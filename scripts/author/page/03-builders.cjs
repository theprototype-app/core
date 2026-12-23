// In-page section "builders" of the author build. It runs INSIDE the app page: index.cjs sends its
// source text there, so it may use only its own locals and the shared bag `c` (no require, no outer names).
module.exports = async function sectionBuilders(c) {
	const { d, T, kitFiles, fitShadows, s, hex, roundedBox, PHYSICAL_KEYS, animQueue } = c;
	// 28-G: ONE recursive builder. The four original primitives take exactly the
	// steps they always did, in the same order, so every earlier def is byte-identical.
	// `mirror` reflects across x = 0: position x negated, yaw and roll NEGATED — a
	// reflection flips handedness, and every primitive here is symmetric about its own
	// axes, so the reflected shape is the same primitive posed (rx, -ry, -rz); a spline
	// reflects its points. A ghost's material is faded and it casts no shadow.
	// 31-towers: the app's own BUILDING BLOCKS (Wedge / Arch / Corner / Stairs) — the same
	// builders `/create Wedge` uses, fetched only when a def asks for one
	const blockBuilders = d.objects.some((/** @type {any} */ o) => o.type === 'block')
		? (await import('/src/lib/customGeometries.js')).customGeometryBuilders
		: null;
	// 36-sim: the app's Fluid tank (`/create FluidTank w h d`), fetched only when a def asks
	const simTank = d.objects.some((/** @type {any} */ o) => o.type === 'fluidtank')
		? await import('/src/lib/sim/fluidTank.js')
		: null;
	// 36-backlog-21c: a procedural TERRAIN (C1's builder + its geometryParams stamp), fetched only when a def asks
	const terrainBuilder = d.objects.some((/** @type {any} */ o) => o.type === 'terrain')
		? (await import('/src/lib/customGeometries.js')).terrainGeometry
		: null;
	// 36-fb: a Fluid emitter (`/create FluidEmitter`) and a Flow path (`/create FlowPath`)
	const simFluid = d.objects.some((/** @type {any} */ o) => o.type === 'fluidemitter' || o.type === 'flowpath')
		? { ...(await import('/src/lib/sim/fluidEmitterObject.js')), ...(await import('/src/lib/sim/flowPathObject.js')), ...(await import('/src/lib/sim/fluidEmitterCore.js')) }
		: null;
	// cloth and ropes (`/create Cloth flag`, `/create Rope chain`): the app's own mesh and settings
	const breakPresets = d.objects.some((/** @type {any} */ o) => o.skin) ? await import('/src/lib/breaking/breakPresets.js') : null;
	const softMake = d.objects.some((/** @type {any} */ o) => o.type === 'cloth' || o.type === 'rope') ? await import('/src/lib/softbody/softPresets.js') : null;
	// 93: a Portal / a Checkpoint — the app's own geometry, stamp and record (gameLevels/objects.js)
	const levelObjects = d.objects.some((/** @type {any} */ o) => o.type === 'portal' || o.type === 'checkpoint')
		? await import('/src/lib/gameLevels/objects.js')
		: null;
	/** @param {any} o @param {{mirror?: boolean, prefix?: string, opacity?: number, shadow?: boolean}} [opts] */
	const build = (o, opts = {}) => {
		const mirror = !!opts.mirror;
		const pos = o.pos ? [mirror ? -o.pos[0] : o.pos[0], o.pos[1], o.pos[2]] : null;
		const rot = o.rot ? [o.rot[0], mirror ? -o.rot[1] : o.rot[1], mirror ? -o.rot[2] : o.rot[2]] : null;
		/** @type {any} */
		let object;
		if (o.type === 'group' || o.type === 'empty') {
			object = new T.Group();
			for (const child of o.children ?? []) object.add(build(child, opts));
		} else if (o.type === 'kit') {
			// 30c: a hollow STUB — the app's packRefs watcher refills it from the pack
			// (awaited below, before the card renders and the file is written)
			const path = kitFiles[o.pack]?.[o.item];
			if (!path) throw new Error('kit "' + o.name + '": pack ' + o.pack + ' has no item "' + o.item + '"');
			object = new T.Group();
			object.userData.packRef = { pack: o.pack, item: o.item, path, kids: [] };
			object.userData.packStub = true;
			if (o.scale != null) {
				const k = Array.isArray(o.scale) ? o.scale : [o.scale, o.scale, o.scale];
				object.scale.set(k[0], k[1], k[2]);
			}
		} else if (o.type === 'light' && o.kind && o.kind !== 'point') {
			// 30 author-kit: spot / directional / hemisphere. Spot and directional follow
			// createLight's convention (cast shadows by default, the V-1 bias pair) and aim
			// by ROTATION (24-E1: they shine along local -Z; lightHelpers places the target
			// on that forward) — `target` is a WORLD point applied with lookAt once the
			// position is set, below. A directional's ortho frustum is FITTED to the built
			// scene after every object exists (`fitShadows`), unless `fit: false`.
			if (o.kind === 'hemisphere') {
				object = new T.HemisphereLight(o.color ?? 0xffffff, o.groundColor ?? 0x444444, o.intensity ?? 1);
			} else if (o.kind === 'spot' || o.kind === 'directional') {
				object =
					o.kind === 'spot'
						? new T.SpotLight(o.color ?? 0xffffff, o.intensity ?? 1, o.distance ?? 0, o.angle ?? Math.PI / 6, o.penumbra ?? 0.3, o.decay ?? 2)
						: new T.DirectionalLight(o.color ?? 0xffffff, o.intensity ?? 1);
				object.castShadow = o.castShadow ?? true;
				object.shadow.bias = -0.0002;
				object.shadow.normalBias = 0.02;
				if (o.shadowMapSize) {
					object.userData.shadowMapSize = o.shadowMapSize;
					object.shadow.mapSize.set(o.shadowMapSize, o.shadowMapSize);
				}
				if (o.kind === 'directional' && object.castShadow && o.shadowRadius > 0) {
					// a wide sea or ground must not stretch the map: only this far around its target is in it
					const cam = object.shadow.camera;
					const r = o.shadowRadius;
					Object.assign(cam, { left: -r, right: r, top: r, bottom: -r, near: 0.5, far: object.position.length() + r * 2 });
					cam.updateProjectionMatrix();
				} else if (o.kind === 'directional' && object.castShadow && o.fit !== false) fitShadows.push(object);
			} else throw new Error('light: unknown kind "' + o.kind + '" (point | spot | directional | hemisphere)');
		} else if (o.type === 'light') {
			// a point light: a viewpoint's worth of scenery it lights, no shadow map
			object = new T.PointLight(o.color ?? 0xffffff, o.intensity ?? 1, o.distance ?? 0, o.decay ?? 2);
			object.castShadow = false;
		} else if (o.type === 'camera') {
			// the app's OWN marker: /create Camera builds the body and stamps
			// userData.camera (geometries.svelte.js), so a camera authored here is the
			// one a user makes. The create selects + attaches the gizmo — undo that —
			// and aim with the CAMERA convention (-Z forward: Matrix4.lookAt(eye,
			// target, up); Object3D.lookAt on a plain mesh faces +Z, the gotcha).
			s.commandsHandler.sceneCommand('/create Camera');
			s.selectedObject.subscribe((v) => (object = v))();
			/** @type {any} */ let controls;
			s.TControls.subscribe((v) => (controls = v))();
			controls?.detach?.();
			s.objectActions.deselectObject();
			if (o.lookAt && pos) {
				const m = new T.Matrix4().lookAt(new T.Vector3(...pos), new T.Vector3(...o.lookAt), new T.Vector3(0, 1, 0));
				object.quaternion.setFromRotationMatrix(m);
			}
			object.userData.camera = {
				...object.userData.camera,
				...(o.fov ? { fov: o.fov } : {}),
				...(o.aspect ? { aspect: o.aspect } : {})
			};
		} else if (o.type === 'spline') {
			// the record lives in the mesh's frame, re-seated on the centroid (the
			// finishSpline ritual), so the object's origin and gizmo pivot are sane
			const pts = o.points.map((/** @type {any} */ p) => ({ pos: [mirror ? -p.pos[0] : p.pos[0], p.pos[1], p.pos[2]], radius: p.radius }));
			const c = [0, 1, 2].map((i) => pts.reduce((a, /** @type {any} */ p) => a + p.pos[i], 0) / pts.length);
			object = s.splineTool.createSplineMesh(
				{
					points: pts.map((/** @type {any} */ p) => ({ pos: [p.pos[0] - c[0], p.pos[1] - c[1], p.pos[2] - c[2]], radius: p.radius })),
					color: hex(o.color ?? 0xff7b3d),
					closed: !!o.closed
				},
				new T.Vector3(c[0], c[1], c[2])
			);
		} else {
			let geo;
			if (o.type === 'box' && o.bevel > 0) geo = roundedBox(o.size[0], o.size[1], o.size[2], o.bevelSegments ?? 3, o.bevel);
			// `segments` [x, y, z]: points for a Wind Sway or a Body Wave to bend (a plain box has only its corners)
			else if (o.type === 'box') geo = new T.BoxGeometry(o.size[0], o.size[1], o.size[2], ...(o.segments ?? []));
			else if (o.type === 'cylinder') geo = new T.CylinderGeometry(o.r, o.r2 ?? o.r, o.h, 24);
			else if (o.type === 'sphere') geo = new T.SphereGeometry(o.r, 24, 16);
			else if (o.type === 'torus') geo = new T.TorusGeometry(o.r, o.tube ?? o.r * 0.2, 16, 40);
			// 30 author-kit: four more primitives, all core three geometries ObjectLoader
			// rebuilds from their parameters (so the .tpscene stays small). A plane faces +Z
			// (rotate it -90deg on x to lie flat); a ring is the flat annulus, also +Z.
			else if (o.type === 'capsule') geo = new T.CapsuleGeometry(o.r, o.h ?? o.length ?? 1, 8, 16);
			else if (o.type === 'plane') geo = new T.PlaneGeometry(o.size[0], o.size[1]);
			else if (o.type === 'ring') geo = new T.RingGeometry(o.inner ?? o.r * 0.5, o.r, 48);
			else if (o.type === 'icosahedron') geo = new T.IcosahedronGeometry(o.r, o.detail ?? 0);
			else if (o.type === 'dodecahedron') geo = new T.DodecahedronGeometry(o.r, o.detail ?? 0);
			else if (o.type === 'cone') geo = new T.ConeGeometry(o.r, o.h, 24);
			// 31-towers: a building block, bottom-anchored like `/create Wedge` (origin on the floor)
			else if (o.type === 'block') {
				const make = blockBuilders?.[o.shape];
				if (!make || !['Wedge', 'Arch', 'Corner', 'Stairs'].includes(o.shape))
					throw new Error('object "' + o.name + '": unknown block "' + o.shape + '" (Wedge | Arch | Corner | Stairs)');
				geo = make(...(o.args ?? []));
			}
			// 36-sim: a fluid tank — open glass box; userData.fluid + its compound collider below
			else if (o.type === 'fluidtank') geo = simTank.fluidTankGeometry(...(o.size ?? []));
			// 36-backlog-21c: a parametric terrain — the app's own builder, so the Inspector's Terrain rows edit it
			else if (o.type === 'terrain') geo = terrainBuilder(o.terrain ?? {});
			// 36-fb: a spout / a flow path's ribbon (built again from its record below)
			else if (o.type === 'fluidemitter') geo = simFluid.fluidEmitterGeometry();
			else if (o.type === 'flowpath') geo = simFluid.flowPathGeometry(o.flowPath);
			// 93: a portal's doorway / a checkpoint's pad (stamped with its record below)
			else if (o.type === 'portal') geo = levelObjects.portalGeometry();
			else if (o.type === 'checkpoint') geo = levelObjects.checkpointGeometry();
			// plain triangles: positions and an index, flat shaded by default
			else if (o.type === 'mesh') {
				geo = new T.BufferGeometry();
				geo.setAttribute('position', new T.Float32BufferAttribute(o.positions, 3));
				geo.setIndex(o.index);
				if (o.flatShading !== false) geo = geo.toNonIndexed();
				geo.computeVertexNormals();
			}
			else if (o.type === 'cloth' || o.type === 'rope') {
				const table = o.type === 'cloth' ? softMake.CLOTH_PRESETS : softMake.ROPE_PRESETS;
				if (!Object.hasOwn(table, o.preset)) throw new Error('object "' + o.name + '": unknown ' + o.type + ' "' + o.preset + '" (' + Object.keys(table).join(' | ') + ')');
				geo = o.type === 'cloth' ? softMake.clothGeometry(T, o.preset) : new T.SphereGeometry(0.05, 12, 8);
			}
			else throw new Error('object "' + o.name + '": unknown type "' + o.type + '"');
			// 30 author-kit: MeshPhysicalMaterial when a def asks for `physical` or uses any
			// field only it has; MeshToonMaterial for `toon`. Absent all of those it is the
			// same MeshStandardMaterial as ever (byte-identical defs).
			const physical = o.physical || PHYSICAL_KEYS.some((k) => o[k] != null);
			/** @type {any} */
			let mat;
			if (o.toon) mat = new T.MeshToonMaterial({ color: o.color });
			else if (physical) {
				mat = new T.MeshPhysicalMaterial({ color: o.color, roughness: o.roughness ?? 0.85, metalness: o.metalness ?? 0 });
				for (const k of PHYSICAL_KEYS) {
					if (o[k] == null) continue;
					if (k === 'sheenColor') mat.sheenColor = new T.Color(o[k]);
					else mat[k] = o[k];
				}
			} else
				mat = new T.MeshStandardMaterial({
					color: o.color,
					roughness: o.roughness ?? 0.85,
					metalness: o.metalness ?? 0
				});
			if (o.flatShading) mat.flatShading = true;
			if (o.side === 'double') mat.side = T.DoubleSide;
			else if (o.side === 'back') mat.side = T.BackSide;
			// B8: material EMISSIVE + opacity, so a game can glow a pad or float a
			// translucent marker without a shader doc (which the user found "strange").
			// emissiveIntensity multiplies the emissive COLOUR, so both are needed.
			if (o.emissive != null && opts.opacity == null) {
				mat.emissive = new T.Color(o.emissive);
				mat.emissiveIntensity = o.emissiveIntensity ?? 1;
			}
			if (o.opacity != null && o.opacity < 1) {
				mat.transparent = true;
				mat.opacity = o.opacity;
			}
			object = new T.Mesh(geo, mat);
		}
		// a ghost fades WHATEVER it is made of — the spline builds its own material
		// above, so this sits after every branch rather than inside the primitive one
		if (opts.opacity != null && object.material) {
			object.material.transparent = true;
			object.material.opacity = opts.opacity;
		}
		if (o.type === 'fluidtank') {
			simTank.stampFluidTank(object, ...(o.size ?? []));
			if (o.fluid) object.userData.fluid = { ...object.userData.fluid, ...o.fluid };
		}
		if (o.type === 'cloth' || o.type === 'rope') {
			softMake.stampSoft(object, o.type === 'cloth' ? 'Cloth' : 'Rope', o.preset, T);
			if (o.color != null) object.material.color.set(o.color);
			// its settings over the preset's; `on`, `a.on`, `b.on` name objects and are resolved in 04-finish-objects
			Object.assign(object.userData[o.type], structuredClone(o[o.type] ?? {}));
		}
		if (o.type === 'terrain') {
			object.userData.terrain = true;
			object.userData.geometryParams = { gtype: 'Terrain', params: { ...(o.terrain ?? {}) } };
		}
		// 36-backlog-21c: a MESH may carry visual children too (a car's wheels and cabin); a
		// group/empty already builds its own above
		if (o.children && o.type !== 'group' && o.type !== 'empty' && o.type !== 'kit')
			for (const child of o.children) object.add(build(child, opts));
		// and a non-kit object may be SCALED (a spline flattened into a road ribbon); a kit
		// piece takes its own `scale` above
		if (o.scale != null && o.type !== 'kit') {
			const k = Array.isArray(o.scale) ? o.scale : [o.scale, o.scale, o.scale];
			object.scale.set(k[0], k[1], k[2]);
		}
		// 36-fb: the emitter's settings (`fluidEmitter`, merged over the defaults) and the
		// path's record (`flowPath`); `fluid` on any OTHER object = its Fluid interaction
		if (o.type === 'fluidemitter') {
			simFluid.stampFluidEmitter(object);
			const e = object.userData.fluidEmitter;
			object.userData.fluidEmitter = simFluid.normalizeEmitter({ ...e, ...(o.fluidEmitter ?? {}), area: { ...e.area, ...(o.fluidEmitter?.area ?? {}) } });
		}
		if (o.type === 'flowpath') {
			simFluid.stampFlowPath(object);
			simFluid.applyFlowPathTo(object, { ...object.userData.flowPath, ...(o.flowPath ?? {}) });
		}
		// 93: the portal's / checkpoint's record (`portal` / `checkpoint` on the def, over the defaults)
		if (o.type === 'portal') {
			levelObjects.stampPortal(object);
			object.userData.portal = levelObjects.normalizePortal({ ...object.userData.portal, ...(o.portal ?? {}) });
		}
		if (o.type === 'checkpoint') {
			levelObjects.stampCheckpoint(object);
			object.userData.checkpoint = levelObjects.normalizeCheckpoint({ ...object.userData.checkpoint, ...(o.checkpoint ?? {}) });
		}
		if (typeof o.fluid === 'string' && o.type !== 'fluidtank' && o.fluid !== 'auto') object.userData.fluidInteraction = o.fluid;
		object.name = (opts.prefix ?? '') + o.name;
		if (pos && o.type !== 'spline') object.position.set(pos[0], pos[1], pos[2]);
		if (rot) object.rotation.set(rot[0], rot[1], rot[2]);
		// 36-fb: `scale` on any object (a kit piece has its own, above)
		if (o.scale != null && o.type !== 'kit') {
			const k = Array.isArray(o.scale) ? o.scale : [o.scale, o.scale, o.scale];
			object.scale.set(k[0], k[1], k[2]);
		}
		if (o.breakable && !mirror) object.userData.breakable = structuredClone(o.breakable);
		// the picture of what it is made of (stone | wood | blocks), after its children are in it
		if (o.skin && !mirror) breakPresets.paintSkin(T, object, o.skin);
		if (o.physics && !mirror) object.userData.physics = o.physics;
		// 36-fb-water F15's `children` on any primitive is the 36-backlog-21c block above (both lanes
		// added one; the 1.25 union built every child twice — 36-int-125). The parent's collider stays
		// its own shape (collider: 'hull' reads the parent mesh only)
		// 30 author-kit: object FLAGS. Each lands where the app itself keeps it, so the
		// .tpscene carries it the ordinary way (userData rides toJSON; a clip rides the
		// animations block). A mirror ghost takes none of them (it is decoration).
		if (!mirror) {
			// select-through: a shell (wall, ceiling, glass) the editor's pick passes by
			if (o.pick === 'through') object.userData.pick = 'through';
			// the transform ORIGIN (objectOrigin's local pivot offset) — a Door preset
			// swings about it, so a hinge is authored here
			if (Array.isArray(o.origin)) object.userData.origin = o.origin.map(Number);
			// a particle emitter from a preset (particlePresets), optionally patched —
			// fur, and a hair look with a style of long hair: what the Inspector's picks write (furActions.setObjectFur, hairActions.setObjectHair)
			if (o.fur) {
				const { preset, ...rest } = o.fur;
				object.userData.fur = s.furCore.furOf({ ...s.furCore.FUR_PRESETS.find((/** @type {any} */ f) => f.value === (preset ?? 'fox'))?.fur, ...rest });
			}
			if (o.hair) {
				const { preset, style, ...rest } = o.hair;
				object.userData.hair = s.hairCore.hairOf({ ...s.hairCore.hairPreset(preset ?? 'natural'), ...s.hairCore.HAIR_STYLES.find((/** @type {any} */ h) => h.value === style)?.hair, ...rest });
			}
			// the config addParticlesPreset writes to userData.particles
			if (o.particles) {
				const spec = typeof o.particles === 'string' ? { preset: o.particles } : o.particles;
				if (!s.particlePresets.PARTICLE_PRESETS.some((/** @type {any} */ p) => p.key === spec.preset))
					throw new Error('object "' + o.name + '": no particle preset "' + spec.preset + '"');
				const base = s.particlePresets.particlePreset(spec.preset);
				if (!base) throw new Error('object "' + o.name + '": no particle preset "' + spec.preset + '"');
				const { preset: _preset, ...patch } = spec;
				object.userData.particles = { ...structuredClone(base), ...patch };
			}
			// 36-water: a water volume from a preset (`water: 'pool'` or {preset, shape?, level?,
			// look?, waves?, bubbles?, flow?, ...}) — userData.water, the W1 blob — and a
			// standalone bubble emitter (`bubbles: {...}` on a dry object, userData.bubbles)
			if (o.water) {
				const spec = typeof o.water === 'string' ? { preset: o.water } : o.water;
				const base = s.waterPresets.waterPreset(spec.preset ?? 'pool', spec.shape ? { shape: spec.shape } : {});
				if (!base) throw new Error('object "' + o.name + '": no water preset "' + spec.preset + '"');
				const { preset: _wp, look, waves, bubbles, ...top } = spec;
				const blob = { ...base, ...top, look: { ...base.look, ...(look ?? {}) }, waves: { ...base.waves, ...(waves ?? {}) }, bubbles: { ...base.bubbles, ...(bubbles ?? {}) } };
				object.userData.water = s.waterVolumes.normalizeWater(blob);
				// a pass-through sensor, never a solid wall (Create -> Water does the same)
				if (!o.physics) object.userData.physics = { mode: 'static', sensor: true };
			} else if (o.bubbles) {
				object.userData.bubbles = { ...s.waterPresets.BUBBLE_DEFAULTS, enabled: true, ...o.bubbles };
			}
			// 40 F14: a LOD group block (lodGroupCore's userData.lod) — `fallback: true` makes the
			// object's own primitives the stand-in for the pack model its levels name
			if (o.lod) {
				const block = s.lodGroupCore?.normalizeLodGroup?.(o.lod) ?? o.lod;
				if (!block?.levels) throw new Error('object "' + o.name + '": its lod block has no usable levels');
				object.userData.lod = block;
			}
			// animation presets are applied once the object has a uuid in the scene
			if (o.anim) animQueue.push({ object, anim: o.anim });
		}
		// a spot/directional aims by rotation at a WORLD point (see the light branch)
		if (o.target && (object.isSpotLight || object.isDirectionalLight)) {
			const t = o.target;
			object.updateMatrixWorld(true);
			object.lookAt(mirror ? -t[0] : t[0], t[1], t[2]);
		}
		if (o.shadow === false || opts.shadow === false) {
			// shadowDefaults sweeps cast/receive back ON unless the object opts out
			object.castShadow = false;
			object.receiveShadow = false;
			object.userData.shadow = false;
		}
		// toJSON reads the MATRIX the last render composed (the serializer
		// gotcha) — compose it now, we export before any frame runs
		object.updateMatrix();
		return object;
	};
	Object.assign(c, { blockBuilders, simTank, terrainBuilder, simFluid, levelObjects, build });
};
