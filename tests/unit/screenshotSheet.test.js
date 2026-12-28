// screenshot {look} and {strip}: what may be asked for, where the pictures go, what the answer says (sheetCore.js).
import { describe, it, expect } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three';
import { planSheet, isSheet, sheetGrid, stripColumns, fitBox, shuffled, changedShare, stripNotes, flatWarning, headingOf, dirOf, LOOK_MAX_CELLS, LIST_MAX_SIZE } from '../../src/lib/agent/sheetCore.js';
import { SCREENSHOT_MAX_SIZE } from '../../src/lib/agent/contract.js';
import { screenshotRequest, screenshotContent } from '../../tools/agent/src/mcpTools.js';

/** @param {any} o @returns {any} */
const plan = (o) => planSheet(o);

describe('planSheet', () => {
	it('look: true is four fixed cameras, in colour and in grey', () => {
		const p = plan({ look: true, uuid: 'a' });
		expect(p.views.map((/** @type {any} */ v) => v.name)).toEqual(['three-quarter', 'front', 'right', 'behind']);
		expect(p).toMatchObject({ problem: null, kind: 'look', shadings: ['shaded', 'grey'], blind: false, uuids: ['a'], front: [0, 0, 1], size: 1536 });
		expect(plan({ look: { grey: false } }).shadings).toEqual(['shaded']);
		expect(plan({ look: true, shading: 'grey' }).shadings).toEqual(['grey']);
	});

	it('strip: frames, seconds and size are bounded whatever is asked', () => {
		expect(plan({ strip: true })).toMatchObject({ kind: 'strip', frames: 8, seconds: 1, list: false });
		expect(plan({ strip: { frames: 1e9, seconds: 1e9 }, size: 1e9 })).toMatchObject({ frames: 12, seconds: 10, size: SCREENSHOT_MAX_SIZE });
		expect(plan({ strip: { frames: -5, seconds: 0 }, size: 1 })).toMatchObject({ frames: 2, seconds: 0.1, size: 256 });
		expect(plan({ strip: { frames: NaN, seconds: 'x' } })).toMatchObject({ frames: 8, seconds: 1 });
		expect(plan({ strip: { list: true }, size: 5000 })).toMatchObject({ list: true, size: LIST_MAX_SIZE });
	});

	it('a look never draws more than its limit', () => {
		const views = ['front', 'back', 'left', 'right', 'top', 'iso'];
		expect(plan({ look: { views, blind: true }, uuids: ['a', 'b', 'c', 'd'] }).problem).toContain('at most ' + LOOK_MAX_CELLS);
		expect(plan({ look: { views, blind: true, grey: false }, uuids: ['a', 'b', 'c', 'd'] }).problem).toBe(null);
		expect(plan({ look: { views: [...views, 'below'] } }).problem).toBe('look.views is 1 to 6 angles');
	});

	it('refuses with what to send', () => {
		expect(plan({ look: true, strip: true }).problem).toContain('ask for one');
		expect(plan({ look: 'yes' }).problem).toBe('look is true, or an object');
		expect(plan({ look: true, from: 'front' }).problem).toContain('its own cameras');
		for (const front of ['x', 'constructor', '__proto__', 5]) expect(plan({ look: { front } }).problem, String(front)).toContain('"+x"');
		expect(plan({ look: { blind: true }, uuids: ['a', 'b'], dims: true }).problem).toContain('no dims');
		expect(plan({ look: true, uuids: [['a']] }).problem).toContain('list_scene');
		expect(plan({ look: true, only: ['a'] }).uuids).toEqual(['a']);
		expect(plan({ look: { views: ['constructor'] } }).problem).toContain('look.views: each is one of');
		expect(plan({ look: { blind: true }, uuids: ['a'] }).problem).toContain('2 to 4');
		expect(plan({ look: { hold: { min: [0, 0, 0], max: [1, -1, 1] } } }).problem).toContain('look.hold');
		expect(plan({ look: { reveal: 3 } }).problem).toContain('look.reveal');
	});

	it('takes no reference image, photo or other answer along', () => {
		for (const o of [{ reference: 'r' }, { references: true }, { mode: 'photo' }, { video: {} }, { words: true }, { compare: 'undo' }, { suggest: 3 }, { view: 'uv' }, { view: 'reference' }])
			for (const kind of ['look', 'strip']) expect(plan({ [kind]: true, ...o }).problem, JSON.stringify(o)).toBeTruthy();
	});

	it('isSheet: only when one is asked for', () => {
		expect([{ look: true }, { strip: {} }, { look: false }, {}, null].map(isSheet)).toEqual([true, true, false, false, false]);
	});
});

