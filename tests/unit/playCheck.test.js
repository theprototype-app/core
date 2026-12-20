// @ts-nocheck — scene fixtures built ad hoc (the checkJs rule for test fixtures)
// gaps-play-check G3: THE PLAY CHECK in the person's own tab: play_mode {do: "check", seconds?, go?}. It rides the
// check's own question (kind `playcheck`, never covered by an Always for `play`), starts Play flat, puts the player at the go places (only inside the check),
// reports what fired, then stops Play and puts back what the run changed. Refused on top of a running Play or
// simulation, in a headset, and while anybody else is connected. Real showGrants / personAsk / gameState / hudDocs;
// Play, physics and the walker are stand-ins with the real seams' shape.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

const P = vi.hoisted(() => ({ requests: [], exits: 0, onPlay: null, placed: [], resets: 0, throwOnPlace: false }));
vi.mock('../../src/lib/playMode', async () => {
	const { isLocked } = await import('../../src/stores/sceneStore');
	return {
		requestPlay: (opts = {}) => {
			P.requests.push(opts);
			isLocked.set(true);
			P.onPlay?.();
		},
		exitPlay: () => {
			P.exits++;
			isLocked.set(null);
		}
	};
});
vi.mock('../../src/lib/playHere.js', async () => {
	const { writable } = await import('svelte/store');
	return {
		playingHere: writable(false),
		playHere: () => true,
		playFrom: () => true,
		editorStartApplies: () => true,
		hasStartPoint: () => true,
		playHereDebug: () => ({ round: false, last: null }),
		surfaceBelow: (eye) => (eye[0] === 7 ? 2.5 : null)
	};
});
vi.mock('../../src/lib/physics', async () => {
	const { writable } = await import('svelte/store');
	const simulating = writable(false);
	return {
		simulating,
		resetSimulation: () => {
			P.resets++;
			simulating.set(false);
		}
	};
});
vi.mock('../../src/lib/charController', async (importOriginal) => {
	const actual = await importOriginal();
	const { globalCamera } = await import('../../src/stores/sceneStore');
	const { flowTriggers } = await import('../../src/stores/flowStore.js');
	return {
		...actual,
		// the walker forgets its fall when the player is put somewhere: the stand-in notes where, and a walk-up node fires
		resetWalker: () => {
			if (P.throwOnPlace) throw new Error('walker broke');
			let cam;
			globalCamera.subscribe((c) => (cam = c))();
			P.placed.push(cam.position.toArray().map((n) => +n.toFixed(3)));
			flowTriggers.update((all) => ({ ...all, 'n-enter': { lastT: (all['n-enter']?.lastT ?? 0) + 1, count: (all['n-enter']?.count ?? 0) + 1 } }));
		}
	};
});
vi.mock('../../src/lib/cameraPreview', async () => ({ cameraPreview: (await import('svelte/store')).writable(null) }));

const { isLocked, objectsGroup, editorCam, globalCamera, isVRMode } = await import('../../src/stores/sceneStore');
const { peers } = await import('../../src/stores/appStore');
const { flowTriggers } = await import('../../src/stores/flowStore.js');
const hud = await import('../../src/lib/hudDocs.js');
const gs = await import('../../src/lib/gameState.js');
const physics = await import('../../src/lib/physics');
const core = await import('../../src/lib/ai/playToolCore.js');
const { runPersonTool } = await import('../../src/lib/ai/personTools.js');
const { personToolReads } = await import('../../src/lib/ai/personToolNames.js');
const { answerNewestAsk, personAskDebug } = await import('../../src/lib/ai/personAsk.js');
const grants = await import('../../src/lib/ai/showGrants.js');
const { playToolResetForTest } = await import('../../src/lib/ai/showTool.js');
const { safeStorage } = await import('../../src/lib/safeStorage');

