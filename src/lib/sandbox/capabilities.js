// 116 (community library): THE CAPABILITY TABLE. One row for every `__host` op a guest can call, every
// name behind a dispatching op (`api.<name>`, `this.<name>`), and every kit piece reachable through
// `kit.<piece>`. Each row carries the verdict for code that was NOT made on this device ("foreign":
// a kit, a peer's edit, an opened file, a play link; see madeHere.js).
//
// NO DEFAULT ALLOW. A name without a row is refused for foreign code, and tests/unit/capabilities.test.js
// goes red when an op, an api name, a context member or a kit piece exists without a row, so a new host
// function cannot reach foreign code by being forgotten here.
//
// A LEAF: no imports, no DOM, no stores.

/** @typedef {'allow' | 'cap' | 'refuse'} Verdict */
/** @typedef {{foreign: Verdict, cap?: string}} CapabilityRow */

/** the caps a row may name (the enforcing code reads these, the table only names them) */
export const CAPS = Object.freeze({
	/** only while the scene is in Play */
	play: 'play',
	/** reads and edits stay inside the code's own placed group (a kit) or the scene it came with */
	group: 'group',
	/** a storage namespace the HOST derives per item, never the shared one, at most STORAGE_BYTES */
	storage: 'storage',
	/** messages to the code's own copies on peers, at most MESSAGES_PER_SECOND */
	messages: 'messages',
	/** session ids and shown names only, nothing from the account */
	session: 'session',
	/** only after the person pressed Allow for that panel (the existing panel question) */
	panelAllow: 'panelAllow'
});

/** what one item's foreign code may store on this device (bytes of JSON text) */
export const STORAGE_BYTES = 256 * 1024;
/** how many messages one item's foreign code may send to its peers' copies per second */
export const MESSAGES_PER_SECOND = 20;

// Each row's reason is the comment after it, not a string: the table rides the play boot, the reasons do not.
// tests/unit/capabilities.test.js reads the comments and fails a row without one.
/** @param {Verdict} foreign @param {string} [cap] @returns {CapabilityRow} */
const row = (foreign, cap) => Object.freeze(cap ? { foreign, cap } : { foreign });
const allow = () => row('allow');
const cap = (/** @type {string} */ c) => row('cap', c);
const refuse = () => row('refuse');

