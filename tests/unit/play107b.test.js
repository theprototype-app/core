// @ts-nocheck — scene fixtures built ad hoc (the checkJs rule for test fixtures)
// Roadmap 107b P1 (lane 107b-play) — Play and test input: play_mode {start, stop, status, here} and press_game {hud, value,
// click} in the person's own tab, behind their own first-use kinds `play` / `press` (never part of show's combined
// question, never covered by an older "Allow everything"), never VR / AR, refused in a headset and while the person
// types; the press does what the hand does (button pulse, toggle flip + pulse, slider clamp, dropdown text, tabs
// index) and reports the nodes that fired. Real hudDocs / showGrants / personAsk; Play and the flow runtime are stand-ins
// with the real seams' shape (requestPlay sets isLocked, fireHudButton stamps the trigger log).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

const P = vi.hoisted(() => ({ requests: [], here: [], exits: 0, fired: [], clicks: [] }));
vi.mock('../../src/lib/playMode', async () => {
	const { isLocked } = await import('../../src/stores/sceneStore');
	return {
		requestPlay: (opts = {}) => {
			P.requests.push(opts);
			isLocked.set(true);
		},
		exitPlay: () => {
			P.exits++;
			isLocked.set(null);
		}
	};
});
vi.mock('../../src/lib/playHere.js', async () => {
	const { writable } = await import('svelte/store');
	const { isLocked } = await import('../../src/stores/sceneStore');
	const playingHere = writable(false);
	return {
		playingHere,
		playHere: (opts = {}) => {
			P.here.push(opts);
			playingHere.set(true);
			isLocked.set(true);
			return true;
		},
		// play-start-choice: a per-run start (from: here | look) and the round's view
		playFrom: (from, opts = {}) => {
			P.here.push({ ...opts, from });
			P.lastFrom = from;
			playingHere.set(true);
			isLocked.set(true);
			return true;
		},
		editorStartApplies: () => true,
		hasStartPoint: () => true,
		playHereDebug: () => {
			let on = false;
			playingHere.subscribe((v) => (on = v))();
			return { round: on, last: on ? { from: P.lastFrom ?? 'here' } : null };
		}
	};
});
vi.mock('../../src/lib/flowRuntime', async () => {
	const { flowTriggers } = await import('../../src/stores/flowStore.js');
	const stamp = (id) => flowTriggers.update((all) => ({ ...all, [id]: { lastT: (all[id]?.lastT ?? 0) + 1, count: (all[id]?.count ?? 0) + 1 } }));
	return {
		fireHudButton: (id) => {
			P.fired.push(id);
			if (id === 'start') stamp('n-start');
			if (id === 'sound') stamp('n-sound');
			return id === 'start' || id === 'sound' ? 1 : 0;
		},
		fireObjectClick: (uuid) => {
			P.clicks.push(uuid);
			stamp('n-click');
			return 1;
		}
	};
});

// cameraPreview reaches the scene's object actions (a .svelte.js): the store is all the press reads
vi.mock('../../src/lib/cameraPreview', async () => ({ cameraPreview: (await import('svelte/store')).writable(null) }));

const { isLocked, objectsGroup, editorCam, isVRMode } = await import('../../src/stores/sceneStore');
const hud = await import('../../src/lib/hudDocs.js');
const core = await import('../../src/lib/ai/playToolCore.js');
const { runPersonTool, PERSON_AI_TOOLS } = await import('../../src/lib/ai/personTools.js');
const { personToolReads } = await import('../../src/lib/ai/personToolNames.js');
const { answerNewestAsk, personAskDebug } = await import('../../src/lib/ai/personAsk.js');
const grants = await import('../../src/lib/ai/showGrants.js');
const { playToolResetForTest, playToolDebug, combinedKinds } = await import('../../src/lib/ai/showTool.js');
const { safeStorage } = await import('../../src/lib/safeStorage');

