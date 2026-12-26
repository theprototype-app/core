// 96 R1: the pure half of create_bones (bone lists, chains, the part rule, the weights it asks
// weightsCore for, and the saved row).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
	chainBones,
	boneListOf,
	normalizeBones,
	restLocals,
	bonesInBox,
	blendSteps,
	partWeights,
	builtBonesRow,
	readBuiltBones,
	clampBlend,
	BUILT_BONES_VERSION,
	MAX_BONES
} from '../../src/lib/rig/bonesCore.js';
import { BONES_AI_TOOLS, BONES_TOOL_NAMES, bonesTool } from '../../src/lib/ai/bonesTools.js';
import { FAMILY_ACTIONS } from '../../src/lib/agent/toolFamilies.js';
import { summarizeToolCall, touchedUuids } from '../../src/lib/agentLogSummary.js';

/** a square tube along +y: `rings` rings of 4 vertices, quads between them (two triangles each) */
function tube(/** @type {number[]} */ ys, r = 0.1) {
	/** @type {number[]} */
	const p = [];
	/** @type {number[]} */
	const index = [];
	for (const y of ys) for (const [x, z] of [[r, r], [-r, r], [-r, -r], [r, -r]]) p.push(x, y, z);
	for (let k = 0; k < ys.length - 1; k++)
		for (let s = 0; s < 4; s++) {
			const a = k * 4 + s,
				b = k * 4 + ((s + 1) % 4),
				c = a + 4,
				d = b + 4;
			index.push(a, b, d, a, d, c);
		}
	return { positions: new Float32Array(p), index: new Uint16Array(index) };
}
const sumOf = (/** @type {Float32Array} */ w, /** @type {number} */ v) => w[v * 4] + w[v * 4 + 1] + w[v * 4 + 2] + w[v * 4 + 3];

describe('96 bonesCore: the bone list', () => {
	it('a chain expands to named, parented bones that end at the tip', () => {
		const r = /** @type {any} */ (chainBones({ name: 'tail', parent: 'hips', from: [0, 0, 0], to: [0, 0, -3], count: 3 }));
		expect(r.bones.map((/** @type {any} */ b) => b.name)).toEqual(['tail1', 'tail2', 'tail3']);
		expect(r.bones[0].parent).toBe('hips');
		expect(r.bones[1].parent).toBe('tail1');
		expect(r.bones[2].tail).toEqual([0, 0, -3]);
	});

	it('a bent chain takes its joints from points; a bad chain says what it wants', () => {
		const r = /** @type {any} */ (chainBones({ name: 'leg', points: [[0, 1, 0], [0, 0.5, 0.1], [0, 0, 0]] }));
		expect(r.bones.map((/** @type {any} */ b) => [b.name, b.head, b.tail])).toEqual([
			['leg1', [0, 1, 0], [0, 0.5, 0.1]],
			['leg2', [0, 0.5, 0.1], [0, 0, 0]]
		]);
		expect(/** @type {any} */ (chainBones({ name: 'leg', points: [[0, 1, 0]] })).error).toMatch(/points/);
		expect(/** @type {any} */ (chainBones({ name: '9', from: [0, 0, 0], to: [1, 0, 0] })).error).toMatch(/chain name/);
		expect(/** @type {any} */ (chainBones({ name: 'x', from: [0, 0, 0] })).error).toMatch(/from and to/);
	});

	it('boneListOf joins bones and chains, and passes a chain error on', () => {
		const r = /** @type {any} */ (boneListOf({ bones: [{ name: 'hips', head: [0, 1, 0] }], chains: [{ name: 'tail', parent: 'hips', from: [0, 1, 0], to: [0, 1, -1], count: 2 }] }));
		expect(r.bones.map((/** @type {any} */ b) => b.name)).toEqual(['hips', 'tail1', 'tail2']);
		expect(boneListOf({ chains: [{ name: 'tail' }] })).toHaveProperty('error');
	});

	it('normalize orders parents first, finds tails, and refuses loops, unknown parents, doubles and bad names', () => {
		const r = /** @type {any} */ (normalizeBones([{ name: 'b', parent: 'a', head: [0, 1, 0] }, { name: 'a', head: [0, 0, 0] }]));
		expect(r.bones.map((/** @type {any} */ b) => b.name)).toEqual(['a', 'b']);
		expect(r.bones[0].tail).toEqual([0, 1, 0]); // the one child's head
		expect(r.bones[1].tail[1]).toBeCloseTo(1.6); // a leaf continues its parent's direction
		expect(restLocals(r.bones)).toEqual([[0, 0, 0], [0, 1, 0]]);
		expect(/** @type {any} */ (normalizeBones([{ name: 'a', parent: 'b', head: [0, 0, 0] }, { name: 'b', parent: 'a', head: [1, 0, 0] }])).error).toMatch(/loop/);
		expect(/** @type {any} */ (normalizeBones([{ name: 'a', parent: 'zz', head: [0, 0, 0] }])).error).toMatch(/no parent "zz"/);
		expect(/** @type {any} */ (normalizeBones([{ name: 'a', head: [0, 0, 0] }, { name: 'a', head: [0, 1, 0] }])).error).toMatch(/twice/);
		expect(/** @type {any} */ (normalizeBones([{ name: '1bad', head: [0, 0, 0] }])).error).toMatch(/bone name/);
		expect(/** @type {any} */ (normalizeBones([{ name: 'a', head: [0, NaN, 0] }])).error).toMatch(/head/);
		expect(/** @type {any} */ (normalizeBones([])).error).toMatch(/bones:/);
		expect(/** @type {any} */ (normalizeBones(Array.from({ length: MAX_BONES + 1 }, (_, i) => ({ name: 'b' + i, head: [0, i, 0] })))).error).toMatch(/at most 64/);
	});

	it('a bone with several children points at the one named like it', () => {
		const r = /** @type {any} */ (
			normalizeBones([
				{ name: 'spine', head: [0, 1, 0] },
				{ name: 'armL', parent: 'spine', head: [1, 2, 0] },
				{ name: 'spine2', parent: 'spine', head: [0, 2, 0] }
			])
		);
		expect(r.bones[0].tail).toEqual([0, 2, 0]);
	});

	it('a part only takes the bones that run through it', () => {
		const { bones } = /** @type {any} */ (
			normalizeBones([
				{ name: 'body', head: [0, 1, 0], tail: [0, 1, 2] },
				{ name: 'leg', parent: 'body', head: [1, 1, 0], tail: [1, 0, 0] }
			])
		);
		expect(bonesInBox({ min: [0.9, 0, -0.1], max: [1.1, 0.9, 0.1] }, bones)).toEqual([1]);
		expect(bonesInBox({ min: [5, 5, 5], max: [6, 6, 6] }, bones)).toEqual([]);
	});
});

