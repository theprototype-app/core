// R22 ROUND 30 B1 — THE UNSAVED-CHANGES GUARD, in one place.
//
// Opening a scene REPLACES the world. That is the one action in the app that can only
// lose work, and until now the question it has to ask lived inside Explorer.svelte's
// `openSceneItem` — so the second caller (the peers popover's "Go to", which travels to
// the scene a peer is standing in) would have had to copy it. A guard with two copies is
// a guard with one bug.
//
// WHY A MODULE OF ITS OWN, and not `levels.js` where travel lives: `sceneIdentity`
// imports `levels` (for currentLevel + sceneSignature), and the guard has to ask
// sceneIdentity for the CURRENT verdict — housing it in levels closes that cycle. This
// is a LEAF over both: stores, levels and sceneIdentity in, nothing importing it back.
//
// AND WHAT IS DELIBERATELY NOT GUARDED: the travel NODE. A pulse in a replicated graph
// is the author's intent expressed as gameplay, arriving on every peer at once — there
// is nobody at a dialog to answer it, and a modal per hop would break the campaign the
// node exists to build. The guard belongs to the AUTHORING routes, where one person is
// looking at one screen and chose to leave.
//
// 21-I4, on the shape of the question. This replaces the world, so an unsaved current
// scene asks first — the DCC standard, and the reason `sceneDirty` exists. That flag is
// READ everywhere else and RECOMPUTED here: 21-G9 keeps it behind a throttle precisely
// because the answer costs a whole-scene serialization, which is the right trade for a
// TITLE BAR and the wrong one for the action that destroys the work.

import { get } from 'svelte/store';
import { showToast } from '../stores/appStore';
import { objectsGroup } from '../stores/sceneStore';
import { currentLevel, publishCurrentIfChanged, restoreSceneVersion, saveSceneAsLevel, travelToLevel, travelToScene } from './levels';
import { recomputeSceneDirty } from './sceneIdentity';
import { showChoice } from './confirmDialog';
import { activeFolder } from './explorer';
import { peerScenes } from './peerScenes';

/**
 * Is there work on screen that replacing the scene would destroy? The PREDICATE half of
 * guardSceneReplace, exported on its own for the one caller that must not run the guard:
 * a project Open wipes the library, so the guard's Save option would write into the very
 * store about to be cleared - that caller folds this answer into its own confirm instead.
 * Two deliberate choices ride in here and must not be re-derived by callers:
 * recomputeSceneDirty() SYNCHRONOUSLY (the throttled sceneDirty store lags a fresh edit
 * by up to 2s - the documented lost-work bug), and an UNNAMED scene with content counts
 * (nothing to be dirty against, but opening still destroys it).
 */
export function sceneAtRisk() {
	const at = get(currentLevel);
	const identified = !!at?.name && typeof at?.signature === 'string';
	return identified ? recomputeSceneDirty() : (get(objectsGroup)?.children?.length ?? 0) > 0;
}

/**
 * Ask before replacing the open scene, and honour the answer.
 *
 * @param {string} targetLabel what the caller is about to open — a file name, a scene
 *   name, whatever the user just pointed at. It goes in the title, so the dialog names
 *   the thing that is about to arrive as well as the thing about to go.
 * @returns {Promise<boolean>} true = go ahead (nothing at risk, "Open anyway", or the
 *   save has already been written), false = the user cancelled and nothing was touched.
 */