const DOC = {
	screens: [
		{
			id: 'menu',
			name: 'Menu',
			elements: [
				{ id: 'start', kind: 'button', label: 'Start' },
				{ id: 'sound', kind: 'toggle', label: 'Sound', value: true },
				{ id: 'vol', kind: 'slider', label: 'Volume', min: 0, max: 10, step: 2, shared: true },
				{ id: 'diff', kind: 'dropdown', label: 'Difficulty', options: 'Easy, Hard' },
				{ id: 'tabs', kind: 'tabs', label: 'Tabs', options: 'One, Two, Three' },
				{ id: 'name', kind: 'textfield', label: 'Name' },
				{ id: 'off', kind: 'button', label: 'Locked', enabled: false },
				{ id: 'score', kind: 'text', text: 'Score' }
			]
		},
		{ id: 'other', name: 'Other', elements: [{ id: 'hidden-btn', kind: 'button', label: 'Elsewhere' }] }
	],
	active: 'menu'
};

const play = (args, by = 'Claude', owner) => runPersonTool('play_mode', args, { by, ...(owner ? { owner } : {}) });
const press = (args, by = 'Claude', owner) => runPersonTool('press_game', args, { by, ...(owner ? { owner } : {}) });
let group;
let cam;
beforeEach(() => {
	// no question of an earlier test stays open (a press is kept from the press, so close them before the reset)
	while (answerNewestAsk('No')) {}
	playToolResetForTest();
	grants.sessionAnswers.clear();
	grants.revokeAllGrants();
	safeStorage.removeItem('show:grants');
	isLocked.set(null);
	isVRMode.set(false);
	group = new THREE.Group();
	objectsGroup.set(group);
	cam = new THREE.PerspectiveCamera();
	cam.position.set(1, 2, 3);
	editorCam.set(cam);
	hud.hudDocs.set({});
	hud.setHudDocFor('scene', DOC, { silent: true });
	hud.hudValues.set({});
	P.requests = [];
	P.here = [];
	P.exits = 0;
	P.fired = [];
	P.clicks = [];
});

describe('the pure half', () => {
	it('a press of each kind does what the hand does', () => {
		const el = (id) => core.findElement({ scene: DOC }, id).el;
		expect(core.pressPlan(el('start'))).toEqual({ kind: 'button', pulse: true, words: 'pressed Start' });
		expect(core.pressPlan(el('start'), { value: 1 }).error).toMatch(/no value/);
		expect(core.pressPlan(el('sound'), { current: true })).toMatchObject({ write: { value: false }, pulse: true });
		expect(core.pressPlan(el('sound'), { value: true, current: true })).toMatchObject({ write: { value: true }, pulse: true });
		expect(core.pressPlan(el('sound'), { value: 'on' }).error).toMatch(/true or false/);
		expect(core.pressPlan(el('vol'), { value: 7 })).toMatchObject({ write: { value: 8 }, pulse: false });
		expect(core.pressPlan(el('vol'), { value: 99 }).write.value).toBe(10);
		expect(core.pressPlan(el('vol'), {}).error).toMatch(/number/);
		expect(core.pressPlan(el('diff'), { value: 'hard' }).write.value).toBe('Hard');
		expect(core.pressPlan(el('diff'), { value: 0 }).write.value).toBe('Easy');
		expect(core.pressPlan(el('diff'), { value: 'Medium' }).error).toMatch(/one of "Easy", "Hard"/);
		expect(core.pressPlan(el('tabs'), { value: 'Three' }).write.value).toBe(2);
		expect(core.pressPlan(el('name'), { value: 'x' }).error).toMatch(/text field/);
		expect(core.pressPlan(el('off')).error).toMatch(/disabled/);
		expect(core.pressPlan(el('score')).error).toMatch(/not a control/);
	});
	it('the call takes one press: hud or click', () => {
		expect(core.pressTarget({}).error).toMatch(/hud .* or click/);
		expect(core.pressTarget({ hud: 'a', click: 'b' }).error).toMatch(/not both/);
		expect(core.pressTarget({ click: 'b', value: 1 }).error).toMatch(/no value/);
		expect(core.pressTarget({ hud: ' a ', value: 2 })).toEqual({ hud: 'a', value: 2 });
		expect(core.playDo({})).toBe('status');
		expect(core.playDo({ do: 'jump' })).toBe(null);
	});
	it('the schemas are person tools; status only reads', () => {
		const names = PERSON_AI_TOOLS.map((t) => t.function.name);
		expect(names).toContain('play_mode');
		expect(names).toContain('press_game');
		expect(personToolReads('play_mode', {})).toBe(true);
		expect(personToolReads('play_mode', { do: 'start' })).toBe(false);
		expect(personToolReads('press_game', { hud: 'start' })).toBe(false);
	});
});