describe('the sheet', () => {
	it('the cameras turn with the front', () => {
		const right = plan({ look: { views: ['right'] } }).views[0];
		expect(dirOf(right, 0).map((n) => Math.round(n))).toEqual([1, 0, 0]);
		// a face on +x: its right side is seen from -z
		expect(headingOf([1, 0, 0])).toBe(90);
		expect(dirOf(right, 90).map((n) => Math.round(n) || 0)).toEqual([0, 0, -1]);
	});

	it('the camera just holds the box, from every side', () => {
		const box = { min: [-1, 0, -0.2], max: [1, 1, 0.2] };
		for (const dir of [dirOf({ yaw: 0, pitch: 0 }, 0), dirOf({ yaw: 35, pitch: 12 }, 40), dirOf({ yaw: -145, pitch: 20 }, 0), [0, 1, 0], [0, -1, 0]]) {
			const cam = new PerspectiveCamera(35, 4 / 3, 0.01, 100);
			const pose = fitBox(box, dir, 4 / 3, 1);
			cam.position.fromArray(pose.position);
			if (Math.abs(dir[1]) > 0.999) cam.up.set(0, 0, -dir[1]);
			cam.lookAt(new Vector3().fromArray(pose.target));
			cam.updateMatrixWorld();
			let most = 0;
			for (let k = 0; k < 8; k++) {
				const p = new Vector3(k & 1 ? 1 : -1, k & 2 ? 1 : 0, k & 4 ? 0.2 : -0.2).project(cam);
				most = Math.max(most, Math.abs(p.x), Math.abs(p.y));
			}
			expect(most, String(dir)).toBeCloseTo(1, 4);
		}
	});

	it('cells are equal, do not overlap and stay inside the size', () => {
		for (const [n, cols, aspect] of [[8, 4, 4 / 3], [32, 4, 1], [12, 4, 2], [2, 2, 0.5]]) {
			const g = sheetGrid(n, cols, aspect, 1536);
			expect(Math.max(g.width, g.height)).toBeLessThanOrEqual(1536);
			expect(new Set(g.at.map(String)).size).toBe(n);
			for (const [x, y] of g.at) expect(x + g.w <= g.width && y + g.h <= g.height).toBe(true);
		}
		expect([2, 4, 6, 8, 9, 12].map(stripColumns)).toEqual([2, 4, 3, 4, 3, 4]);
	});

	it('a blind order is a permutation, and not always the one given', () => {
		expect(shuffled(['a', 'b'], () => 0)).toEqual(['b', 'a']);
		expect(shuffled(['a', 'b'], () => 0.99)).toEqual(['a', 'b']);
		expect(shuffled(['a', 'b', 'c', 'd'], Math.random).sort()).toEqual(['a', 'b', 'c', 'd']);
	});

	it('says when nothing moved and when the page was slow', () => {
		expect(changedShare([0, 0, 0, 255, 9, 9, 9, 255], [90, 0, 0, 255, 9, 9, 9, 255])).toBe(50);
		expect(stripNotes([0, 0], [0, 0.5, 1], { seconds: 1, frames: 3 })[0]).toContain('nothing moved');
		expect(stripNotes([4, 2], [0, 0.5, 1], { seconds: 1, frames: 3 })).toEqual([]);
		expect(stripNotes([4, 2], [0, 2, 4], { seconds: 1, frames: 3 })[0]).toContain('further apart');
		expect(stripNotes([4], [0, 9], { seconds: 1, frames: 3 })[0]).toContain('2 of 3');
	});
});

describe('the agent package', () => {
	it('hands look and strip on, and answers every picture of a list', () => {
		expect(screenshotRequest({ look: { blind: true }, uuids: ['a', 'b'] })).toMatchObject({ look: { blind: true }, uuids: ['a', 'b'] });
		expect(screenshotRequest({ strip: true })).toMatchObject({ strip: true });
		const one = screenshotContent({ data: 'A', mimeType: 'image/jpeg', camera: { look: { views: ['front'] } } }, false);
		expect(one).toEqual([{ type: 'image', data: 'A', mimeType: 'image/jpeg' }, { type: 'text', text: '{"look":{"views":["front"]}}' }]);
		const list = screenshotContent({ data: 'A', images: [{ data: 'A' }, { data: 'B' }], camera: { strip: { times: [0, 1] } } }, false);
		expect(list.filter((c) => c.type === 'image').map((c) => c.data)).toEqual(['A', 'B']);
	});
});

describe('a sheet with pictures of one colour', () => {
	it('says which, and what should be in them; a blind look never names it', () => {
		expect(flatWarning([], 8)).toBe(null);
		const flat = [{ label: 'front', seen: 'Barn' }, { label: 'front, grey', seen: 'Barn' }];
		expect(flatWarning(flat, 8)).toBe('2 of 8 pictures are one colour (front; front, grey) although Barn is in the frame: do not take it for what the person sees');
		expect(flatWarning(flat, 2)).toContain('every picture is one colour although Barn');
		expect(flatWarning(flat, 8, true)).not.toContain('Barn');
		// an agent is sent the look's own facts only
		const sent = screenshotContent(/** @type {any} */ ({ data: '', camera: { look: { views: [], warning: 'one colour' } } }), false);
		expect(sent[1].text).toContain('one colour');
	});
});
