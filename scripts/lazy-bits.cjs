// @ts-nocheck -- a build-time list; svelte-check has no node types here
// build-files-room (files: group, never add): SMALL LAZY MODULES OF ONE FEATURE THAT SHARE ONE FILE (the full build may hold 900,
// scripts/export-manifest.cjs). Unlike editor-bits (scripts/editor-bits.cjs) a player's /play may reach these, so a group holds
// one feature only: what asks for one member is about to need the others, and nothing else rides along.
//
// The rules for a member (tests/unit/lazyBits.test.js holds the first):
//   1. plain JS in src/lib whose top level only declares (the whole file runs with the first member asked for);
//   2. every static import of it is boot code, or a member of the same group (it brings no lazy code along);
//   3. no page boots it.
// export/portals stays out of 'export-run': an exported game fetches it as it runs.

const LAZY_BITS = {
	'export-run': ['export/checkCore', 'export/sceneChecks', 'export/sceneFacts', 'export/exportValidate', 'export/exportCore'],
	'game-shell-bits': ['playerBindings', 'gameMenusPlan', 'playJoins', 'saveSlots', 'play/playStatsCore'],
	'game-level-bits': ['gameLevels/objectEdit', 'gameLevels/hint', 'gameLevels/travel'],
	'ai-bits': ['ai/personAsk', 'ai/flowEditCore', 'ai/toolAnswer', 'ai/personToolNames', 'connector/peopleCore', 'agent/postShot', 'agent/postShotCore'],
	'model-edit-bits': ['glbEdit', 'download/glbEdit', 'modelClips', 'meshParts'],
	'rig-bits': ['rig/halfTracks', 'rig/weightsCore', 'rig/bonesCopies'],
	'shadow-bits': ['shadows/shadowLevelParams', 'shadows/contactShadows', 'render/lightNote'],
	'vector-in-bits': ['vector/vectorSvgSafety', 'vector/traceCore']
};

/** vite.config.ts `codeSplitting.groups[]` entries */
function lazyBitsGroups() {
	return Object.entries(LAZY_BITS).map(([name, files]) => ({
		name,
		priority: 50,
		includeDependenciesRecursively: true,
		test: new RegExp(`[\\\\/]src[\\\\/]lib[\\\\/](?:${files.map((f) => f.replace(/\//g, '[\\\\/]')).join('|')})\\.js$`)
	}));
}

module.exports = { LAZY_BITS, lazyBitsGroups };