describe('the fired list: the same rows as inspect', () => {
	it('firedSince answers what runtimeCore.firedBetween answers', async () => {
		const { firedSince } = await import('../../src/lib/ai/playToolCore.js');
		const { firedBetween } = await import('../../src/lib/ai/runtimeCore.js');
		const nodes = new Map([
			['a', { id: 'a', type: 'hudbutton', data: { label: 'Start pressed' } }],
			['b', { id: 'b', type: 'counter', data: {} }],
			['c', { id: 'c', type: 'onclick', data: { label: 'onclick' }, __graph: 'obj-1' }]
		]);
		const before = { a: { lastT: 1, count: 1 }, b: { lastT: 5, count: 2 }, c: { lastT: 2, count: 0 } };
		const after = { a: { lastT: 9, count: 4 }, b: { lastT: 5, count: 2 }, c: { lastT: 7, count: 1 }, d: { lastT: 8 } };
		const nameOf = (/** @type {string} */ u) => (u === 'obj-1' ? 'Crate' : '');
		const mine = firedSince(before, after, (id) => nodes.get(id), nameOf);
		expect(mine).toEqual(firedBetween(before, after, (id) => nodes.get(id), nameOf));
		expect(mine.map((r) => r.node)).toEqual(['c', 'd', 'a']);
		expect(mine[2]).toEqual({ node: 'a', type: 'hudbutton', name: 'Start pressed', times: 3 });
		expect(mine[0].on).toBe('Crate');
	});
});

