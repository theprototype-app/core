// MENU STYLES A MODULE BRINGS (provides.vrMenuStyles): data only, checked like a person's style file. A module can
// only OFFER a style: it is listed under "Menu style" while the module is loaded, and the person is asked once
// ("Try it" / "No"). Nothing here chooses a style by itself, and the offer has no kind an AI's accept_offer could
// answer (agent/offerKinds.js): only the person's armed press does. Loaded when a module names the key.
// The question is put up only on a device with a headset, and never while a VR session runs (nothing in the view
// could press it): it waits for the session's end. Answered or closed once (Try it, No, the x), it is not asked again.
import { get } from 'svelte/store';
import { showAskToast, withdrawAskToast } from '../../stores/appStore';
import { isVRMode } from '../../stores/sceneStore';
import { vrSupported } from '../playMode.js';
import { armActions } from '../askArm.js';
import { checkMenuStyle, STYLE_MAX_TEXT } from './menuStyleCheck.js';
import { vrModuleStyle, vrStyleAsked } from './prefs.js';
import { moduleStyles, pickStyle } from './myStyleState.js';
import { moduleStylesOf, modChoice, modOf, moduleIdOk, offerWords, plainName } from './myStylesCore.js';

/** the checker with the size test a file gets before it @param {any} object */
function check(object) {
	try {
		if (JSON.stringify(object).length > STYLE_MAX_TEXT) return { ok: false, style: null, notes: [`the style is larger than ${STYLE_MAX_TEXT / 1024} KB`] };
	} catch {
		return { ok: false, style: null, notes: ['the style is not plain data'] };
	}
	return checkMenuStyle(object, null);
}

/**
 * Take a loaded module's styles: list them and offer the first one once. Returns the undo (the module unloads).
 * @param {string} moduleId @param {string} moduleName @param {any} raw `provides.vrMenuStyles` @returns {() => void}
 */
export function takeModuleStyles(moduleId, moduleName, raw) {
	// the choice is written as `mod:<id>:<place>`: an id that cannot stand there brings no styles
	if (!moduleIdOk(moduleId)) {
		console.warn('[module ' + String(moduleId).slice(0, 64) + '] its id is not 1 to 64 letters, digits, `_`, `.` or `-`: provides.vrMenuStyles skipped');
		return () => {};
	}
	const { styles, notes } = moduleStylesOf(raw, check);
	for (const note of notes) console.warn('[module ' + moduleId + '] ' + note + '; skipped');
	if (!styles.length) return () => {};
	const module = plainName(moduleName);
	moduleStyles.update((list) => [...list.filter((s) => s.moduleId !== moduleId), ...styles.map((s) => ({ moduleId, n: s.n, module, style: s.style }))]);
	const askId = 'menu-style:' + moduleId;
	const first = styles[0];
	const choice = modChoice(moduleId, first.n);
	const asked = () => vrStyleAsked.update((list) => [...list.filter((id) => id !== moduleId), moduleId]);
	let shown = false;
	let released = false;
	/** @type {(() => void)[]} */ const stops = [];
	// asked once per device, and not when a style of THIS module is the choice already
	const wanted = () => !released && !shown && !get(vrStyleAsked).includes(moduleId) && modOf(get(vrModuleStyle))?.moduleId !== moduleId;
	const ask = () => {
		// only where there is a headset, and not while its session runs; both may change later, then it is asked
		if (!wanted() || !get(vrSupported) || get(isVRMode)) return;
		shown = true;
		showAskToast(
			askId,
			offerWords(module, first.style.name),
			armActions([
				{
					label: 'Try it',
					action: () => {
						asked();
						pickStyle(choice);
					}
				},
				{ label: 'No', action: asked }
			]),
			// the x: the question was asked all the same. (A withdrawn card, the module unloading, does not come here.)
			asked
		);
	};
	stops.push(vrSupported.subscribe(ask), isVRMode.subscribe(ask));
	return () => {
		released = true;
		for (const stop of stops) stop();
		if (shown) withdrawAskToast(askId);
		moduleStyles.update((list) => list.filter((s) => s.moduleId !== moduleId));
	};
}
