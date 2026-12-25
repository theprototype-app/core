// ADD SKELETON opens from the object menu. It mounts itself, so nothing of it is in the first load. One at a time.
import { mount, unmount } from 'svelte';
import Screen from '../../components/creature/AddSkeleton.svelte'; // one build file with this: the menu imports this file on the press

/** @type {any} */
let app = null;

/** @param {string} uuid */
export function openAddSkeleton(uuid) {
	closeAddSkeleton();
	const mine = (app = mount(Screen, { target: document.body, props: { uuid, onclose: () => app === mine && closeAddSkeleton() } }));
}

export function closeAddSkeleton() {
	if (app) void unmount(app);
	app = null;
}
