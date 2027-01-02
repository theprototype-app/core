// Multi-slot sessions (phase 50) on top of the autosave format. Each session
// stores its top-level objects as individual ObjectLoader jsons — that makes
// selective import trivial and full loads replicate per object. Loading with
// peers connected is a PROPOSAL: everyone gets an Accept/Decline toast and the
// load only applies when all connected peers accept (the apply then goes out
// through the normal clearscene/object messages).
//
// FORM-08 (2.2): this file is the one door the rest of the app imports; the code lives in four
// modules, a split with no change in behaviour: sessionFormat.js (store, payloads, storage, format and
// module checks), sessionZip.js (.zip export and import, file and object lists), sessionApply.js
// (applying a payload, the load proposal) and sessionHandshake.js (share-or-stash, the connect decision).
// The order below is the order the modules land in the boot chunk: measured, this one keeps the
// boot's gzip size where the single file had it (the opposite order cost about 0.25 KB).

export {
	UNNAMED_ROOM_TOKEN,
	registerWorldStatePush,
	localSceneCount,
	gateHolds,
	noteHandshakeDeferred,
	deferUntilShareChoice,
	connectDecisionApplies,
	applyAskKnown,
	pushOwnChanged,
	sendMissed,
	noteGuestToldByHost,
	forgetAnswered
} from './sessionHandshake.js';
export {
	applySession,
	keepLook,
	BACKUP_NOT_SAVED,
	requestLoadSession,
	countPayloadObjects,
	requestLoadPayload,
	applySessionProposal,
	noteSceneClearedBy,
	applySessionAnswer
} from './sessionApply.js';
export {
	exportSessionZip,
	readSessionZip,
	importSessionZip,
	sessionFileList,
	sessionLibraryTree,
	importSessionFiles,
	sessionFilePayload,
	sessionObjectList,
	importObjects
} from './sessionZip.js';
export {
	sessions,
	viewportThumbnail,
	loadSessions,
	buildSessionPayload,
	buildSelectionPayload,
	emptySessionPayload,
	saveSessionWithLibrary,
	restoreSessionLibrary,
	saveSession,
	getSession,
	deleteSession,
	renameSession,
	writeSessionLibrary,
	exportSession,
	SESSION_FORMAT,
	SESSION_FORMAT_MINOR,
	enableRequired,
	importSession,
	importSessionPayload
} from './sessionFormat.js';
