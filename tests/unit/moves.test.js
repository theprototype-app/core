// 206 A1: the Animations window's list: which figure takes which movement, how they are grouped and found.
import { describe, it, expect } from 'vitest';
import { figureKind, moveKind, fitOf, searchMoves, groupMoves, moveLabel, listMoves, madeByUse, MADE_MOVES } from '../../src/lib/tpanim/movesCore.js';
import { CREATURE_BONES } from '../../src/lib/tpanim/creatureFit.js';
import { nextPicture } from '../../src/lib/tpanim/movePreview.js';
import { layoutOf, picksOf, DEFAULT_LAYOUT } from '../../src/components/characters/animationsLayout.js';

/** @type {any} */
const people = { uuid: 'p', name: 'Ann', kind: 'people', nodes: ['Hips', 'Head'] };
/** @type {any} */
const wolf = { uuid: 'w', name: 'Wolf', kind: 'four-legs', nodes: ['Root', 'Hips', 'FToeL'] };
/** @type {any} */
const crate = { uuid: 'c', name: 'Crane', kind: 'other', nodes: ['Arm', 'Hook'], why: '' };

describe('figureKind', () => {
	it('reads people, four legs and the rest off the skeleton', () => {
		expect(figureKind({ humanoid: true, bones: ['Hips'] })).toBe('people');
		expect(figureKind({ humanoid: false, bones: [...CREATURE_BONES] })).toBe('four-legs');
		expect(figureKind({ humanoid: false, bones: CREATURE_BONES.slice(1) })).toBe('other');
	});
	it('four legs win over a loose humanoid guess', () => {
		expect(figureKind({ humanoid: true, bones: [...CREATURE_BONES] })).toBe('four-legs');
	});
});

describe('moveKind and moveLabel', () => {
	it('sorts names by what they do', () => {
		expect(moveKind('Walk_Loop')).toBe('move');
		expect(moveKind('trot')).toBe('move');
		expect(moveKind('Gallop')).toBe('move');
		expect(moveKind('Sit')).toBe('rest');
		expect(moveKind('Idle_Loop')).toBe('rest');
		expect(moveKind('Sword_Attack')).toBe('fight');
		expect(moveKind('Dance_Loop')).toBe('act');
	});
	it('does not find a word inside another word', () => {
		expect(moveKind('Crunch')).toBe('act');
		expect(moveKind('Grunt')).toBe('act');
		expect(moveKind('Situp')).toBe('act');
	});
	it('makes a file name readable', () => {
		expect(moveLabel('Jog_Fwd_Loop')).toBe('Jog forward');
		expect(moveLabel('Roll_RM')).toBe('Roll and travel');
		expect(moveLabel('Walking_A')).toBe('Walking A');
		expect(moveLabel('idle')).toBe('Idle');
		expect(moveLabel('Loop')).toBe('Loop');
	});
});

describe('fitOf', () => {
	it('a human clip fits people only, and says so in plain words', () => {
		expect(fitOf({ humanoid: true, nodes: ['Hips'] }, people)).toEqual({ fits: true });
		const no = fitOf({ humanoid: true, nodes: ['Hips'] }, wolf);
		expect(no.fits).toBe(false);
		expect(no.why).toBe('It is made for people. Wolf has another skeleton.');
	});
	it('another clip fits when most of its moving bones are in the figure', () => {
		expect(fitOf({ humanoid: false, nodes: ['Root', 'Hips', 'FToeL'] }, wolf).fits).toBe(true);
		expect(fitOf({ humanoid: false, nodes: ['Arm'] }, crate).fits).toBe(true);
		// one shared name out of three is a folded figure, not a fit
		expect(fitOf({ humanoid: false, nodes: ['Hips', 'Wing', 'Beak'] }, wolf).fits).toBe(false);
		expect(fitOf({ humanoid: false, nodes: [] }, wolf).fits).toBe(false);
	});
});

const sources = {
	own: ['Walk'],
	files: [{ hash: 'h1', name: 'Wave.tpanim' }],
	motion: [{ name: 'Walk_Loop' }, { name: 'Sword_Attack' }],
	avatars: ['Walking_A'],
	others: [{ uuid: 'q', name: 'Bob', clips: ['Dance'] }, { uuid: 'p', name: 'Ann', clips: ['Walk'] }]
};

describe('listMoves', () => {
	it('gives people the human sources, never the figure itself as a source', () => {
		const rows = listMoves(people, sources);
		expect(rows.map((r) => r.from)).toEqual(['own', 'motion', 'motion', 'avatars', 'other', 'file']);
		expect(rows.some((r) => 'uuid' in (r.src ?? {}) && r.src.uuid === 'p')).toBe(false);
	});
	it('gives four legs the made movements and no human ones', () => {
		const rows = listMoves(wolf, { ...sources, own: [] });
		expect(rows.map((r) => r.from)).toEqual([...MADE_MOVES.map(() => 'made'), 'file']);
		// said as the animal does it: the clip called Run is a trot, Sprint a gallop
		expect(rows.slice(1, 4).map((r) => r.label)).toEqual(['Walk', 'Trot', 'Gallop']);
	});
	it('does not offer to make a movement the figure already has', () => {
		expect(listMoves(wolf, { ...sources, own: ['Walk'] }).map((r) => r.id)).not.toContain('made:Walk');
		expect(listMoves(wolf, { ...sources, own: ['Walk'] }).map((r) => r.id)).toContain('made:Run');
	});
	it('gives every row its own id', () => {
		const ids = listMoves(people, sources).map((r) => r.id);
		expect(new Set(ids).size).toBe(ids.length);
	});
});

