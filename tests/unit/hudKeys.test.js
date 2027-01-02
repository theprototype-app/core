// The walking keys while a HUD button is on screen in Play (src/lib/play/hudKeys.js; HudLayer.svelte keeps the state).
import { describe, it, expect } from 'vitest';
import { hudHoldsKeys, hudScreensKey, noteHudPress, onHudPress, pressReturnsKeys, walkKeyTakes } from '../../src/lib/play/hudKeys.js';

const screens = (/** @type {string} */ id, /** @type {any} */ extra = {}) => [{ key: 'scene', screen: { id, ...extra } }];
const base = { visible: true, controls: 1, inert: false, playing: true, returned: /** @type {string | null} */ (null) };

describe('hudKeys', () => {
	it('a press is told to every listener until it stops', () => {
		/** @type {string[]} */
		const heard = [];
		const stop = onHudPress((id) => heard.push(id));
		noteHudPress('b');
		stop();
		noteHudPress('c');
		expect(heard).toEqual(['b']);
	});

	it('a screen with a control takes the keys; none, hidden or inert takes nothing', () => {
		const screensKey = hudScreensKey(screens('hud'));
		expect(hudHoldsKeys({ ...base, screensKey })).toBe(true);
		expect(hudHoldsKeys({ ...base, controls: 0, screensKey })).toBe(false);
		expect(hudHoldsKeys({ ...base, visible: false, screensKey })).toBe(false);
		expect(hudHoldsKeys({ ...base, inert: true, screensKey })).toBe(false);
	});

	it('after a press the player has them while that screen stays up, and the next screen takes them again', () => {
		const hud = hudScreensKey(screens('hud'));
		expect(hudHoldsKeys({ ...base, returned: hud, screensKey: hud })).toBe(false);
		expect(hudHoldsKeys({ ...base, returned: hud, screensKey: hudScreensKey(screens('menu')) })).toBe(true);
		expect(hudHoldsKeys({ ...base, returned: hud, screensKey: hudScreensKey([...screens('hud'), { key: 'cam', screen: { id: 'hud' } }]) })).toBe(true);
	});

	it('W A S D asks for the keys; the ring\'s own keys, a shortcut and a key remapped away do not', () => {
		for (const code of ['KeyW', 'KeyA', 'KeyS', 'KeyD']) expect(walkKeyTakes(code), code).toBe(true);
		for (const code of ['ArrowUp', 'Tab', 'Enter', 'Space', 'KeyE', null]) expect(walkKeyTakes(code), String(code)).toBe(false);
		expect(walkKeyTakes('KeyS', { ctrlKey: true })).toBe(false);
	});

	it('a press gives them back in Play only, and never from a screen marked menu', () => {
		expect(pressReturnsKeys({ playing: true, screens: screens('hud') })).toBe(true);
		expect(pressReturnsKeys({ playing: false, screens: screens('hud') })).toBe(false);
		expect(pressReturnsKeys({ playing: true, screens: [...screens('hud'), ...screens('m', { input: 'menu' })] })).toBe(false);
	});
});