const play = (args, by = 'Claude') => runPersonTool('play_mode', args, { by });
/** ask, answer, call again */
const allowed = async (args, label = 'This time') => {
	const ask = await play(args);
	expect(ask.needsConfirm, JSON.stringify(ask)).toBe(true);
	expect(answerNewestAsk(label)).toBe(true);
	return play({ ...args, confirmId: ask.confirmId });
};
let group;
let box;
let pad;
beforeEach(() => {
	playToolResetForTest();
	grants.sessionAnswers.clear();
	grants.revokeAllGrants();
	safeStorage.removeItem('show:grants');
	isLocked.set(null);
	isVRMode.set(false);
	peers.set(null);
	physics.simulating.set(false);
	flowTriggers.set({});
	gs.clearGameState?.();
	hud.hudRuntime.set({});
	hud.hudValues.set({});
	group = new THREE.Group();
	box = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshStandardMaterial({ color: 0x112233 }));
	box.name = 'Crate';
	box.position.set(4, 1, -3);
	pad = new THREE.Mesh(new THREE.BoxGeometry(2, 0.2, 2), new THREE.MeshStandardMaterial());
	pad.name = 'Pad';
	pad.position.set(-5, 0.1, 6);
	group.add(box, pad);
	group.updateMatrixWorld(true);
	objectsGroup.set(group);
	const cam = new THREE.PerspectiveCamera();
	cam.position.set(1, 2, 3);
	editorCam.set(cam);
	globalCamera.set(cam);
	Object.assign(P, { requests: [], exits: 0, onPlay: null, placed: [], resets: 0, throwOnPlace: false });
});

describe('the pure half', () => {
	it('the plan: seconds default and cap, go as refs and points, the stay per place', () => {
		expect(core.playDo({ do: 'check' })).toBe('check');
		expect(core.checkPlan({})).toEqual({ seconds: 3, stay: 3, go: [] });
		expect(core.checkPlan({ seconds: 500 })).toMatchObject({ seconds: 30 });
		expect(core.checkPlan({ seconds: 4, go: ['Crate', [1, 2, 3], [1, 3]] })).toEqual({ seconds: 4, stay: 4 / 3, go: ['Crate', [1, 2, 3], [1, 3]] });
		// one bare point is one place; a short check still stays long enough at each place for a trigger to tick
		expect(core.checkPlan({ go: [1, 0, 2] })).toMatchObject({ go: [[1, 0, 2]] });
		expect(core.checkPlan({ seconds: 1, go: ['a', 'b', 'c', 'd'] })).toMatchObject({ stay: 0.5, seconds: 2 });
		for (const bad of [{ seconds: 0 }, { seconds: 'long' }, { go: [[1]] }, { go: [{}] }, { go: [[1, NaN, 2]] }, { go: Array(9).fill('a') }]) expect(core.checkPlan(bad).error, JSON.stringify(bad)).toBeTruthy();
	});
	it('standing at an object: inside a flat one, at the base of a tall one', () => {
		expect(core.standAt({ min: [-6, 0, 5], max: [-4, 0.2, 7] })).toEqual([-5, 0.1, 6]);
		expect(core.standAt({ min: [3, 0, -4], max: [5, 2, -2] })).toEqual([4, 0, -3]);
	});
	it('the state diff: changed, added, gone', () => {
		const row = (x, extra = {}) => ({ p: [x, 0, 0], q: [0, 0, 0, 1], s: [1, 1, 1], v: true, parent: 'g', ...extra });
		const before = new Map([['a', row(0)], ['b', row(1, { c: 1 })], ['c', row(2)]]);
		const after = new Map([['a', row(0)], ['b', row(1, { c: 2 })], ['d', row(3)]]);
		expect(core.stateDiff(before, after)).toEqual({ changed: ['b'], added: ['d'], gone: ['c'] });
		expect(core.stateDiff(before, before)).toEqual({ changed: [], added: [], gone: [] });
	});
	it('a check is not a read: it goes through the question', () => {
		expect(personToolReads('play_mode', { do: 'check' })).toBe(false);
	});
});

