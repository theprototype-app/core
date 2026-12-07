// 36-fb-water F14: fixes for three.js JSON round trips, installed once by side-effect import.
//
// THE JELLY ROOM WAS BLACK. A MeshPhysicalMaterial's `attenuationDistance` defaults to
// Infinity, three's toJSON writes it as is, and JSON.stringify turns Infinity into `null` —
// so every save, autosave, wire copy and undo snapshot of a transmissive material came back
// with attenuationDistance null (= 0 in the shader). Its volume attenuation is then
// -log(attenuationColor) / 0: 0/0 for the default white, NaN, a black object. A fresh
// material renders; the same material after any JSON trip does not (measured in Jelly room).
// The loader reads the JSON, so the loader is where Infinity comes back.
// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';

const KEY = '__tpFromJsonFixed';
const proto = /** @type {any} */ (THREE.Material.prototype);
if (!proto[KEY]) {
	proto[KEY] = true;
	const fromJSON = proto.fromJSON;
	/** @this {any} @param {any} json @param {any} textures */
	proto.fromJSON = function (json, textures) {
		const out = fromJSON.call(this, json, textures);
		if (json && 'attenuationDistance' in json && !(json.attenuationDistance > 0)) this.attenuationDistance = Infinity;
		return out;
	};
	// 36-int-125: the other half. With Infinity restored, three's toJSON writes it AS IS — and the
	// object wire is binarypack, not JSON: it throws "Invalid integer" on Infinity, so a host holding
	// any transmissive/physical material could not send its scene to a joiner (Race's cars, measured).
	// Leave the key out instead: absent = three's own default, Infinity, on every reader.
	const toJSON = proto.toJSON;
	/** @this {any} @param {any} meta */
	proto.toJSON = function (meta) {
		const data = toJSON.call(this, meta);
		if (data && 'attenuationDistance' in data && !Number.isFinite(data.attenuationDistance)) delete data.attenuationDistance;
		if (data) asR186Material(data);
		return data;
	};
}

// r187-reds: SAVES STAY BYTE-STABLE ACROSS THE r187 BUMP. r187's toJSON writes fields r186 never
// wrote: diffuseRoughness on every physical material, the film thickness pair as ...Minimum /
// ...Maximum (r186 wrote one ...Range array, and r186 builds and peers read only that), a
// Texture's mipmapsAutoUpdate and a LightShadow's mapType. At their defaults they change nothing a
// reader shows (a missing key IS that default on r187, and r186 knows no other), so they are left
// out and a scene saved on r187 is the same bytes as on r186: no false "changed" on a scene
// signature, no churn in a file diff, an old build reads what it always read. A value someone
// set (diffuseRoughness 0.4, a float shadow map) is kept.
/** @param {any} data */
function asR186Material(data) {
	if (data.diffuseRoughness === 0 && data.diffuseRoughnessMap === undefined) delete data.diffuseRoughness;
	const lo = data.iridescenceThicknessMinimum;
	const hi = data.iridescenceThicknessMaximum;
	if (lo === undefined || hi === undefined) return;
	// rebuild in key order, the array where r186 put it (r187 reads ...Range as the deprecated alias)
	const entries = Object.entries(data);
	for (const [k] of entries) delete data[k];
	for (const [k, v] of entries) {
		if (k === 'iridescenceThicknessMinimum') data.iridescenceThicknessRange = [lo, hi];
		else if (k !== 'iridescenceThicknessMaximum') data[k] = v;
	}
}

const TEX_KEY = '__tpR186Json';
const texProto = /** @type {any} */ (THREE.Texture.prototype);
if (!texProto[TEX_KEY]) {
	texProto[TEX_KEY] = true;
	const toJSON = texProto.toJSON;
	/** @this {any} @param {any} meta */
	texProto.toJSON = function (meta) {
		const out = toJSON.call(this, meta);
		if (out && out.mipmapsAutoUpdate === true) delete out.mipmapsAutoUpdate;
		return out;
	};
}

const shadowProto = /** @type {any} */ (THREE.LightShadow.prototype);
if (!shadowProto[TEX_KEY]) {
	shadowProto[TEX_KEY] = true;
	const toJSON = shadowProto.toJSON;
	/** @this {any} */
	shadowProto.toJSON = function () {
		const out = toJSON.call(this);
		if (out && out.mapType === THREE.UnsignedByteType) delete out.mapType;
		return out;
	};
}

// A Sprite's anchor: r187 writes `center` on every sprite (r186 wrote none and read none). The
// middle, [0.5, 0.5], is what a missing key means on every reader, so it is left out; a moved
// anchor is kept (r187 reads it back; sceneSchema knows the field).
const spriteProto = /** @type {any} */ (THREE.Sprite.prototype);
if (!spriteProto[TEX_KEY]) {
	spriteProto[TEX_KEY] = true;
	const toJSON = spriteProto.toJSON;
	/** @this {any} @param {any} meta */
	spriteProto.toJSON = function (meta) {
		const out = toJSON.call(this, meta);
		const c = out?.object?.center;
		if (Array.isArray(c) && c[0] === 0.5 && c[1] === 0.5) delete out.object.center;
		return out;
	};
}

/** for tests: is the fix installed */
export const threeFixesInstalled = true;
