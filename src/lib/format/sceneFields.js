// THE ONE TABLE of what a scene file holds at its top level (FORM-09, N4.7). Four readers:
//   - the session builder (sessions.buildSessionPayload / emptySessionPayload) writes a payload THROUGH it:
//     `writeSceneFields` puts the keys in this order, leaves an unset optional field out, and refuses a key
//     that has no row here, so a new field cannot be saved before it is listed;
//   - autosave writes its side fields through it too (the rows whose `autosave` is 'same'), and reads them
//     back by the same keys (`snapshotSceneFields`), so the two field lists cannot drift;
//   - the docs page SCENE-FORMAT.md is generated from it (npm run docs:scene-fields);
//   - tests/unit/sceneFields.test.js holds the above: the page, the save corpus (every key of every file has
//     a row) and the two restore paths (each row's `restore` is called where a scene comes in).
//
// A row:
//   key      the top-level key of session.json
//   minor    the formatMinor the key came in with (0 = from before the number was counted)
//   write    'always' = every save has it | 'null' = always there, null when nothing is authored |
//            'set' = left out when nothing is authored (so a plain scene's file does not grow)
//   autosave 'same' = the crash-recovery snapshot carries the same value under the same key |
//            'own' = the snapshot keeps this in its own form (see the note) | 'no' = not in a snapshot (see the note)
//   owner    the module that makes and restores the value
//   restore  the function that takes it back in ('' = read in place, nothing to call)
//   what     one line for the docs page
//   note     why autosave differs, or who writes the key when the builder does not
//
// THE ORDER IS THE FILE'S KEY ORDER: append new rows where the builder should write them, and never
// reorder shipped ones (a re-save of an old scene would differ in bytes for no reason).
//
// A LEAF: imports nothing.

/**
 * @typedef {{ key: string, minor: number, write: 'always' | 'null' | 'set' | 'read', autosave: 'same' | 'own' | 'no',
 *   owner: string, restore: string, what: string, note?: string }} SceneField
 */