describe('play_mode: the person\'s own Play, its own question', () => {
	it('asks first (play kind), starts FLAT once allowed; This time is that one call, and the stop of its own Play', async () => {
		const ask = await play({ do: 'start' });
		expect(ask.needsConfirm).toBe(true);
		expect(ask.choices).toEqual(['Always', 'This time', 'No']);
		expect(get(isLocked)).toBe(null);
		expect(answerNewestAsk('This time')).toBe(true);
		const r = await play({ do: 'start', confirmId: ask.confirmId });
		expect(r).toMatchObject({ playing: true, changed: true, here: false });
		expect(P.requests).toEqual([{ flat: true }]);
		// nothing is held for the session: no row in the Privacy list
		expect(grants.showGrants()).toEqual([]);
		const st = await play({ do: 'status' });
		expect(st).toMatchObject({ playing: true, startedBy: 'Claude' });
		// another app may not stop it without its own question
		const asked = personAskDebug().asked;
		const foreign = await play({ do: 'stop' }, 'ChatGPT');
		expect(foreign.needsConfirm, JSON.stringify(foreign)).toBe(true);
		expect(P.exits).toBe(0);
		expect(answerNewestAsk('No')).toBe(true);
		// the app that started it ends it with no second question
		const stop = await play({ do: 'stop' });
		expect(stop).toMatchObject({ playing: false, changed: true, viewBack: true });
		expect(P.exits).toBe(1);
		expect(personAskDebug().asked).toBe(asked + 1);
		// a Play the person starts by hand afterwards is theirs: the app's stop is asked
		isLocked.set(true);
		const theirs = await play({ do: 'stop' });
		expect(theirs.needsConfirm, JSON.stringify(theirs)).toBe(true);
		expect(P.exits).toBe(1);
		expect(answerNewestAsk('No')).toBe(true);
		isLocked.set(null);
		// that No is kept from the press: its next start is refused with no new question
		const asks = personAskDebug().asked;
		const next = await play({ do: 'start' });
		expect(next, JSON.stringify(next)).toMatchObject({ refused: true, denied: true });
		expect(personAskDebug().asked).toBe(asks);
		expect(P.requests.length).toBe(1);
	});
	it('Play here is flat too; Stop puts the editor view back where it was', async () => {
		grants.setAlways('play', true, 'Claude');
		const r = await play({ do: 'start', here: true });
		expect(r).toMatchObject({ playing: true, here: true });
		expect(P.here).toEqual([{ flat: true }]);
		cam.position.set(9, 9, 9); // something moved the editor camera while playing
		const stop = await play({ do: 'stop' });
		expect(stop.viewBack).toBe(true);
		expect(cam.position.toArray()).toEqual([1, 2, 3]);
	});
	it('play-start-choice: from is a per-run start (FREE): look starts there, flat, and nothing else is written', async () => {
		grants.setAlways('play', true, 'Claude');
		const r = await play({ do: 'start', from: 'look' });
		expect(r).toMatchObject({ playing: true, here: true, from: 'look' });
		expect(P.here).toEqual([{ flat: true, from: 'look' }]);
		await play({ do: 'stop' });
		const bad = await play({ do: 'start', from: 'roof' });
		expect(String(bad.error)).toMatch(/from: "start", "here" or "look"/);
	});
	it('107b-int-2 (Q7 ruling): a Play the person started by hand says startedBy person, and the play grant may stop it', async () => {
		grants.setAlways('play', true, 'Claude');
		isLocked.set(true); // the person pressed Play themselves
		const st = await play({ do: 'status' });
		expect(st).toMatchObject({ playing: true, startedBy: 'person' });
		expect(st.note).toMatch(/only when they ask/);
		const stop = await play({ do: 'stop' });
		expect(stop).toMatchObject({ playing: false, changed: true, startedBy: 'person' });
		expect(stop.viewBack).toBeUndefined();
		// and what_can_you_do's detail (the tool's full description) says to stop such a Play only when asked
		const { PERSON_AI_TOOLS } = await import('../../src/lib/ai/personTools.js');
		const desc = PERSON_AI_TOOLS.find((t) => t.function.name === 'play_mode')?.function.description ?? '';
		expect(desc).toMatch(/started themselves \(status startedBy: 'person'\) is stopped only when they ask/);
	});
	it('No refuses for the rest of the page; a headset refuses before asking', async () => {
		const ask = await play({ do: 'start' });
		answerNewestAsk('No');
		expect((await play({ do: 'start', confirmId: ask.confirmId })).cancelled).toBe(true);
		const again = await play({ do: 'start' });
		expect(again).toMatchObject({ refused: true, denied: true });
		grants.sessionAnswers.clear();
		isVRMode.set(true);
		const asked = personAskDebug().asked;
		const vr = await play({ do: 'start' });
		expect(vr).toMatchObject({ refused: true, vr: true });
		expect(personAskDebug().asked).toBe(asked);
		expect(P.requests).toEqual([]);
	});
	it('an app the Worker cannot name gets no Always; another app is asked for itself', async () => {
		const anon = await play({ do: 'start' }, 'An AI app');
		expect(anon.choices).toEqual(['This time', 'No']);
		grants.setAlways('play', true, 'Claude');
		const gpt = await play({ do: 'start' }, 'ChatGPT');
		expect(gpt.needsConfirm).toBe(true);
	});
	it('show\'s combined question never names play or press, and an older "Allow everything" does not cover them', async () => {
		expect(combinedKinds('panel', 'Claude')).toEqual(['panel', 'camera', 'code']);
		// the bytes 1.87.0 writes after "Allow everything" + Always on the Undo question
		safeStorage.setItem('show:grants', '{"Claude":["panel","camera","code","undo"]}');
		expect(grants.alwaysAllowed('play', 'Claude')).toBe(false);
		const ask = await play({ do: 'start' });
		expect(ask.needsConfirm).toBe(true);
		answerNewestAsk('Always');
		await play({ do: 'start', confirmId: ask.confirmId });
		expect(JSON.parse(safeStorage.getItem('show:grants'))).toEqual({ Claude: ['panel', 'camera', 'code', 'undo', 'play'] });
		// asked once; Revoke asks again
		await play({ do: 'stop' });
		expect((await play({ do: 'start' })).needsConfirm).toBeUndefined();
		await play({ do: 'stop' });
		grants.revokeGrant('play', 'Claude');
		expect((await play({ do: 'start' })).needsConfirm).toBe(true);
	});
	it('a no-op says so and asks nothing', async () => {
		const open = personAskDebug().asked;
		expect(await play({ do: 'stop' })).toMatchObject({ playing: false, changed: false });
		isLocked.set(true);
		expect(await play({ do: 'start' })).toMatchObject({ playing: true, changed: false });
		expect(personAskDebug().asked).toBe(open);
	});
});

