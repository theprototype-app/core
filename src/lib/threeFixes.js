// 36-fb-water F14: fixes for three.js (JSON round trips, the reach of a skinned part), installed once by side-effect import.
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
import './rig/halfLive.js'; // helper bones turn with the bone they follow, wherever a model is loaded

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
		return data;
	};
}

// A SMALL PART OF AN ANIMAL VANISHED WHEN IT MOVED. three measures a skinned mesh once, where it stood at its first frame,
// and never again: a mouth lining, an eye or a claw that its bones carry away is then judged by its old place and not
// drawn (a howling wolf had no inside of the mouth). Its sphere holds the whole skeleton: as much room as the body has.
const skinned = /** @type {any} */ (THREE.SkinnedMesh.prototype);
if (!skinned[KEY]) {
	skinned[KEY] = true;
	const measure = skinned.computeBoundingSphere,
		at = new THREE.Vector3();
	/** @this {any} */
	skinned.computeBoundingSphere = function () {
		measure.call(this);
		for (const bone of this.skeleton?.bones ?? []) {
			if (!bone) continue;
			at.setFromMatrixPosition(bone.matrixWorld).applyMatrix4(this.bindMatrixInverse);
			if (Number.isFinite(at.x + at.y + at.z)) this.boundingSphere.expandByPoint(at);
		}
	};
}

// 2.0 (FORM-22): the r187 fields (diffuseRoughness, the film thickness pair, a Texture's mipmapsAutoUpdate, a
// LightShadow's mapType, a Sprite's center) are written as three writes them. 1.94 to 1.99 left them out so a save
// kept the bytes an r186 build wrote and read; protocol 2 refuses every such build, so nothing reads the old shape.
// A file from then still loads: a missing key is three's default, and ...ThicknessRange is read as the pair.

/** for tests: is the fix installed */
export const threeFixesInstalled = true;