/** @type {Readonly<Record<string, CapabilityRow>>} */
export const CAPABILITIES = Object.freeze(
	Object.assign(Object.create(null), {
		// ---- the bridge itself ------------------------------------------------------------------------
		hfn: allow(), // calls a handle an allowed op handed out; nothing else is ever a handle

		// ---- Script nodes and library nodes (sandbox/scripts.js ops) -------------------------------------
		'script.bones': allow(), // the bones of the object the node is wired to
		'script.ik': allow(), // pure maths on those bones
		'script.ud': allow(), // a copy of the wired object's own data
		'script.mat': allow(), // a copy of the wired object's own material values
		'script.api': allow(), // dispatch only: each name has its own row
		'script.api.version': allow(), // a number
		'script.api.self': allow(), // the node's own id
		'script.api.stamp': allow(), // the pulse stamp of one of its own inputs
		'script.api.object': cap(CAPS.group), // an object view by id or name
		'script.api.raycast': cap(CAPS.group), // a ray against the scene: hits outside its group answer as a plain surface
		'script.api.ground': cap(CAPS.group), // the ground height under a point
		'script.api.motion': cap(CAPS.group), // the motion of an object
		'script.api.keys': cap(CAPS.play), // keys held, in Play only: never typing outside Play
		'script.api.spawn': cap(CAPS.group), // spawn commands land inside its own group

		// ---- behaviours (sandbox/behaviours.js ops, behaviours/core.js context) ---------------------------
		'behaviour.ctx': allow(), // dispatch only: each member has its own row
		'behaviour.kit': allow(), // dispatch only: each piece has its own row
		'behaviour.kitShape': allow(), // the names of the kit face, no values from the person
		'behaviour.ctx.id': allow(), // its own id
		'behaviour.ctx.params': allow(), // its own parameters
		'behaviour.ctx.state': allow(), // its own replicated state
		'behaviour.ctx.object': cap(CAPS.group), // the object it sits on
		'behaviour.ctx.kit': allow(), // the kit face (rows below)
		'behaviour.ctx.after': allow(), // a timer on the session clock
		'behaviour.ctx.cancel': allow(), // cancels its own timer
		'behaviour.ctx.rand': allow(), // the shared random stream
		'behaviour.ctx.randInt': allow(), // the shared random stream
		'behaviour.ctx.pick': allow(), // the shared random stream
		'behaviour.ctx.now': allow(), // the session clock
		'behaviour.ctx.log': allow(), // a console line on this device
		'behaviour.ctx.isAuthority': allow(), // one boolean about the session
		'behaviour.ctx.me': cap(CAPS.session), // this tab's session id: not the account, not the handle
		'behaviour.ctx.players': cap(CAPS.session), // session ids and the names shown in the session: nothing from the account
		'behaviour.ctx.findAll': cap(CAPS.group), // objects by name pattern
		'behaviour.ctx.find': cap(CAPS.group), // one object by name pattern
		'behaviour.ctx.emit': cap(CAPS.messages), // fires its own declared output; the pulse replicates

		// ---- kit pieces (kit/index.js KIT_PIECES) ------------------------------------------------------
		'kit.rules': allow(), // reach, jump and bounds of the game it belongs to
		'kit.round': cap(CAPS.messages), // the round phase, replicated
		'kit.levels': cap(CAPS.storage), // level table and per-device progress, in its own namespace
		'kit.score': cap(CAPS.storage), // scores, and a device best in its own namespace
		'kit.pickups': cap(CAPS.group), // pickups among its own objects
		'kit.starts': cap(CAPS.group), // start points among its own objects
		'kit.race': cap(CAPS.storage), // gates and laps, and a device best time in its own namespace
		'kit.chase': cap(CAPS.messages), // a wall behind the players, replicated
		'kit.spawner': cap(CAPS.group), // entities it spawned itself
		'kit.health': cap(CAPS.group), // hit points on its own entities
		'kit.mover': cap(CAPS.group), // steering of its own entities
		'kit.storage': cap(CAPS.storage), // the kit's saved values: a namespace per item, never the shared one
		// an ENGINE piece (behaviours/engines.js) lent by an OFFICIAL module: built into the app, or a running copy that
		// passed the official check (sandbox/behaviours.js pieceKey). A piece any other module lends has no row. The
		// underscore keeps the key apart from every piece name (kit/spec.js: lowercase letters and digits).
		'kit.official_engine': cap(CAPS.group), // a game module's engine (ball, putter, board): scene-wide, so a kit's code may not use it

		// ---- HUD code (sandbox/hud.js) -----------------------------------------------------------------
		'hud.measure': allow(), // the width of a text in a font
		'hud.render': cap(CAPS.play), // drawn through sanitize.js on the play surface, in Play only

		// ---- scene panel scripts (sandbox/panels.js) -----------------------------------------------------
		'panel.find': cap(CAPS.panelAllow), // an object view, after the person's Allow for that panel
		'panel.selected': cap(CAPS.panelAllow), // the selection, after the person's Allow for that panel

		// ---- things that have NO op, written down so nobody adds one for foreign code -------------------
		'none.account': refuse(), // the person, their account, handle, sign-in or cloud saves
		'none.files': refuse(), // files, the Explorer, other scenes, autosaves
		'none.network': refuse(), // fetch, sockets, links opened, any URL
		'none.clipboard': refuse(), // the clipboard
		'none.panels': refuse(), // other panels, their values, the app's own windows
		'none.input': refuse(), // keyboard, pointer, microphone or camera outside Play
		'none.settings': refuse(), // settings, grants, permissions and consent answers
		'none.ai': refuse() // the connected AI, its chats and its tools
	})
);

/** calls into official engine pieces, per guest, per second (a frame-rate game needs ~60; a loop that sends to peers does not get further) */
export const ENGINE_CALLS_PER_SECOND = 240;

/** the row an official module's engine piece is read by (see the table) */
export const OFFICIAL_ENGINE_KEY = 'kit.official_engine';

/** @param {string} key @returns {CapabilityRow | null} */
export const capabilityRow = (key) => (Object.prototype.hasOwnProperty.call(CAPABILITIES, key) ? CAPABILITIES[key] : null);

/**
 * The verdict for one capability. Code made here keeps what it has today; foreign code gets the row's
 * verdict, and `refuse` when there is no row.
 * @param {string} key @param {boolean} foreign @returns {Verdict}
 */
export function verdictFor(key, foreign) {
	const r = capabilityRow(String(key));
	if (!foreign) return 'allow';
	return r ? r.foreign : 'refuse';
}

/** the cap a row names, '' when it has none or does not exist @param {string} key */
export const capOf = (key) => capabilityRow(String(key))?.cap ?? '';

/** may foreign code use this at all (allow or allow with a cap)? @param {string} key */
export const foreignMay = (key) => verdictFor(key, true) !== 'refuse';

/** the words a refusal throws inside the guest @param {string} what */
export const refusalText = (what) => what + ' is not available to code that was not made on this device';
