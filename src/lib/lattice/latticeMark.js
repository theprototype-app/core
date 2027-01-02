// 111 DEFORM — "something that can carry a lattice changed": one flag, no imports, so history, autosave and the
// appliers can raise it without reaching the runtime (three, materials). The runtime takes it once a frame, before
// the frame is drawn, and looks for lattices that appeared or went: that is what makes a loaded, restored or
// arriving object deformed on the first frame it is drawn.

let dirty = true;

/** A load, an arriving or restored object, an applier that wrote `userData.lattice`: rescan on the next frame. */
export function markLatticesDirty() {
	dirty = true;
}

/** The runtime's read: was it raised since the last frame? Clears it. */
export function takeLatticesDirty() {
	const was = dirty;
	dirty = false;
	return was;
}