export async function guardSceneReplace(targetLabel) {
	const at = get(currentLevel);
	// REPORTED (bug 2): this used to read `$sceneDirty` — the THROTTLED verdict, which
	// 21-G9 deliberately lets lag a very recent edit by up to SIGNATURE_THROTTLE_MS (2s)
	// because recomputing costs a whole-scene serialization. That is the right trade for a
	// TITLE BAR and the wrong one here: edit, immediately open another scene, and the guard
	// read a stale `false`, so no dialog appeared and the work was gone. The one place the
	// answer must be current is the action that destroys it, so it is recomputed
	// synchronously; everywhere else keeps the throttle.
	//
	// The second half is a scene with NO IDENTITY to be dirty against. recomputeSceneDirty
	// answers false for it by construction ("nothing to be dirty AGAINST"), which is honest
	// but leaves the newest, least-saved work in the app completely unguarded. If there is
	// no identity and the world is not empty, opening still destroys something, so it asks.
	const identified = !!at?.name && typeof at?.signature === 'string';
	const risky = sceneAtRisk();
	if (!risky) return true;

	const here = at?.name ?? 'This scene';
	const choice = await showChoice({
		title: `Open "${targetLabel}"?`,
		message: identified
			? `"${here}" has unsaved changes, and opening a scene replaces what is on screen.`
			: 'The scene on screen has never been saved, and opening a scene replaces it.',
		// "Open anyway", NOT "Open without saving": travel's own writer-side auto-publish
		// (fork 9) runs inside `travelToLevel` whatever is chosen here, so a named scene
		// normally banks a version on the way out and the stronger label would be a lie.
		// What "Save and open" adds is the cases that rule excludes — a viewer, a loose
		// .tpscene, auto-versions switched off — and a deliberate one rather than an
		// automatic one.
		choices: [
			{ value: 'save', label: 'Save and open' },
			{ value: 'open', label: 'Open anyway', color: 'red' }
		]
	});
	if (!choice) return false;
	if (choice === 'save') {
		// the ordinary write-back first — it lands the new version BESIDE the one it
		// supersedes and under the project's own rules. It answers false for the three cases
		// those rules exclude (a viewer, a loose .tpscene opened from disk, an unnamed
		// scene), and there an explicit save is what the user just asked for: it always
		// writes a local item, and for a loose scene it is exactly the "Save into project"
		// offer of fork 12.
		//
		// `here` falls back to 'This scene' for a scene with no name at all, and that
		// fallback is carried VERBATIM from the Explorer: it is the name the file is saved
		// under, which is odd, and changing it here would be a redesign smuggled into a
		// move. Left as it was, deliberately.
		// R22 round 35: a PRIVATE scene reaches the `else` branch (publishCurrentIfChanged
		// refuses one, as it refuses a loose file), and `saveSceneAsLevel` carries the flag
		// forward rather than publishing — a privacy promise may not be broken as a side
		// effect of the dialog you get for opening something else.
		const published = await publishCurrentIfChanged({ force: true });
		if (published) showToast(`Saved a version of "${here}" first`);
		// 141.2: "Save and open" whose save did not go through opens nothing
		else if (!(await saveSceneAsLevel(here, get(activeFolder) ?? null))) {
			showToast(`"${here}" could not be saved, so nothing was opened (the scene on screen is as it was).`);
			return false;
		}
	}
	return true;
}

/**
 * RESTORE AN EARLIER VERSION, and never over work that has no copy. The restore keeps the scene on
 * screen as a version first, but that step is skipped for a private scene, a loose file, a scene with
 * no name, a guest, and when the write fails: the load then replaced unsaved work with nothing kept.
 * So the copy is tried here, and when the scene is STILL at risk afterwards the person is asked (the
 * same question every other scene open asks). A caller with nobody at a dialog (`ask: false`, the
 * connected AI's restore) gets 'unsaved' back instead and nothing is loaded.
 * @param {string} name @param {string} hash @param {{ask?: boolean}} [opts]
 * @returns {Promise<boolean | 'unsaved'>} true = restored; false = cancelled or could not be opened
 */
export async function restoreVersionGuarded(name, hash, opts = {}) {
	try {
		await publishCurrentIfChanged({ force: true });
	} catch {
		/* the question below covers a copy that could not be written */
	}
	if (sceneAtRisk()) {
		if (opts.ask === false) return 'unsaved';
		if (!(await guardSceneReplace(`${name} (earlier version)`))) return false;
	}
	return restoreSceneVersion(name, hash);
}

/**
 * R22 round 35 — GO TO THE SCENE A PEER IS STANDING IN, extracted from the peers popup so
 * the grant toast ("they shared it — Go to") runs the SAME guarded path rather than a
 * second copy of it. The guard is the reason: two callers, one copy.
 *
 * HASH FIRST, name as the fallback. The row carries the exact hash they loaded, which is
 * the world in front of them; `travelToScene` resolves the NAME through the manifest
 * pointer, which can be NEWER than the version they are looking at.
 *
 * THE TIMEOUT WRAPS THE CALL SITE, never `resolveLevelItem`: travel WATCHES for the bytes
 * by design (the LUT rule) and must keep watching — this only stops the UI pretending
 * nothing happened while that fetch runs, and says as much.
 * @param {string} peerId
 * @param {() => void} [onGo] run after the guard is answered and before travel starts —
 *   the popup closes itself here, so cancelling leaves the list exactly where it was
 * @returns {Promise<boolean>} did we start travelling
 */
export async function travelToPeerScene(peerId, onGo) {
	/** @type {any} */
	const row = get(peerScenes)[peerId];
	const scene = row?.scene ?? '';
	if (!scene) return false;
	if (!(await guardSceneReplace(scene))) return false;
	try {
		onGo?.();
	} catch {}
	const travel = row.hash ? travelToLevel(row.hash, scene) : travelToScene(scene);
	const landed = await Promise.race([
		travel,
		new Promise((r) => setTimeout(() => r(null), 15000))
	]);
	if (landed === null)
		showToast(
			'Could not fetch "' + scene + '" from your peers yet. It will still open if the bytes arrive.'
		);
	return true;
}
