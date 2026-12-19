// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { get } from 'svelte/store';
import { globalScene, objectsGroup, selectedObjects } from '../stores/sceneStore';
import { flowGraphs, SCENE_GRAPH } from '../stores/flowStore';
import { wireframeActive } from './viewMode';
import { helpersHidden } from './helperLayer';
import { areaRingsOf, areaRingSegments, AREA_RING_COLORS } from './areaRings';

// gaps-logic-nodes: radius rings. How far a Proximity, an On Enter Area or a walk-up talk reaches, drawn
// around the SELECTED object so two nearby areas can be told apart before pressing Play. The jointHelpers
// pattern: ONE LineSegments at the scene root (never in objectsGroup: not saved, not sent), rebuilt per
// frame from the selection's current poses. LOCAL, no pref: gone in Interact / Play and in wireframe view.

/** @type {any} */ let lines = null;
let capacity = 0;
let shown = 0;
const p = new THREE.Vector3();

function ensureLines() {
	const scene = get(globalScene);
	if (!scene) return null;
	if (lines && lines.parent === scene) return lines;
	const geometry = new THREE.BufferGeometry();
	const material = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9, depthTest: false });
	lines = new THREE.LineSegments(geometry, material);
	lines.name = 'area-rings';
	lines.renderOrder = 998;
	lines.frustumCulled = false;
	lines.userData.__helper = true;
	scene.add(lines);
	capacity = 0;
	return lines;
}

/** Per frame from Scene's useTask. */
export function updateAreaRingHelpers() {
	// the selection SET, never the sticky `selectedObject`
	const picked = /** @type {string[]} */ (get(selectedObjects) ?? []);
	shown = 0;
	if (!picked.length || helpersHidden() || wireframeActive()) {
		if (lines) lines.visible = false;
		return;
	}
	const graphs = /** @type {any} */ (get(flowGraphs));
	const group = get(objectsGroup);
	/** @type {number[]} */
	const pos = [];
	/** @type {number[]} */
	const col = [];
	if (group)
		for (const uuid of picked) {
			const rings = areaRingsOf(uuid, graphs, SCENE_GRAPH);
			if (!rings.length) continue;
			const obj = group.getObjectByProperty('uuid', uuid);
			if (!obj) continue;
			obj.updateWorldMatrix(true, false);
			obj.getWorldPosition(p);
			for (const ring of rings) {
				areaRingSegments([p.x, p.y, p.z], ring.radius, AREA_RING_COLORS[ring.kind], pos, col);
				shown++;
			}
		}
	if (!shown) {
		if (lines) lines.visible = false;
		return;
	}
	const target = ensureLines();
	if (!target) return;
	const count = pos.length / 3;
	const geometry = target.geometry;
	if (count > capacity) {
		capacity = Math.max(512, count * 2);
		geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(capacity * 3), 3));
		geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(capacity * 3), 3));
	}
	geometry.attributes.position.array.set(pos);
	geometry.attributes.color.array.set(col);
	geometry.attributes.position.needsUpdate = true;
	geometry.attributes.color.needsUpdate = true;
	geometry.setDrawRange(0, count);
	target.visible = true;
}

/** test/debug view: the rings drawn now (per selected object) and whether the helper shows. */
export function areaRingHelpersDebug() {
	const picked = /** @type {string[]} */ (get(selectedObjects) ?? []);
	const graphs = /** @type {any} */ (get(flowGraphs));
	return {
		rings: picked.flatMap((uuid) => areaRingsOf(uuid, graphs, SCENE_GRAPH).map((r) => ({ uuid, radius: r.radius, kind: r.kind }))),
		drawn: shown,
		visible: !!lines?.visible
	};
}
