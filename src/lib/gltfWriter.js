// diet-2110: THREE'S glTF WRITER LOADS WHEN SOMETHING IS WRITTEN, never with a page's boot (36 KB raw that a player who
// never shares or exports a model has no use for). A LEAF: it imports nothing of the app.
//
// The writer reads the scene AS IT STANDS when parse() is called, and every caller parks moving objects first. So a
// caller waits for the load BEFORE it parks and reads, never between the two. It is fetched ahead of its use: by the
// editor in a quiet moment after its first picture (panelPrefetch.js, never /play), else with the first change
// (autosave) and when a connection opens (peerHandler), so the write a closing page makes starts at once.

/** @typedef {typeof import('three/addons/exporters/GLTFExporter.js').GLTFExporter} Writer */
/** @type {Writer | null} */
let Writer = null;
/** @type {Promise<Writer | null> | null} */
let loading = null;

/** Load the writer (once). Resolves null when its file cannot be fetched; the next call tries again. @returns {Promise<Writer | null>} */
export function loadGltfWriter() {
	if (Writer) return Promise.resolve(Writer);
	return (loading ??= import('three/addons/exporters/GLTFExporter.js').then(
		(m) => (Writer = m.GLTFExporter),
		() => (loading = null)
	));
}

/** Is the writer in memory? */
export const gltfWriterReady = () => !!Writer;

/** A new exporter. Throws when the writer is not loaded: wait for loadGltfWriter first. */
export function newGltfExporter() {
	if (!Writer) throw new Error('The glTF writer could not be loaded. Reload the app and try again.');
	return new Writer();
}
