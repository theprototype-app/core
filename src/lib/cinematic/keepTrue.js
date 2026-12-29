/** The programs of the Cinematic view, made in steps beside the drawing. three takes a program's key BEFORE it is made and
 * stores it under that key AFTER, a few pictures later. What it is made from can change in between (a coat of fur is grown
 * again, an object gets wet): that program was half the old thing and half the new, and everything with the same key drew
 * with it until the view closed. So what changed on the way is made once more, in one piece, and only a program that still
 * fits its key is stored. @param {any} nodes three's NodeManager */
export function keepTrue(nodes) {
	const make = nodes?.getForRender;
	const store = nodes?.nodeBuilderCache;
	if (!make || !store) return;
	nodes.madeAgain = nodes.dropped = 0; // both stay 0 while nothing is changed
	/** what a program is made from and its key says too little of @param {any} o a render object */
	const partsOf = (o) => [o.object.geometry, o.geometry.index, o.object.skeleton, o.material.version, o._sourceMaterial?.version, ...Object.entries(o.geometry.attributes).flat()];
	nodes.getForRender = function (/** @type {any} */ o, /** @type {any} */ pause = null) {
		const mine = nodes.get(o);
		const key = nodes.getForRenderCacheKey(o);
		// in one piece nobody comes in between: that way is three's own, untouched
		if (!pause || mine.nodeBuilderState !== undefined || store.has(key)) return make.call(nodes, o, pause);
		const before = partsOf(o);
		const fits = () => o.getCacheKey() === key;
		const fitted = fits();
		const drop = (/** @type {any} */ made) => {
			if (store.get(key) === made) store.delete(key), nodes.dropped++;
		};
		return make.call(nodes, o, pause).then((/** @type {any} */ state) => {
			const after = partsOf(o);
			if (fitted && before.length === after.length && before.every((x, i) => x === after[i]) && fits()) return state;
			drop(state);
			nodes.madeAgain++;
			state.usedTimes--;
			mine.nodeBuilderState = undefined;
			const still = fits();
			const again = make.call(nodes, o); // in one piece, so never a third time
			if (!still) drop(again); // what is left of it is nobody else's
			return again;
		});
	};
	const remove = nodes.delete;
	nodes.delete = function (/** @type {any} */ o) {
		if (!o.isRenderObject) return remove.call(nodes, o);
		// three empties the place of its key with the last user of a program, also when another one is stored there by now
		const [key, own] = [nodes.getForRenderCacheKey(o), nodes.get(o).nodeBuilderState];
		const other = store.get(key);
		const out = remove.call(nodes, o);
		if (other && other !== own) store.set(key, other);
		return out;
	};
}

/**
 * three keys every lit program by its lights IN SCENE ORDER, though it builds them sorted by id: a light that only moved in
 * the scene (one that leaves is drawn a moment longer from another place, lightSet.js) made every program anew.
 * @param {any} lighting the renderer's `lighting`
 */
export function lightsInOneOrder(lighting) {
	const makeNode = lighting.createNode;
	lighting.createNode = function (/** @type {any[]} */ ...a) {
		const node = makeNode.apply(lighting, a), set = node.setLights;
		node.setLights = (/** @type {any[]} */ lights) => set.call(node, lights.sort((p, q) => p.id - q.id));
		return node;
	};
}
