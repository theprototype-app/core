// 106 S2 — CONTACT SHADOWS: the small grounding shadow where an object meets what it stands on, which a shadow
// map (Soft's wide kernel above all) blurs away. A screen-space march TOWARD the scene's sun through the depth
// buffer: from each pixel's view-space position, a few steps along the light; a step that lands BEHIND the depth
// buffer (something nearer the camera covers it, within a thin slab) means a nearby caster sits between the
// pixel and the sun, and the pixel darkens a little. Short on purpose (a fraction of a metre): the shadow map
// owns everything farther.
//
// Not scene data and never in the scene's post document: the drawn shadow level adds it LOCALLY (lightParams
// `contactShadowsWanted`, written by shadowLevels.js; Outline.svelte prepends the entry), so a device whose
// tier leaves it out pays nothing and a peer's document is untouched. Lazy: loaded with Soft / Far only.
import { BlendFunction, Effect, EffectAttribute } from 'postprocessing';
import { BufferGeometry, Float32BufferAttribute, LinearFilter, Matrix4, Mesh, OrthographicCamera, ShaderMaterial, Uniform, UnsignedByteType, Vector2, Vector3 } from 'three';
import { createRenderTarget } from '../render/renderTargets.js';
import { registerPostEffect } from '../scenePost';
import { ENV_RIG_SUN } from '../shadowFitCore.js';
import { fine } from '../render/view.js';

export const CONTACT_KIND = 'contactshadows';

const BODY = /* glsl */ `
uniform mat4 projInv;
uniform mat4 proj;
uniform vec3 lightView;
uniform float reach;
uniform float thickness;
uniform float strength;
uniform float on;

vec3 viewPos(const in vec2 uv, const in float d) {
	vec4 ndc = vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
	vec4 v = projInv * ndc;
	return v.xyz / v.w;
}

// how much darker this pixel gets, 0 .. 1 (0 = untouched)
float contactFactor(const in vec2 uv, const in float depth) {
	if (on < 0.5 || depth >= 0.9999) return 0.0;
	vec3 p = viewPos(uv, depth);
	// THE SURFACE'S OWN NORMAL, from the depth buffer: of each axis's two one-sided differences the one with the
	// smaller depth step, so a pixel on a silhouette takes its normal from its own surface, not from the far one.
	vec2 tx = vec2(texelSize.x, 0.0);
	vec2 ty = vec2(0.0, texelSize.y);
	vec3 pr = viewPos(uv + tx, readDepth(uv + tx)) - p;
	vec3 pl = p - viewPos(uv - tx, readDepth(uv - tx));
	vec3 pu = viewPos(uv + ty, readDepth(uv + ty)) - p;
	vec3 pd = p - viewPos(uv - ty, readDepth(uv - ty));
	vec3 n = normalize(cross(abs(pr.z) < abs(pl.z) ? pr : pl, abs(pu.z) < abs(pd.z) ? pu : pd));
	if (dot(n, p) > 0.0) n = -n;
	// a surface turned from the sun (or grazing it) is already dark from its lighting; marching there finds the
	// curved surface ITSELF and draws a stair-stepped band along the terminator (measured on product-shot's
	// sphere and knot). Fade in on the lit side only.
	float ndl = dot(n, lightView);
	if (ndl < 0.08) return 0.0;
	float facing = smoothstep(0.08, 0.35, ndl);
	// the march grows a little with distance so a far object keeps a visible contact line
	float len = reach * clamp(-p.z * 0.02, 1.0, 4.0);
	float stepLen = len / float(CONTACT_STEPS);
	// start off the surface (it is not its own caster), and ignore dips under half a step (a smooth surface
	// curving away from the ray, not something between the pixel and the sun)
	vec3 start = p + n * (0.01 + 0.002 * -p.z);
	float eps = max(0.002, stepLen * 0.5);
	// a per-pixel jitter breaks the banding of a short march (TRAA smooths it where a look runs it)
	// not over hair and grass: each blade is a caster a pixel or two wide, and the jitter turned them into black and yellow dots
	float jitter = on > 1.5 ? 0.5 : fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
	float occ = 0.0;
	for (int i = 1; i <= CONTACT_STEPS; i++) {
		vec3 q = start + lightView * stepLen * (float(i) - jitter);
		vec4 c = proj * vec4(q, 1.0);
		vec2 quv = c.xy / c.w * 0.5 + 0.5;
		if (quv.x < 0.0 || quv.x > 1.0 || quv.y < 0.0 || quv.y > 1.0) break;
		float sd = readDepth(quv);
		if (sd >= 0.9999) continue;
		float sz = viewPos(quv, sd).z;
		float diff = sz - q.z;
		if (diff > eps && diff < thickness) {
			occ = 1.0 - float(i) / float(CONTACT_STEPS + 1);
			break;
		}
	}
	// fade at the screen edge (the march has no data past it)
	vec2 e = smoothstep(0.0, 0.04, uv) * smoothstep(0.0, 0.04, 1.0 - uv);
	return strength * occ * facing * e.x * e.y;
}
`;