describe('press_game: as a player, in Play, its own question', () => {
	beforeEach(() => {
		grants.setAlways('press', true, 'Claude');
	});
	it('refused outside Play (the HUD is inert in the editor), with the next call named', async () => {
		const r = await press({ hud: 'start' });
		expect(r).toMatchObject({ refused: true, notPlaying: true });
		expect(r.error).toMatch(/play \{action: "play", do: "start"\}/);
		expect(P.fired).toEqual([]);
	});
	it('a button press pulses and lists the nodes that fired', async () => {
		isLocked.set(true);
		const r = await press({ hud: 'start' });
		expect(r.did).toMatchObject({ element: 'start', kind: 'button', reached: 1 });
		expect(r.fired.map((f) => f.node)).toEqual(['n-start']);
		expect(P.fired).toEqual(['start']);
		expect(r.say).toMatch(/Pressed Start as a player; 1 node/);
	});
	it('a toggle flips then pulses; a slider sets a shared value; dropdown text, tabs index', async () => {
		isLocked.set(true);
		const t = await press({ hud: 'sound' });
		expect(t.did).toMatchObject({ value: false, reached: 1 });
		expect(get(hud.hudValues).sound).toBe(false);
		const s = await press({ hud: 'vol', value: 7 });
		expect(s.did).toMatchObject({ value: 8, shared: true });
		expect(s.did.reached).toBeUndefined();
		expect(get(hud.hudValues).vol).toBe(8);
		await press({ hud: 'diff', value: 1 });
		expect(get(hud.hudValues).diff).toBe('Hard');
		await press({ hud: 'tabs', value: 'Two' });
		expect(get(hud.hudValues).tabs).toBe(1);
		expect(P.fired).toEqual(['sound']);
	});
	it('only what the player sees: another screen, a hidden element, a text field, a disabled button', async () => {
		isLocked.set(true);
		expect(await press({ hud: 'hidden-btn' })).toMatchObject({ refused: true, notShown: true });
		hud.hudRuntime.set({ start: { hidden: true } });
		expect(await press({ hud: 'start' })).toMatchObject({ refused: true, notShown: true });
		hud.hudRuntime.set({});
		expect((await press({ hud: 'name', value: 'x' })).error).toMatch(/text field/);
		expect((await press({ hud: 'off' })).error).toMatch(/disabled/);
		expect((await press({ hud: 'nope' })).error).toMatch(/no HUD element "nope"/);
		expect(P.fired).toEqual([]);
	});
	it('click an object by uuid or exact name', async () => {
		isLocked.set(true);
		const box = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
		box.name = 'Gem';
		group.add(box);
		const r = await press({ click: 'Gem' });
		expect(r.did).toMatchObject({ object: 'Gem', uuid: box.uuid, reached: 1 });
		expect(r.fired.map((f) => f.node)).toEqual(['n-click']);
		expect(P.clicks).toEqual([box.uuid]);
	});
	it('the press kind is asked on its own (a play grant does not cover it), and runs on Allow', async () => {
		grants.revokeAllGrants();
		grants.setAlways('play', true, 'Claude');
		isLocked.set(true);
		const presses = playToolDebug().presses;
		const ask = await press({ hud: 'start' });
		expect(ask.needsConfirm).toBe(true);
		expect(ask.summary).toBe('pressed Start');
		expect(P.fired).toEqual([]);
		answerNewestAsk('This time');
		const r = await press({ hud: 'start', confirmId: ask.confirmId });
		expect(r.fired.length).toBe(1);
		expect(grants.showGrants().map((g) => g.kind).sort()).toEqual(['play']);
		expect(playToolDebug().presses).toBe(presses + 1);
		// This time was that one press: the next one asks again and fires nothing
		const fired = P.fired.length;
		const next = await press({ hud: 'start' });
		expect(next.needsConfirm, JSON.stringify(next)).toBe(true);
		expect(P.fired.length).toBe(fired);
		expect(answerNewestAsk('No')).toBe(true);
	});
});

