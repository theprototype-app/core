// 81 X2: SVG as an Explorer kind. A hostile SVG (script, foreignObject, event handlers, external
// links, an external stylesheet) dropped on the Explorer is stored as the sanitiser's output only; its
// card and its preview are drawn through an <img>; dragged onto empty space it becomes editable vector
// shapes on both peers, dragged onto an object it becomes a picture on that object's material on both
// peers; shared, the peer holds the same bytes as an SVG; and bytes a peer sends under an .svg name that
// are NOT the sanitiser's output are kept as text, which nothing draws.
//
// Counterfactual: on v1.88.1 the drop toasts "Unsupported: badge.svg" and no item lands.
// Run: APP_URL=https://localhost:7913/ node tests/e2e/svg-explorer.test.cjs
const h = require('./helpers.cjs');

const RED = [220, 30, 30];
const BLUE = [30, 60, 220];
const HOSTILE = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 50" onload="window.__svgRan = 'onload'">
  <style>@import url("https://evil.example/x.css"); .left { fill: #dc1e1e }</style>
  <script>window.__svgRan = 'script'</script>
  <script xlink:href="https://evil.example/x.js"/>
  <rect id="probe-left" class="left" x="0" y="0" width="50" height="50" onclick="window.__svgRan = 'click'"/>
  <rect id="probe-right" x="50" y="0" width="50" height="50" style="fill:#1e3cdc; background: url(https://evil.example/bg.png)"/>
  <image xlink:href="https://evil.example/pixel.png" width="10" height="10"/>
  <use xlink:href="https://evil.example/sprite.svg#a"/>
  <a xlink:href="javascript:window.__svgRan='link'"><title>a link</title></a>
  <foreignObject width="100" height="50"><body xmlns="http://www.w3.org/1999/xhtml"><img src="https://evil.example/fo.png" onerror="window.__svgRan='fo'"/></body></foreignObject>
  <animate attributeName="href" to="javascript:window.__svgRan='animate'"/>
</svg>
`;
/** what the sanitiser writes for it (tests/unit/svgSanitize.test.js holds the rules; this is the one file) */
const CLEAN =
	'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 50" width="100" height="50">' +
	'<rect id="probe-left" x="0" y="0" width="50" height="50" fill="#dc1e1e"/><rect id="probe-right" x="50" y="0" width="50" height="50" fill="#1e3cdc"/>' +
	'<use/><g><title>a link</title></g></svg>';
const BOMB = '<!DOCTYPE svg [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;">]><svg xmlns="http://www.w3.org/2000/svg"><text>&b;</text></svg>';

const itemsOf = (p) =>
	p.page.evaluate(
		() =>
			new Promise((resolve) => {
				window.__tp.test.v1.explorer.explorerItems.subscribe((items) =>
					resolve(items.map((i) => ({ id: i.id, name: i.name, kind: i.kind, hash: i.hash, thumb: i.thumbnail ?? '', size: i.size })))
				)();
			})
	);
const toastsOf = (p) =>
	p.page.evaluate(() => {
		let list = [];
		window.__tp.test.v1.notifications.subscribe((v) => (list = v))();
		return list.map((n) => String(n.text ?? ''));
	});
/** the stored bytes of an item: text, MIME type and SHA-256 */
const bytesOf = (p, id) =>
	p.page.evaluate(async (id) => {
		const blob = await window.__tp.test.v1.explorer.itemBlob(id);
		if (!blob) return null;
		const buffer = await blob.arrayBuffer();
		const d = await crypto.subtle.digest('SHA-256', buffer);
		return { text: new TextDecoder().decode(buffer), type: blob.type, hash: Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('') };
	}, id);
/** the colours at the centre of the left and right half of a picture (a data: or blob: URL) */
const HALVES = async (url) => {
	const blob = await (await fetch(url)).blob();
	const bmp = await createImageBitmap(blob);
	const c = document.createElement('canvas');
	c.width = bmp.width;
	c.height = bmp.height;
	const ctx = c.getContext('2d');
	ctx.drawImage(bmp, 0, 0);
	const at = (fx) => Array.from(ctx.getImageData(Math.floor(bmp.width * fx), Math.floor(bmp.height / 2), 1, 1).data).slice(0, 3);
	return { w: bmp.width, h: bmp.height, type: blob.type, left: at(0.25), right: at(0.75) };
};
/** the scene's objects: uuid, is it a vector shape, its texture */
const sceneOf = (p) =>
	p.page.evaluate(
		() =>
			new Promise((resolve) =>
				window.__tp.test.v1.objectsGroup.subscribe((g) =>
					resolve(
						(g?.children ?? []).map((o) => ({
							uuid: o.uuid,
							vector: !!window.__tp.test.v1.vectorActions.isVector(o),
							map: o.material?.userData?.mapDataUrl ?? '',
							source: o.material?.userData?.mapSource ?? ''
						}))
					)
				)()
			)
	);
/** a client point on the viewport that the drop would resolve to `want` (an object's uuid, or null = empty space) */
const pointFor = (p, want) =>
	p.page.evaluate((want) => {
		const canvas = [...document.querySelectorAll('canvas')].sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
		const r = canvas.getBoundingClientRect();
		for (let fy = 0.2; fy <= 0.8; fy += 0.05)
			for (let fx = 0.2; fx <= 0.8; fx += 0.05) {
				const x = r.left + r.width * fx;
				const y = r.top + r.height * fy;
				const hit = window.__tp.test.v1.explorerDrop.dropTarget(x, y);
				if ((hit.object?.uuid ?? null) === want) return { x, y };
			}
		return null;
	}, want);
/** drag an Explorer card onto the viewport: the card's own dragstart fills the payload, the viewport takes the drop */
const dragCardTo = (p, id, at) =>
	p.page.evaluate(
		({ id, at }) => {
			const card = document.querySelector(`[data-card-id="${id}"]`);
			const canvas = [...document.querySelectorAll('canvas')].sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
			const dt = new DataTransfer();
			card.dispatchEvent(new DragEvent('dragstart', { dataTransfer: dt, bubbles: true }));
			const payload = dt.getData('application/x-explorer-item');
			canvas.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, clientX: at.x, clientY: at.y }));
			card.dispatchEvent(new DragEvent('dragend', { dataTransfer: dt, bubbles: true }));
			return payload;
		},
		{ id, at }
	);
async function until(fn, predicate, label, timeout = 10000) {
	const start = Date.now();
	let last;
	while (Date.now() - start < timeout) {
		last = await fn();
		if (predicate(last)) {
			h.check(true, label);
			return last;
		}
		await new Promise((r) => setTimeout(r, 400));
	}
	console.log('  last: ' + JSON.stringify(last)?.slice(0, 300));
	h.check(false, label);
	return last;
}
const near = (a, b, tol = 40) => !!a && a.every((v, i) => Math.abs(v - b[i]) <= tol);
const dropFile = (p, text, name, type) =>
	p.page.evaluate(
		({ text, name, type }) => {
			const dt = new DataTransfer();
			dt.items.add(new File([text], name, { type }));
			document.querySelector('#explorer-list').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true }));
		},
		{ text, name, type }
	);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	/** every request either page makes to the host the hostile file names */
	const evil = [];
	for (const p of [A, B]) p.page.on('request', (r) => /evil\.example/.test(r.url()) && evil.push(r.url()));
	await h.connect(B, A, 8000);

	// 1. import: what is stored is the sanitiser's output, and it is an `svg` item
	await A.page.locator('#explorer-slot').click();
	await until(() => A.page.locator('#explorer-list').isVisible(), (v) => v, 'the Explorer opens');
	await dropFile(A, HOSTILE, 'badge.svg', 'image/svg+xml');
	const items = await until(() => itemsOf(A), (l) => l.some((i) => i.name === 'badge.svg' && i.thumb), 'a dropped .svg lands in the Library with a picture', 20000);
	const badge = items?.find((i) => i.name === 'badge.svg');
	h.check(badge?.kind === 'svg' && badge?.hash?.length === 64, `it is an svg item with a content hash (${badge?.kind})`);
	const stored = badge ? await bytesOf(A, badge.id) : null;
	h.check(stored?.text === CLEAN, `the stored bytes are the sanitised drawing and nothing else (${stored?.text?.length} bytes)`);
	h.check(!/script|foreignObject|onload|onclick|evil|javascript|style|import|image|animate/i.test(stored?.text ?? 'script'), 'no script, foreignObject, handler, external link or CSS is in them');
	h.check(stored?.type === 'image/svg+xml' && stored?.hash === badge?.hash, `the item's hash is the hash of the sanitised bytes (${stored?.type})`);
	const told = await toastsOf(A);
	h.check(told.some((t) => /Left out of badge\.svg: .*script.*foreignObject.*event handler/.test(t)), `the import says what was left out (${told.find((t) => /Left out/.test(t)) ?? 'no toast'})`);

	// 2. the card's picture is a raster drawn through an <img>
	const thumb = badge?.thumb ? await A.page.evaluate(HALVES, badge.thumb) : null;
	h.check(/^data:image\/(webp|png)/.test(badge?.thumb ?? '') && near(thumb?.left, RED) && near(thumb?.right, BLUE), `the thumbnail is a raster of the drawing (${thumb?.w}x${thumb?.h}, left ${thumb?.left} right ${thumb?.right})`);

	// 3. the preview is an <img> of the sanitised text; the drawing is never put into the page
	await A.page.locator(`[data-card-id="${badge.id}"]`).dblclick();
	const preview = await until(
		() =>
			A.page.evaluate(async () => {
				const img = document.querySelector('#image-preview-window img');
				if (!img?.naturalWidth) return null;
				const blob = await (await fetch(img.src)).blob();
				return {
					w: img.naturalWidth,
					h: img.naturalHeight,
					src: img.src.slice(0, 5),
					type: blob.type,
					text: await blob.text(),
					inlined: !!document.getElementById('probe-left') || !!document.querySelector('foreignObject'),
					frames: document.querySelectorAll('iframe, object, embed').length
				};
			}),
		(v) => !!v,
		'double-click opens the preview window with the drawing'
	);
	h.check(preview?.w === 100 && preview?.h === 50 && preview?.src === 'blob:', `it is an <img> of a blob, at the drawing's size (${preview?.w}x${preview?.h})`);
	h.check(preview?.type === 'image/svg+xml' && preview?.text === CLEAN, 'the <img> is given the sanitised text');
	h.check(preview?.inlined === false && preview?.frames === 0, 'the drawing is not inlined into the page, and no frame, object or embed shows it');
	await A.page.locator('#image-preview-window button[title="Close"]').click().catch(() => {});

	// 4. dragged onto empty space: editable vector shapes, on both peers
	const empty = await pointFor(A, null);
	h.check(!!empty, 'there is empty space in the viewport');
	const payload = await dragCardTo(A, badge.id, empty);
	h.check(/"kind":"svg"/.test(payload ?? ''), `the card drags as an svg item (${(payload ?? '').slice(0, 80)})`);
	const shapes = await until(() => sceneOf(A), (l) => l.filter((o) => o.vector).length === 2, 'dropped on empty space, the two rectangles become two vector shapes', 15000);
	const shapeIds = (shapes ?? []).filter((o) => o.vector).map((o) => o.uuid);
	await until(() => sceneOf(B), (l) => shapeIds.length === 2 && shapeIds.every((u) => l.some((o) => o.uuid === u && o.vector)), 'the shapes reach B as vector shapes', 15000);
	const colours = await A.page.evaluate(
		(ids) =>
			new Promise((resolve) =>
				window.__tp.test.v1.objectsGroup.subscribe((g) => resolve(ids.map((u) => String(window.__tp.test.v1.vectorActions.vectorParamsOf(g.getObjectByProperty('uuid', u))?.fill ?? '').toLowerCase())))()
			),
		shapeIds
	);
	h.check(colours.includes('#dc1e1e') && colours.includes('#1e3cdc'), `they carry the drawing's fills, the one from the stylesheet included (${colours})`);

	// 5. dragged onto an object: a picture on its material, on both peers
	const boxId = await A.page.evaluate(async () => {
		window.__tp.test.v1.commandsHandler.sceneCommand('/create box');
		await new Promise((r) => setTimeout(r, 600));
		const group = await new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe(r)());
		return group.children[group.children.length - 1].uuid;
	});
	const onBox = await until(() => pointFor(A, boxId), (v) => !!v, 'the box is under a point of the viewport');
	const before = (await sceneOf(A)).length;
	await dragCardTo(A, badge.id, onBox);
	const textured = await until(() => sceneOf(A), (l) => (l.find((o) => o.uuid === boxId)?.map ?? '').startsWith('data:image/'), 'dropped on the box, the drawing becomes its texture', 15000);
	const mine = textured?.find((o) => o.uuid === boxId);
	const pixels = mine?.map ? await A.page.evaluate(HALVES, mine.map) : null;
	h.check(!!pixels && pixels.type !== 'image/svg+xml' && pixels.w === 1024 && pixels.h === 512, `the texture is a raster, 1024 on its long side (${pixels?.type} ${pixels?.w}x${pixels?.h})`);
	h.check(near(pixels?.left, RED) && near(pixels?.right, BLUE), `with the drawing's pixels (left ${pixels?.left} right ${pixels?.right})`);
	h.check(mine?.source === badge.hash, 'the material names the library file it came from');
	h.check((await sceneOf(A)).length === before, 'no shape is added by a drop on an object');
	const theirs = await until(() => sceneOf(B), (l) => (l.find((o) => o.uuid === boxId)?.map ?? '').startsWith('data:image/'), 'the texture reaches B', 15000);
	const bPixels = await B.page.evaluate(HALVES, theirs?.find((o) => o.uuid === boxId)?.map ?? 'data:,');
	h.check(bPixels.type !== 'image/svg+xml' && near(bPixels.left, RED) && near(bPixels.right, BLUE), `B's texture is the same raster (${bPixels.type}, left ${bPixels.left})`);

	// 6. shared: the peer holds the same bytes, as an svg item with its own picture
	await A.page.evaluate((id) => window.__tp.test.v1.sharedLibrary.shareItem(id), badge.id);
	const bItems = await until(
		async () => {
			const l = await itemsOf(B);
			if (!l.some((i) => i.hash === badge.hash)) await B.page.evaluate((hash) => window.__tp.test.v1.assetShare.requestAsset(hash), badge.hash);
			return l;
		},
		(l) => l.some((i) => i.hash === badge.hash && i.thumb),
		'the shared drawing reaches B by its hash',
		25000
	);
	const bBadge = bItems?.find((i) => i.hash === badge.hash);
	const bStored = bBadge ? await bytesOf(B, bBadge.id) : null;
	h.check(bBadge?.kind === 'svg' && bStored?.text === CLEAN && bStored?.type === 'image/svg+xml', `B holds it as an svg item with the same bytes (${bBadge?.kind}, ${bStored?.type})`);
	const bThumb = bBadge?.thumb ? await B.page.evaluate(HALVES, bBadge.thumb) : null;
	h.check(near(bThumb?.left, RED) && near(bThumb?.right, BLUE), `B drew its own thumbnail from them (left ${bThumb?.left})`);

	// 7. bytes from a peer under an .svg name that are NOT the sanitiser's output are kept as text
	const rogue = await B.page.evaluate(async (text) => {
		// what a changed client could hold and share: the raw file, never sanitised
		const item = await window.__tp.test.v1.explorer.addItemFromBytes(new TextEncoder().encode(text).buffer, 'rogue.svg', null, { kind: 'svg', type: 'image/svg+xml' });
		window.__tp.test.v1.sharedLibrary.shareItem(item.id);
		return { id: item.id, kind: item.kind, hash: item.hash };
	}, HOSTILE.replace('badge', 'rogue'));
	h.check(rogue.kind === 'text', `even where it was written, an unsanitised .svg is not an svg item (${rogue.kind})`);
	const aItems = await until(
		async () => {
			const l = await itemsOf(A);
			if (!l.some((i) => i.hash === rogue.hash)) await A.page.evaluate((hash) => window.__tp.test.v1.assetShare.requestAsset(hash), rogue.hash);
			return l;
		},
		(l) => l.some((i) => i.hash === rogue.hash),
		'the unsanitised file reaches A by its hash',
		25000
	);
	const aRogue = aItems?.find((i) => i.hash === rogue.hash);
	const aStored = aRogue ? await bytesOf(A, aRogue.id) : null;
	h.check(aRogue?.kind === 'text' && aRogue?.name === 'rogue.svg' && !aRogue?.thumb, `A keeps it as a text file with no picture (${aRogue?.kind})`);
	h.check(aStored?.type !== 'image/svg+xml' && /<script>/.test(aStored?.text ?? ''), `its bytes are kept as they came, typed as text (${aStored?.type})`);
	h.check((await toastsOf(A)).some((t) => /rogue\.svg is not a cleaned SVG/.test(t)), 'A is told it is not a cleaned SVG');
	const sceneBefore = await sceneOf(A);
	await A.page.evaluate(({ id, at }) => window.__tp.test.v1.explorerDrop.dropExplorerItem({ id, kind: 'svg', name: 'rogue.svg' }, at.x, at.y), { id: aRogue.id, at: empty });
	await A.page.waitForTimeout(1200);
	h.check((await sceneOf(A)).length === sceneBefore.length, 'dragged into the scene (even claiming to be an svg) it places nothing');
	await A.page.evaluate(({ id, at }) => window.__tp.test.v1.explorerDrop.dropExplorerItem({ id, kind: 'svg', name: 'rogue.svg' }, at.x, at.y), { id: aRogue.id, at: onBox });
	await A.page.waitForTimeout(1200);
	h.check((await sceneOf(A)).find((o) => o.uuid === boxId)?.map === mine?.map, '...and it textures nothing');

	// 8. a file the sanitiser refuses adds no item and says why
	const count = (await itemsOf(A)).length;
	await A.page.evaluate((text) => window.__tp.test.v1.explorer.importFiles([new File([text], 'bomb.svg', { type: 'image/svg+xml' })], null), BOMB);
	await A.page.waitForTimeout(500);
	h.check((await itemsOf(A)).length === count, 'an SVG that declares entities adds no item');
	h.check((await toastsOf(A)).some((t) => /declares XML entities/.test(t)), 'and the refusal says why');

	// 9. nothing in the file ran, and nothing it named was asked for
	const ran = await Promise.all([A, B].map((p) => p.page.evaluate(() => window.__svgRan ?? null)));
	h.check(ran.every((v) => v === null), `no script or handler of the file ran on either peer (${ran})`);
	h.check(evil.length === 0, `no request went to the host the file names (${evil.length})`);
	h.check(h.pageErrors(A).length === 0 && h.pageErrors(B).length === 0, `no page errors on either peer (${[...h.pageErrors(A), ...h.pageErrors(B)].join(' | ').slice(0, 200)})`);
	await h.finish(browser);
});
