// 102b-embed row 16 — MATERIAL VARIANTS, the runtime half: save the current look as a named variant,
// switch (ONE undo step, the existing `materials` message per mesh), rename / remove, and the
// `variants` list's own replication (objectParameters 'variants', checked by wireValidate with
// materialVariantsCore.variantsVerdict). The data shape and the check: materialVariantsCore.js.
import { get } from 'svelte/store';
import { objectsGroup, pokeScene } from '../stores/sceneStore';
import { peers, showToast } from '../stores/appStore';
import { registerHistoryKind, registerHistoryMerge, recordEntry, sameJson, beginHistoryBatch, endHistoryBatch, historyBatchOpen } from './history';
import { withWireBatch } from './wireBatch';
import { materialsPayload } from './materialsHandler';
import { replaceMaterials } from './materialPresets';
import { normalizeVariants, findLook, freeVariantName, cleanVariantName, meshesUnder, nodeAt, MAX_VARIANTS } from './materialVariantsCore.js';

/** @param {string} uuid */
function objectOf(uuid) {
	return get(objectsGroup)?.getObjectByProperty('uuid', uuid) ?? null;
}

/** the object's variant list, checked (null = none) @param {any} object */
export function variantsOf(object) {
	return normalizeVariants(object?.userData?.variants);
}

/** apply + replicate the LIST (no history) @param {any} object @param {any} value null = remove */
function writeVariants(object, value) {
	const clean = value === null ? null : normalizeVariants(value);
	if (clean) object.userData.variants = clean;
	else delete object.userData.variants;
	/** @type {any} */
	const peer = get(peers);
	peer?.send({ type: 'objectParameters', parameter: 'variants', uuid: object.uuid, variants: clean });
	pokeScene();
}

/** one history entry for a list change @param {any} object @param {any} before @param {any} after */
function commitList(object, before, after) {
	if (sameJson(before, after)) return false;
	writeVariants(object, after);
	recordEntry({ kind: 'variants', uuid: object.uuid, before: { variants: before }, after: { variants: after } });
	return true;
}

/** what every mesh under the holder wears now, keyed by path @param {any} holder */
function captureLook(holder) {
	/** @type {Record<string, any>} */
	const mats = {};
	for (const { path, mesh } of meshesUnder(holder)) mats[path] = structuredClone(materialsPayload(mesh));
	return mats;
}

/**
 * Save what the object (or every mesh of the group) wears now as a variant. An existing name is
 * overwritten (that look only); a new one is appended. The saved look becomes the active one.
 * @param {string} uuid @param {string} [name] @returns {string} the name saved under ('' = nothing)
 */
export function saveVariant(uuid, name) {
	const object = objectOf(uuid);
	if (!object) return '';
	const before = variantsOf(object);
	const mats = captureLook(object);
	if (!Object.keys(mats).length) {
		showToast('Nothing to save: this object has no material');
		return '';
	}
	const looks = before ? before.looks.map((l) => ({ ...l })) : [];
	const asked = cleanVariantName(name ?? '');
	const existing = asked ? findLook(before, asked) : null;
	const label = existing ? existing.name : asked || freeVariantName(before);
	if (existing) looks[looks.findIndex((l) => l.name === existing.name)] = { name: label, mats };
	else {
		if (looks.length >= MAX_VARIANTS) {
			showToast(`At most ${MAX_VARIANTS} variants on one object`);
			return '';
		}
		looks.push({ name: label, mats });
	}
	const after = normalizeVariants({ active: label, looks });
	if (!after) {
		showToast('This look is too large to keep as a variant');
		return '';
	}
	commitList(object, before, after);
	return label;
}

/**
 * Switch the object to a saved variant, as an EDIT: every mesh gets the look's materials through
 * the existing `materials` path, the active name changes, ONE undo step for all of it.
 * @param {string} uuid @param {string} name @returns {boolean}
 */
export function switchVariant(uuid, name) {
	const object = objectOf(uuid);
	const before = variantsOf(object);
	const look = findLook(before, name);
	if (!object || !before || !look) return false;
	const run = () => {
		for (const [path, payload] of Object.entries(look.mats)) {
			const mesh = nodeAt(object, path);
			if (mesh?.isMesh) replaceMaterials(mesh.uuid, () => structuredClone(payload));
		}
		commitList(object, before, { ...before, active: look.name });
	};
	if (historyBatchOpen()) withWireBatch(run);
	else {
		beginHistoryBatch();
		try {
			withWireBatch(run);
		} finally {
			endHistoryBatch(`Variant "${look.name}"`);
		}
	}
	return true;
}

/** @param {string} uuid @param {string} from @param {string} to @returns {boolean} */
export function renameVariant(uuid, from, to) {
	const object = objectOf(uuid);
	const before = variantsOf(object);
	const look = findLook(before, from);
	const name = cleanVariantName(to);
	if (!object || !before || !look || !name) return false;
	const clash = findLook(before, name);
	if (clash && clash !== look) {
		showToast(`A variant called "${clash.name}" already exists`);
		return false;
	}
	const after = {
		active: before.active === look.name ? name : before.active,
		looks: before.looks.map((l) => (l === look ? { ...l, name } : l))
	};
	return commitList(object, before, normalizeVariants(after));
}

/** remove one variant (the materials the object wears stay) @param {string} uuid @param {string} name */
export function removeVariant(uuid, name) {
	const object = objectOf(uuid);
	const before = variantsOf(object);
	const look = findLook(before, name);
	if (!object || !before || !look) return false;
	const looks = before.looks.filter((l) => l !== look);
	const after = looks.length ? normalizeVariants({ active: before.active === look.name ? '' : before.active, looks }) : null;
	return commitList(object, before, after);
}

// the flow's LOCAL switch (Set Variant) lives in flowRuntime.showVariantLocal (leaf imports only)

// a peer's list arrives in commandsHandler ('variants', inline: the wire handler stays off this chunk)

registerHistoryKind('variants', (entry, state) => {
	const object = objectOf(entry.uuid);
	if (!object) {
		showToast('Cannot undo/redo: the object no longer exists');
		return false;
	}
	writeVariants(object, state?.variants ?? null);
	return true;
});

registerHistoryMerge('variants', {
	merge: () => false,
	noop: (e) => sameJson(e.before, e.after)
});

/** debug / e2e: the list an object holds (names + active + mesh paths) @param {string} uuid */
export function variantsDebug(uuid) {
	const v = variantsOf(objectOf(uuid));
	return v ? { active: v.active, looks: v.looks.map((l) => ({ name: l.name, paths: Object.keys(l.mats) })) } : null;
}
