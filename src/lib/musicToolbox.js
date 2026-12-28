import { loadPart } from './chunkReload.js';
import { mount, unmount } from 'svelte';
import { derived, writable, get } from 'svelte/store';
import MusicToolbox from '../components/menu/MusicToolbox.svelte';
import { registerModuleToolbox, unregisterModuleToolbox, openModuleToolbox } from './moduleToolboxes';
import { setDeviceFor, deviceCatalog, deviceCatalogVersion, deviceSpec } from './audioDevices';
import { localList } from './localList.js';
import { resumeMidiIfGranted } from './midiInput';
import { startPianoRoll, pianoRollPick } from './pianoRoll';

// THE MUSIC TOOLBOX (roadmap #23 B2, cloud plans-core/pending/23-b-interfaces.md).
//
// One toolbox, two faces: the selected DEVICE's settings, rendered from its spec's
// declarative `params` (so a new device gets a pane for free — the reason A3 made
// params data rather than a callback), and a MIXER strip with every device in the
// scene as a channel. Plus PRESETS: a named `{kind, params}` snapshot in localStorage,
// applied through `setDeviceFor` so it replicates and undoes like any param write.
//
// It is NOT a hand-rolled overlay. It registers through the SAME toolbox registry a
// module uses (`registerModuleToolbox`, moduleId 'core'), so it inherits the shell —
// header drag with persistence, the width grip, z-band focus, the <=640px bottom
// sheet, the `.tbx-*` contract — and BOTH openers (the sidebar's Modules section and
// the viewport menu) off the one builder, with no plumbing of its own. The body is a
// Svelte component mounted imperatively into the node the shell hands over, which is
// what lets it use DragRow (the app's one numeric field) rather than re-inventing it.

/** the registry id the openers know it by */
export const MUSIC_TOOLBOX_ID = 'mod-core-music';

/** 23-B4: an EXTERNAL pick for the toolbox's device face (the Inspector's "Open in Music
 * toolbox" link, scoped to the primary of the selection). The component adopts it once and
 * clears it, so the pane goes back to following the selection afterwards. */
export const musicToolboxPick = writable('');

/** 75 MU2: the piano roll's registry id */
export const PIANO_ROLL_ID = 'mod-core-pianoroll';

/** Open the piano roll on one device (the Inspector's and the Music toolbox's button).
 * @param {string} uuid */
export function openPianoRollOn(uuid) {
	if (uuid) pianoRollPick.set(uuid);
	openModuleToolbox(PIANO_ROLL_ID);
}

let registered = false;
let rollRegistered = false;
/** @type {(() => void)|null} */ let stop = null;

/**
 * Register the toolbox WHILE DEVICE KINDS EXIST — the viewport menu's own rule for module
 * tools ("the whole entry disappears when no module registered one"). Core ships no device
 * kind of its own, so a user without a music module never sees a Music row in the
 * sidebar; installing one makes it appear, disabling the last one takes it away again
 * (an unregister force-closes it). Idempotent; App boot calls it once.
 */
export function startMusicToolbox() {
	if (stop || typeof window === 'undefined') return;
	// 75 MU1: reconnect MIDI only when this browser connected before AND the permission is
	// already granted — never a prompt at boot
	void resumeMidiIfGranted();
	// 75 MU2: clips play from the transport on every peer, whether or not the editor is open
	startPianoRoll();
	stop = deviceCatalogVersion.subscribe(() => {
		const wanted = deviceCatalog().length > 0;
		// the piano roll exists while a kind that PLAYS NOTES does (a speaker has nothing to roll)
		const rollWanted = deviceCatalog().some((c) => typeof deviceSpec(c.kind)?.onNote === 'function');
		if (rollWanted && !rollRegistered) {
			rollRegistered = true;
			registerModuleToolbox({
				moduleId: 'core',
				id: 'pianoroll',
				title: 'Piano roll',
				width: 560,
				minW: 320,
				defaultRect: { right: 324, top: 76 },
				playMode: true,
				mount(el) {
					// 2.0 EDIT-09: the roll's code loads the first time its window opens
					/** @type {any} */
					let app = null;
					let gone = false;
					loadPart(() => import('../components/menu/PianoRollEditor.svelte')).then((m) => {
						if (!gone) app = mount(m.default, { target: el });
					});
					return () => {
						gone = true;
						if (app) unmount(app);
					};
				}
			});
		} else if (!rollWanted && rollRegistered) {
			rollRegistered = false;
			unregisterModuleToolbox(PIANO_ROLL_ID);
		}
		if (wanted && !registered) {
			registered = true;
			registerModuleToolbox({
				moduleId: 'core',
				id: 'music',
				title: 'Music',
				width: 300,
				minW: 240,
				defaultRect: { right: 12, top: 76 },
				// a jam happens in Play mode too
				playMode: true,
				mount(el) {
					const app = mount(MusicToolbox, { target: el });
					return () => unmount(app);
				}
			});
		} else if (!wanted && registered) {
			registered = false;
			unregisterModuleToolbox(MUSIC_TOOLBOX_ID);
		}
	});
}

/** Test seam. */
export function musicToolboxRegistered() {
	return registered;
}

// ---- presets ----------------------------------------------------------------------------

const PRESETS_KEY = 'musicPresets';

/** @typedef {{id: string, kind: string, name: string, params: Record<string, any>}} PresetRow */
/** a kind's name is one preset, in whichever tab it was saved @param {string} kind @param {string} name */
const presetId = (kind, name) => kind + ':' + name;

/** Up to 2.9.0 this key held `{kind: presets[]}`; a list several tabs merge needs rows with an id @param {any} stored */
function presetsAsRows(stored) {
	if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return stored;
	return Object.entries(stored).flatMap(([kind, list]) =>
		(Array.isArray(list) ? list : []).filter((p) => p?.name).map((p) => ({ id: presetId(kind, p.name), kind, name: p.name, params: p.params ?? {} }))
	);
}
const presetRows = /** @type {ReturnType<typeof localList<PresetRow>>} */ (localList({ key: PRESETS_KEY, from: presetsAsRows }));

/** Named param snapshots, keyed by device kind. LOCAL — a preset is this user's
 * library, and applying one is what replicates. */
export const musicPresets = derived(presetRows, (rows) => {
	/** @type {Record<string, PresetRow[]>} */
	const by = {};
	for (const row of rows) (by[row.kind] ??= []).push(row);
	return by;
});

/** @param {string} kind */
export function presetsFor(kind) {
	return get(musicPresets)[kind] ?? [];
}

/** Save (or overwrite) a preset. @param {string} kind @param {string} name @param {Record<string, any>} params */
export function savePreset(kind, name, params) {
	const trimmed = String(name ?? '').trim();
	if (!kind || !trimmed) return false;
	const row = { id: presetId(kind, trimmed), kind, name: trimmed, params: structuredClone(params ?? {}) };
	presetRows.update((rows) => [...rows.filter((r) => r.id !== row.id), row]);
	return true;
}

/** @param {string} kind @param {string} name */
export function deletePreset(kind, name) {
	presetRows.update((rows) => rows.filter((r) => r.id !== presetId(kind, name)));
}

/** Apply a preset to a device: ONE replicated, undoable write. @param {string} uuid
 * @param {{name: string, params: Record<string, any>}} preset */
export function applyPreset(uuid, preset) {
	if (!preset) return null;
	return setDeviceFor(uuid, { params: structuredClone(preset.params ?? {}) });
}