// Follow-up to the 114 review: an app with no name of its own shows the same name as every other such app, so its page
// answers (This time / No) are per connection, as show's are. A named app stays one app on every connection.
describe('857 follow-up: Play and game presses, an app with no name of its own', () => {
	const A = 'connector:g_a';
	const B = 'connector:g_b';
	const ANON = 'An AI app';
	it('play_mode: This time is one connection\'s one call (and the stop of its own Play), never another connection\'s', async () => {
		const q = await play({ do: 'start' }, ANON, A);
		expect(q.needsConfirm, JSON.stringify(q)).toBe(true);
		expect(answerNewestAsk('This time')).toBe(true);
		await play({ do: 'start', confirmId: q.confirmId, wait: 1 }, ANON, A);
		expect(P.requests.length).toBe(1);
		isLocked.set(true);
		// another connection under the same shown name may not stop it unasked
		const asked = personAskDebug().asked;
		const foreign = await play({ do: 'stop' }, ANON, B);
		expect(foreign.needsConfirm, JSON.stringify(foreign)).toBe(true);
		expect(answerNewestAsk('No')).toBe(true);
		// the connection that started it stops it without a question
		await play({ do: 'stop' }, ANON, A);
		expect(personAskDebug().asked).toBe(asked + 1);
		isLocked.set(null);
		// its next start is asked again
		const next = await play({ do: 'start' }, ANON, A);
		expect(next.needsConfirm, JSON.stringify(next)).toBe(true);
		expect(P.requests.length).toBe(1);
		expect(answerNewestAsk('No')).toBe(true);
		// the other connection's own No (to the stop, never read) holds for it; a third one is asked for itself
		expect(await play({ do: 'start' }, ANON, B)).toMatchObject({ refused: true, denied: true });
		const other = await play({ do: 'start' }, ANON, 'connector:g_c');
		expect(other.needsConfirm, JSON.stringify(other)).toBe(true);
		expect(P.requests.length).toBe(1);
	});
	it('play_mode: a No to one connection is not a No to the other', async () => {
		const q = await play({ do: 'start' }, ANON, A);
		expect(answerNewestAsk('No')).toBe(true);
		expect((await play({ do: 'start', confirmId: q.confirmId }, ANON, A)).cancelled).toBe(true);
		expect(await play({ do: 'start' }, ANON, A)).toMatchObject({ refused: true, denied: true });
		const other = await play({ do: 'start' }, ANON, B);
		expect(other.denied).toBeUndefined();
		expect(other.needsConfirm, JSON.stringify(other)).toBe(true);
	});
	it('press_game: This time and No are per connection too', async () => {
		isLocked.set(true);
		const q = await press({ hud: 'start' }, ANON, A);
		expect(q.needsConfirm, JSON.stringify(q)).toBe(true);
		expect(q.choices).toEqual(['This time', 'No']);
		expect(answerNewestAsk('This time')).toBe(true);
		await press({ hud: 'start', confirmId: q.confirmId, wait: 1 }, ANON, A);
		const fired = P.fired.length;
		expect(fired).toBeGreaterThan(0);
		const other = await press({ hud: 'start' }, ANON, B);
		expect(other.needsConfirm, JSON.stringify(other)).toBe(true);
		expect(P.fired.length).toBe(fired);
		expect(answerNewestAsk('No')).toBe(true);
		expect((await press({ hud: 'start', confirmId: other.confirmId }, ANON, B)).cancelled).toBe(true);
		expect(await press({ hud: 'start' }, ANON, B)).toMatchObject({ refused: true, denied: true });
		// the first connection's This time was one call: not refused, asked again
		const again = await press({ hud: 'start' }, ANON, A);
		expect(again.denied).toBeUndefined();
		expect(again.needsConfirm).toBe(true);
		expect(P.fired.length).toBe(fired);
		expect(answerNewestAsk('No')).toBe(true);
	});
	it('a named app is one app on every connection', async () => {
		const q = await play({ do: 'start' }, 'ChatGPT', A);
		expect(answerNewestAsk('No')).toBe(true);
		await play({ do: 'start', confirmId: q.confirmId }, 'ChatGPT', A);
		expect(await play({ do: 'start' }, 'ChatGPT', B)).toMatchObject({ refused: true, denied: true });
	});
});

