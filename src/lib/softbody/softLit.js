// Light through thin cloth: a sail or a curtain with the sun behind it glows, and its deep folds keep their colour
// instead of going black. The person's material is never touched: the drawn surface wears a copy that follows it.
import { DoubleSide } from 'three';

/** how much of the light behind a cloth comes through it, 0..1 @param {number} weight kg per square metre */
export const throughOf = (weight) => 0.6 * Math.exp(-3 * weight);

const LIGHT = `#include <lights_physical_pars_fragment>
uniform float clothThrough;
void RE_Direct_Cloth(const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
	RE_Direct_Physical(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
	reflectedLight.directDiffuse += saturate(-dot(geometryNormal, directLight.direction)) * clothThrough * directLight.color * BRDF_Lambert(material.diffuseContribution);
}
#undef RE_Direct
#define RE_Direct RE_Direct_Cloth`;

/** only three's own standard look: a shader of somebody's (a graph, a module) stays as it is @param {any} m */
const plain = (m) => !!m?.isMeshStandardMaterial && !m.isMeshPhysicalMaterial && !Object.hasOwn(m, 'onBeforeCompile') && !m.transparent && m.side === DoubleSide;

/**
 * What the drawn cloth wears this frame.
 * @param {any} it the soft item (keeps the copy) @param {any} material the object's own
 */
export function litMaterial(it, material) {
	if (Array.isArray(material) || !plain(material)) {
		dropLit(it);
		return material;
	}
	if (it.lit?.of !== material) {
		dropLit(it);
		const uniform = { value: 0 };
		const copy = material.clone();
		copy.defines = { ...material.defines };
		copy.onBeforeCompile = (/** @type {any} */ shader) => {
			shader.uniforms.clothThrough = uniform;
			shader.fragmentShader = shader.fragmentShader.replace('#include <lights_physical_pars_fragment>', LIGHT);
		};
		copy.customProgramCacheKey = () => 'cloth-lit';
		it.lit = { of: material, copy, uniform, version: material.version };
	}
	const { copy, uniform, version } = it.lit;
	// a colour or a roughness moves without a word; a map or a switch bumps the version, and compiles again
	// (copy() forgets the defines, where rain and deep relief leave their marks)
	const marks = copy.defines;
	copy.copy(material);
	copy.defines = version === material.version ? marks : { ...material.defines };
	if (version !== material.version) {
		copy.needsUpdate = true;
		it.lit.version = material.version;
	}
	uniform.value = throughOf(it.cfg.weight);
	return copy;
}
/** @param {any} it */
export function dropLit(it) {
	it.lit?.copy.dispose();
	it.lit = null;
}
