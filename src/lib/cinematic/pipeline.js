// 100 C1 — THE CINEMATIC VIEW'S LIGHTING (lazy chunk, three/webgpu + three/tsl).
//
// Wired the way the 100-light spike (C0b) proved it on real Chrome, on three r186's node interface:
//   · ONE scene pass with MRT: output, normal (rgb) + roughness (a), velocity (xy) + baked flag (z) + metalness (w),
//     and for the GI steps the diffuse colour (rgb) BLENDED by its opacity (a). Packed on purpose: WebGPU's default colour-attachment budget
//     is 32 bytes per sample (16F + 16F + 8 + 8 = 24 fits; a fifth target fails every pipeline, W3).
//   · SSGI returns TWO things in r186: the AO texture (`getAONode()`, R8) and the bounced light
//     (`getGINode()`). lit = colour x AO + diffuse x GI. (Spike 1 read the r180-era `gi.rgb` / `gi.a`:
//     the "overexposed, black blotches" image was that, not a driver fault.)
//     Both are noise as SSGI gives them; lightFilter.js adds them up over frames and smooths them before they are used.
//   · SSR samples a TEXTURE (W4), and its alpha is the HIT DISTANCE, not an opacity: the reflection is
//     ADDED, never blended (blending by a distance is what made negative colours).
//   · then TRAA (needs the velocity target) and bloom; the renderer's tone mapping + output colour
//     space apply at the end (RenderPipeline.outputColorTransform).
//   · Basic = tone mapping + GTAO + TRAA + bloom. Standard = SSGI + SSR at half resolution (r186's SSGI
//     has no resolution scale: its targets are scaled here). High = full resolution.
//   · 106 S3: the two passes are this device's switches (Reflections = SSR, Global light = SSGI), each
//     On / Off / Auto (cinematicCore.lightingPlan decides; Auto = the step's choice above). Without Global
//     light the AO comes from GTAO as at Basic, and Reflections sample that image instead.
//   · 106 (no double light): an object with baked light from Pro look (98) gets neither Global light nor the
//     screen-space AO: its light and AO are in its maps already. Its material flags its pixels through the
//     velocity target's spare z (cinematicView marks them: `bakedMrt`), read here only when the scene has a bake.
//   · C2-2: particles, bursts and bubbles (fxCover.js twins, layer FX_LAYER) are drawn in a pass of their own, cleared
//     to transparent with no background, and laid over the anti-aliased image as premultiplied colour before the bloom
//     (so sparks glow). Kept out of the scene pass because its normal / velocity / diffuse targets are written
//     unblended: a sprite there replaced the surface normals behind it and the AO went black under it.
//   · C2-3: water (waterCover.js twins, layer WATER_LAYER) in a pass of its own BEFORE the fx pass, for the same reason;
//     its twins read the scene pass's colour + depth as the standard view's refraction pre-pass. Under water, the fog,
//     tint and caustics go over the finished image in display space (the runtime's fog swap and full-screen overlay).
//   · see-through surfaces: the bounced light is diffuse x GI, so the diffuse target is blended by opacity (unblended,
//     a trigger box at opacity 0.001 got the full bounce of its colour and showed as a pink ghost); a surface nobody
//     can see (`unseen`) is not drawn at all, so it leaves no depth or normal for the AO and the GI either.
//   · the selection outline (W14) is TSL's OutlineNode over the objects Outline.svelte outlines,
//     composited LAST, after the bloom (an editor helper, never graded).
import * as THREE from 'three';
import { compileAsync } from '../render/compile.js';
import { QUALITY, SSR_MIN_SIDE } from './cinematicCore.js';
import { lightFilter } from './lightFilter.js';
import { get } from 'svelte/store';
import { objectsGroup } from '../../stores/sceneStore';
import { HELPER_LAYER } from '../helperLayer.js';

/** the lighting numbers per step (100-light presets "medium" / "high"; GI intensity as tuned there) */
const LIGHT = { slices: 2, steps: 8, giIntensity: 10, aoIntensity: 1, radius: 12, thickness: 1, ssrMaxDistance: 6, ssrIntensity: 1, dielectric: 0.25 };

/** an extra pass with nothing to draw for this long gives its memory back; it is full size again in the picture that needs it */
const FREE_AFTER_MS = 3000;

