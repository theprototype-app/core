// 116: a game's rules that came from elsewhere (a scene file, a session, a play link) may call the ENGINE piece an
// OFFICIAL module lends (a module built into the app, or an installed module whose running copy passed the official
// check); a piece any other module lends stays refused and unnamed, and a community kit's own code reaches none.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { loadSandbox, foreignPlay, foreignSlot, foreignSlots, resumeForeign, foreignFrame, ELSEWHERE, FOREIGN_FRAME_MS, ENGINE_EXCUSED_FRAME_MS } from '../../src/lib/sandbox/engine.js';
import { madeHereDebug, noteKitCode } from '../../src/lib/sandbox/madeHere.js';
import { compileBehaviourInGuest, pieceKey } from '../../src/lib/sandbox/behaviours.js';
import { OFFICIAL_ENGINE_KEY, ENGINE_CALLS_PER_SECOND, verdictFor } from '../../src/lib/sandbox/capabilities.js';
import { provideEngine, setEngineOfficialCheck } from '../../src/lib/behaviours/engines.js';
import { behaviourContexts } from '../../src/lib/behaviours/define.js';

const spec = (/** @type {string} */ piece) => ({ piece, group: piece + ' (engine)', calls: [{ name: 'hit', kind: 'action', label: 'Hit' }] });

/** pieces this file lends, by module: core (built into the app), an installed one, a link one */
const handles = [];
/** @type {Record<string, number>} */
const hits = {};
const lend = (/** @type {string} */ piece, /** @type {string} */ moduleId) => {
	hits[piece] = 0;
	handles.push(provideEngine(spec(piece), { hit: () => (hits[piece]++, true) }, moduleId));
};

beforeAll(async () => {
	await loadSandbox();
	lend('golftest', 'minigolf'); // a module built into the app (moduleIntegrity CORE_MODULE_IDS)
	lend('boardtest', 'board-ext'); // an installed module: official only while its running copy passed the check
	lend('linktest', 'from-a-link'); // a module from a link: never official
});
beforeEach(() => {
	madeHereDebug.reset();
	foreignPlay(false);
	for (const s of foreignSlots()) resumeForeign(s.key);
});
afterEach(() => setEngineOfficialCheck(null));

/** run one behaviour's load handler as code from elsewhere; what it tried, per piece */
async function runRules(/** @type {string} */ tag) {
	const src = `// ${tag}
export default behaviour({ name: 'R', on: { load() {
	for (const p of ['golftest', 'boardtest', 'linktest']) {
		this.state[p + 'Named'] = typeof kit[p];
		try { kit[p].hit(); this.state[p] = 'ran'; } catch (e) { this.state[p] = String(e.message); }
	}
} } });`;
	const { def, scope } = await compileBehaviourInGuest(src);
	const face = { golftest: { hit: () => (hits.golftest++, true) }, boardtest: { hit: () => (hits.boardtest++, true) }, linktest: { hit: () => (hits.linktest++, true) } };
	const ctx = { id: 'b1', params: {}, state: /** @type {any} */ ({}), object: null, kit: face };
	behaviourContexts.add(ctx); // the app registers every handler context (behaviours/core.js)
	scope.bind(face);
	def.on.load.call(ctx);
	scope.dispose();
	return { src, state: ctx.state };
}

