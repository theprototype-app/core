// @ts-nocheck
import { it, expect, vi } from 'vitest';
vi.mock('../../src/lib/objectActions', () => ({}));
vi.mock('../../src/lib/flowRuntime', () => ({}));
vi.mock('../../src/lib/history', () => ({}));
vi.mock('../../src/lib/objectPermissions', () => ({}));
import * as THREE from 'three';
import { lookKeyOf } from '../../src/lib/convertToMesh.js';

it('Convert to mesh by look keeps surfaces apart that differ only in their relief or its depth', () => {
	const make = (relief, depth = 0.03) => Object.assign(new THREE.MeshStandardMaterial({ bumpScale: depth }), { userData: relief ? { relief } : {}, onBeforeCompile() {} }); // as the built app's: three's own unminified one reads as a shader of its own
	expect(lookKeyOf(make({}))).toBe(lookKeyOf(make({ shadow: true })));
	expect(new Set([make(null), make({}), make({ cut: true }), make({}, 0.07)].map(lookKeyOf)).size).toBe(4);
});
