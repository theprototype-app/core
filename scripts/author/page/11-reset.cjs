// In-page section "reset" of the author build. It runs INSIDE the app page: index.cjs sends its
// source text there, so it may use only its own locals and the shared bag `c` (no require, no outer names).
module.exports = async function sectionReset(c) {
	const { s, bytes, thumb, thumbError } = c;
	// leave no look or rule behind for the next def — a leaked sky or gravity is
	// exactly the bug A6 exists to fix, and it would be baked into the next scene
	s.commandsHandler.sceneCommand('/clear all');
	// 30 author-kit: the FULL reset — setEnvironment('studio') keeps a custom payload
	// in the state, and environmentSnapshot would then save it into the NEXT def
	s.environment.environmentRestore(null, false);
	s.scenePhysics.resetSceneGravity();
	s.restoreGraphs({});
	// B8: every singleton a game def can now set — a null/empty restore is the
	// documented "back to defaults" for each of them, so the next def starts clean
	s.scenePhysics.scenePhysicsRestore(null, false);
	if (s.hudDocs) s.hudDocs.hudDocsRestore({}, true, false);
	if (s.shaderGraph) s.shaderGraph.shaderGraphsRestore({}, true);
	// a null restore is a no-op for post (the look would ride into every later def): no stacks = none
	if (s.scenePost) s.scenePost.scenePostRestore({ stacks: {} }, false);
	if (s.gameState) s.gameState.gameStateRestore(null, false);
	// 28-G: the clips and the track slot too (the Explorer keeps the bytes — it is a
	// library, and the hash dedupes a re-run; nothing of it reaches the next def)
	if (s.animationPreview) s.animationPreview.animationsRestore({}, false);
	if (s.sceneMusic) s.sceneMusic.musicRestore(null, false);
	// as text: a scene of some MB as a list of numbers is too much for the driver to carry over
	let text = '';
	for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
	return { bytes: btoa(text), thumb, thumbError };
};
