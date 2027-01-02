// @ts-nocheck — scene fixtures built ad hoc (the checkJs rule for test fixtures)
// gaps-kits: create_text {neon} (thin glowing solid letters in one colour + a point light of that colour), set up as
// 64-text TX7: the agent's text tools on a real objectsGroup, the real history and a recording
// peer — create_text (create_shape {action: 'text'}), set_geometry params on a text (edit_shape
// {action: 'params'}), list_fonts (assets {action: 'fonts'}). What each call writes and sends (the
// record over `objectparams`, never a mesh), the refusals, and ONE undo per call.
// Mocked: spawnAtPoint (it reaches geometries.svelte.js — runes need the svelte compiler) with the
// real stamp, and textFonts (IndexedDB + network): a Google font "added" by name.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';

const google = vi.fn(async (family) =>
	family === 'Nope Font'
		? { ok: false, error: 'Google Fonts has no family called "Nope Font".' }
		: { ok: true, font: { hash: 'g'.repeat(64), family, licence: 'SIL Open Font License', url: 'https://openfontlicense.org', noEmbed: false, format: 'ttf' } }
);
vi.mock('../../src/lib/textFonts.js', () => ({
	addGoogleFont: google,
	shareFontAsset: () => {},
	fontAssetInfo: async (hash) => (hash === 'a'.repeat(64) ? { family: 'Uploaded', licence: '', url: '', noEmbed: true } : null),
	bundledFonts: () => [{ id: 'sans', label: 'Noto Sans', kind: 'sans' }],
	libraryFonts: () => [{ hash: 'a'.repeat(64), name: 'Uploaded.ttf', family: 'Uploaded', licence: '', url: '', noEmbed: true }],
	sceneFonts: () => ({ assets: [], bundled: [{ id: 'sans', label: 'Noto Sans', texts: 1 }] })
}));
vi.mock('../../src/lib/addObjects.js', () => ({ spawnAtPoint: (cmd, at) => globalThis.__spawn(cmd, at) }));
// stubbed (it reaches runes): the props undo kind it registers is not here, so a text edit's
// undo is asserted as its ENTRY; applying it is covered on two peers by e2e text-object
const lights = [];
vi.mock('../../src/lib/ai/tools.js', () => ({ createObjectForTool: (spec) => (lights.push(spec), { uuid: 'light-1' }), applyAiTransform: () => {} }));
vi.mock('$lib/objectActions', () => ({ moveObjectToGroup: () => {} }));
vi.mock('$lib/physics', () => ({ setPhysicsFor: () => {}, physicsShapeChanged: () => {} }));

const { objectsGroup } = await import('../../src/stores/sceneStore');
const { peers } = await import('../../src/stores/appStore');
const history = await import('../../src/lib/history.js');
const { stampTextPath } = await import('../../src/lib/textPathObject.js');
const { textTool, neonColour } = await import('../../src/lib/ai/textTools.js');
const { geometryTool } = await import('../../src/lib/ai/geometryTools.js');
const { TEXT_CAPS } = await import('../../src/lib/textPathCore.js');

let group;
globalThis.__spawn = (cmd, at) => {
	const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial());
	stampTextPath(m, cmd.split(' ')[2] ?? '');
	if (at) m.position.fromArray(at);
	group.add(m);
	return m;
};
beforeEach(() => {
	group = new THREE.Group();
	objectsGroup.set(group);
	peers.set({ send: () => {} });
	globalThis.window = globalThis.window ?? {};
	lights.length = 0;
});

describe('gaps-kits neon text', () => {
	it('neon colours: true, a name, a hex; anything else refused', async () => {
		expect(neonColour(true)).toBe('#ff3fa4');
		expect(neonColour('Cyan')).toBe('#22e5ff');
		expect(neonColour('#12ab34')).toBe('#12ab34');
		expect(neonColour('glowy')).toBe(null);
		const bad = await textTool('create_text', { text: 'OPEN', neon: 'glowy' });
		expect(bad.error).toMatch(/neon/);
		expect(lights.length).toBe(0);
	});
	it('a neon sign is solid, one glowing colour, with a light of that colour on the text', async () => {
		const r = await textTool('create_text', { text: 'OPEN', neon: 'cyan', position: [0, 2, 0] });
		expect(r.error).toBeUndefined();
		expect(r.light).toBe('light-1');
		const t = group.children[0];
		const rec = t.userData.textPath ?? t.userData.text ?? {};
		const flat = JSON.stringify(t.userData);
		expect(flat).toContain('#22e5ff');
		expect(flat).toContain('extruded');
		expect(lights[0]).toMatchObject({ kind: 'light', light: 'point', color: '#22e5ff', parentUuid: t.uuid });
		void rec;
	});
	it('a colour given beside neon wins (the person asked for it)', async () => {
		await textTool('create_text', { text: 'BAR', neon: true, color: '#ffffff' });
		expect(JSON.stringify(group.children[0].userData)).toContain('#ffffff');
	});
});
