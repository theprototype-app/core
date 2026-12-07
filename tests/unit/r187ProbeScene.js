// @ts-nocheck
// r187-reds: one scene that touches every field r187's toJSON added (physical material with a
// film, a texture, a shadow-casting light), with fixed uuids so two three versions can be compared.
export function buildR187Probe(T, { diffuseRoughness } = {}) {
	const scene = new T.Scene();
	scene.uuid = 's';
	const tex = new T.DataTexture(new Uint8Array(16), 2, 2);
	tex.uuid = 't';
	tex.source.uuid = 'src';
	const m = new T.MeshPhysicalMaterial({ color: 0x336699, iridescence: 0.5, map: tex });
	m.uuid = 'm';
	if (Array.isArray(m.iridescenceThicknessRange)) m.iridescenceThicknessRange = [120, 380];
	else {
		m.iridescenceThicknessMinimum = 120;
		m.iridescenceThicknessMaximum = 380;
	}
	if (diffuseRoughness !== undefined) m.diffuseRoughness = diffuseRoughness;
	const mesh = new T.Mesh(new T.BoxGeometry(), m);
	mesh.uuid = 'mesh';
	mesh.geometry.uuid = 'g';
	const l = new T.DirectionalLight(0xffffff, 2);
	l.uuid = 'l';
	l.castShadow = true;
	l.target.uuid = 'lt';
	l.shadow.camera.uuid = 'c';
	scene.add(mesh, l);
	const j = scene.toJSON();
	for (const x of j.materials) delete x.attenuationDistance; // threeFixes' own older rule, not r187's
	return j;
}