describe('search and groups', () => {
	const rows = listMoves(people, sources);
	it('finds every word, in any order, in the name, the kind or the source', () => {
		expect(searchMoves(rows, 'attack sword').map((r) => r.label)).toEqual(['Sword attack']);
		expect(searchMoves(rows, 'bob').map((r) => r.label)).toEqual(['Dance']);
		expect(searchMoves(rows, '  ')).toHaveLength(rows.length);
		expect(searchMoves(rows, 'zebra')).toEqual([]);
	});
	it('groups by kind or by source, without empty groups', () => {
		const byKind = groupMoves(rows, 'kind');
		expect(byKind.map((g) => g.id)).toEqual(['move', 'act', 'fight']);
		expect(byKind.reduce((n, g) => n + g.rows.length, 0)).toBe(rows.length);
		expect(groupMoves(rows, 'source')[0].id).toBe('own');
	});
});

describe('the layout file', () => {
	it('fills in what is missing and drops what it does not know', () => {
		expect(layoutOf(null)).toEqual(DEFAULT_LAYOUT);
		expect(layoutOf({ size: 'large', group: 'nope', x: 1 })).toEqual({ ...DEFAULT_LAYOUT, size: 'large' });
		expect(picksOf({ size: 'large', group: 'nope', x: 1 })).toEqual({ size: 'large' });
	});
	it('starts as a row that uses at once; the big page tries first', () => {
		expect(layoutOf(null)).toMatchObject({ place: 'row', tap: 'use' });
		expect(layoutOf({ place: 'page' })).toMatchObject({ place: 'page', tap: 'try' });
	});
	it('keeps a press the person chose when the place changes', () => {
		expect(layoutOf({ place: 'page', tap: 'use' }).tap).toBe('use');
		expect(layoutOf({ place: 'row', tap: 'try' }).tap).toBe('try');
	});
});

describe('one use is one undo step', () => {
	it('takes in what the use wrote, never an edit of the person in the same moment', () => {
		expect(madeByUse({ kind: 'clipRefs', uuid: 'a' }, ['a'])).toBe(true);
		expect(madeByUse({ kind: 'humanoidcfg', uuid: 'b' }, ['a'])).toBe(false);
		expect(madeByUse({ uuid: 'a', before: {}, after: {} }, ['a'])).toBe(false);
		expect(madeByUse({ kind: 'aibatch', entries: [{ kind: 'clipRefs', uuid: 'a' }, { kind: 'humanoidcfg', uuid: 'b' }] }, ['a', 'b'])).toBe(true);
		expect(madeByUse({ kind: 'aibatch', entries: [{ kind: 'clipRefs', uuid: 'a' }, { kind: 'props', uuid: 'a' }] }, ['a'])).toBe(false);
		expect(madeByUse({ kind: 'aibatch', entries: [] }, ['a'])).toBe(false);
	});
});

describe('the pictures take turns', () => {
	it('goes round all in view, and starts over when fewer are left', () => {
		let last = -1;
		const seen = [];
		for (let i = 0; i < 5; i++) seen.push((last = nextPicture(last, 3)));
		expect(seen).toEqual([0, 1, 2, 0, 1]);
		expect(nextPicture(7, 2)).toBeLessThan(2);
		expect(nextPicture(0, 0)).toBe(-1);
	});
});

describe('a bird in the list (205 C4)', () => {
	const bones = ['Root', 'Hips', 'Chest', 'Head', 'WingUpperL', 'WingUpperR', 'LegUpperL', 'LegUpperR'];
	it('is a bird by its bones, and a winged four-legged animal is not', () => {
		expect(figureKind({ humanoid: false, bones })).toBe('bird');
		expect(figureKind({ humanoid: false, bones: [...bones, 'FUpperL'] })).toBe('other');
		expect(figureKind({ humanoid: false, bones: [...CREATURE_BONES, 'WingUpperL', 'WingUpperR'] })).toBe('four-legs');
	});
	it('is offered the movements made for its body, flight among the moving ones', () => {
		const rows = listMoves({ uuid: 'b', name: 'Gull', kind: 'bird', nodes: bones }, { own: ['Idle'], files: [], motion: [], avatars: [], others: [] });
		expect(rows.filter((r) => r.from === 'made').map((r) => r.label)).toEqual(['Walk', 'Run', 'Take off', 'Fly', 'Glide', 'Land', 'Peck']);
		expect(rows.filter((r) => r.kind === 'move').map((r) => r.name)).toEqual(['Walk', 'Run', 'TakeOff', 'Fly', 'Glide', 'Land']);
		expect(rows.some((r) => r.name === 'Sprint' || r.name === 'Howl')).toBe(false);
	});
});
