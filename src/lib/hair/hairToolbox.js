// Opens the hair toolbox: a window of the shared toolbox shell (moduleToolboxes.js) that exists while it is open. Lazy: the Inspector's button asks for it.
import { mount, unmount } from 'svelte';
import HairToolbox from '../../components/menu/inspector/HairToolbox.svelte';
import { closeModuleToolbox, isToolboxOpen, openModuleToolbox, registerModuleToolbox, unregisterModuleToolbox } from '../moduleToolboxes';
import { PLACE } from './hairToolsLayout.js';

export const HAIR_TOOLBOX_ID = 'mod-core-hair';

/** @param {string} uuid the object whose hair it brushes @param {boolean} [looks] open at the ready looks */
export function openHairToolbox(uuid, looks = false) {
	unregisterModuleToolbox(HAIR_TOOLBOX_ID); // another head: a fresh one
	const under = PLACE === 'under', width = under ? Math.min(520, innerWidth - 24) : 264;
	registerModuleToolbox({
		moduleId: 'core',
		id: 'hair',
		title: 'Hair colours',
		// the shell keeps a dragged place by this name: each layout has its own
		key: 'hair-tools-' + PLACE,
		width,
		minW: 240,
		defaultRect: under ? { left: Math.round((innerWidth - width) / 2), bottom: 84 } : { right: 12, top: 76 },
		sidebar: false,
		// it is gone from the menus with its window, unless another head opened it again meanwhile
		onClose: () => queueMicrotask(() => isToolboxOpen(HAIR_TOOLBOX_ID) || unregisterModuleToolbox(HAIR_TOOLBOX_ID)),
		mount(el) {
			const app = mount(HairToolbox, { target: el, props: { uuid, looks, onclose: () => closeModuleToolbox(HAIR_TOOLBOX_ID) } });
			return () => void unmount(app);
		}
	});
	openModuleToolbox(HAIR_TOOLBOX_ID);
}