describe('engine pieces of official modules', () => {
	it('the row is read only by an official module\'s piece; other pieces keep their own (missing) row', () => {
		expect(pieceKey('golftest')).toBe(OFFICIAL_ENGINE_KEY);
		expect(pieceKey('linktest')).toBe('kit.linktest');
		expect(pieceKey('boardtest')).toBe('kit.boardtest');
		setEngineOfficialCheck((id) => id === 'board-ext');
		expect(pieceKey('boardtest')).toBe(OFFICIAL_ENGINE_KEY);
		expect(verdictFor('kit.linktest', true)).toBe('refuse');
		expect(verdictFor(OFFICIAL_ENGINE_KEY, true)).toBe('cap');
		// a kit piece keeps its own row; an unknown name is not an engine
		expect(pieceKey('round')).toBe('kit.round');
		expect(pieceKey('nosuchpiece')).toBe('kit.nosuchpiece');
	});

	it('scene code from elsewhere: the built-in game module\'s piece runs, a link module\'s piece is refused and not named', async () => {
		for (const k of Object.keys(hits)) hits[k] = 0;
		const { state } = await runRules('from a file');
		expect(state.golftest).toBe('ran');
		expect(hits.golftest).toBe(1);
		expect(state.linktestNamed).toBe('undefined');
		expect(hits.linktest).toBe(0);
		expect(state.boardtestNamed).toBe('undefined'); // installed, check not passed (none set)
		expect(hits.boardtest).toBe(0);
	});

	it('an installed module\'s piece runs only while its running copy passed the official check', async () => {
		for (const k of Object.keys(hits)) hits[k] = 0;
		setEngineOfficialCheck((id) => id === 'board-ext');
		const { state } = await runRules('from a session');
		expect(state.boardtest).toBe('ran');
		expect(hits.boardtest).toBe(1);
		expect(hits.linktest).toBe(0);
		setEngineOfficialCheck((id) => id === 'someone-else');
		const again = await runRules('from a session, check gone');
		expect(again.state.boardtestNamed).toBe('undefined');
		expect(hits.boardtest).toBe(1);
	});

	it('a community kit\'s own code reaches no engine piece, official or not', async () => {
		for (const k of Object.keys(hits)) hits[k] = 0;
		setEngineOfficialCheck(() => true);
		const tag = 'a kit';
		const src = `// ${tag}
export default behaviour({ name: 'R', on: { load() {
	for (const p of ['golftest', 'boardtest', 'linktest']) {
		this.state[p + 'Named'] = typeof kit[p];
		try { kit[p].hit(); this.state[p] = 'ran'; } catch (e) { this.state[p] = String(e.message); }
	}
} } });`;
		noteKitCode([src], 'doorkit', 'Door system');
		const { def, scope } = await compileBehaviourInGuest(src);
		const face = { golftest: { hit: () => (hits.golftest++, true) }, boardtest: { hit: () => (hits.boardtest++, true) }, linktest: { hit: () => (hits.linktest++, true) } };
		const ctx = { id: 'b2', params: {}, state: /** @type {any} */ ({}), object: null, kit: face };
		behaviourContexts.add(ctx); // the app registers every handler context (behaviours/core.js)
		scope.bind(face);
		def.on.load.call(ctx);
		scope.dispose();
		expect(hits).toEqual({ golftest: 0, boardtest: 0, linktest: 0 });
		expect(ctx.state.golftestNamed).toBe('undefined');
	});

	it('calls into an official engine are counted: a loop that would flood peers is stopped', async () => {
		for (const k of Object.keys(hits)) hits[k] = 0;
		const src = `// a flood
export default behaviour({ name: 'R', on: { load() {
	let n = 0;
	try { for (let i = 0; i < ${ENGINE_CALLS_PER_SECOND} * 4; i++) { kit.golftest.hit(); n++; } this.state.stop = 'none'; } catch (e) { this.state.stop = String(e.message); }
	this.state.n = n;
} } });`;
		const { def, scope } = await compileBehaviourInGuest(src);
		const face = { golftest: { hit: () => (hits.golftest++, true) } };
		const ctx = { id: 'b3', params: {}, state: /** @type {any} */ ({}), object: null, kit: face };
		behaviourContexts.add(ctx); // the app registers every handler context (behaviours/core.js)
		scope.bind(face);
		def.on.load.call(ctx);
		scope.dispose();
		expect(ctx.state.n).toBe(ENGINE_CALLS_PER_SECOND);
		expect(hits.golftest).toBe(ENGINE_CALLS_PER_SECOND);
		expect(ctx.state.stop).toMatch(/too many engine calls/);
	});

	it('an official engine\'s own work is not charged to the calling code; past the excused share a frame it is', async () => {
		const spin = (/** @type {number} */ ms) => { const t = performance.now(); while (performance.now() - t < ms) { /* host work */ } };
		const src = `// a stage builder
export default behaviour({ name: 'R', on: { load() { kit.golftest.hit(); this.state.ran = (this.state.ran || 0) + 1; } } });`;
		const { def, scope } = await compileBehaviourInGuest(src);
		const run = (/** @type {number} */ ms, /** @type {number} */ frames) => {
			const face = { golftest: { hit: () => (spin(ms), true) } };
			const ctx = { id: 'b4', params: {}, state: /** @type {any} */ ({}), object: null, kit: face };
			behaviourContexts.add(ctx); // the app registers every handler context (behaviours/core.js)
			scope.bind(face);
			for (let f = 0; f < frames; f++) {
				try { def.on.load.call(ctx); } catch { /* paused */ }
				foreignFrame();
			}
			return ctx.state.ran ?? 0;
		};
		const paused = () => !!foreignSlots().find((s) => s.key === ELSEWHERE)?.paused;
		// three times the frame budget in the engine, four frames: the guest's own time is tiny, so no pause
		expect(run(FOREIGN_FRAME_MS * 3, 4)).toBe(4);
		expect(paused()).toBe(false);
		// past the excused share every frame: the rest counts, three overruns pause the slot
		run(ENGINE_EXCUSED_FRAME_MS + FOREIGN_FRAME_MS * 3, 4);
		expect(paused()).toBe(true);
		resumeForeign(ELSEWHERE);
		scope.dispose();
	});

	it('a built-in kit piece\'s own work is not charged either (a level selected, a round restarted)', async () => {
		const spin = (/** @type {number} */ ms) => { const t = performance.now(); while (performance.now() - t < ms) { /* host work */ } };
		const src = `// a stage change
export default behaviour({ name: 'R', on: { load() { kit.levels.select(2); this.state.ran = (this.state.ran || 0) + 1; } } });`;
		const { def, scope } = await compileBehaviourInGuest(src);
		const face = { levels: { select: () => (spin(FOREIGN_FRAME_MS * 3), true) } };
		const ctx = { id: 'b5', params: {}, state: /** @type {any} */ ({}), object: null, kit: face };
		behaviourContexts.add(ctx); // the app registers every handler context (behaviours/core.js)
		scope.bind(face);
		for (let f = 0; f < 4; f++) {
			try { def.on.load.call(ctx); } catch { /* paused */ }
			foreignFrame();
		}
		scope.dispose();
		expect(ctx.state.ran).toBe(4);
		expect(foreignSlots().find((s) => s.key === ELSEWHERE)?.paused).toBe(false);
	});

	it('a loop over kit calls is still stopped: past the excused share a frame the kit\'s work counts, and the slot pauses', async () => {
		const spin = (/** @type {number} */ ms) => { const t = performance.now(); while (performance.now() - t < ms) { /* host work */ } };
		const src = `// a kit loop
export default behaviour({ name: 'R', on: { load() { for (let i = 0; i < 10; i++) kit.levels.select(i); this.state.ran = (this.state.ran || 0) + 1; } } });`;
		const { def, scope } = await compileBehaviourInGuest(src);
		const face = { levels: { select: () => (spin(ENGINE_EXCUSED_FRAME_MS / 4), true) } };
		const ctx = { id: 'b6', params: {}, state: /** @type {any} */ ({}), object: null, kit: face };
		behaviourContexts.add(ctx); // the app registers every handler context (behaviours/core.js)
		scope.bind(face);
		for (let f = 0; f < 4; f++) {
			try { def.on.load.call(ctx); } catch { /* paused */ }
			foreignFrame();
		}
		scope.dispose();
		// 10 calls of a quarter of the excused share each: 2.5 x the share a frame, so the rest counts and three frames pause it
		expect(foreignSlots().find((s) => s.key === ELSEWHERE)?.paused).toBe(true);
		expect(ctx.state.ran ?? 0).toBeLessThan(4);
		resumeForeign(ELSEWHERE);
	});

	it('a kit call that re-enters the same code is excused once, never twice', async () => {
		const spin = (/** @type {number} */ ms) => { const t = performance.now(); while (performance.now() - t < ms) { /* host work */ } };
		const src = `// re-entry
export default behaviour({ name: 'R', on: { load() { kit.levels.select(1); }, inner() { kit.levels.current(); } } });`;
		const { def, scope } = await compileBehaviourInGuest(src);
		const ctx = { id: 'b7', params: {}, state: /** @type {any} */ ({}), object: null, kit: /** @type {any} */ (null) };
		behaviourContexts.add(ctx); // the app registers every handler context (behaviours/core.js)
		// select() runs host work, then a listener re-enters the same code (inner), whose kit call runs more host work
		const face = { levels: { select: () => { spin(10); def.on.inner.call(ctx); return true; }, current: () => (spin(10), 1) } };
		ctx.kit = face;
		scope.bind(face);
		foreignFrame();
		def.on.load.call(ctx);
		const slot = /** @type {any} */ (foreignSlot(ELSEWHERE));
		scope.dispose();
		// about 20 ms of host work: excused once (about 20), not 20 + 10
		expect(slot.excused).toBeGreaterThan(15);
		expect(slot.excused).toBeLessThan(28);
		expect(slot.used).toBeGreaterThanOrEqual(0);
		foreignFrame();
	});
});