describe('96 bonesCore: weights come from the shipped automatic weights', () => {
	const { bones } = /** @type {any} */ (
		normalizeBones([
			{ name: 'a', head: [0, 0, 0] },
			{ name: 'b', parent: 'a', head: [0, 1, 0] },
			{ name: 'c', parent: 'b', head: [0, 2, 0], tail: [0, 3, 0] }
		])
	);

	it('a low-poly part bends AT the joint ring: rigid between joints, shared on the ring, sums to 1', () => {
		const mesh = tube([0.5, 1, 2.5]);
		const w = partWeights(mesh, bones, { blend: 0.2 });
		expect(w.steps).toBe(0); // edges as long as the joint band is wide: no diffusion
		for (let v = 0; v < 12; v++) expect(sumOf(w.skinWeight, v)).toBeCloseTo(1, 5);
		// ring 0 (y 0.5) is bone a's alone
		expect(w.skinIndex[0]).toBe(0);
		expect(w.skinWeight[0]).toBeCloseTo(1, 5);
		// ring 1 sits on the a/b joint: both bones hold it
		const joint = [0, 1, 2, 3].map((k) => [w.skinIndex[4 * 4 + k], w.skinWeight[4 * 4 + k]]).filter(([, x]) => x > 0);
		expect(joint.map(([j]) => j).sort()).toEqual([0, 1]);
		expect(joint.every(([, x]) => x > 0.3 && x < 0.7)).toBe(true);
		// ring 2 (y 2.5) is bone c's
		expect(w.skinIndex[8 * 4]).toBe(2);
		expect(w.perBone.reduce((s, n) => s + n, 0)).toBe(12);
	});

	it('a dense part gets diffusion steps from blend, bone length and edge length', () => {
		expect(blendSteps(0.2, 1, 0.05)).toBe(24); // capped
		expect(blendSteps(0.2, 1, 0.2)).toBe(2);
		expect(blendSteps(0, 1, 0.05)).toBe(0);
		expect(blendSteps(0.2, 0, 0.05)).toBe(0);
		const ys = Array.from({ length: 31 }, (_, i) => i * 0.1);
		const w = partWeights(tube(ys, 0.05), bones, { blend: 0.2 });
		expect(w.steps).toBeGreaterThan(0);
		for (let v = 0; v < ys.length * 4; v++) expect(sumOf(w.skinWeight, v)).toBeCloseTo(1, 5);
		// a ring just above the a/b joint is still mostly b, with some a diffused in
		const v = 11 * 4; // y = 1.1
		const pairs = [0, 1, 2, 3].map((k) => [w.skinIndex[v * 4 + k], w.skinWeight[v * 4 + k]]);
		const of = (/** @type {number} */ j) => pairs.filter(([i]) => i === j).reduce((s, [, x]) => s + x, 0);
		expect(of(1)).toBeGreaterThan(0.5);
		expect(of(0)).toBeGreaterThan(0.02);
		expect(of(2)).toBeLessThan(0.05);
	});

	it('a pinned part never takes a bone it may not follow, even when that bone is nearer', () => {
		const mesh = tube([0.2, 0.6]); // inside bone a
		const w = partWeights(mesh, bones, { allowed: [2] });
		for (let v = 0; v < 8; v++) {
			expect(w.skinIndex[v * 4]).toBe(2);
			expect(w.skinWeight[v * 4]).toBeCloseTo(1, 5);
		}
		expect(w.perBone).toEqual([0, 0, 8]);
	});
});