// Answers are saved when the person presses, not when the app reads them: an Always is in Settings > Privacy from the
// press (so a Revoke after it is the last word), and a No holds whether or not the app ever reads it.
describe('consent answers are saved when the person presses', () => {
	it('play_mode: Always is stored at the press, before the app reads the answer', async () => {
		const ask = await play({ do: 'start' });
		expect(answerNewestAsk('Always')).toBe(true);
		expect(grants.showGrants().map((g) => g.app + ':' + g.kind)).toEqual(['Claude:play']);
		expect(P.requests).toEqual([]);
		const r = await play({ do: 'start', confirmId: ask.confirmId });
		expect(r).toMatchObject({ playing: true, changed: true, answer: 'Always' });
		expect(P.requests.length).toBe(1);
		// reading the same answer again runs nothing more
		isLocked.set(null);
		expect(await play({ do: 'start', confirmId: ask.confirmId })).toMatchObject({ alreadyApplied: true });
		expect(P.requests.length).toBe(1);
	});
	it('play_mode: a Revoke after an Always stays a revoke: the late read runs that one call and writes no grant back', async () => {
		const ask = await play({ do: 'start' });
		expect(answerNewestAsk('Always')).toBe(true);
		grants.revokeAllGrants();
		const r = await play({ do: 'start', confirmId: ask.confirmId });
		expect(r, JSON.stringify(r)).toMatchObject({ playing: true, changed: true });
		expect(P.requests.length).toBe(1);
		expect(grants.showGrants()).toEqual([]);
		expect(grants.alwaysAllowed('play', 'Claude')).toBe(false);
		// the same answer does not run twice, and the next call is asked again
		isLocked.set(null);
		playToolResetForTest();
		expect(await play({ do: 'start', confirmId: ask.confirmId })).toMatchObject({ alreadyApplied: true });
		const again = await play({ do: 'start' });
		expect(again.needsConfirm, JSON.stringify(again)).toBe(true);
		expect(P.requests.length).toBe(1);
	});
	it('play_mode: a No the app never reads is kept; the reader of that question still gets its answer', async () => {
		const ask = await play({ do: 'start' });
		expect(answerNewestAsk('No')).toBe(true);
		const asked = personAskDebug().asked;
		expect(await play({ do: 'start' })).toMatchObject({ refused: true, denied: true });
		expect(await play({ do: 'start', here: true })).toMatchObject({ refused: true, denied: true });
		expect(personAskDebug().asked).toBe(asked);
		expect(await play({ do: 'start', confirmId: ask.confirmId })).toMatchObject({ cancelled: true, answer: 'No' });
		expect(P.requests).toEqual([]);
		// another app keeps its own question
		expect((await play({ do: 'start' }, 'ChatGPT')).needsConfirm).toBe(true);
	});
	it('play_mode: a No after an unread This time: the older answer starts nothing', async () => {
		const first = await play({ do: 'start' });
		expect(answerNewestAsk('This time')).toBe(true);
		const second = await play({ do: 'start', here: true });
		expect(second.needsConfirm, JSON.stringify(second)).toBe(true);
		expect(answerNewestAsk('No')).toBe(true);
		const r = await play({ do: 'start', confirmId: first.confirmId });
		expect(r, JSON.stringify(r)).toMatchObject({ refused: true, denied: true });
		expect(P.requests).toEqual([]);
		expect(P.here).toEqual([]);
	});
	it('play_mode: an app that started Play and then got a No does not stop it by itself', async () => {
		const first = await play({ do: 'start' });
		answerNewestAsk('This time');
		const second = await play({ do: 'start', here: true });
		expect(second.needsConfirm, JSON.stringify(second)).toBe(true);
		await play({ do: 'start', confirmId: first.confirmId });
		expect(get(isLocked)).toBe(true);
		answerNewestAsk('No');
		expect(await play({ do: 'stop' })).toMatchObject({ refused: true, denied: true });
		// nor with the id of a question it already used, or one it made up
		await play({ do: 'stop', confirmId: first.confirmId });
		expect(await play({ do: 'stop', confirmId: 'p-made-up' })).toMatchObject({ refused: true, denied: true });
		expect(P.exits).toBe(0);
		expect(get(isLocked)).toBe(true);
	});
	it('press_game: Always at the press, a Revoke after it stays a revoke, an unread No is kept', async () => {
		isLocked.set(true);
		const ask = await press({ hud: 'start' });
		expect(answerNewestAsk('Always')).toBe(true);
		expect(grants.showGrants().map((g) => g.app + ':' + g.kind)).toEqual(['Claude:press']);
		grants.revokeAllGrants();
		// the late read is that one press; no grant is written back
		const r = await press({ hud: 'start', confirmId: ask.confirmId });
		expect(r.fired.length, JSON.stringify(r)).toBe(1);
		expect(grants.showGrants()).toEqual([]);
		const fired = P.fired.length;
		const again = await press({ hud: 'start' });
		expect(again.needsConfirm, JSON.stringify(again)).toBe(true);
		expect(answerNewestAsk('No')).toBe(true);
		const asked = personAskDebug().asked;
		expect(await press({ hud: 'sound' })).toMatchObject({ refused: true, denied: true });
		expect(personAskDebug().asked).toBe(asked);
		expect(await press({ hud: 'start', confirmId: again.confirmId })).toMatchObject({ cancelled: true });
		expect(P.fired.length).toBe(fired);
		// a No to presses is not a No to Play
		isLocked.set(null);
		expect((await play({ do: 'start' })).needsConfirm).toBe(true);
	});
	it('an app with no name: an unread No is that connection\'s only', async () => {
		const A = 'connector:g_a';
		const B = 'connector:g_b';
		await play({ do: 'start' }, 'An AI app', A);
		expect(answerNewestAsk('No')).toBe(true);
		expect(await play({ do: 'start' }, 'An AI app', A)).toMatchObject({ refused: true, denied: true });
		expect((await play({ do: 'start' }, 'An AI app', B)).needsConfirm).toBe(true);
	});
	it('a single Revoke after an Always is not written back either', async () => {
		const ask = await play({ do: 'start' });
		expect(answerNewestAsk('Always')).toBe(true);
		grants.revokeGrant('play', 'Claude');
		await play({ do: 'start', confirmId: ask.confirmId });
		expect(grants.alwaysAllowed('play', 'Claude')).toBe(false);
		expect(grants.showGrants()).toEqual([]);
	});
	it('a question is read only by its own tool and its own connection', async () => {
		const A = 'connector:g_a';
		const B = 'connector:g_b';
		const ask = await play({ do: 'start' }, 'ChatGPT', A);
		expect(answerNewestAsk('This time')).toBe(true);
		// another connection, and the other tool, get no answer from it and start nothing
		expect((await play({ do: 'start', confirmId: ask.confirmId }, 'ChatGPT', B)).error).toMatch(/no question/);
		isLocked.set(true);
		expect((await press({ hud: 'start', confirmId: ask.confirmId }, 'ChatGPT', A)).error).toMatch(/no question/);
		isLocked.set(null);
		expect(P.requests).toEqual([]);
		expect(P.fired).toEqual([]);
		// nor past a No: the other connection's read of that id stays refused, and the asker's own older answer runs nothing
		const q = await play({ do: 'start', here: true }, 'ChatGPT', A);
		expect(q.needsConfirm, JSON.stringify(q)).toBe(true);
		expect(answerNewestAsk('No')).toBe(true);
		expect((await play({ do: 'start', confirmId: ask.confirmId }, 'ChatGPT', B)).error).toMatch(/no question/);
		expect(await play({ do: 'start', confirmId: ask.confirmId }, 'ChatGPT', A)).toMatchObject({ refused: true, denied: true });
		expect(P.requests).toEqual([]);
		expect(P.here).toEqual([]);
	});
	it('pacing: only the read of a real question steps past it, never a made-up confirmId', async () => {
		grants.setAlways('play', true, 'Claude');
		grants.setAlways('press', true, 'Claude');
		let n = 0;
		for (; n < 200; n++) {
			const r = await play({ do: get(isLocked) === true ? 'stop' : 'start' });
			if (r.retryAfter) break;
		}
		expect(n).toBeLessThan(200);
		const before = P.requests.length + P.exits;
		const made = await play({ do: get(isLocked) === true ? 'stop' : 'start', confirmId: 'p-made-up' });
		expect(made, JSON.stringify(made)).toMatchObject({ refused: true });
		expect(P.requests.length + P.exits).toBe(before);
		isLocked.set(true);
		for (n = 0; n < 500; n++) if ((await press({ hud: 'start' })).retryAfter) break;
		expect(n).toBeLessThan(500);
		const fired = P.fired.length;
		expect(await press({ hud: 'start', confirmId: 'p-made-up' })).toMatchObject({ refused: true });
		expect(P.fired.length).toBe(fired);
	}, 60000);
});