/**
 * @param {{ W: any, T: any, renderer: any, scene: any, camera: any, quality: import('./cinematicCore.js').Quality, smallTargets?: boolean, lighting?: { gi: boolean, ssr: boolean, scale: number }, baked?: boolean, outline?: () => { selected: any[], locked: any[], colors?: { selected?: any, locked?: any } }, fx?: { layer: number, count: number, drawn: () => any[], jitter: { value: { set: (x: number, y: number) => void } }, setSceneDepth: (tex: any) => void, setHair: (tex: any) => void, setWaterDepth: (tex: any) => void } | null, water?: { layer: number, count: number, under: Record<string, any>, setSceneTextures: (color: any, depth: any) => void } | null, lines?: { texture: any, render: (camera: any, depth: any) => void } | null, look?: import('./ownLook.js').LookStep[] | null }} o
 */
export async function buildPipeline(o) {
	const { W, T, renderer, scene, camera } = o;
	const step = QUALITY[o.quality] ?? QUALITY.standard;
	/** what draws: the plan's passes, else the step's (the pre-106 rule) */
	const q = o.lighting ?? { gi: step.gi, ssr: step.ssr, scale: step.scale };
	const { pass, mrt, output, normalView, diffuseColor, packNormalToRGB, unpackRGBToNormal, sample, vec3, vec4, max, roughness, convertToTexture, uniform } = T;
	const [{ ao }, { traa }, { bloom }, { outline }] = await Promise.all([
		import('three/examples/jsm/tsl/display/GTAONode.js'),
		import('three/examples/jsm/tsl/display/TRAANode.js'),
		import('three/examples/jsm/tsl/display/BloomNode.js'),
		import('three/examples/jsm/tsl/display/OutlineNode.js')
	]);
	const pipeline = new W.RenderPipeline(renderer);
	const scenePass = pass(scene, camera);
	const gi = q.gi || q.ssr;
	/** @type {Record<string, any>} */
	const outs = { output, normal: unseen(T, vec4(packNormalToRGB(normalView), roughness)), velocity: velocityOut(T, 0) };
	if (gi) outs.diffuseColor = vec4(diffuseColor.rgb, coverage(T));
	const targets = mrt(outs);
	if (gi) targets.setBlendMode('diffuseColor', new W.BlendMode(W.NormalBlending));
	scenePass.setMRT(targets);
	scenePass.getTexture('normal').type = W.UnsignedByteType;
	if (gi) scenePass.getTexture('diffuseColor').type = W.UnsignedByteType;
	// the editor's own marks (light balls, camera frames) are not part of the scene: no reflection, bounced light or soft shadow has them
	const sceneLayers = new W.Layers();
	scenePass.setLayers(sceneLayers);
	/** before each picture: what the camera sees, without the marks @returns {void} */
	const withoutMarks = () => void (sceneLayers.mask = sceneMask(camera));
	withoutMarks();
	const color = scenePass.getTextureNode('output');
	const depth = scenePass.getTextureNode('depth');
	// a post node runs on the full-screen quad's own camera: the scene camera's matrices go in as uniforms (the same
	// objects three updates in place), as GTAO and SSR take the camera explicitly
	const projInv = uniform(camera.projectionMatrixInverse);
	const camWorld = uniform(camera.matrixWorld);
	const normalTex = scenePass.getTextureNode('normal');
	const vel = scenePass.getTextureNode('velocity');
	/** 1 where an object with baked light was drawn, between where the ground runs out into the sky (null = neither in the
	 * scene: the graph is the pre-106 one) */
	const baked = o.baked ? vel.z.clamp(0, 1) : null;
	/** an AO factor that leaves baked pixels alone @param {any} a */
	const aoOf = (a) => (baked ? T.mix(a, T.float(1), baked) : a);
	const sceneNormal = sample((/** @type {any} */ uv) => unpackRGBToNormal(normalTex.sample(uv).rgb));
	/** @type {Record<string, any>} */
	const nodes = { scenePass };
	/** @type {any} */
	let lit;
	if (q.gi) {
		const diffuse = scenePass.getTextureNode('diffuseColor');
		/** @type {any} SSGINode (its typings miss setSize) */
		const SSGINode = (await import('three/examples/jsm/tsl/display/SSGINode.js')).default;
		const scale = q.scale;
		const native = /resolutionScale/.test(String(SSGINode.prototype.setSize));
		/** @type {any} */
		const ScaledSSGI = class extends SSGINode {
			/** @param {number} w @param {number} h */
			setSize(w, h) {
				const k = native ? 1 : scale;
				super.setSize(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
			}
		};
		/** @type {any} */
		const ssgi = new ScaledSSGI(convertToTexture(color), depth, sceneNormal, camera);
		if (native) ssgi.resolutionScale = scale;
		ssgi.sliceCount.value = LIGHT.slices;
		ssgi.stepCount.value = LIGHT.steps;
		ssgi.giIntensity.value = LIGHT.giIntensity;
		ssgi.aoIntensity.value = LIGHT.aoIntensity;
		ssgi.radius.value = LIGHT.radius;
		ssgi.thickness.value = LIGHT.thickness;
		nodes.ssgi = ssgi;
		const calm = lightFilter({ W, T, ssgi, depth, normal: sceneNormal, velocity: vel, projInv });
		nodes.calm = calm.node;
		const light = calm.light.toVar();
		const bounce = baked ? light.rgb.mul(baked.oneMinus()) : light.rgb;
		lit = vec4(color.rgb.mul(aoOf(light.a)).add(diffuse.rgb.mul(bounce)), color.a);
	} else {
		const gtao = ao(depth, sceneNormal, camera);
		nodes.gtao = gtao;
		lit = vec4(color.rgb.mul(aoOf(gtao.getTextureNode().r)), color.a);
	}
	if (q.ssr) {
		const scale = q.scale;
		const { ssr } = await import('three/examples/jsm/tsl/display/SSRNode.js');
		const litTex = convertToTexture(lit);
		nodes.litTex = litTex;
		const rough = normalTex.a;
		// the node weights a hit by "metalness": a smooth non-metal (a polished floor) gets a share too
		const reflectivity = max(vel.w, rough.oneMinus().mul(rough.oneMinus()).mul(LIGHT.dielectric));
		/** @type {any} */
		const refl = ssr(litTex, depth, sceneNormal, { metalnessNode: reflectivity, roughnessNode: rough, camera, reflectNonMetals: true });
		refl.resolutionScale = scale;
		// its blurred target has 5 levels: never smaller than they need (a view of a few pixels, a start without a size)
		if (!o.smallTargets) {
			const set = refl.setSize.bind(refl);
			refl.setSize = (/** @type {number} */ w, /** @type {number} */ h) => set(Math.max(w, SSR_MIN_SIDE / scale), Math.max(h, SSR_MIN_SIDE / scale));
		}
		refl.maxDistance.value = LIGHT.ssrMaxDistance;
		refl.quality.value = scale < 1 ? 0.4 : 0.5;
		refl.intensity.value = LIGHT.ssrIntensity;
		nodes.ssr = refl;
		lit = vec4(litTex.rgb.add(refl.rgb), litTex.a);
	}
	const aa = traa(lit, depth, vel, camera);
	nodes.traa = aa;
	/** @type {any} */
	let shown = aa;
	/** @type {any} where the water / fx passes drew (their alpha): not the scene's pixels */
	let drawn = null;
	if (o.lines) {
		const hair = linesOver(W, T, o.lines, camera, scenePass.getTexture('depth'));
		shown = vec4(shown.rgb.mul(hair.a.oneMinus()).add(hair.rgb), shown.a);
	}
	if (o.water) {
		const w = waterOver(o.water, shown);
		shown = w.img;
		drawn = w.a;
	}
	if (o.fx) {
		const f = fxOver(o.fx, shown);
		shown = f.img;
		drawn = drawn ? max(drawn, f.a) : f.a;
	}
	shown = marksOver(shown);
	/** the numbers of the scene's own Look, moved without a new program @type {(look: import('./ownLook.js').LookStep[]) => void} */
	let setLook = () => {};
	/** @type {any} */
	let final;
	if (o.look) {
		const own = withLook(W, T, bloom, shown, o.look, nodes);
		[final, setLook] = [own.img, own.set];
	} else {
		// only light brighter than white paper glows: at 0.85 every lit white surface did, and its haze lay over the blacks as milk
		const glow = bloom(shown, 0.25, 0.4, 1.5);
		nodes.bloom = glow;
		final = shown.add(glow);
	}
	// the selection + lock outlines, last (the selected objects array is refreshed every frame)
	/** @type {any} */
	let sel = null;
	/** @type {any} */
	let lock = null;
	const selColor = uniform(new W.Color(0xff9a1f));
	const lockColor = uniform(new W.Color(0x0a0000));
	if (o.outline) {
		sel = outline(scene, camera, { selectedObjects: [], edgeThickness: T.float(1), edgeGlow: T.float(0) });
		lock = outline(scene, camera, { selectedObjects: [], edgeThickness: T.float(1), edgeGlow: T.float(0) });
		nodes.outline = sel;
		nodes.lockOutline = lock;
		// visible and hidden edges alike (xRay, as the WebGL outline): an editor mark, drawn over the image
		const edge = (/** @type {any} */ n) => n.visibleEdge.add(n.hiddenEdge).clamp(0, 1);
		const e1 = edge(sel);
		const e2 = edge(lock);
		/** @type {any} */
		const rgb = final.rgb;
		// the FUNCTION form: TSL's chained `x.mix(a, b)` is mix(a, b, x) (x is the factor), which blended the
		// colours BY THE IMAGE and drew one flat grey over the whole view
		final = vec4(T.mix(T.mix(rgb, lockColor, e2), selColor, e1), final.a);
	}
	if (o.water) {
		// under water the look is laid over the FINISHED image, as the standard view lays it: the output transform
		// (tone mapping + sRGB) is applied here first, and the pipeline's own is switched off
		final = underwater(o.water.under, final, drawn ?? T.float(0));
		pipeline.outputColorTransform = false;
	}
	pipeline.outputNode = final;

	/**
	 * A pass of its own over the scene's twins on `layer`: no background, cleared to (0, 0, 0, 0), drawn from the
	 * UN-JITTERED camera (TRAA jitters the camera for the whole pipeline through its view offset; these twins are not
	 * accumulated by it, so a jittered twin would shimmer by a sub-pixel every frame); skipped while there are none (one
	 * empty render clears what the last one left). Returns the pass's colour, premultiplied.
	 * `drawn` = exactly what it draws: then it walks these alone. Walking the whole scene a second time, with its hooks
	 * (lod.js swaps every pack model in and out), cost more than a millisecond of processor time in a town.
	 * @param {number} layer @param {() => number} count @param {string} key @param {(() => any[]) | null} [drawn] */
	function ownPass(layer, count, key, drawn = null) {
		const root = drawn ? new W.Scene() : scene;
		if (drawn) root.matrixWorldAutoUpdate = false; // the scene pass has just moved everything
		const own = pass(root, camera);
		const layers = new W.Layers();
		layers.set(layer);
		own.setLayers(layers);
		// a list of lights of its own: no light is on this layer, and a program being prepared beside the drawing shares the
		// scene's list; emptied halfway, it was made without shadows and made again in a picture (long hair's lines)
		own.lighting = new renderer.lighting.constructor();
		const clear = new W.Color();
		let empty = false;
		let used = false;
		let last = 0;
		const size = new W.Vector2();
		const draw = own.updateBefore.bind(own);
		own.updateBefore = (/** @type {any} */ frame) => {
			if (!count()) {
				// nothing for some seconds: one more empty picture, a few pixels big, gives the memory back
				const free = used && performance.now() - last > FREE_AFTER_MS;
				if (empty && !free) return;
				empty = true;
				if (free) used = false;
			} else {
				empty = false;
				used = true;
				last = performance.now();
			}
			if (drawn) {
				root.children = empty ? [] : drawn().filter((o) => shownIn(o, scene));
				root.fog = scene.fog;
				root.overrideMaterial = scene.overrideMaterial;
			}
			// until there is something to draw it takes no memory: a few pixels, cleared
			renderer.getDrawingBufferSize(size);
			own.setResolutionScale(used ? 1 : Math.min(1, 4 / Math.max(1, Math.min(size.x, size.y))));
			const bg = scene.background;
			renderer.getClearColor(clear);
			const alpha = renderer.getClearAlpha();
			const v = camera.view;
			const jitter = v?.enabled ? [v.fullWidth, v.fullHeight, v.offsetX, v.offsetY, v.width, v.height] : null;
			if (key === 'fxPass') o.fx?.jitter.value.set(jitter ? jitter[2] : 0, jitter ? jitter[3] : 0);
			if (jitter) camera.clearViewOffset();
			scene.background = null;
			renderer.setClearColor(0x000000, 0);
			try {
				draw(frame);
			} finally {
				scene.background = bg;
				renderer.setClearColor(clear, alpha);
				if (jitter) camera.setViewOffset(...jitter);
			}
		};
		nodes[key] = own;
		return own.getTextureNode('output');
	}

	/**
	 * The editor's marks over the lit picture, each pixel tested against the scene's depth: a mark says itself how far
	 * away it is, or 0 when it shows through everything (depthTest off). Not asked for by a camera that does not see them
	 * (Play, a photo, a cover): then nothing is drawn. @param {any} under */
	function marksOver(under) {
		const find = marksFinder(scene, () => get(objectsGroup));
		/** @type {any[]} */
		let marks = [];
		const c = ownPass(HELPER_LAYER, () => (marks = seesMarks(camera) ? find() : []).length, 'marksPass', () => marks);
		const own = nodes.marksPass;
		own.setMRT(mrt({ output, away: markDepth(T) }));
		const away = own.getTexture('away');
		[away.type, away.format] = [W.FloatType, W.RedFormat];
		const ground = depth.sample(T.screenUV).x;
		const front = nodes.waterPass ? T.min(ground, nodes.waterPass.getTextureNode('depth').sample(T.screenUV).x) : ground;
		const seen = own.getTextureNode('away').x.lessThanEqual(front.add(1e-6));
		const a = T.select(seen, c.a, T.float(0));
		return vec4(under.rgb.mul(a.oneMinus()).add(T.select(seen, c.rgb, vec3(0, 0, 0))), under.a);
	}

	/** the fx pass (particles, bursts, bubbles: fxCover.js) over `under` @param {any} fx @param {any} under */
	function fxOver(fx, under) {
		fx.setSceneDepth(scenePass.getTexture('depth'));
		fx.setHair(o.lines?.texture ?? null);
		fx.setWaterDepth(nodes.waterPass?.getTexture('depth') ?? null);
		const c = ownPass(fx.layer, () => fx.count, 'fxPass', () => fx.drawn());
		return { img: vec4(under.rgb.mul(c.a.oneMinus()).add(c.rgb), under.a), a: c.a };
	}

	/**
	 * C2-3: the water pass (waterCover.js) over `under`. Its twins read the scene pass's colour and depth as the
	 * standard view's pre-pass (the water is on a layer the scene pass does not draw); opaque where drawn.
	 * @param {any} water @param {any} under */
	function waterOver(water, under) {
		water.setSceneTextures(scenePass.getTexture('output'), scenePass.getTexture('depth'));
		const c = ownPass(water.layer, () => water.count, 'waterPass');
		return { img: vec4(under.rgb.mul(c.a.oneMinus()).add(c.rgb), under.a), a: c.a };
	}

	/** what the scene pass saw at `uv` in view space (water and fx twins are not in it) @param {any} uv */
	function viewAt(uv) {
		return T.getViewPosition(uv, depth.sample(uv).x, projInv);
	}

	/**
	 * Under water (the camera inside a volume): the standard view swaps the scene's fog for the water's (three's linear
	 * fog, near 0.05 m, far = the water's Visibility), paints the sky in the fog colour, and draws a full-screen tint +
	 * caustic net over the frame (waterShader.js overlayFragment, blended One / OneMinusSrcAlpha). It renders straight
	 * to the canvas (Outline.svelte, whenever no post effect is on), so: three's fog mixes AFTER tone mapping and the
	 * sRGB encode with the fog colour uploaded in the output space (getUnlitUniformColorSpace), the background is that
	 * same encoded colour, and the overlay (a ShaderMaterial with no colorspace chunk) writes its LINEAR tint values
	 * into the display buffer as they are. The same here, after the output transform; the water and fx twins are not
	 * fogged (the water fades its own walls; bubbles skip fog). Not under water this is the output transform alone.
	 * @param {Record<string, any>} u waterCover's `under` uniforms @param {any} img @param {any} drawn the twins' alpha */
	function underwater(u, img, drawn) {
		const out = T.renderOutput(img);
		const uv = T.screenUV;
		const d = depth.sample(uv).x;
		const vp = viewAt(uv);
		const sky = d.greaterThanEqual(0.99999);
		const f = T.select(sky, T.float(1), T.smoothstep(T.float(0.05), u.fogFar, vp.z.negate())).mul(u.on).mul(T.float(1).sub(drawn));
		/** @type {any} */
		let rgb = T.mix(out.rgb, T.sRGBTransferOETF(u.fogColor), f);
		const vgn = T.length(uv.sub(0.5)).mul(1.4);
		const a = u.strength.mul(vgn.mul(0.4).add(0.6)).mul(u.on);
		const w = camWorld.mul(vec4(vp, 1)).xyz;
		/** @type {any} */
		let c = T.float(0);
		/** @type {any} */
		let q = w.xz.div(u.causticScale);
		const t = u.time.mul(u.causticSpeed);
		for (let i = 0; i < 3; i++) {
			q = q.add(T.vec2(T.sin(q.y.mul(1.7).add(t.mul(0.9 + i * 0.3))), T.cos(q.x.mul(1.3).sub(t.mul(0.7 + i * 0.2)))).mul(0.35));
			const g = T.fract(q.mul(1 + i * 0.37)).sub(0.5);
			c = c.add(T.pow(max(T.float(1).sub(T.length(g).mul(2.2)), 0), 3));
		}
		c = T.clamp(c.mul(0.8), 0, 2);
		const below = T.step(w.y, u.surfaceY).mul(T.float(1).sub(T.select(d.greaterThanEqual(0.9999), T.float(1), T.float(0)))).mul(T.step(T.float(1e-6), u.caustics));
		const add = vec3(c.mul(u.caustics).mul(0.18).mul(u.sun)).mul(T.exp(u.surfaceY.sub(w.y).mul(-0.25))).mul(T.exp(T.length(vp).mul(-0.08))).mul(below).mul(u.on);
		rgb = T.max(u.tint.mul(a).add(add), vec3(0, 0, 0)).add(rgb.mul(a.oneMinus()));
		return vec4(rgb, out.a);
	}

	/** The pictures three puts between two steps by itself (convertToTexture): nobody gives them back, and each pipeline that was replaced left two of the window's size on the card */
	function between() {
		/** @type {Set<any>} */
		const seen = new Set();
		/** @type {{ dispose: () => void }[]} */
		const out = [];
		const todo = [/** @type {any} */ (pipeline).outputNode];
		while (todo.length) {
			const n = todo.pop();
			if (!n?.isNode || seen.has(n)) continue;
			seen.add(n);
			if (n.isRTTNode)
				out.push({
					dispose() {
						n.renderTarget?.dispose();
						n._quadMesh?.material?.dispose();
					}
				});
			for (const c of n.getChildren()) todo.push(c);
		}
		return out;
	}

	return {
		pipeline,
		nodes,
		quality: o.quality,
		/** 106 S3: what this pipeline draws */
		lighting: { gi: !!q.gi, ssr: !!q.ssr, scale: q.scale },
		baked: !!o.baked,
		setLook,
		/** the camera the passes were built for (another camera = the view rebuilds the pipeline) */
		camera,
		/** Makes the programs of what is in `object` as the scene pass will ask for them, beside the drawing: made for the screen, none of them fitted and the first picture made
		 * them all again. `lit` = the scene whose lights they are made for (light-add-freeze: the scene seen with one more light).
		 * @param {any} object @param {any} [lit] @param {(f: () => any) => any} [around] @returns {Promise<any>} */
		prepare(object, lit = scene, around = (f) => f()) {
			const p = /** @type {any} */ (scenePass);
			const r = o.renderer;
			return compileAsync(r, object, camera, lit, (start) => around(() => {
				const was = [r.getRenderTarget(), r.getMRT(), r.contextNode];
				const size = r.getDrawingBufferSize(new W.Vector2());
				p.renderTarget.samples = p.options.samples ?? r.samples;
				p.setSize(size.x, size.y);
				r.setRenderTarget(p.renderTarget);
				r.setMRT(p._mrt);
				if (p.contextNode !== null) r.contextNode = p._getContextNode(r);
				try {
					return start();
				} finally {
					r.setRenderTarget(was[0]);
					r.setMRT(was[1]);
					r.contextNode = was[2];
				}
			}));
		},
		/** one frame of the view */
		render() {
			if (o.outline && sel) {
				const s = o.outline();
				sel.selectedObjects = s.selected;
				lock.selectedObjects = s.locked;
				if (s.colors?.selected) selColor.value.copy(s.colors.selected);
				if (s.colors?.locked) lockColor.value.copy(s.colors.locked);
			}
			withoutMarks();
			pipeline.render();
		},
		dispose() {
			try {
				pipeline.dispose?.();
			} catch {
				/* best effort */
			}
			for (const n of [...Object.values(nodes), ...between()]) {
				try {
					n?.dispose?.();
				} catch {
					/* best effort */
				}
			}
		}
	};
}

/** Long hair as lines (hairLines.js): drawn after the scene pass, whose depth it reads, and laid over the anti-aliased picture.
 * @param {any} W @param {any} T @param {{ texture: any, render: (camera: any, depth: any) => void }} lines @param {any} camera @param {any} depth */
export function linesOver(W, T, lines, camera, depth) {
	class HairLinesNode extends W.Node {
		constructor() {
			super('vec4');
			this.updateBeforeType = W.NodeUpdateType.FRAME;
		}
		updateBefore() {
			// the picture is drawn with a camera that trembles for the smoothing over frames; this is not part of that
			const v = camera.view;
			const jitter = v?.enabled ? [v.fullWidth, v.fullHeight, v.offsetX, v.offsetY, v.width, v.height] : null;
			if (jitter) camera.clearViewOffset();
			try {
				lines.render(camera, depth);
			} finally {
				if (jitter) camera.setViewOffset(...jitter);
			}
		}
		setup() {
			return T.texture(lines.texture, T.screenUV);
		}
	}
	return T.nodeObject(new HairLinesNode());
}

/**
 * 106: the per-material MRT override that flags a baked object's pixels (velocity.z = 1; every other object
 * writes 0 there: three pads the vec2 velocity as (x, y, 0, 1)). One node, shared by every baked material.
 * The colour rides along under `output` (a pass's own target) and '' (the renderer's unnamed frame-buffer
 * target): three also builds this MRT ALONE into any target drawn or compiled without an MRT (the view's
 * warm-up compileAsync, a layer pass), keeps only the members whose names match the target's textures, and
 * r187 turns "none matched" into an empty WGSL output struct, which fails the module and drops the view.
 * Merged into the scene pass's MRT the two colour keys change nothing ('output' is the same node, '' matches
 * no named texture).
 * @param {any} T three/tsl
 */
export function bakedMrt(T) {
	return T.mrt({ output: T.output, '': T.output, velocity: velocityOut(T, 1) });
}
/** The solid ground inside its see-through ring (environment.js groundRim). The ring writes no depth, or it would cut what is
 * see-through behind it, so it gets no screen shade; the ground gives its own up towards the ring, or there is a step. @param {any} T */
export function groundMrt(T) {
	return T.mrt({ output: T.output, '': T.output, velocity: velocityOut(T, T.smoothstep(0.7, 1, T.positionLocal.xy.length())) });
}

/** the velocity target: motion (xy), 1 on baked light (z), metalness (w) @param {any} T @param {0 | 1} baked */
const velocityOut = (T, baked) => T.vec4(T.velocity.xy, T.float(baked), T.metalness);

/**
 * The scene's own curve and bloom, in the scene's order, as the standard view's effects do them: the bloom is laid over by
 * "screen". With a curve of its own the renderer's is off (environment.js), so none comes twice.
 * @param {any} W @param {any} T @param {any} bloom @param {any} img @param {import('./ownLook.js').LookStep[]} look
 * @param {Record<string, any>} nodes every bloom goes in here (`bloom`, `bloom2`, ...): what is in it is given back with the pipeline */
export function withLook(W, T, bloom, img, look, nodes) {
	const MODES = /** @type {Record<string, number>} */ ({ AGX: W.AgXToneMapping, ACES_FILMIC: W.ACESFilmicToneMapping, NEUTRAL: W.NeutralToneMapping, REINHARD: W.ReinhardToneMapping, CINEON: W.CineonToneMapping, LINEAR: W.LinearToneMapping });
	// the standard view folds the effects into one pass: wherever the bloom stands in the list it is gathered from the picture
	// BEFORE them (sky-run's white floor glows, though its curve takes it below the threshold), and that one ends at white
	const before = T.vec4(img.rgb.clamp(0, 1), img.a);
	let glows = 0;
	/** @type {((s: any) => void)[]} */
	const sets = [];
	for (const step of look) {
		if (step.kind === 'curve') {
			const [white, grey] = [T.uniform(step.whitePoint), T.uniform(step.middleGrey)];
			sets.push((s) => ([white.value, grey.value] = [s.whitePoint, s.middleGrey]));
			const light = img.rgb.mul(T.toneMappingExposure);
			let rgb;
			if (step.mode === 'REINHARD2') {
				const l = T.luminance(light).max(1e-5).toVar();
				const scaled = l.mul(grey).toVar();
				rgb = light.mul(scaled.mul(scaled.div(white.mul(white)).add(1)).div(scaled.add(1)).div(l)).clamp(0, 1);
			} else if (step.mode === 'UNCHARTED2') {
				const f = (/** @type {any} */ x) => x.mul(x.mul(0.15).add(0.05)).add(0.004).div(x.mul(x.mul(0.15).add(0.5)).add(0.06)).sub(0.02 / 0.3);
				rgb = f(light).div(f(white)).clamp(0, 1);
			} else rgb = T.toneMapping(MODES[step.mode] ?? W.AgXToneMapping, T.toneMappingExposure, img.rgb);
			img = T.vec4(rgb, img.a);
		} else {
			const b = bloom(before, step.strength, step.radius, step.threshold);
			nodes[++glows > 1 ? 'bloom' + glows : 'bloom'] = b;
			b.smoothWidth.value = step.smooth;
			sets.push((s) => ([b.strength.value, b.radius.value, b.threshold.value, b.smoothWidth.value] = [s.strength, s.radius, s.threshold, s.smooth]));
			img = T.vec4(img.rgb.add(b.rgb).sub(img.rgb.mul(b.rgb).min(1)), img.a);
		}
	}
	return { img, set: (/** @type {any[]} */ next) => next.forEach((s, i) => sets[i]?.(s)) };
}

const MARKS = 1 << HELPER_LAYER;
/** the layers of the scene pass: all the camera sees but the editor's marks @param {any} camera */
export const sceneMask = (camera) => camera.layers.mask & ~MARKS;
/**
 * The editor's marks in a scene, for every picture: they stand beside the person's objects, so only what is beside is
 * walked each time; among the objects (a module's) they are looked for once in a while.
 * @param {any} scene @param {() => any} objects the group of the person's objects @returns {() => any[]} */
export function marksFinder(scene, objects) {
	/** @type {any[]} */
	let inside = [];
	let n = 0;
	const walk = (/** @type {any} */ o, /** @type {any[]} */ out, /** @type {any} */ leave) => {
		if (!o.visible || o === leave) return out;
		if (o.layers.mask & MARKS && (o.isMesh || o.isLine || o.isPoints || o.isSprite)) out.push(o); // what hangs on it is drawn with it
		else for (const c of o.children) walk(c, out, leave);
		return out;
	};
	return () => {
		const group = objects();
		if (n++ % 30 === 0) inside = group ? walk(group, [], null) : [];
		return [...walk(scene, [], group), ...inside];
	};
}
/** @param {any} camera */
export const seesMarks = (camera) => (camera.layers.mask & MARKS) !== 0;
/** a mark's depth as the scene's depth buffer counts it, 0 for one that is drawn through everything @param {any} T */
const markDepth = (T) => T.Fn((/** @type {any} */ b) => T.vec4(b.material.depthTest === false ? T.float(0) : T.viewZToPerspectiveDepth(T.positionView.z, T.cameraNear, T.cameraFar), 0, 0, 1))();

/** is it in this scene, with nothing above it hidden @param {any} o @param {any} scene */
export function shownIn(o, scene) {
	for (let p = o; p; p = p.parent) {
		if (!p.visible) return false;
		if (p === scene) return true;
	}
	return false;
}

/** how much of the pixel a surface covers: its opacity, 1 for every opaque material @param {any} T */
const coverage = (T) => T.Fn((/** @type {any} */ b) => (b.isOpaque() ? T.float(1) : T.diffuseColor.a))();

/** below this opacity a normally blended surface moves no 8-bit pixel by one level */
export const UNSEEN = 1 / 512;
/** @param {any} m a material whose opacity alone decides whether it is seen @returns {boolean} */
export const fades = (m) => m.transparent === true && m.blending === THREE.NormalBlending && !m.premultipliedAlpha && !m.fragmentNode;
/** `node`, with the pixels of a see-through material nobody can see thrown away (opaque programs stay as they were) @param {any} T @param {any} node */
const unseen = (T, node) =>
	T.Fn((/** @type {any} */ b) => {
		if (fades(b.material)) T.diffuseColor.a.lessThan(UNSEEN).discard();
		return node;
	})();
