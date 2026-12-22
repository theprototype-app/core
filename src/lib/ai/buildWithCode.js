// build_with_code (create_shape {action: "program"}): the agent sends a short JavaScript program, the app runs it in
// its guest engine inside a worker (sandbox/buildCodeRun.js), checks every number that comes back
// (sandbox/buildCodeCore.js) and places the result as ONE model through the ordinary import path
// (importShape.importShapeTool): one undo step, one Library file, saved and synced like any imported GLB.
//
// THE QUESTION comes first and before the program runs: the host (or the person, for a connected app) is asked with
// Allow / Deny only. There is no "Always" and no trust level answers it (trustLevelCore.EVERY_LEVEL_TOOLS). The
// question keeps the program it was asked about: a call with confirmId runs THAT code, whatever else it sends.

import { get } from 'svelte/store';
import { rolesInfo } from '$lib/cloudHooks';
import { callerOf } from '$lib/agent/confirmCore.js';
import { BUILD_LIMITS } from '$lib/sandbox/buildCodeCore.js';
import { runBuildCode } from '$lib/sandbox/buildCodeRun.js';

/** the tool's name in a question and in the model's provenance */
export const BUILD_TOOL = 'build_with_code';

/** the arguments, checked and trimmed to what is used @param {any} args @returns {{code: string, name: string, seed: number, position?: number[]} | {error: string}} */
export function buildArgs(args) {
	if (typeof args?.code !== 'string' || !args.code.trim()) return { error: 'code: the program, e.g. add(box(1, 0.4, 0.6, {bevel: 0.03}))' };
	if (args.code.length > BUILD_LIMITS.code) return { error: 'code: ' + args.code.length + ' characters, at most ' + BUILD_LIMITS.code };
	if (args.seed !== undefined && !(typeof args.seed === 'number' && Number.isFinite(args.seed))) return { error: 'seed: a number' };
	const p = args.position;
	if (p !== undefined && !(Array.isArray(p) && p.length === 3 && p.every((v) => typeof v === 'number' && Number.isFinite(v)))) return { error: 'position: [x, y, z] in metres' };
	const name = String(typeof args.name === 'string' ? args.name : '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 80) || 'Built object';
	return { code: args.code, name, seed: args.seed === undefined ? 1 : args.seed >>> 0, ...(p ? { position: p } : {}) };
}

/** @param {any} args `{code, name?, position?, seed?, confirmId?, wait?}` @param {import('./tools.js').ToolOpts} [opts] */
export async function buildWithCodeTool(args, opts) {
	if (/** @type {any} */ (get(rolesInfo))?.myRole === 'viewer') return { error: 'view-only: this session made you a viewer, and viewers cannot build', refused: true, role: 'viewer' };
	// the person's own assistant acts without a question in their own tab (confirmRoute), and this must always be asked
	if (/** @type {any} */ (opts)?.person === true) return { error: 'only a connected app can run a program: the in-app assistant has no question for it yet', refused: true };
	const { gateScenewide } = await import('$lib/agent/confirmGate');
	if (args?.confirmId !== undefined) return gateScenewide(BUILD_TOOL, args, { summary: '', apply: () => ({ error: 'no such question' }) }, callerOf(opts));
	const ready = buildArgs(args);
	if ('error' in ready) return ready;
	const lines = ready.code.split('\n').length;
	const summary = 'run a program it wrote (' + lines + (lines === 1 ? ' line' : ' lines') + ') to build "' + ready.name.slice(0, 60) + '"';
	return gateScenewide(BUILD_TOOL, { code: ready.code, name: ready.name, seed: ready.seed, position: ready.position }, { summary, apply: () => build(ready, String(args.model ?? '')) }, callerOf(opts));
}

/** @param {{code: string, name: string, seed: number, position?: number[]}} job @param {string} model */
async function build(job, model) {
	const made = await runBuildCode(job);
	if (made?.error || !(made?.glb instanceof Uint8Array)) return { ...(made?.error ? made : { error: 'the program returned nothing' }), built: false };
	const { importShapeTool } = await import('./importShape.js');
	const placed = /** @type {any} */ (
		await importShapeTool({ name: job.name, position: job.position, ...(model ? { model } : {}), source: 'program' }, { bytes: made.glb, tool: BUILD_TOOL })
	);
	if (placed.error) return { ...placed, built: false };
	const { loose } = made;
	return {
		created: placed.created,
		uuid: placed.uuid,
		parts: placed.parts.map((/** @type {any} */ p) => ({ name: p.name, uuid: p.uuid })),
		triangles: made.triangles,
		vertices: made.vertices,
		...(made.textures.length ? { textures: made.textures } : {}),
		bounds: made.bounds,
		...(loose === null ? { pieces: 'not measured (too much surface)' } : { pieces: loose.pieces, touchingNothing: loose.loose.slice(0, 12), ...(loose.loose.length > 12 ? { touchingNothingMore: loose.loose.length - 12 } : {}) }),
		...(made.log ? { log: made.log } : {}),
		ms: made.totalMs,
		...(placed.warnings ? { warnings: placed.warnings } : {}),
		note: 'One undo step; everyone sees it. bounds are the program\'s own coordinates. Look at it: screenshot {view: "focus", uuid, shading: "studio"}. To change it, delete it and run the edited program.'
	};
}
