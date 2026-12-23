// The Rain and wetness presets (lazy: the Configure Scene section and the agent's scene tool).
/** @type {{ value: string, label: string, rain: { level: number, puddles: number } }[]} */
export const RAIN_PRESETS = [
	{ value: 'dry', label: 'Dry', rain: { level: 0, puddles: 0.5 } },
	{ value: 'damp', label: 'Damp', rain: { level: 0.4, puddles: 0 } },
	{ value: 'wet', label: 'Wet street', rain: { level: 0.75, puddles: 0.6 } },
	{ value: 'downpour', label: 'Downpour', rain: { level: 1, puddles: 0.9 } }
];

/** the preset a record matches, or null @param {any} rain */
export function rainPresetOf(rain) {
	if (!rain) return 'dry';
	return RAIN_PRESETS.find((p) => p.rain.level === rain.level && (p.value === 'dry' || p.rain.puddles === rain.puddles))?.value ?? null;
}
