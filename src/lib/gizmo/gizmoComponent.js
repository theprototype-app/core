// WHICH TRANSFORM GIZMO SCENE MOUNTS (boot-diet-190). The editor (App.svelte) hands Scene the component
// at boot, statically, so a press on the gizmo right after boot never waits on a fetch. /play mounts the
// same Scene but shows a gizmo only when a scene is unlocked there, so it loads the component (and
// three's TransformControls under it) at that moment instead of at boot.
import { writable, get } from 'svelte/store';

/** @type {import('svelte/store').Writable<any>} the GizmoControls component, once known */
export const gizmoComponent = writable(null);

/** @type {Promise<void> | null} */
let loading = null;
/** /play: load it once, the first time Scene would mount it */
export function loadGizmoComponent() {
	if (get(gizmoComponent) || loading) return;
	loading = import('../../components/GizmoControls.svelte').then((m) => {
		if (!get(gizmoComponent)) gizmoComponent.set(m.default);
	});
}
