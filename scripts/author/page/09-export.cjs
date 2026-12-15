// In-page section "export" of the author build. It runs INSIDE the app page: index.cjs sends its
// source text there, so it may use only its own locals and the shared bag `c` (no require, no outer names).
module.exports = async function sectionExport(c) {
	const { s, d, music, sounds, group } = c;
	// 2.0 TEMP-17: the builders put their graphs in past the door (restoreGraphs), so a def that still
	// writes Math / Compare / Gate / Select / Map Range / Random graph nodes is saved here the way the
	// app saves it after opening it: library instances and one copy of each module in nodeLibrary
	const payload = (await s.nodeLibrary.ensureCodeNodes()).convertPayload(s.sessions.buildSessionPayload(d.title));
	// TEMP-01: THE FILE, as it will be written, whatever made its graphs (the def, agentSteps, a
	// module's seed): every library instance has its module in the file's own nodeLibrary and
	// every code node resolves, else nothing is written. An old value node that came from
	// outside the def's graphs is reported (the def's own were converted above).
	{
		const fileNodes = Object.values(payload.graphs ?? {}).flatMap((g) => g?.nodes ?? []);
		const isModule = (n) => n.type === 'script' && (n.data?.use || /^\s*(?:\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*export\s+default\s+node\s*\(/.test(n.data?.code ?? ''));
		const OLD_VALUE = ['math', 'compare', 'gate', 'select', 'maprange', 'random'];
		const old = fileNodes.filter((n) => OLD_VALUE.includes(n.type));
		if (old.length) console.log('[library] ' + d.slug + ': WARN ' + old.length + ' old value node(s) in the file came from outside the def (' + old.slice(0, 5).map((n) => n.type + ' ' + n.id).join(', ') + ')');
		if (fileNodes.some(isModule)) {
			const cn = await s.nodeLibrary.ensureCodeNodes();
			for (const n of fileNodes.filter(isModule)) {
				if (n.data.use && !Object.hasOwn(payload.nodeLibrary ?? {}, n.data.use)) throw new Error(d.slug + ': node ' + n.id + ' pins ' + n.data.use + ', which the file does not embed');
				const r = cn.resolveCodeNode(n.data);
				if (!r?.ok) throw new Error(d.slug + ': node ' + n.id + ' does not run: ' + (r?.reason || 'not resolved'));
			}
		}
	}
	// 28-G: a def with music exports WITH assets — the track rides the .tpscene
	// (sceneAssetList lists the music hash and the Sound node's, one blob for both)
	const bytes = await s.sessions.exportSessionZip(payload, { assets: !!music || sounds.length > 0, packs: false, flow: true });

	// fitted offscreen thumbnail — the sessions.js renderSceneThumbnail
	// approach at card size (480x270 webp).
	// 30 author-kit P2: THE CARD LOOKS LIKE THE GAME. It used to light the scene with a
	// private hemisphere + directional pair on a fixed grey, which is why a sunset game
	// read as a grey box. Now it renders with the scene's OWN look: the live background
	// (flat colour or the gradient texture), its fog, the environment rig cloned from the
	// scene root (hemi + sun + shadow catcher / ground + extra env lights, at the
	// intensities the viewport uses) and the authored lights; the private pair is the
	// fallback ONLY when the scene has no light at all. Shadows on (PCF). Tone mapping
	// follows the post stack's Tone mapping curve when it has one, else the renderer's
	// own ACES Filmic — what a play-mode frame shows — at the environment's exposure.
	// The camera is `thumb.camera`, else `view`, else a 3/4 framing of the CONTENT: the
	// objects' bounds without the camera markers and without floor-like slabs (a 30x40 m
	// ground framed whole leaves every game piece a speck — the 1690-byte Waves card).
	// 40 F14: every level of a FALLBACK LOD group, built now (levels are built when a pick
	// first wants one), so the card can draw each object's finest real model
	/** @type {{uuid: string, tree: any, world: any}[]} */
	const fallbackSubs = [];
	{
		/** @type {any[]} */
		const roots = [];
		group.traverse((/** @type {any} */ n) => {
			if (n.userData?.lod?.fallback) roots.push(n);
		});
		for (const r of roots) s.lodGroup.buildAllLevels(r.uuid);
		const until = Date.now() + 45000;
		while (roots.length && Date.now() < until) {
			const pending = roots.some((r) => (s.lodGroup.lodGroupInfo(r.uuid)?.levels ?? []).some((/** @type {any} */ l, /** @type {number} */ i) => i > 0 && (l.status === 'loading' || l.status === 'idle')));
			if (!pending) break;
			await new Promise((ok) => setTimeout(ok, 250));
		}
		for (const r of roots) {
			const trees = s.lodTrees.lodTreesOf(r);
			if (!trees.length) {
				console.log('  WARN lod fallback: no model built for "' + r.name + '" (the card shows its stand-in)');
				continue;
			}
			// the finest = the most triangles
			/** @param {any} t */
			const tris = (t) => {
				let n = 0;
				t.traverse((/** @type {any} */ o) => {
					if (o.isMesh) n += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3;
				});
				return n;
			};
			const tree = trees.reduce((a, b) => (tris(b) > tris(a) ? b : a));
			r.updateWorldMatrix(true, false);
			fallbackSubs.push({ uuid: r.uuid, tree, world: r.matrixWorld.clone() });
		}
	}
	Object.assign(c, { payload, bytes, fallbackSubs });
};