/** @type {readonly SceneField[]} */
export const SCENE_FIELDS = Object.freeze(
	/** @type {SceneField[]} */ ([
		{ key: 'id', minor: 0, write: 'always', autosave: 'no', owner: 'sessions.js', restore: '', what: 'A random id for this save. A file that is imported gets a new one.', note: 'a snapshot is one slot, it needs no id' },
		{ key: 'name', minor: 0, write: 'always', autosave: 'no', owner: 'sessions.js', restore: '', what: 'The scene name shown in lists.', note: 'the open scene keeps its name on the device' },
		{ key: 'createdAt', minor: 0, write: 'always', autosave: 'own', owner: 'sessions.js', restore: '', what: 'When it was saved, in milliseconds since 1970.', note: 'a snapshot stamps `ts`' },
		{ key: 'format', minor: 0, write: 'always', autosave: 'same', owner: 'format/upgrades.js', restore: '', what: 'The format number. It is 1 and stays 1; an app asks before opening a higher one.' },
		{ key: 'formatMinor', minor: 1, write: 'always', autosave: 'same', owner: 'format/upgrades.js', restore: '', what: 'The additive revision inside the format. Absent means 0. The upgrade steps read it when a scene is opened.' },
		{ key: 'appVersion', minor: 0, write: 'always', autosave: 'same', owner: 'version.js', restore: '', what: 'The app version that wrote the file. For display only.' },
		{ key: 'gameId', minor: 0, write: 'set', autosave: 'no', owner: 'gameIdentity.js', restore: 'noteLoadedGame', what: 'The published game this scene is, when it is one.', note: 'the open scene keeps its game identity on the device' },
		{ key: 'parentGameId', minor: 0, write: 'set', autosave: 'no', owner: 'gameIdentity.js', restore: 'noteLoadedGame', what: 'The game this scene was remixed from.', note: 'as gameId' },
		{ key: 'template', minor: 0, write: 'set', autosave: 'no', owner: 'gameIdentity.js', restore: 'noteLoadedGame', what: 'The template this scene started from.', note: 'as gameId' },
		{ key: 'count', minor: 0, write: 'always', autosave: 'own', owner: 'sessions.js', restore: '', what: 'How many top-level objects the scene has, for lists.', note: 'a snapshot keeps the count in `objects`' },
		{ key: 'thumbnail', minor: 0, write: 'null', autosave: 'no', owner: 'sessions.js', restore: '', what: 'A small picture of the scene as a data URL, or null.', note: 'nobody sees a snapshot in a list' },
		{ key: 'objects', minor: 0, write: 'always', autosave: 'own', owner: 'sessions.js', restore: 'parseCheckedObject', what: 'The top-level objects, each as three.js object JSON. A pristine kit piece is a short stub its pack fills in.', note: 'a snapshot holds the objects as one glTF in `scene`, with `multiMaterial`, `groups` and `lights` beside it for what glTF cannot carry' },
		{ key: 'animated', minor: 0, write: 'always', autosave: 'same', owner: 'animatedImports.js', restore: 'animatedImportsRestore', what: 'Imported models that carry their own animation, kept as their original bytes or as a reference to a file in the scene.' },
		{ key: 'animations', minor: 0, write: 'always', autosave: 'same', owner: 'animationPreview.js', restore: 'animationsRestore', what: 'The movements made in the Animation window, by object id: clips of keyed tracks.' },
		{ key: 'graphs', minor: 0, write: 'always', autosave: 'same', owner: 'flowStore.js', restore: 'restoreGraphs', what: 'Every node graph, by owner: `scene` for the scene graph, an object id for an object graph. Each is `{nodes, edges}`.' },
		{ key: 'nodeDefs', minor: 3, write: 'set', autosave: 'same', owner: 'nodes/library/convertStep.js', restore: '', what: 'The custom node definitions of a scene saved before 2.0. Read only: when the scene is opened each custom node becomes a code node (step U09) and the key is not written again.' },
		{ key: 'seed', minor: 7, write: 'set', autosave: 'same', owner: 'sessionSeed.js', restore: 'restoreSessionSeed', what: 'The number that random() in scene code rolls from, so every device and a reloaded save roll the same. Saved only when a node holds code.' },
		{ key: 'nodeLibrary', minor: 7, write: 'set', autosave: 'same', owner: 'nodes/library/libraryState.js', restore: 'mergeNodeLibrary', what: 'The library node modules the graphs use, by name and version: each holds its code and the hash its nodes pin. Saved only when a node uses one.' },
		{ key: 'nodes', minor: 0, write: 'read', autosave: 'same', owner: 'flowStore.js', restore: 'restoreGraphs', what: 'The scene graph nodes in a file from before `graphs`. Not written since 2.0; read only when `graphs` is absent.' },
		{ key: 'edges', minor: 0, write: 'read', autosave: 'same', owner: 'flowStore.js', restore: 'restoreGraphs', what: 'The scene graph edges in a file from before `graphs`, as `nodes`.' },
		{ key: 'shaderGraphs', minor: 0, write: 'always', autosave: 'same', owner: 'shaderGraph.js', restore: 'shaderGraphsRestore', what: 'The shader graphs, by object id.' },
		{ key: 'annotations', minor: 0, write: 'always', autosave: 'same', owner: 'annotationsHandler.js', restore: 'annotationsRestore', what: 'Drawings and notes placed in the scene.' },
		{ key: 'joints', minor: 0, write: 'always', autosave: 'same', owner: 'joints.js', restore: 'jointsRestore', what: 'Physics joints between two objects: welds, hinges, ropes.' },
		{ key: 'post', minor: 0, write: 'null', autosave: 'same', owner: 'scenePost.js', restore: 'scenePostRestore', what: 'The look of the picture (post effects), or null for none.' },
		{ key: 'environment', minor: 0, write: 'set', autosave: 'same', owner: 'environment.js', restore: 'environmentRestore', what: 'Sky, fog, exposure and the extra lights, when they are not the default.' },
		{ key: 'physics', minor: 0, write: 'set', autosave: 'same', owner: 'scenePhysics.js', restore: 'scenePhysicsRestore', what: 'Gravity, the Play settings (walker, eye height, start view) and whether the simulation starts on load.' },
		{ key: 'music', minor: 0, write: 'set', autosave: 'no', owner: 'sceneMusic.js', restore: 'musicRestore', what: 'The shared music track.', note: 'it would start sound on a reload' },
		{ key: 'soundEdits', minor: 0, write: 'set', autosave: 'same', owner: 'soundEdits.js', restore: 'soundEditsRestore', what: 'Trims of the sounds in the scene.' },
		{ key: 'bake', minor: 0, write: 'set', autosave: 'same', owner: 'sceneBake.js', restore: 'sceneBakeRestore', what: 'The baked light record.' },
		{ key: 'embed', minor: 0, write: 'set', autosave: 'same', owner: 'embedHook.js', restore: 'embedRestore', what: 'What a page that embeds the scene may read and call.' },
		{ key: 'transport', minor: 0, write: 'set', autosave: 'same', owner: 'musicClock.js', restore: 'transportRestore', what: 'The music clock settings: tempo, swing, loop length.' },
		{ key: 'patch', minor: 0, write: 'set', autosave: 'same', owner: 'audioPatch.js', restore: 'patchRestore', what: 'The audio cables between objects.' },
		{ key: 'modules', minor: 0, write: 'set', autosave: 'no', owner: 'moduleRequirements.js', restore: 'rememberSceneModules', what: 'The modules the scene needs, each `{id, version}`.', note: 'a snapshot is restored on the device that wrote it, where the modules already are' },
		{ key: 'hud', minor: 0, write: 'null', autosave: 'same', owner: 'hudDocs.js', restore: 'hudDocsRestore', what: 'The on-screen interface documents, or null for none.' },
		{ key: 'game', minor: 0, write: 'null', autosave: 'same', owner: 'gameState.js', restore: 'gameStateRestore', what: 'The game shell (score, lives, rounds), or null for none.' },
		{ key: 'sequences', minor: 2, write: 'set', autosave: 'same', owner: 'sequences.js', restore: 'sequencesRestore', what: 'The Timeline sequences.' },
		{ key: 'scenePanels', minor: 8, write: 'set', autosave: 'same', owner: 'scenePanels.js', restore: 'scenePanelsRestore', what: 'The scene panels: tool windows made for this scene, each a layout, its values and a script.' },
		{ key: 'chats', minor: 0, write: 'set', autosave: 'same', owner: 'chat/tpchatStore.js', restore: 'chatsRestore', what: 'The AI conversations kept with the scene. Left out of a download or a published copy unless the author includes them.' },
		{ key: 'chatRefs', minor: 0, write: 'set', autosave: 'same', owner: 'chat/tpchatStore.js', restore: 'chatsRestore', what: 'The pictures kept from those conversations.' },
		{ key: 'camera', minor: 0, write: 'null', autosave: 'own', owner: 'startView.js', restore: 'beginStartView', what: 'The opening view `{position, target}`: the start view set by the author, else where the camera was at the save.', note: 'a snapshot keeps where the camera was, under the same key' },
		{ key: 'workspace', minor: 0, write: 'null', autosave: 'same', owner: 'editResume.js', restore: 'applyEditResume', what: 'Where the author left off: the selection and an open edit session. Null for none.' },
		{ key: 'flowViews', minor: 0, write: 'set', autosave: 'same', owner: 'flowView.js', restore: 'restoreGraphs', what: 'Where each graph was left in the node editor (pan and zoom).' },
		{ key: 'chat', minor: 0, write: 'set', autosave: 'no', owner: 'sessions.js', restore: 'mergeChatHistory', what: 'The session chat, in a scene stored on the device only. Never in a file.', note: 'written when a session is stored, not by the builder' },
		{ key: 'library', minor: 0, write: 'set', autosave: 'no', owner: 'sessions.js', restore: '', what: 'The Explorer library, in a save that asks for it.', note: 'written by the save that includes the library, not by the builder' },
		{ key: 'sharedGeometries', minor: 4, write: 'set', autosave: 'no', owner: 'sharedGeometry.js', restore: 'inflateSharedGeometries', what: 'Meshes that repeat in the file, saved once. They are put back where they were used when the file is opened.', note: 'written by the file writer; a payload in memory never has it' },
		{ key: 'sharedPictures', minor: 9, write: 'set', autosave: 'no', owner: 'sharedPictures.js', restore: 'inflateSharedPictures', what: 'Pictures that repeat in the file, saved once. They are put back where they were used when the file is opened.', note: 'written by the file writer and the stored sessions; a payload in memory never has it' }
	]).map((row) => Object.freeze(row))
);

