// ONE DRAW PER VR PANEL. A panel is a tree of 50 to 100 small parts (plates, icons, words), and a headset pays for every
// drawn part, twice (once an eye). The parts stay where they are: the laser, hover, the tour and the suites find them by
// name as before. Only their DRAWING moves into one mesh. A part that changes rewrites its own corners; parts that come, go
// or move in depth make the mesh anew. Same look: plates keep their
// colour and see-through, icons their own mip levels (a layer each), words the same distance-field formula as troika's.
// What it cannot draw alike (another material or picture, curved, clipped or stroked words) goes on drawing itself.
import * as THREE from 'three';

const ICON = 128; // icons.js draws every icon at this size
/** @type {THREE.DataArrayTexture | null} */ let icons = null;
/** @type {Map<any, number>} icon texture -> layer */
const layers = new Map();

/** icon pictures read back so far, and the ms that took (a canvas on the graphics card can be slow to read) */
const read = { icons: 0, ms: 0 };
/** @type {Map<string, {ms: number, icons: number, iconMs: number}>} panel name -> its first build since the page loaded */
const firsts = new Map();

/** The layer an icon picture is in. @param {any} map */
function layerOf(map) {
	const known = layers.get(map);
	if (known !== undefined) return known;
	const n = layers.size;
	const one = ICON * ICON * 4;
	if (!icons || n >= icons.image.depth) {
		const data = new Uint8Array(one * Math.max(16, n * 2));
		if (icons) data.set(/** @type {any} */ (icons.image.data)), icons.dispose();
		icons = new THREE.DataArrayTexture(data, ICON, ICON, data.length / one);
		icons.colorSpace = map.colorSpace;
		icons.anisotropy = map.anisotropy;
		icons.minFilter = THREE.LinearMipmapLinearFilter;
		icons.magFilter = THREE.LinearFilter;
		icons.generateMipmaps = true;
		for (let k = 0; k < n; k++) icons.addLayerUpdate(k); // once one layer is named, only named ones are sent
	}
	icons.addLayerUpdate(n);
	const t0 = performance.now();
	const px = map.image.getContext('2d').getImageData(0, 0, ICON, ICON).data;
	read.ms += performance.now() - t0;
	read.icons++;
	// a canvas is uploaded upside down (flipY), a layer is not
	for (let y = 0; y < ICON; y++) /** @type {any} */ (icons.image.data).set(px.subarray(y * ICON * 4, (y + 1) * ICON * 4), n * one + (ICON - 1 - y) * ICON * 4);
	icons.needsUpdate = true;
	layers.set(map, n);
	return n;
}

const PLATE = -1; // aPart.x: -1 a plate, -2 - n the icon in layer n, 0 and up a letter's place in the atlas

const VERTEX = `
attribute vec3 aUv; // z: how much nearer in depth, see letters()
attribute vec4 aPart; // x: see PLATE, yz: size of the letter, w: how far its outline reaches
uniform vec2 uAtlas;
uniform float uCell;
flat varying vec4 vPart;
flat varying vec3 vCell;
varying vec2 vPartUv;
`;
// the letter's cell in the atlas + its colour channel, as in troika's TextDerivedMaterial
const VERTEX_MAIN = `
vPart = aPart;
vPartUv = aUv.xy;
float cellAt = floor(aPart.x / 4.0), cols = uAtlas.x / uCell;
vCell = vec3(mod(cellAt, cols), floor(cellAt / cols), mod(aPart.x, 4.0));
`;
const FRAGMENT = `
uniform sampler2D uSdf;
uniform mediump sampler2DArray uIcons;
uniform vec2 uAtlas;
uniform float uCell;
uniform float uExponent;
flat varying vec4 vPart;
flat varying vec3 vCell;
varying vec2 vPartUv;
`;
const FRAGMENT_MAIN = `
vec2 dx = dFdx(vPartUv), dy = dFdy(vPartUv);
if (vPart.x < -1.5) {
	diffuseColor *= textureGrad(uIcons, vec3(vPartUv, -2.0 - vPart.x), dx, dy);
	if (diffuseColor.a == 0.0) discard;
} else if (vPart.x > -0.5) {
	float aa = length((abs(dx) + abs(dy)) * vPart.yz) * 0.5;
	vec2 at = clamp(vPartUv, 0.5 / uCell, 1.0 - 0.5 / uCell);
	vec4 four = textureLod(uSdf, (vCell.xy + at) * uCell / uAtlas, 0.0);
	float v = vCell.z < 0.5 ? four.r : vCell.z < 1.5 ? four.g : vCell.z < 2.5 ? four.b : four.a;
	float far = (1.0 - pow(2.0 * (v > 0.5 ? 1.0 - v : v), 1.0 / uExponent)) * max(vPart.y, vPart.z) * (v > 0.5 ? -1.0 : 1.0);
	far += length((vPartUv - at) * vPart.yz);
	float ink = smoothstep(vPart.w + aa, vPart.w - aa, far);
	if (ink == 0.0) discard;
	diffuseColor.a *= ink;
}
`;

