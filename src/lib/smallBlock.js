// A LEAF: the size and shape of a small settings block, one test for a message (wireValidate.js) and for a file (sceneSchema.js).

const isArray = Array.isArray;
/** a setting's value: a number, a flag, a short text, or a few of those @param {any} v @param {number} deep @returns {boolean} */
export const smallValue = (v, deep) =>
	v == null || typeof v === 'number' || typeof v === 'boolean' || (typeof v === 'string' && v.length <= 128) ||
	(deep > 0 && typeof v === 'object' && (isArray(v) ? v.length <= 64 && v.every((x) => smallValue(x, deep - 1)) : Object.keys(v).length <= 24 && Object.values(v).every((x) => smallValue(x, deep - 1))));
/** null, or a plain object of a few settings (its reader checks every field) @param {any} v @returns {boolean} */
export const smallBlock = (v) => v === null || (!!v && typeof v === 'object' && !isArray(v) && smallValue(v, 4) && JSON.stringify(v).length <= 12288);