const BY_KEY = new Map(SCENE_FIELDS.map((row) => [row.key, row]));

/** the row of a key, or undefined @param {string} key */
export function sceneField(key) {
	return BY_KEY.get(key);
}

/** the keys a target writes, in file order @param {'scene' | 'autosave'} [target] */
export function sceneFieldKeys(target = 'scene') {
	return SCENE_FIELDS.filter((row) => target === 'scene' || row.autosave === 'same').map((row) => row.key);
}

/**
 * Write values as a scene payload (or as a snapshot's side fields): the table's key order, an unset
 * optional field left out, a 'null' field written as null when unset. A value whose key has no row
 * throws: list the field in SCENE_FIELDS first. For 'autosave', a row that a snapshot does not carry
 * the same way is skipped whatever was given.
 * @param {'scene' | 'autosave'} target
 * @param {Record<string, any>} values
 * @returns {Record<string, any>}
 */
export function writeSceneFields(target, values) {
	for (const key of Object.keys(values)) if (!BY_KEY.has(key)) throw new Error('scene field "' + key + '" has no row in SCENE_FIELDS (format/sceneFields.js)');
	/** @type {Record<string, any>} */
	const out = {};
	for (const row of SCENE_FIELDS) {
		if (target === 'autosave' && row.autosave !== 'same') continue;
		if (row.write === 'read') continue; // a key older files hold: read on load, never written
		const value = values[row.key];
		const unset = value === undefined || value === null;
		if (row.write === 'null') {
			if (row.key in values) out[row.key] = unset ? null : value;
		} else if (!unset) out[row.key] = value;
	}
	return out;
}

