// VR controls: A PANEL OPENS OVER TWO PICTURES. Mounting the 50 to 100 parts of the ring, Settings or Properties in one
// go made that picture a long one. In a headset session an opening mounts one part of them, then the rest, and shows the
// whole panel in the picture after: one picture later than in one go. Until then the panel is NOT THERE: three's
// raycaster ignores `visible`, so its group store stays empty, and the lasers, the beam and the overlay all read that.
// Only an opening is spread. What changes in an open panel (sub-rings, tabs, new rows) comes at once, as on a screen.
import { get, writable } from 'svelte/store';
import { vrMenuOpen, vrPropsPanelOpen, vrSettingsPanelOpen } from '../../stores/sceneStore';
import { vrMenuGroup, vrPropsGroup, vrSettingsGroup } from './panels.js';
import { registerVRTriggerHooks } from './hooks.js';
import { ringEntries, entryIcon } from './vrRadialMenu';
import { VR_PANEL_TABS, settingsPanelRows, vrSettingRow, vrSettingsPage } from './settingsSchema.js';
import { vrIconTexture } from './icons.js';

/** the panels that open in steps: is it open, and its group once it is shown @type {[any, any][]} */
const PANELS = [[vrMenuOpen, vrMenuGroup], [vrPropsPanelOpen, vrPropsGroup], [vrSettingsPanelOpen, vrSettingsGroup]];
/** the group stores of the panels being mounted right now */
const opening = new Set();
/** open, and not shown yet (its code may still be on the way) */
const coming = () => PANELS.filter(([open, group]) => get(open) && !get(group)).map(([, group]) => group);

// A press that began while a panel was on its way is not an answer to it: nobody saw what they pressed on.
/** each controller slot's press: which panels were coming, and was one being mounted @type {Map<number, {late: any[], mounting: boolean}>} */
const presses = new Map();
registerVRTriggerHooks({
	start: (/** @type {number} */ slot) => {
		const press = { late: coming(), mounting: opening.size > 0 };
		presses.set(slot, press);
		return press.mounting;
	},
	swallow: (/** @type {number} */ slot) => {
		const press = presses.get(slot);
		return !!press && (press.mounting || press.late.some((group) => !!get(group)));
	},
	end: (/** @type {number} */ slot) => (presses.delete(slot), false)
});

/**
 * One panel's opening. `whole` = mount everything (false: the first part only).
 * @param {any} renderer @param {import('svelte/store').Writable<any>} open @param {import('svelte/store').Writable<any>} shown its group store
 */
export function openInSteps(renderer, open, shown) {
	const whole = writable(true);
	/** 0 the first part is mounted, 1 the rest too, 2 shown */
	let stage = 2;
	/** @type {any} */ let group = null;
	const done = () => void opening.delete(shown);
	const off = open.subscribe((on) => {
		shown.set(null);
		done();
		if (!on) return;
		stage = renderer.xr.isPresenting ? 0 : 2;
		if (stage === 0) opening.add(shown);
		else if (group) shown.set(group);
		whole.set(stage === 2);
	});
	// VR left before it was seen: it does not stay open, half made, for the next time
	const left = () => void (stage < 2 && get(open) && open.set(false));
	renderer.xr.addEventListener('sessionend', left);
	return {
		whole,
		/** the panel's group came or went @param {any} node */
		ref(node) {
			group = node ?? null;
			if (!group) shown.set(null);
			else if (stage === 2 && get(open)) shown.set(group);
		},
		/** once in every picture while it is open: one step further @returns {boolean} is it shown? */
		step() {
			if (stage === 2 || !group) return stage === 2;
			if (stage === 0) {
				stage = 1;
				group.visible = false;
				whole.set(true);
				return false;
			}
			stage = 2;
			group.visible = true;
			shown.set(group);
			done();
			return true;
		},
		destroy() {
			off();
			done();
			shown.set(null);
			renderer.xr.removeEventListener('sessionend', left);
		}
	};
}

/** pictures after Enter VR before the first icon is made */
const QUIET = 30;
/** @type {any} */ let session = null;
let pictures = 0;
/** @type {(string | null)[] | null} */ let todo = null;
/** the icons the first opening of the ring, Settings and Properties shows (Properties has none) */
function firstIcons() {
	const rows = settingsPanelRows(get(vrSettingsPage)).map((/** @type {any} */ r) => r.rowId && vrSettingRow(r.rowId)?.icon);
	return [...new Set([...ringEntries('root').map(entryIcon), 'x', 'box', 'arrow-left', 'search', ...VR_PANEL_TABS.map((t) => t.icon), ...rows])].filter(Boolean);
}
/** Once in every headset picture: make one of those icons, none while a panel is on its way. @param {any} renderer */
export function iconsAhead(renderer) {
	if (renderer.xr.getSession() !== session) (session = renderer.xr.getSession()), (pictures = 0);
	if (todo?.length === 0 || ++pictures < QUIET || coming().length) return;
	todo ??= firstIcons();
	vrIconTexture(todo.pop());
}
