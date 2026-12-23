import { describe, it, expect, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import { stampOnEffectClock } from '../../src/lib/motion/tweenCore.js';
import { ownPauseScreen, openShellMenu, openFromHud, closeShellMenu, shellMenu, shellMenuItems, cornerMenuWanted } from '../../src/lib/gameShell.js';
import { hudDocs } from '../../src/lib/hudDocs.js';
import { gameState, setGameState, clearGameState } from '../../src/lib/gameState.js';
import { isLocked } from '../../src/stores/sceneStore.js';
import { peerPlayModes } from '../../src/stores/appStore.js';
import { helpersHidden } from '../../src/lib/helperLayer.js';
import { embedMode } from '../../src/lib/playerPage.js';

const doc = (/** @type {string} */ opens) => ({ scene: { screens: [{ id: 'a', showWhile: 'menu', elements: [] }, { id: 'b', showWhile: 'paused', elements: [{ id: 'o', kind: 'button', opens }] }], active: '', changedAt: 0 } });
const ids = () => shellMenuItems().map((i) => i.id);

describe('a trigger on the pause-folded clock', () => {
	const spans = [{ from: 10, to: 14 }, { from: 20, to: 21 }];
	it('takes off each pause before it', () => {
		expect(stampOnEffectClock(9, spans, null)).toBe(9);
		expect(stampOnEffectClock(15, spans, null)).toBe(11);
		expect(stampOnEffectClock(30, spans, null)).toBe(25);
	});
	it('lands on the freeze when made inside a pause', () => {
		expect(stampOnEffectClock(12, spans, null)).toBe(10);
		expect(stampOnEffectClock(20.5, spans, null)).toBe(16);
		expect(stampOnEffectClock(40, spans, 33)).toBe(28);
	});
});

describe('a game with its own pause screen', () => {
	beforeEach(() => {
		clearGameState();
		closeShellMenu();
		peerPlayModes.set({});
		embedMode.set(false);
		isLocked.set(/** @type {any} */ (true));
		hudDocs.set(/** @type {any} */ (doc('menu')));
	});
	it('counts only with a button that opens the menu', () => {
		expect(ownPauseScreen(doc('menu'))).toBe(true);
		expect(ownPauseScreen(doc('settings'))).toBe(false);
		expect(ownPauseScreen({})).toBe(false);
	});
	it('Menu pauses into it and back, and never opens the app menu', () => {
		setGameState('playing');
		openShellMenu();
		expect([get(gameState).state, get(shellMenu).open]).toEqual(['paused', false]);
		expect(cornerMenuWanted()).toBe(false);
		openShellMenu();
		expect(get(gameState).state).toBe('playing');
	});
	it('someone else in Play is not paused: the app menu opens', () => {
		setGameState('playing');
		peerPlayModes.set(/** @type {any} */ ({ other: 'playing' }));
		openShellMenu();
		expect([get(gameState).state, get(shellMenu).open]).toEqual(['playing', true]);
	});
	it('a game without one keeps the app menu', () => {
		hudDocs.set(/** @type {any} */ (doc('')));
		setGameState('playing');
		openShellMenu();
		expect([get(gameState).state, get(shellMenu).open, ids()[1]]).toEqual(['playing', true, 'restart']);
	});
	it('its button opens the menu with Back and without a second Restart', () => {
		setGameState('paused');
		expect(openFromHud('menu')).toBe(true);
		expect(ids()[0]).toBe('resume');
		expect(ids()).not.toContain('restart');
		expect(openFromHud('')).toBe(false);
	});
	it('a player page has no editor to go back to, and draws no helpers before Play', () => {
		setGameState('playing');
		expect(ids()).toContain('editor');
		isLocked.set(/** @type {any} */ (null));
		expect(helpersHidden()).toBe(false);
		embedMode.set(true);
		expect(ids()).not.toContain('editor');
		expect(helpersHidden()).toBe(true);
	});
});