/**
 * The side fields of an autosave snapshot, as a scene payload with no objects: what the upgrade steps
 * run over when a snapshot is restored (format/upgrades.upgradeSnapshotFields).
 * @param {any} snapshot
 * @returns {Record<string, any>}
 */
export function snapshotSceneFields(snapshot) {
	/** @type {Record<string, any>} */
	const out = { objects: [] };
	for (const key of sceneFieldKeys('autosave')) if (snapshot?.[key] !== undefined) out[key] = snapshot[key];
	return out;
}

/** a table cell @param {string} text */
const cell = (text) => String(text).replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');
const WRITTEN = { always: 'always', null: 'always (null when unset)', set: 'when set', read: 'no (older files only)' };

/** The docs table, one row per field (SCENE-FORMAT.md holds it between its markers). @returns {string} */
export function renderSceneFieldTable() {
	const lines = ['| key | written | since | what | in a crash-recovery snapshot |', '|---|---|---|---|---|'];
	for (const row of SCENE_FIELDS) {
		const snap = row.autosave === 'same' ? 'the same' : (row.autosave === 'own' ? 'own form: ' : 'no: ') + (row.note ?? '');
		lines.push('| `' + row.key + '` | ' + WRITTEN[row.write] + ' | ' + (row.minor ? 'minor ' + row.minor : '') + ' | ' + cell(row.what) + ' | ' + cell(snap) + ' |');
	}
	return lines.join('\n');
}