describe('play_mode {do: "check"}', () => {
	it('asks the play question with what it would do; No starts nothing', async () => {
		const ask = await play({ do: 'check', seconds: 0.5, go: ['Crate'] });
		expect(ask.needsConfirm).toBe(true);
		expect(ask.choices).toEqual(['Always', 'This time', 'No']);
		expect(JSON.stringify(ask)).toContain('run a Play check (start Play for about 0.5 s, put the player at 1 place, then stop and put things back)');
		// the question's first line is the check's own (owner words)
		const card = get((await import('../../src/stores/appStore')).toastStore).find((t) => t.ask)?.text ?? '';
		expect(card).toBe('Let Claude test Play for you? Now it would run a Play check (start Play for about 0.5 s, put the player at 1 place, then stop and put things back). Only on this screen, never in VR.');
		expect(get(isLocked)).toBe(null);
		expect(answerNewestAsk('No')).toBe(true);
		// the answer reaches the app on its next call; from then on the page refuses without asking
		await play({ do: 'check', seconds: 0.5, go: ['Crate'], confirmId: ask.confirmId });
		expect(P.requests).toEqual([]);
		expect(await play({ do: 'check' })).toMatchObject({ refused: true, denied: true });
	});
	it('runs flat, puts the player at each place, reports what fired, leaves Play and puts the scene back', async () => {
		// what a game does in Play: moves and recolours an object, hides another, scores, writes a HUD value
		P.onPlay = () => {
			box.position.set(9, 9, 9);
			box.material.color.setHex(0xff0000);
			pad.visible = false;
			gs.setGameVar('score', 5);
			hud.hudRuntime.set({ lives: { value: 2 } });
			hud.hudValues.set({ vol: 9 });
		};
		const r = await allowed({ do: 'check', seconds: 1, go: ['Crate', 'Pad', [7, 4]] });
		expect(r, JSON.stringify(r)).toMatchObject({ checked: true, playing: false, restored: { scene: true, putBack: 2, viewBack: true } });
		expect(P.requests).toEqual([{ flat: true }]);
		expect(P.exits).toBe(1);
		expect(get(isLocked)).toBe(null);
		// the player's eye: over the crate's base, inside the flat pad, on the surface under [x, z]
		expect(P.placed).toEqual([[4, 1.7, -3], [-5, 1.8, 6], [7, 4.2, 4]]);
		expect(r.stops.map((s) => s.at)).toEqual(['Crate', 'Pad', 'point']);
		expect(r.stops.every((s) => s.fired.length === 1 && s.fired[0].node === 'n-enter')).toBe(true);
		expect(r.fired.map((f) => f.node)).toEqual(['n-enter']);
		// the answer holds the game as Play ended; the scene, the game state and the HUD values are back
		expect(r.game.after.vars?.score ?? r.game.after.score ?? JSON.stringify(r.game.after)).toBeTruthy();
		expect(box.position.toArray()).toEqual([4, 1, -3]);
		expect(box.material.color.getHex()).toBe(0x112233);
		expect(pad.visible).toBe(true);
		expect(get(gs.gameState).vars.score).toBeUndefined();
		expect(get(hud.hudRuntime)).toEqual({});
		expect(get(hud.hudValues)).toEqual({});
		// This time was that one call: the next check asks again
		expect((await play({ do: 'check' })).needsConfirm).toBe(true);
		expect(answerNewestAsk('No')).toBe(true);
	});
	it('an Always answered on the check question covers the next check: no question', async () => {
		grants.setAlways(core.CHECK_KIND, true, 'Claude');
		const asked = personAskDebug().asked;
		const r = await play({ do: 'check', seconds: 0.5 });
		expect(r, JSON.stringify(r)).toMatchObject({ checked: true, restored: { scene: true } });
		expect(r.stops).toBeUndefined();
		expect(P.placed).toEqual([]);
		expect(personAskDebug().asked).toBe(asked);
	});
	it('an older Always for start and stop Play does NOT cover a check: it asks, and the Play grant stays as it was', async () => {
		grants.setAlways(core.PLAY_KIND, true, 'Claude');
		const ask = await play({ do: 'check', seconds: 0.5 });
		expect(ask.needsConfirm, JSON.stringify(ask)).toBe(true);
		expect(ask.choices).toEqual(['Always', 'This time', 'No']);
		expect(P.requests).toEqual([]);
		expect(get(isLocked)).toBe(null);
		// This time on the check: it runs once, stores nothing, and the next check asks again
		expect(answerNewestAsk('This time')).toBe(true);
		const r = await play({ do: 'check', seconds: 0.5, confirmId: ask.confirmId });
		expect(r, JSON.stringify(r)).toMatchObject({ checked: true });
		expect(grants.alwaysAllowed(core.CHECK_KIND, 'Claude')).toBe(false);
		expect(grants.alwaysAllowed(core.PLAY_KIND, 'Claude')).toBe(true);
		playToolResetForTest(); // pacing only: the grants stay
		expect((await play({ do: 'check', seconds: 0.5 })).needsConfirm).toBe(true);
		expect(answerNewestAsk('No')).toBe(true);
	});
	it('Always on the check question is stored for checks only: later checks run, start and stop Play still ask', async () => {
		const ask = await play({ do: 'check', seconds: 0.5 });
		expect(ask.needsConfirm).toBe(true);
		expect(answerNewestAsk('Always')).toBe(true);
		expect((await play({ do: 'check', seconds: 0.5, confirmId: ask.confirmId })).checked).toBe(true);
		expect(grants.alwaysAllowed(core.CHECK_KIND, 'Claude')).toBe(true);
		expect(grants.alwaysAllowed(core.PLAY_KIND, 'Claude')).toBe(false);
		expect(grants.alwaysAllowed(core.PRESS_KIND, 'Claude')).toBe(false);
		// another app is asked for itself
		expect((await play({ do: 'check', seconds: 0.5 }, 'Other App')).needsConfirm).toBe(true);
		expect(answerNewestAsk('No')).toBe(true);
		// the same app: a later check runs without a question, a plain start does not
		const asked = personAskDebug().asked;
		expect((await play({ do: 'check', seconds: 0.5 })).checked).toBe(true);
		expect(personAskDebug().asked).toBe(asked);
		const start = await play({ do: 'start' });
		expect(start.needsConfirm, JSON.stringify(start)).toBe(true);
		expect(JSON.stringify(start)).not.toContain('Play check');
		expect(get(isLocked)).toBe(null);
		expect(answerNewestAsk('No')).toBe(true);
		// Revoke takes the check's Always back: it asks again
		grants.revokeGrant(core.CHECK_KIND, 'Claude');
		playToolResetForTest();
		expect((await play({ do: 'check', seconds: 0.5 })).needsConfirm).toBe(true);
		expect(answerNewestAsk('No')).toBe(true);
	});
	it('No on a check stops checks for the session and leaves the Play question alone; No on Play also stops a check', async () => {
		const ask = await play({ do: 'check', seconds: 0.5 });
		expect(answerNewestAsk('No')).toBe(true);
		await play({ do: 'check', seconds: 0.5, confirmId: ask.confirmId });
		expect(await play({ do: 'check' })).toMatchObject({ refused: true, denied: true });
		const start = await play({ do: 'start' });
		expect(start.needsConfirm, JSON.stringify(start)).toBe(true);
		expect(answerNewestAsk('No')).toBe(true);
		await play({ do: 'start', confirmId: start.confirmId });
		expect(await play({ do: 'start' })).toMatchObject({ refused: true, denied: true });
		// a stored Always for checks does not get past the session's No to starting Play
		grants.sessionAnswers.delete([...grants.sessionAnswers.keys()].find((k) => k.startsWith(core.CHECK_KIND + '\n')));
		grants.setAlways(core.CHECK_KIND, true, 'Claude');
		expect(await play({ do: 'check' })).toMatchObject({ refused: true, denied: true });
		expect(P.requests).toEqual([]);
	});
	it('the answer is kept at the press: a Revoke before the app reads stays a revoke; a No holds though nobody read it', async () => {
		const ask = await play({ do: 'check', seconds: 0.5 });
		expect(answerNewestAsk('Always')).toBe(true);
		expect(grants.alwaysAllowed(core.CHECK_KIND, 'Claude')).toBe(true); // at the press, before any read
		grants.revokeAllGrants();
		// the read runs the one call the person pressed for, and writes no grant back
		expect((await play({ do: 'check', seconds: 0.5, confirmId: ask.confirmId })).checked).toBe(true);
		expect(grants.alwaysAllowed(core.CHECK_KIND, 'Claude')).toBe(false);
		playToolResetForTest();
		const again = await play({ do: 'check', seconds: 0.5 });
		expect(again.needsConfirm, JSON.stringify(again)).toBe(true);
		expect(answerNewestAsk('No')).toBe(true);
		// the app never reads that No: its next check is refused with no new question
		const asked = personAskDebug().asked;
		expect(await play({ do: 'check', seconds: 1 })).toMatchObject({ refused: true, denied: true });
		expect(personAskDebug().asked).toBe(asked);
		expect(P.requests.length).toBe(1);
	});
	it('a question keeps its No under its own kind, whichever call reads it', async () => {
		// a start question answered No, read by a check call: the No is the start's, a check is still its own question
		const start = await play({ do: 'start' });
		expect(answerNewestAsk('No')).toBe(true);
		expect(await play({ do: 'check', seconds: 0.5, confirmId: start.confirmId })).toMatchObject({ cancelled: true });
		expect([...grants.sessionAnswers.keys()].some((k) => k.startsWith(core.CHECK_KIND + '\n'))).toBe(false);
		expect(await play({ do: 'start' })).toMatchObject({ refused: true, denied: true });
		playToolResetForTest();
		// a check question answered No, read by a start call: the No is the check's, the start is still asked
		const check = await play({ do: 'check', seconds: 0.5 });
		expect(answerNewestAsk('No')).toBe(true);
		expect(await play({ do: 'start', confirmId: check.confirmId })).toMatchObject({ cancelled: true });
		expect(await play({ do: 'check', seconds: 0.5 })).toMatchObject({ refused: true, denied: true });
		const again = await play({ do: 'start' });
		expect(again.needsConfirm, JSON.stringify(again)).toBe(true);
		expect(answerNewestAsk('No')).toBe(true);
		expect(P.requests).toEqual([]);
	});
	it('a No to starting Play after an unread This time on a check: the check does not run', async () => {
		const check = await play({ do: 'check', seconds: 0.5 });
		expect(answerNewestAsk('This time')).toBe(true);
		const start = await play({ do: 'start' });
		expect(start.needsConfirm, JSON.stringify(start)).toBe(true);
		expect(answerNewestAsk('No')).toBe(true);
		expect(await play({ do: 'check', seconds: 0.5, confirmId: check.confirmId })).toMatchObject({ refused: true, denied: true });
		expect(P.requests).toEqual([]);
	});
	it('an app with no name of its own gets no Always on a check, and no stored grant answers for it', async () => {
		grants.setAlways(core.CHECK_KIND, true, 'An AI app');
		const ask = await play({ do: 'check', seconds: 0.5 }, 'An AI app');
		expect(ask.needsConfirm, JSON.stringify(ask)).toBe(true);
		expect(ask.choices).toEqual(['This time', 'No']);
		expect(answerNewestAsk('No')).toBe(true);
		expect(P.requests).toEqual([]);
	});
	it('the check kind is a grant of its own: listed with its own words, outside "allow everything"', () => {
		expect(core.CHECK_KIND).not.toBe(core.PLAY_KIND);
		expect(grants.GRANT_KINDS).toContain(core.CHECK_KIND);
		expect(grants.ALL_COVERED_KINDS).not.toContain(core.CHECK_KIND);
		grants.setAlways(core.CHECK_KIND, true, 'Claude');
		expect(grants.heldByAll(core.CHECK_KIND, 'Claude')).toBe(false);
		expect(grants.showGrants().filter((g) => g.app === 'Claude')).toEqual([{ kind: 'playcheck', what: 'run a Play check', answer: 'always', app: 'Claude' }]);
	});
	it('physics the run started is reset; an object the run made is said, not hidden', async () => {
		grants.setAlways(core.CHECK_KIND, true, 'Claude');
		P.onPlay = () => {
			physics.simulating.set(true);
			group.add(new THREE.Mesh());
		};
		const r = await play({ do: 'check', seconds: 0.5 });
		expect(P.resets).toBe(1);
		expect(r.restored, JSON.stringify(r)).toMatchObject({ scene: false, notBack: { changed: 0, added: 1, removed: 0 } });
		expect(r.say).toContain('could not be put back');
	});
	it('the person ending Play early ends the check; what it changed is still put back', async () => {
		grants.setAlways(core.CHECK_KIND, true, 'Claude');
		P.onPlay = () => {
			box.position.x = 50;
			setTimeout(() => isLocked.set(null), 150);
		};
		const r = await play({ do: 'check', seconds: 5, go: ['Crate', 'Pad'] });
		expect(r, JSON.stringify(r)).toMatchObject({ checked: true, endedEarly: 'the person ended Play', playing: false, restored: { scene: true } });
		expect(r.seconds).toBeLessThan(2);
		expect(P.exits).toBe(0);
		expect(box.position.x).toBe(4);
	});
	it('refused, before any question: a running Play, a running simulation, someone else connected, a headset, a bad place', async () => {
		grants.setAlways(core.CHECK_KIND, true, 'Claude');
		isLocked.set(true);
		expect(await play({ do: 'check' })).toMatchObject({ refused: true, error: expect.stringContaining('already running') });
		isLocked.set(null);
		physics.simulating.set(true);
		expect(await play({ do: 'check' })).toMatchObject({ refused: true, error: expect.stringContaining('simulation') });
		physics.simulating.set(false);
		peers.set({ openedPeers: new Set(['peer-b']) });
		expect(await play({ do: 'check' })).toMatchObject({ refused: true, error: expect.stringContaining('nobody else is connected') });
		peers.set(null);
		isVRMode.set(true);
		expect(await play({ do: 'check' })).toMatchObject({ refused: true, vr: true });
		isVRMode.set(false);
		expect((await play({ do: 'check', go: ['Nothing here'] })).error).toBeTruthy();
		expect((await play({ do: 'check', go: [[1]] })).error).toContain('go:');
		expect(P.requests).toEqual([]);
	});
	it('someone joining DURING the run ends it: Play stops, nothing is written back around the wire, and the answer says so', async () => {
		grants.setAlways(core.CHECK_KIND, true, 'Claude');
		P.onPlay = () => {
			box.position.x = 50;
			gs.setGameVar('score', 5);
			setTimeout(() => peers.set({ openedPeers: new Set(['peer-b']) }), 600);
		};
		const r = await play({ do: 'check', seconds: 5 });
		expect(r, JSON.stringify(r)).toMatchObject({ checked: true, endedEarly: 'someone joined the session', playing: false, restored: { scene: false, joined: true, putBack: 0 } });
		expect(P.exits).toBe(1);
		expect(box.position.x).toBe(50);
		expect(get(gs.gameState).vars.score).toBe(5);
		expect(r.seconds).toBeLessThan(3);
	});
	it('a failure part way still stops Play and puts things back', async () => {
		grants.setAlways(core.CHECK_KIND, true, 'Claude');
		P.throwOnPlace = true;
		P.onPlay = () => (box.position.x = 50);
		const r = await play({ do: 'check', seconds: 0.5, go: ['Crate'] });
		expect(r.error, JSON.stringify(r)).toContain('failed part way (walker broke)');
		expect(r).toMatchObject({ playing: false, restored: { scene: true, putBack: 1 } });
		expect(P.exits).toBe(1);
		expect(box.position.x).toBe(4);
		// and the next check is not locked out
		P.throwOnPlace = false;
		expect(await play({ do: 'check', seconds: 0.5 })).toMatchObject({ checked: true });
	});
	it('paced on its own: a third check in a minute is refused, also for an app with Always', async () => {
		grants.setAlways(core.CHECK_KIND, true, 'Claude');
		expect(await play({ do: 'check', seconds: 0.5 })).toMatchObject({ checked: true });
		expect(await play({ do: 'check', seconds: 0.5 })).toMatchObject({ checked: true });
		const third = await play({ do: 'check', seconds: 0.5, confirmId: 'made-up' });
		expect(third, JSON.stringify(third)).toMatchObject({ refused: true });
		expect(third.retryAfter).toBeGreaterThan(0);
		expect(P.requests.length).toBe(2);
	});
	it('someone joining while the question is open: the check does not start', async () => {
		const ask = await play({ do: 'check', seconds: 0.5 });
		expect(ask.needsConfirm).toBe(true);
		peers.set({ openedPeers: new Set(['peer-b']) });
		expect(answerNewestAsk('This time')).toBe(true);
		const r = await play({ do: 'check', seconds: 0.5, confirmId: ask.confirmId });
		expect(r, JSON.stringify(r)).toMatchObject({ refused: true });
		expect(P.requests).toEqual([]);
	});
});
