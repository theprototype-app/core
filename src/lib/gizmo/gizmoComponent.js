// WHICH TRANSFORM GIZMO SCENE MOUNTS (boot-diet-190). The editor (App.svelte) hands Scene the component
// at boot, statically, so a press on the gizmo right after boot never waits on a fetch. /play mounts the
// same Scene but has a gizmo to show only when something is selected while unlocked, so it loads the
// component at that moment instead of at boot (Scene reseats a new gizmo on the standing selection).
import { writable, get } from 'svelte/store';
import { loadPart } from '../chunkReload.js';

/** @type {import('svelte/store').Writable<any>} the GizmoControls component, once known */
export const gizmoComponent = writable(null);

/** @type {Promise<void> | null} */
let loading = null;
/** /play: load it once, the first time Scene would mount it */
export function loadGizmoComponent() {
	if (get(gizmoComponent) || loading) return;
	loading = loadPart(() => import('../../components/GizmoControls.svelte'), { silent: true }).then((m) => {
		if (!get(gizmoComponent)) gizmoComponent.set(m.default);
	});
}
