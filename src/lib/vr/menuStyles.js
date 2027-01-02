// THE APP'S OWN MENU STYLES AS DATA, and what a style says about one button. The objects here have the shape of a style
// file (menuStyleCheck.js); a unit row runs them through the checker, so the drawer reads own styles and (later) a
// person's styles the same way. A leaf: no store, no drawing, and not the checker itself (nothing is checked at run time here).

/** @typedef {{format: 1, name: string, base: string, shape?: string, shapes?: Record<string, string>, icons?: Record<string, string>, outlines?: Record<string, readonly (readonly number[])[]>}} MenuStyle */

/** frozen all the way down @template T @param {T} v @returns {T} */
function frozen(v) {
	if (v && typeof v === 'object') for (const k of Object.keys(v)) frozen(/** @type {any} */ (v)[k]);
	return Object.freeze(v);
}

/** @type {Readonly<Record<string, MenuStyle>>} */
export const OWN_STYLES = frozen({
	tablet: { format: 1, name: 'Tablet', base: 'tablet', shape: 'rounded' }
});

/**
 * What a style says about one button: its shape and its icon. The style's word for that id wins, then the item's own,
 * then the style's shape for every button. Pure.
 * @param {MenuStyle | null | undefined} style a checked style @param {{id: string, shape?: string | null, icon?: string | null}} item
 * @param {(name: string) => boolean} [hasIcon] is that icon shipped (an unknown name keeps the item's own)
 * @returns {{shape: string | null, icon: string | null}}
 */
export function buttonLook(style, item, hasIcon = () => true) {
	const own = (/** @type {Record<string, string> | undefined} */ table) => (table && Object.hasOwn(table, item.id) ? table[item.id] : null);
	const icon = own(style?.icons);
	return {
		shape: own(style?.shapes) ?? item.shape ?? style?.shape ?? null,
		icon: icon && hasIcon(icon) ? icon : (item.icon ?? null)
	};
}