// full resolution: the march runs per output pixel inside the effect
const FRAG = BODY + /* glsl */ `
uniform sampler2D occTex;
void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
	outputColor = inputColor;
#ifdef HALF
	// half resolution: the march ran into occTex (half the width and height, bilinear); here it is one tap
	if (depth >= 0.9999) return;
	outputColor.rgb *= 1.0 - texture2D(occTex, uv).r;
#else
	outputColor.rgb *= 1.0 - contactFactor(uv, depth);
#endif
}
`;

// half resolution: the same march (contactFactor) into a quarter-size target, 1 / 4 of the fragments
const HALF_VERT = /* glsl */ `varying vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const HALF_FRAG = /* glsl */ `
varying vec2 vUv;
uniform vec2 texelSize;
uniform sampler2D depthBuffer;
float readDepth(const in vec2 uv) { return texture2D(depthBuffer, uv).r; }
` + BODY + /* glsl */ `
void main() {
	float d = readDepth(vUv);
	gl_FragColor = vec4(contactFactor(vUv, d), 0.0, 0.0, 1.0);
}`;

/** 106 S2c: the half-resolution scale (the occlusion target is this fraction of the frame in each axis) */
export const HALF_SCALE = 0.5;

const _sun = new Vector3();
const _target = new Vector3();

class ContactShadowEffect extends Effect {
	/** @param {any} camera @param {any} scene @param {number} steps */
	constructor(camera, scene, steps, half = false) {
		super('ContactShadowEffect', FRAG, {
			blendFunction: BlendFunction.NORMAL,
			attributes: EffectAttribute.DEPTH,
			defines: new Map(/** @type {[string, string][]} */ ([['CONTACT_STEPS', String(steps)], ...(half ? [['HALF', '1']] : [])])),
			uniforms: /** @type {Map<string, Uniform<any>>} */ (new Map(/** @type {[string, Uniform<any>][]} */ ([
				['projInv', new Uniform(new Matrix4())],
				['proj', new Uniform(new Matrix4())],
				['lightView', new Uniform(new Vector3(0, 1, 0))],
				['reach', new Uniform(0.35)],
				['thickness', new Uniform(0.25)],
				['strength', new Uniform(0.45)],
				['on', new Uniform(0)],
				['occTex', new Uniform(null)]
			])))
		});
		this.camera = camera;
		this.sceneRef = scene;
		this.disposed = false;
		this.half = half;
		/** @type {any} */ this.depthTex = null;
		this.size = new Vector2(1, 1);
		/** @type {any} */ this.rt = null;
		/** @type {any} */ this.mat = null;
		/** @type {any} */ this.mesh = null;
		this.cam = half ? new OrthographicCamera(-1, 1, 1, -1, 0, 1) : null;
		live++;
	}

	/** @param {any} tex @param {number} [packing] */
	setDepthTexture(tex, packing) {
		// @ts-ignore the base takes (texture, packing)
		super.setDepthTexture(tex, packing);
		this.depthTex = tex;
	}

	/** @param {number} w @param {number} h */
	setSize(w, h) {
		super.setSize(w, h);
		this.size.set(Math.max(1, w), Math.max(1, h));
		this.rt?.setSize(Math.max(1, Math.round(w * HALF_SCALE)), Math.max(1, Math.round(h * HALF_SCALE)));
	}

	/** the half-size occlusion pass: build once, on the first frame that has the depth texture */
	#ensureHalf() {
		if (this.rt) return;
		this.rt = createRenderTarget(Math.max(1, Math.round(this.size.x * HALF_SCALE)), Math.max(1, Math.round(this.size.y * HALF_SCALE)), {
			type: UnsignedByteType,
			minFilter: LinearFilter,
			magFilter: LinearFilter,
			depthBuffer: false
		});
		const u = this.uniforms;
		const geo = new BufferGeometry();
		geo.setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
		this.mat = new ShaderMaterial({
			defines: { CONTACT_STEPS: this.defines.get('CONTACT_STEPS') },
			uniforms: {
				projInv: /** @type {any} */ (u.get('projInv')), proj: /** @type {any} */ (u.get('proj')),
				lightView: /** @type {any} */ (u.get('lightView')), reach: /** @type {any} */ (u.get('reach')),
				thickness: /** @type {any} */ (u.get('thickness')), strength: /** @type {any} */ (u.get('strength')),
				on: /** @type {any} */ (u.get('on')),
				texelSize: new Uniform(new Vector2(1 / this.size.x, 1 / this.size.y)),
				depthBuffer: new Uniform(null)
			},
			vertexShader: HALF_VERT,
			fragmentShader: HALF_FRAG,
			depthTest: false,
			depthWrite: false
		});
		this.mesh = new Mesh(geo, this.mat);
		this.mesh.frustumCulled = false;
		/** @type {any} */ (u.get('occTex')).value = this.rt.texture;
	}

	dispose() {
		if (!this.disposed) live--;
		this.disposed = true;
		this.rt?.dispose();
		this.mat?.dispose();
		this.mesh?.geometry.dispose();
		this.rt = this.mat = this.mesh = null;
		super.dispose();
	}

	/** @param {any} renderer @param {any} _input @param {number} _dt */
	update(renderer, _input, _dt) {
		const u = this.uniforms;
		const cam = this.camera;
		/** @type {any} */ (u.get('proj')).value.copy(cam.projectionMatrix);
		/** @type {any} */ (u.get('projInv')).value.copy(cam.projectionMatrixInverse);
		const sun = this.sceneRef?.getObjectByName?.(ENV_RIG_SUN);
		const lit = !!sun && sun.visible && sun.castShadow && sun.intensity > 0;
		/** @type {any} */ (u.get('on')).value = lit ? (fine.samples ? 2 : 1) : 0;
		if (lit) {
			sun.getWorldPosition(_sun);
			if (sun.target && !sun.isSunLight) sun.target.getWorldPosition(_target);
			else _target.set(0, 0, 0);
			_sun.sub(_target).normalize().transformDirection(cam.matrixWorldInverse);
			/** @type {any} */ (u.get('lightView')).value.copy(_sun);
		}
		if (!this.half || !renderer || !this.depthTex) return;
		this.#ensureHalf();
		const prev = renderer.getRenderTarget();
		renderer.setRenderTarget(this.rt);
		// no sun: the pass still runs with `on` 0 and writes zeros, so the composite reads nothing
		this.mat.uniforms.depthBuffer.value = this.depthTex;
		this.mat.uniforms.texelSize.value.set(1 / this.size.x, 1 / this.size.y);
		renderer.render(this.mesh, this.cam);
		renderer.setRenderTarget(prev);
	}
}

/** 106 S2b: how many contact effects are built (the suites' "is the pass in the post stack") */
let live = 0;
export function contactEffectsLive() {
	return live;
}

let registered = false;
/** Register the kind (once). The entry itself is added by Outline.svelte while the drawn level asks for it. */
export function registerContactShadows() {
	if (registered) return;
	registered = true;
	registerPostEffect(CONTACT_KIND, {
		label: 'Contact shadows',
		group: 'lighting',
		// added by the shadow level, never offered in the look's Add menu
		legacy: true,
		params: [
			{ key: 'steps', label: 'Steps', min: 4, max: 24, step: 1, decimals: 0, default: 12 },
			// 106 S2c: 1 = per pixel (desktop), 0.5 = half the width and height (phones, headsets)
			{ key: 'res', label: 'Resolution', min: 0.5, max: 1, step: 0.5, decimals: 1, default: 1 }
		],
		make: (params, ctx) => new ContactShadowEffect(ctx.camera, ctx.scene, Math.round(Number(params.steps) || 12), Number(params.res) < 1),
		retarget: (/** @type {any} */ effect, /** @type {any} */ camera) => {
			effect.camera = camera;
		}
	});
}