describe('96 bonesCore: the saved row', () => {
	const { bones } = /** @type {any} */ (normalizeBones([{ name: 'hips', head: [0, 0.41234567, 0] }, { name: 'tail1', parent: 'hips', head: [0, 0.4, -0.3] }]));

	it('says what was built, rounded, parents by name', () => {
		const row = builtBonesRow(bones, 0.35);
		expect(row.v).toBe(BUILT_BONES_VERSION);
		expect(row.blend).toBe(0.35);
		expect(row.bones[0]).toEqual({ name: 'hips', parent: null, head: [0, 0.4123, 0], tail: [0, 0.4, -0.3] });
		expect(row.bones[1].parent).toBe('hips');
		expect(JSON.parse(JSON.stringify(row))).toEqual(row); // plain JSON: it rides userData
	});

	it('reads its own row back, and nothing from an object without one (an old scene)', () => {
		const back = readBuiltBones(JSON.parse(JSON.stringify(builtBonesRow(bones, 0.2))));
		expect(back?.newer).toBe(false);
		expect(back?.bones.map((b) => b.name)).toEqual(['hips', 'tail1']);
		for (const none of [undefined, null, 7, 'x', [], {}, { v: 0 }, { v: 'one' }, { bones: [] }]) expect(readBuiltBones(none)).toBeNull();
	});

	it('a row from a newer app is kept verbatim and marked newer', () => {
		const raw = { v: BUILT_BONES_VERSION + 1, bones: 'a shape this version does not know', extra: { kept: true } };
		const before = JSON.stringify(raw);
		const back = readBuiltBones(raw);
		expect(back?.newer).toBe(true);
		expect(back?.raw).toBe(raw);
		expect(back?.bones).toEqual([]);
		expect(JSON.stringify(raw)).toBe(before);
	});

	it('the boot-side notice knows the same version number (animatedImports repeats it to stay off this module)', () => {
		const src = readFileSync(new URL('../../src/lib/animatedImports.js', import.meta.url), 'utf8');
		expect(src).toMatch(new RegExp('const BUILT_BONES_KNOWN = ' + BUILT_BONES_VERSION + ';'));
		expect(src).toMatch(/made with a newer version of theprototype\.app/);
		expect(src).not.toMatch(/from '\.\/rig\/bonesCore/);
	});

	it('blend clamps to 0..2 and defaults to 0.2', () => {
		expect([clampBlend(undefined), clampBlend(null), clampBlend('x'), clampBlend(-1), clampBlend(9), clampBlend(0)]).toEqual([0.2, 0.2, 0.2, 0, 2, 0]);
	});
});

describe('96 create_bones: the tool as it is listed', () => {
	it('one tool, reached as edit_shape {action: "bones"}', () => {
		expect(BONES_TOOL_NAMES).toEqual(['create_bones']);
		expect(BONES_AI_TOOLS.map((t) => t.function.name)).toEqual(['create_bones']);
		expect(FAMILY_ACTIONS.edit_shape.bones).toBe('create_bones');
		const fn = BONES_AI_TOOLS[0].function;
		expect(fn.parameters.required).toEqual(['object']);
		expect(Object.keys(fn.parameters.properties)).toEqual(['object', 'bones', 'chains', 'space', 'blend', 'parts', 'skin', 'mouth', 'landmarks', 'guess']);
	});

	it('the agent log says what it did and which object it touched', () => {
		const result = { ok: true, uuid: 'fox-1', bones: ['hips', 'spine', 'tail1'] };
		expect(summarizeToolCall('create_bones', { object: 'Fox' }, result, () => 'Fox')).toBe('gave Fox 3 bones');
		expect(summarizeToolCall('create_bones', {}, { ok: true, uuid: 'gone', bones: ['a'] }, () => '')).toBe('gave an object 1 bone');
		expect(touchedUuids('create_bones', { object: 'Fox' }, result)).toEqual(['fox-1']);
		expect(summarizeToolCall('create_bones', { object: 'Fox', guess: true }, { ok: true, landmarks: {} }, () => 'Fox')).toBeNull();
	});

	it('refuses before loading anything when the call names no object or no bones', async () => {
		expect(await bonesTool('create_bones', { bones: [] })).toEqual({ error: 'object: the uuid or exact name of the object to give bones' });
		expect(/** @type {any} */ (await bonesTool('create_bones', { object: 'Fox' })).error).toMatch(/^give bones/);
		expect(/** @type {any} */ (await bonesTool('other', {})).error).toMatch(/unknown bones tool/);
	});
});
