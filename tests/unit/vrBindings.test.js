// 36-vr (plan 55) — the VR bindings map with no browser: defaults = the shipped controller map,
// conflicts (turn + teleport may share a stick, nothing else may share), swap, mirror, reset, the
// menu hand following vrMenuHand both ways, and a stored map surviving a "reload" (normalize).
import { describe, it, expect, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import { vrMenuHand } from '../../src/stores/sceneStore';
import {
	VR_ACTIONS,
	defaultBindings,
	normalizeBindings,
	bindingConflicts,
	followMenuHand,
	setBinding,
	CONTROLS_FOR,
	resetBindings,
	mirrorBindings,
	setLeftHanded,
	pointerHand,
	isLeftHanded,
	bindingOf,
	handOf,
	buttonIndexOf,
	actionPressed,
	stickOf,
	bindingLabel,
	vrBindings
} from '../../src/lib/vr/bindings.js';
import { noteTracked, resetMenuPlace, LONE_MS } from '../../src/lib/vr/menuPlaceCore.js';
import { vrOneHanded } from '../../src/lib/vr/prefs.js';

/** a fake input source @param {'left'|'right'} hand @param {number[]} down @param {number[]} [axes] */
const src = (hand, down = [], axes = [0, 0, 0, 0]) => ({
	handedness: hand,
	gamepad: { buttons: Array.from({ length: 7 }, (_, i) => ({ pressed: down.includes(i) })), axes }
});

beforeEach(() => {
	resetBindings();
	vrMenuHand.set('right');
});

describe('defaults are the shipped map', () => {
	it('menu B · mode Y · pause X · talk A · ping right stick · move left · turn + teleport right · drag-the-world right', () => {
		const d = defaultBindings();
		expect(d.menu).toEqual({ hand: 'right', control: 'secondary' });
		expect(d.mode).toEqual({ hand: 'left', control: 'secondary' });
		expect(d.pause).toEqual({ hand: 'left', control: 'primary' });
		expect(d.ptt).toEqual({ hand: 'right', control: 'primary' });
		expect(d.ping).toEqual({ hand: 'right', control: 'stickClick' });
		expect(d.move).toEqual({ hand: 'left', control: 'stick' });
		expect(d.turn).toEqual({ hand: 'right', control: 'stick' });
		expect(d.teleport).toEqual({ hand: 'right', control: 'stick' });
		expect(d.worldPan).toEqual({ hand: 'right', control: 'grip' });
		expect(bindingConflicts(d)).toEqual([]);
	});
	it('reads go through the map: B on the right is the menu, X on the left is the game menu', () => {
		expect(actionPressed('menu', src('right', [5]))).toBe(true);
		expect(actionPressed('menu', src('left', [5]))).toBe(false); // Y is the mode button, not the menu
		expect(actionPressed('mode', src('left', [5]))).toBe(true);
		expect(actionPressed('pause', src('left', [4]))).toBe(true);
		expect(actionPressed('ptt', src('right', [4]))).toBe(true);
		// a bare hand: its button 5 is a thumb swipe, not B or Y; its pinch is the trigger
		expect(actionPressed('select', { ...src('right', [0]), hand: {} })).toBe(true);
		expect(actionPressed('grab', { ...src('left', [1]), hand: {} })).toBe(true);
		expect(actionPressed('ping', { ...src('right', [3]), hand: {} })).toBe(false);
		expect(actionPressed('menu', { ...src('right', [5]), hand: {} })).toBe(false);
		expect(actionPressed('ptt', { ...src('right', [4]), hand: {} })).toBe(false);
		expect(buttonIndexOf('move')).toBe(-1);
		expect(bindingLabel('menu')).toBe('B (right)');
		const session = { inputSources: [src('left', [], [0, 0, 0.3, -0.9]), src('right', [], [0, 0, 0.8, 0.1])] };
		expect({ ...stickOf('move', session) }).toEqual({ x: 0.3, y: -0.9 });
		expect({ ...stickOf('turn', session) }).toEqual({ x: 0.8, y: 0.1 });
	});
});

describe('conflicts', () => {
	it('turn and teleport share a stick; move may not join them', () => {
		const m = defaultBindings();
		expect(bindingConflicts(m)).toEqual([]);
		m.move = { hand: 'right', control: 'stick' };
		expect(bindingConflicts(m).map((p) => p.join('+'))).toEqual(['move+turn', 'move+teleport']);
	});
	it('a conflicting set is REFUSED and nothing changes; swap moves the other action to the old place', () => {
		const before = get(vrBindings);
		const refused = setBinding('menu', { control: 'primary' }); // A — talk lives there
		expect(refused).toEqual({ ok: false, conflict: 'ptt' });
		expect(get(vrBindings)).toBe(before);
		const swapped = setBinding('menu', { control: 'primary' }, { swap: true });
		expect(swapped).toEqual({ ok: true, swapped: 'ptt' });
		expect(bindingOf('menu')).toEqual({ hand: 'right', control: 'primary' });
		expect(bindingOf('ptt')).toEqual({ hand: 'right', control: 'secondary' });
		expect(bindingConflicts(get(vrBindings))).toEqual([]);
	});
	it('a locked row cannot be rebound', () => {
		expect(setBinding('grab', { hand: 'left' }).ok).toBe(false);
		expect(bindingOf('grab').hand).toBe('both');
	});
});

describe('the plan-55 acceptance: move to the right hand, menu to A — everything follows', () => {
	it('move → right swaps the turn stick to the left; the frame reads follow', () => {
		// turn + teleport both live on the right stick: the swap has to carry BOTH across
		expect(setBinding('move', { hand: 'right' }).conflict).toBe('turn');
		expect(setBinding('move', { hand: 'right' }, { swap: true })).toEqual({ ok: true, swapped: 'turn,teleport' });
		expect(handOf('move')).toBe('right');
		expect(handOf('turn')).toBe('left');
		expect(handOf('teleport')).toBe('left');
		expect(bindingConflicts(get(vrBindings))).toEqual([]);
		const session = { inputSources: [src('left', [], [0, 0, 0.9, 0]), src('right', [], [0, 0, 0, -1])] };
		expect(stickOf('move', session).y).toBe(-1);
		expect(stickOf('turn', session).x).toBe(0.9);
		setBinding('menu', { control: 'primary' }, { swap: true });
		expect(actionPressed('menu', src('right', [4]))).toBe(true);
	});
	it('the map survives a reload (normalize of the stored JSON is the identity on a valid map)', () => {
		setBinding('move', { hand: 'right' }, { swap: true });
		const stored = JSON.parse(JSON.stringify(get(vrBindings)));
		expect(normalizeBindings(stored)).toEqual(get(vrBindings));
	});
	it('a corrupt or conflicting stored map falls back to the defaults', () => {
		expect(normalizeBindings('nonsense')).toEqual(defaultBindings());
		expect(normalizeBindings({ menu: { hand: 'left', control: 'secondary' } })).toEqual(defaultBindings()); // clashes with mode
		expect(normalizeBindings({ move: { hand: 'up', control: 'banana' } })).toEqual(defaultBindings());
	});
});

describe('the menu hand (vrMenuHand) and the menu binding are one fact', () => {
	it('moving the menu to the left puts Edit/Interact on the right B — the old rule', () => {
		vrMenuHand.set('left');
		expect(bindingOf('menu')).toEqual({ hand: 'left', control: 'secondary' });
		expect(bindingOf('mode')).toEqual({ hand: 'right', control: 'secondary' });
		expect(bindingConflicts(get(vrBindings))).toEqual([]);
	});
	it('rebinding the menu hand moves vrMenuHand', () => {
		setBinding('menu', { hand: 'left' }, { swap: true });
		expect(get(vrMenuHand)).toBe('left');
		expect(handOf('mode')).toBe('right');
	});
	it('followMenuHand is pure', () => {
		const d = defaultBindings();
		const n = followMenuHand(d, 'left');
		expect(d.menu.hand).toBe('right');
		expect(n.menu.hand).toBe('left');
	});
});

/** the controls each kind of action may take, read loosely: the rows below try every one @type {Record<string, any[]>} */
const ALL_CONTROLS = /** @type {any} */ (CONTROLS_FOR);

describe('left-handed + reset', () => {
	it('mirror flips every remappable hand, keeps the controls, and the toggle reads it', () => {
		expect(isLeftHanded()).toBe(false);
		mirrorBindings();
		expect(isLeftHanded()).toBe(true);
		expect(bindingOf('move')).toEqual({ hand: 'right', control: 'stick' });
		expect(bindingOf('menu')).toEqual({ hand: 'left', control: 'secondary' });
		expect(get(vrMenuHand)).toBe('left');
		expect(bindingOf('grab').hand).toBe('both');
		mirrorBindings();
		expect(get(vrBindings)).toEqual(defaultBindings());
	});
	it('the Left-handed switch reads on after it is switched on, also with the menu hand already moved', () => {
		vrMenuHand.set('left'); // the Menu hand row: the menu (and the mode button) change hands
		expect(bindingOf('menu').hand).toBe('left');
		setLeftHanded(true);
		expect(isLeftHanded()).toBe(true);
		expect(bindingOf('menu').hand).toBe('left');
		expect(bindingOf('move')).toEqual({ hand: 'right', control: 'stick' });
		setLeftHanded(true); // again: nothing flips back
		expect(isLeftHanded()).toBe(true);
		setLeftHanded(false);
		expect(get(vrBindings)).toEqual(defaultBindings());
		expect(get(vrMenuHand)).toBe('right');
	});
	it('every single move a person can make, then Left-handed on and off: no two actions on one button, the switch reads what was set, and the map survives a reload', () => {
		/** @type {{id: string, hand: 'left' | 'right', control: any}[]} */
		const moves = [];
		for (const a of VR_ACTIONS.filter((x) => x.kind !== 'locked'))
			for (const hand of /** @type {const} */ (['left', 'right']))
				for (const control of ALL_CONTROLS[a.kind]) moves.push({ id: a.id, hand, control });
		let made = 0;
		let kept = 0;
		for (const m of moves) {
			for (const on of [true, false]) {
				resetBindings();
				if (!setBinding(m.id, { hand: m.hand, control: m.control }, { swap: true }).ok) continue;
				made++;
				const mine = bindingOf(m.id).control;
				setLeftHanded(on);
				const where = `${m.id} to ${m.hand} ${m.control}, Left-handed ${on}`;
				expect(bindingConflicts(get(vrBindings)), where).toEqual([]);
				expect(isLeftHanded(), where).toBe(on);
				expect(normalizeBindings(JSON.parse(JSON.stringify(get(vrBindings)))), where).toEqual(get(vrBindings));
				setLeftHanded(on); // a second press of the same value changes nothing
				expect(isLeftHanded(), where).toBe(on);
				if (bindingOf(m.id).control === mine && mine !== VR_ACTIONS.find((x) => x.id === m.id)?.default.control) kept++;
			}
		}
		expect(made).toBeGreaterThan(20);
		expect(kept).toBeGreaterThan(0); // a moved button with no clash keeps its button
		resetBindings();
	});
	it('one moved button with no clash keeps its button, and the switch can be switched off again', () => {
		// find such a move by trying: which ones clash depends on the shipped map
		/** @type {{id: string, control: string} | null} */
		let found = null;
		for (const a of VR_ACTIONS.filter((x) => x.kind !== 'locked'))
			for (const control of ALL_CONTROLS[a.kind]) {
				if (found || control === a.default.control) continue;
				resetBindings();
				if (!setBinding(a.id, { control }, { swap: true }).ok) continue;
				const mine = bindingOf(a.id).control;
				setLeftHanded(true);
				if (bindingOf(a.id).control === mine && mine !== a.default.control) found = { id: a.id, control: mine };
			}
		if (!found) throw new Error('no move keeps its button');
		expect(isLeftHanded()).toBe(true); // the moved button does not make the switch read off
		setLeftHanded(false);
		expect(isLeftHanded()).toBe(false);
		expect(bindingOf(found.id).control).toBe(found.control);
		resetBindings();
	});
	it('the hand that is really alone points, also when One-handed names the other', () => {
		resetMenuPlace();
		vrOneHanded.set('right');
		expect(pointerHand()).toBe('right');
		noteTracked(1000, ['left']);
		noteTracked(1000 + LONE_MS, ['left']); // only the left one has been there for the wait
		expect(pointerHand()).toBe('left');
		noteTracked(2000 + LONE_MS, ['left', 'right']);
		expect(pointerHand()).toBe('right');
		vrOneHanded.set('off');
		resetMenuPlace();
	});
	it('One-handed naming the absent hand: the hand that is really alone is the one hand', () => {
		resetMenuPlace();
		vrOneHanded.set('right');
		expect(bindingOf('menu').hand).toBe('right');
		noteTracked(1000, ['left']);
		noteTracked(1000 + LONE_MS, ['left']);
		expect(bindingOf('menu')).toEqual({ hand: 'left', control: 'secondary' }); // the menu button is on the hand that is there
		expect(bindingOf('move').hand).toBe('left');
		noteTracked(2000 + LONE_MS, ['left', 'right']);
		expect(bindingOf('menu').hand).toBe('right'); // both back: as set
		vrOneHanded.set('off');
		resetMenuPlace();
	});
	it('reset restores every action', () => {
		setBinding('ping', { hand: 'left' });
		resetBindings();
		expect(get(vrBindings)).toEqual(defaultBindings());
		expect(VR_ACTIONS.length).toBeGreaterThanOrEqual(11);
	});
});
