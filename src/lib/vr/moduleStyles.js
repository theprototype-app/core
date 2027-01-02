// MENU STYLES A MODULE BRINGS (provides.vrMenuStyles): data only, checked like a person's style file. A module can
// only OFFER a style: it is listed under "Menu style" while the module is loaded, and the person is asked once
// ("Try it" / "No"). Nothing here chooses a style by itself, and the offer has no kind an AI's accept_offer could
// answer (agent/offerKinds.js): only the person's armed press does. Loaded when a module names the key.
import { get } from 'svelte/store';
import { showAskToast, withdrawAskToast } from '../../stores/appStore';
import { armActions } from '../askArm.js';
import { checkMenuStyle, STYLE_MAX_TEXT } from './menuStyleCheck.js';
import { vrModuleStyle, vrStyleDeclined } from './prefs.js';
import { moduleStyles, pickStyle } from './myStyleState.js';
import { moduleStylesOf, modChoice, offerWords, plainName } from './myStylesCore.js';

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
	const { styles, notes } = moduleStylesOf(raw, check);
	for (const note of notes) console.warn('[module ' + moduleId + '] ' + note + '; skipped');
	if (!styles.length) return () => {};
	const module = plainName(moduleName);
	moduleStyles.update((list) => [...list.filter((s) => s.moduleId !== moduleId), ...styles.map((s) => ({ moduleId, n: s.n, module, style: s.style }))]);
	const askId = 'menu-style:' + moduleId;
	const first = styles[0];
	const choice = modChoice(moduleId, first.n);
	// asked once per device: not when it is the chosen style already, and not after a No
	if (get(vrModuleStyle) !== choice && !get(vrStyleDeclined).includes(moduleId)) {
		showAskToast(
			askId,
			offerWords(module, first.style.name),
			armActions([
				{ label: 'Try it', action: () => pickStyle(choice) },
				{ label: 'No', action: () => vrStyleDeclined.update((list) => [...list.filter((id) => id !== moduleId), moduleId]) }
			])
		);
	}
	return () => {
		withdrawAskToast(askId);
		moduleStyles.update((list) => list.filter((s) => s.moduleId !== moduleId));
	};
}
