// A GAME'S TITLE SCREEN IN A HEADSET: the page the game board (vrGamePanel) draws while the title is up. A LAZY
// chunk: gameMenusRuntime loads it the first time a game with a title screen runs in VR, nobody else pays for it.
//
// The buttons are the screen's own (titleActions: Continue, Play / New game, Load game, Settings) and do the same.
// Different here: "Edit mode" stands where the screen says "Quit to editor" (the headset session goes on), and a
// new game over a full slot is confirmed by a second press, as the board's Save page does it.
import { derived, get } from 'svelte/store';
import { gameMenus, titleScreen, showTitlePage } from '../gameMenus';
import { shellGameName, shellMenu } from '../gameShell';
import { listSlots } from '../saveSlots.js';
import { titleButtons, titleWords, runTitleItem, pickTitleSlot } from '../titleActions.js';
import { isVRMode } from '../../stores/sceneStore';
import { claimInput, releaseInput } from '../inputRuntime';

/** the page measures (shellPanelDraw), asked for with the board in startVrTitle: the build packs that file with
 * the lazy VR game input group, so a static import here would load the group with this file @type {any} */
let draw = null;
/** the slot whose overwrite waits for its second press */
let armed = /** @type {number | null} */ (null);
/** the page as drawn; made again on a change only (the slots are read from storage, not once a frame)
 * @type {any} */
let model = null;
let rev = 0;

const time = (/** @type {number} */ at) => (at ? new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');

/** @param {boolean} load */
function slotRows(load) {
	return listSlots().map((slot) => {
		const shut = load && (slot.empty || !!slot.newer || !!slot.broken);
		const sub = slot.newer
			? 'Made with a newer version'
			: slot.broken
				? 'Cannot be read'
				: slot.empty
					? load
						? undefined
						: 'Start here'
					: load
						? 'Load'
						: armed === slot.n
							? 'Press again to overwrite'
							: 'Overwrite';
		return {
			id: 'title:slot:' + slot.n,
			label: [slot.name, ...(slot.empty ? [] : [slot.levelLabel, time(slot.at)])].filter(Boolean).join(' · '),
			sub,
			disabled: shut
		};
	});
}

function makeModel() {
	const page = get(titleScreen).page;
	const words = titleWords(shellGameName());
	const sub = page === 'load' || page === 'new';
	const buttons = titleButtons();
	return {
		rev: ++rev,
		// the front page ends under its last button (56 high, 12 apart), a list keeps the whole board
		h: sub ? draw.SHELL_STAGE.h : draw.PAGE_TOP + buttons.length * 68 + 24,
		page: sub ? 'title' : 'main',
		title: page === 'load' ? 'Load game' : page === 'new' ? 'Pick a slot for the new game' : words.title,
		subtitle: sub ? words.title : words.subtitle,
		items: buttons.map((item, i) => ({
			id: item.id,
			label: item.id === 'quit' ? 'Edit mode' : item.label,
			accent: i === 0
		})),
		list: sub ? slotRows(page === 'load') : null
	};
}

/** a press on the page's button @param {string} id the hit's id @returns {boolean} acted */
function press(id) {
	const page = get(titleScreen).page;
	if (id === 'shell:back') return runTitleItem('back');
	if (id.startsWith('shell:item:')) return runTitleItem(id.slice('shell:item:'.length));
	const n = Number(id.split(':')[2]);
	const slot = listSlots().find((s) => s.n === n);
	if (!slot || (page !== 'load' && page !== 'new')) return false;
	if (page === 'new' && !slot.empty && armed !== n) {
		armed = n;
		model = null;
		return true;
	}
	return pickTitleSlot(page, n);
}

/** Hand the board its title page. Once per page load. The board is asked for here, not imported at the top:
 * it lives in the lazy VR game input group, which no file may import statically (check:lazy-groups). */
export async function startVrTitle() {
	const [{ registerBoardTitle }, measures] = await Promise.all([import('./vrGamePanel'), import('../shellPanelDraw')]);
	draw = measures;
	titleScreen.subscribe(() => {
		armed = null;
		model = null;
	});
	gameMenus.subscribe(() => (model = null));
	// a save written or deleted behind the Settings card, and the name of a game that arrived late
	shellMenu.subscribe(() => (model = null));
	registerBoardTitle({ model: () => (model ??= makeModel()), press });
	// the sticks stay on the title, as the keys do on a screen: no walking off behind it
	let held = false;
	derived([titleScreen, isVRMode], ([t, vr]) => t.open && vr).subscribe((on) => {
		if (on === held) return;
		held = on;
		if (on) claimInput('sticks');
		else releaseInput('sticks');
	});
}
