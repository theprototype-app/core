// prepare-at-once: A SHADOW THAT IS SWITCHED KEEPS ITS NODE until the pictures have the new value.
//
// three has ONE node per light for every program (AnalyticLightNode), and building a program for the light WITHOUT its
// shadow frees that node's shadow: the map, and one more on the node's version, which is part of the key of every
// program WITH the shadow (LightsNode.customCacheKey). render/lightArrival.js builds the programs without it while the
// pictures still show the shadow: the next picture asked for every program of the old set again (a stop of 2 s with
// hair), the preparation went on beside that and hit its limit. The other way round (shadow on) a picture that builds
// something meanwhile did the same to the new set. So the shadow is only laid ASIDE while a program
// without it is built (the ground's ShadowMaterial takes whatever shadow the node has: left in place, its program asked a
// point light for a target, threw, and the view stayed black), taken up again by the next program with it, and freed at
// the end of the switch.
import { whileSwitched } from '../render/lightSet.js';

const done = new WeakSet();

/** @param {any} W three/webgpu */
export function keepSwitchedShadows(W) {
	const P = W.AnalyticLightNode?.prototype;
	if (!P?.disposeShadow || done.has(P)) return;
	done.add(P);
	const free = P.disposeShadow;
	const setup = P.setupShadow;
	/** light node -> its shadow, laid aside @type {WeakMap<any, { shadowNode: any, shadowColorNode: any }>} */
	const aside = new WeakMap();
	const takeUp = (/** @type {any} */ node) => {
		const kept = aside.get(node);
		if (!kept || node.shadowNode) return;
		aside.delete(node);
		node.baseColorNode = node.colorNode;
		Object.assign(node, kept);
	};
	/** @this {any} */
	P.disposeShadow = function () {
		if (this.shadowNode === null) return;
		const end = () => {
			takeUp(this);
			if (!this.light.castShadow) free.call(this); // (else it was switched back meanwhile: it is needed)
		};
		if (!whileSwitched(this.light, this, end)) return free.call(this);
		aside.set(this, { shadowNode: this.shadowNode, shadowColorNode: this.shadowColorNode });
		this.shadowNode = this.shadowColorNode = null;
		this.colorNode = this.baseColorNode;
		this.baseColorNode = null;
	};
	/** @this {any} @param {any} builder */
	P.setupShadow = function (builder) {
		if (builder.renderer.shadowMap.enabled) takeUp(this);
		return setup.call(this, builder);
	};
}