function makeMaterial() {
	const material = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, forceSinglePass: true, side: THREE.DoubleSide });
	const uniforms = { uSdf: { value: null }, uIcons: { value: null }, uAtlas: { value: new THREE.Vector2(1, 1) }, uCell: { value: 1 }, uExponent: { value: 1 } };
	material.userData.uniforms = uniforms;
	material.onBeforeCompile = (shader) => {
		Object.assign(shader.uniforms, uniforms);
		shader.vertexShader = VERTEX + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>' + VERTEX_MAIN).replace('#include <project_vertex>', '#include <project_vertex>\ngl_Position.z -= aUv.z * gl_Position.w;');
		shader.fragmentShader = FRAGMENT + shader.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>' + FRAGMENT_MAIN);
	};
	material.customProgramCacheKey = () => 'vr-panel-draw';
	return material;
}

/** @param {any} node */
const isText = (node) => 'textRenderInfo' in node;
/** troika takes '5%' too; the panels give metres @param {any} v */
const plain = (v) => v == null || typeof v === 'number';
/**
 * Can the one mesh draw this part exactly as it draws itself?
 * To switch a part OFF take it out with {#if}, never visible={false}: a part the mesh draws is invisible anyway, so the
 * mesh cannot tell and would go on drawing it. @param {any} node
 */
function fits(node) {
	if (isText(node))
		return !node.curveRadius && !node.clipRect && !node.strokeWidth && !node.outlineBlur && !node.outlineOffsetX && !node.outlineOffsetY && !node.colorRanges && !node.depthOffset && plain(node.outlineWidth) && (!node.orientation || node.orientation === '+x+y');
	const m = node.material;
	if (!m?.isMeshBasicMaterial || m.alphaMap || m.wireframe || m.vertexColors || !node.geometry?.index) return false;
	return !m.map || (m.map.isCanvasTexture && m.map.image?.width === ICON && m.map.image.height === ICON);
}

