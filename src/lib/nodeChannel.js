// 108 clip-keys — a NODE CHANNEL: an authored track on a model's root that drives one of its NAMED NODES
// (a bone of a rig, a part of a parts model) instead of the root itself: `@<node name>/<channel>`, e.g.
// `@mixamorigRightArm/rot.x`. The keys live on the ROOT because a rig's inner uuids are this peer's own
// parse (the `rig` tool's rule): the root's uuid is the one every peer and every save agree on, and the
// node is found by NAME the way the clip mixer finds it (three's PropertyBinding.findNode).
//
// A pure leaf (no imports): animationPreview plays these, tpanim/clipKeysCore writes them. An older peer
// keeps the track as data (any channel string survives normalizeClip) and poses nothing from it.

const PREFIX = '@';

/** the channel string for `channel` (pos.x … scale.z) on the node called `node` @param {string} node @param {string} channel */
export function nodeChannel(node, channel) {
	return PREFIX + node + '/' + channel;
}

/** `{node, channel}` for a node channel, else null (the LAST `/` splits, so a node name may hold one)
 * @param {string} channel @returns {{node: string, channel: string} | null} */
export function parseNodeChannel(channel) {
	if (typeof channel !== 'string' || channel[0] !== PREFIX) return null;
	const cut = channel.lastIndexOf('/');
	if (cut < 2 || cut === channel.length - 1) return null;
	return { node: channel.slice(1, cut), channel: channel.slice(cut + 1) };
}

/** the transform channels a node channel may carry */
export const NODE_CHANNELS = ['pos.x', 'pos.y', 'pos.z', 'rot.x', 'rot.y', 'rot.z', 'scale.x', 'scale.y', 'scale.z'];
