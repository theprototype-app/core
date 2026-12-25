// ADD SKELETON opens from the object menu. It mounts itself, so nothing of it is in the first load. One at a time.
import { mount, unmount } from 'svelte';

/** @type {any} */
let app = null;

/** @param {string} uuid */
export async function openAddSkeleton(uuid) {
	const { default: Screen } = await import('../../components/creature/AddSkeleton.svelte');
	closeAddSkeleton();
	const mine = (app = mount(Screen, { target: document.body, props: { uuid, onclose: () => app === mine && closeAddSkeleton() } }));
}

export function closeAddSkeleton() {
	if (app) void unmount(app);
	app = null;
}