class PanelDraw {
	/** @param {any} group */
	constructor(group) {
		this.group = group;
		this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), makeMaterial());
		this.mesh.name = 'vr-panel-draw';
		this.mesh.raycast = () => {}; // the parts are what a laser hits
		/** what the mesh shows, in walking order: numbers and things */
		this.nums = new Float64Array(2048);
		/** @type {any[]} */ this.refs = [];
		this.n = this.r = 0;
		/** something differs in the part looked at / the parts themselves are others now */
		this.differs = false;
		this.anew = true;
		/** @type {any[]} */ this.changed = [];
		/** corners and indices written so far */
		this.v = 0;
		this.i = 0;
		/** @type {any} the letters' picture and its facts */ this.atlas = null;
		this.box = new THREE.Box3();
		/** @type {{node: any, matrix: THREE.Matrix4, above: THREE.Matrix4 | null, z: number, v: number, i: number, corners: number, indices: number}[]} */ this.parts = [];
		/** @type {Map<any, any>} */ this.partOf = new Map();
		// for the suites and the headset: how often, how long the last took, the longest, icons read back while this panel is
		// open, and this panel's very first build since the page loaded (kept when it is opened again)
		this.mesh.userData.work = { builds: 0, patches: 0, ms: 0, worst: 0, icons: 0, iconMs: 0, first: firsts.get(group.name) };
		group.add(this.mesh);
		const off = () => {
			group.removeEventListener('removed', off);
			this.mesh.geometry.dispose();
			this.mesh.material.dispose();
			drawn.delete(group);
		};
		group.addEventListener('removed', off);
	}
	/** @param {number} v */
	num(v) {
		if (this.n >= this.nums.length) {
			const more = new Float64Array(this.nums.length * 2);
			more.set(this.nums);
			this.nums = more;
		}
		if (this.nums[this.n] !== v) (this.nums[this.n] = v), (this.differs = true);
		this.n++;
	}
	/** @param {any} v */
	ref(v) {
		if (this.refs[this.r] !== v) (this.refs[this.r] = v), (this.differs = true);
		this.r++;
	}
	/** compare the tree with what the mesh shows; nothing is allocated while nothing changes @param {any} parent */
	look(parent) {
		for (const node of parent.children) {
			if (node === this.mesh) continue;
			const part = node.isMesh && fits(node);
			// a part this mesh draws is hidden; a hidden group, or a part somebody else hid, is left alone
			if (part ? !node.visible && !node.userData.panelDrawn : !node.visible) continue;
			const { position: p, quaternion: q, scale: s } = node;
			this.differs = false;
			this.ref(node), this.num(part ? 1 : 0), this.num(p.z);
			if (this.differs && part) this.anew = true;
			this.num(p.x), this.num(p.y), this.num(q.x), this.num(q.y), this.num(q.z), this.num(q.w), this.num(s.x), this.num(s.y), this.num(s.z);
			if (!part) {
				if (this.differs) this.anew = true; // what hangs in it moved with it
				if (node.userData.panelDrawn) (node.visible = true), (node.userData.panelDrawn = false);
			} else {
				if (isText(node)) {
					this.ref(node.textRenderInfo), this.ref(node.color), this.ref(node.outlineColor);
					this.num(node.outlineWidth || 0), this.num(node.outlineOpacity ?? 1), this.num(node.fillOpacity ?? 1);
				} else {
					const m = node.material;
					this.ref(node.geometry), this.ref(m.map);
					this.num(m.color.r), this.num(m.color.g), this.num(m.color.b), this.num(m.opacity);
				}
				if (this.differs) this.changed.push(node);
			}
			if (node.children.length) this.look(node);
		}
	}
	update() {
		const wasN = this.n;
		const wasR = this.r;
		this.n = this.r = this.changed.length = 0;
		this.look(this.group);
		if (this.n !== wasN || this.r !== wasR) this.anew = true;
		if (!this.anew && !this.changed.length) return;
		const t0 = performance.now();
		const { work } = this.mesh.userData;
		const { icons: had, ms: hadMs } = read;
		if (!this.anew && this.changed.every((node) => this.patch(node))) work.patches++;
		else this.build(), work.builds++;
		this.refs.length = this.r;
		this.anew = false;
		this.box.getBoundingSphere(/** @type {any} */ (this.mesh.geometry.boundingSphere));
		work.ms = performance.now() - t0;
		work.worst = Math.max(work.worst, work.ms);
		work.icons += read.icons - had;
		work.iconMs += read.ms - hadMs;
		if (!work.first) firsts.set(this.group.name, (work.first = { ms: work.ms, icons: work.icons, iconMs: work.iconMs }));
	}
	/** how many corners and indices a part takes: words get room for a few letters more @param {any} node */
	room(node) {
		if (!isText(node)) return [node.geometry.attributes.position.count, node.geometry.index.count];
		const quads = (Math.ceil(((node.textRenderInfo?.glyphAtlasIndices.length ?? 0) + 1) / 4) * 4) * (node.outlineWidth ? 2 : 1);
		return [quads * 4, quads * 6];
	}
	/** write one part again where it stands; false = it needs another place @param {any} node */
	patch(node) {
		const at = this.partOf.get(node);
		if (!at) return false;
		const [corners, indices] = this.room(node);
		const info = isText(node) ? node.textRenderInfo : null;
		if (corners > at.corners || indices > at.indices || (!info && corners !== at.corners) || (info && info.sdfTexture !== this.atlas?.sdfTexture)) return false;
		node.updateMatrix();
		const g = this.mesh.geometry;
		this.write(at);
		for (const a of /** @type {any[]} */ (Object.values(g.attributes))) a.addUpdateRange(at.v * a.itemSize, at.corners * a.itemSize), (a.needsUpdate = true);
		const x = /** @type {any} */ (g.index);
		x.addUpdateRange(at.i, at.indices), (x.needsUpdate = true);
		return true;
	}
	/** a part's corners and indices into its place, the rest of the place empty @param {any} at */
	write(at) {
		const matrix = at.above ? at.matrix.multiplyMatrices(at.above, at.node.matrix) : at.node.matrix;
		this.v = at.v;
		this.i = at.i;
		if (isText(at.node)) this.word(at.node, matrix);
		else this.plate(at.node, matrix);
		/** @type {any} */ (this.mesh.geometry.index).array.fill(at.v, this.i, at.i + at.indices);
	}
	/** @param {any} parent @param {THREE.Matrix4 | null} above */
	gather(parent, above) {
		for (const node of parent.children) {
			const ours = node.userData.panelDrawn;
			if (node === this.mesh || (!node.visible && !ours)) continue;
			node.updateMatrix();
			const matrix = above ? new THREE.Matrix4().multiplyMatrices(above, node.matrix) : node.matrix;
			if (node.isMesh && fits(node)) {
				// words in another atlas than the first ones' stay on their own
				const info = isText(node) ? node.textRenderInfo : null;
				if (info && this.atlas && info.sdfTexture !== this.atlas.sdfTexture) {
					if (ours) (node.visible = true), (node.userData.panelDrawn = false);
					continue;
				}
				if (info) this.atlas = info;
				node.visible = false;
				node.userData.panelDrawn = true;
				const [corners, indices] = this.room(node);
				this.parts.push({ node, matrix, above, z: matrix.elements[14], v: 0, i: 0, corners, indices });
			}
			if (node.children.length) this.gather(node, matrix);
		}
	}
	build() {
		this.parts.length = 0;
		this.partOf.clear();
		this.atlas = null;
		this.gather(this.group, null);
		this.parts.sort((a, b) => a.z - b.z); // what lies nearer the eye comes later (stable: else in the order written)
		let v = 0;
		let i = 0;
		for (const at of this.parts) {
			at.v = v;
			at.i = i;
			v += at.corners;
			i += at.indices;
			this.partOf.set(at.node, at);
		}
		let g = this.mesh.geometry;
		if (!g.index || g.attributes.position.count < v || g.index.count < i) {
			g.dispose();
			g = this.mesh.geometry = new THREE.BufferGeometry();
			const room = Math.ceil(v * 1.3) + 64;
			for (const [name, size] of /** @type {[string, number][]} */ ([['position', 3], ['color', 4], ['aUv', 3], ['aPart', 4]])) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(room * size), size).setUsage(THREE.DynamicDrawUsage));
			g.setIndex(new THREE.BufferAttribute(new Uint32Array(Math.ceil(i * 1.3) + 96), 1).setUsage(THREE.DynamicDrawUsage));
			g.boundingSphere = new THREE.Sphere();
		}
		this.box.makeEmpty();
		for (const at of this.parts) this.write(at);
		for (const a of /** @type {any[]} */ ([...Object.values(g.attributes), g.index])) a.clearUpdateRanges(), a.addUpdateRange(0, (a === g.index ? i : v) * a.itemSize), (a.needsUpdate = true);
		g.setDrawRange(0, i);
		const u = this.mesh.material.userData.uniforms;
		if (this.atlas) {
			u.uSdf.value = this.atlas.sdfTexture;
			u.uCell.value = this.atlas.sdfGlyphSize;
			u.uExponent.value = this.atlas.sdfExponent;
		}
	}
	/** @param {any} node @param {THREE.Matrix4} matrix */
	plate(node, matrix) {
		const { geometry, material } = node;
		const { position, uv } = geometry.attributes;
		const first = this.v;
		const kind = material.map ? -2 - layerOf(material.map) : PLATE;
		for (let k = 0; k < position.count; k++) this.corner(matrix, position.getX(k), position.getY(k), position.getZ(k), material.color, material.opacity, uv ? uv.getX(k) : 0, uv ? uv.getY(k) : 0, kind, 0, 0, 0, 0);
		const to = /** @type {any} */ (this.mesh.geometry.index).array;
		const from = geometry.index.array;
		for (let k = 0; k < from.length; k++) to[this.i++] = first + from[k];
	}
	/** the outline of all letters first, the letters over it @param {any} node @param {THREE.Matrix4} matrix */
	word(node, matrix) {
		const info = node.textRenderInfo;
		if (!info) return;
		const opacity = node.material.length ? node.material[1].opacity : node.material.opacity;
		if (node.outlineWidth) this.letters(info, matrix, tint.set(node.outlineColor || 0), opacity * (node.outlineOpacity ?? 1), node.outlineWidth, 0);
		this.letters(info, matrix, tint.set(node.color ?? 0xffffff), opacity * (node.fillOpacity ?? 1), 0, node.outlineWidth ? 1 : 0);
	}
	/** Letters and their outlines lie in one plane and overlap: seen from the side they would fight. So each outline is a
	 * hair nearer IN DEPTH than the one before, and the letters nearer than all outlines; nothing moves on screen.
	 * @param {any} info @param {THREE.Matrix4} matrix @param {THREE.Color} color @param {number} opacity @param {number} edge @param {number} over */
	letters(info, matrix, color, opacity, edge, over) {
		const b = info.glyphBounds;
		const to = /** @type {any} */ (this.mesh.geometry.index).array;
		info.glyphAtlasIndices.forEach((/** @type {number} */ glyph, /** @type {number} */ k) => {
			const x = b[k * 4];
			const y = b[k * 4 + 1];
			const w = b[k * 4 + 2] - x;
			const h = b[k * 4 + 3] - y;
			const first = this.v;
			const nearer = edge || over ? (k + over * info.glyphAtlasIndices.length) * 1e-6 : 0;
			for (let c = 0; c < 4; c++) {
				const px = c & 1 ? w + edge : -edge;
				const py = c & 2 ? h + edge : -edge;
				this.corner(matrix, x + px, y + py, 0, color, opacity, px / w, py / h, glyph, w, h, edge, nearer);
			}
			for (const c of QUAD) to[this.i++] = first + c;
		});
	}
	/** @param {THREE.Matrix4} matrix @param {number} x @param {number} y @param {number} z @param {THREE.Color} color @param {number} opacity
	 * @param {number} u @param {number} v @param {number} kind @param {number} w @param {number} h @param {number} edge @param {number} nearer */
	corner(matrix, x, y, z, color, opacity, u, v, kind, w, h, edge, nearer) {
		const a = /** @type {any} */ (this.mesh.geometry.attributes);
		this.box.expandByPoint(spot.set(x, y, z).applyMatrix4(matrix));
		a.position.setXYZ(this.v, spot.x, spot.y, spot.z);
		a.color.setXYZW(this.v, color.r, color.g, color.b, opacity);
		a.aUv.setXYZ(this.v, u, v, nearer);
		a.aPart.setXYZW(this.v, kind, w, h, edge);
		this.v++;
	}
}
const QUAD = [0, 1, 2, 2, 1, 3];
const spot = new THREE.Vector3();
const tint = new THREE.Color();
/** @type {THREE.DataArrayTexture | null} */ let blank = null;
const blankIcons = () => {
	if (!blank) (blank = new THREE.DataArrayTexture(new Uint8Array(4), 1, 1, 1)).needsUpdate = true;
	return blank;
};

/** @type {Map<any, PanelDraw>} */
const drawn = new Map();
/**
 * Draw this panel's parts in one go. Call it in every picture the panel is shown in; it gives itself back when the panel
 * leaves the scene.
 * @param {any} group
 */
export function drawAsOne(group) {
	let d = drawn.get(group);
	if (!d) drawn.set(group, (d = new PanelDraw(group)));
	d.update();
	// both pictures can grow for another panel's sake: read anew every time, as troika does
	const u = d.mesh.material.userData.uniforms;
	u.uIcons.value = icons ?? blankIcons();
	const atlas = d.atlas?.sdfTexture.image;
	if (atlas) u.uAtlas.value.set(atlas.width, atlas.height);
}
