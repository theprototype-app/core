<script module>
	import { keyText } from '$lib/keyLabel.js'; // mac-shortcut-labels: Cmd / Option on a Mac
	/** the painter (meshPaint.js), imported from THIS lazy chunk so its long preload list stays out of the boot one */
	export function loadPainter() {
		return import('$lib/meshPaint');
	}
</script>

<script>
	// 102 M6: the UV editor's brush panel for painting on meshes (channel, value, hardness / opacity / flow, eraser,
	// Mirror X, stamp, new-map size, channel view, what a stroke paints). A lazy chunk: UvEditor imports it with the
	// painter (meshPaint.js) when Paint is armed, so none of it is in the boot bundle.
	import Icon from '../ui/Icon.svelte';
	import Slider from '../ui/Slider.svelte';
	import HudImagePicker from '../hud/HudImagePicker.svelte';
	import {
		paintChannel, paintValue, paintHardness, paintOpacity, paintFlow, paintErase, paintMirror, paintStamp,
		paintMapSize, paintShowChannel, paintTargetInfo, paintSpacing, paintSmoothing
	} from '$lib/meshPaintPrefs';
	import { penOnlyDraws, penSeen } from '$lib/penInput';
	import { brushPinchZoom } from '$lib/brushTouch.js';
	import Checkbox from '../ui/Checkbox.svelte';
	// 103: the pen-pressure store comes as a PROP — importing $lib/uvEditor here would write the whole app graph
	// into this lazy chunk's preload list, which lives in the boot chunk that imports it (the 102 trap)
	/** @type {{ uvPenPressure: import('svelte/store').Writable<string>, onrule?: (rule: string, width: number, uneven: number) => Promise<any> }} */
	let { uvPenPressure, onrule } = $props();

	// card ai-paint-rule: paint the whole object by a rule (the editor runs it on its target)
	const RULE_CHOICES = /** @type {const} */ ([
		['edges', 'Edges', 'Paint along the outer edges of the object (worn paint, rust)'],
		['cavity', 'Cavity', 'Paint into its inner corners (dirt, grime)'],
		['top', 'Top', 'Paint the faces that look up (snow, dust)'],
		['contact', 'Contact', 'Paint where it touches other objects (grime, rubbed spots)']
	]);
	let ruleWidthCm = $state(5);
	let ruleUneven = $state(0);
	let ruleBusy = $state(false);
	/** @param {string} rule */
	async function runRule(rule) {
		if (!onrule || ruleBusy) return;
		ruleBusy = true;
		try {
			await onrule(rule, ruleWidthCm / 100, ruleUneven / 100);
		} finally {
			ruleBusy = false;
		}
	}

	const CHANNEL_CHOICES = /** @type {const} */ ([
		['color', 'Colour', 'Paint the base colour'],
		['roughness', 'Rough', 'Paint roughness: white is rough, black is shiny'],
		['metalness', 'Metal', 'Paint metalness: white is metal, black is not'],
		['emissive', 'Glow', 'Paint emission: where the surface glows, in the brush colour']
	]);
</script>

<!-- 24-F1: pen pressure — size (default) · opacity · off; 103 H1 adds Size + opacity. Moved here from the UV
     editor (103, boot rule): this panel is the lazy brush chunk -->
<div class="text-[11px] text-text-muted">Pen pressure</div>
<div id="uv-pen-pressure" class="mt-1 grid grid-cols-2 gap-1" role="radiogroup" aria-label="Pen pressure">
	{#each [['size', 'Size', 'Pressing harder paints wider'], ['opacity', 'Opacity', 'Pressing harder paints stronger; a light touch tints'], ['both', 'Size + opacity', 'Pressing harder paints wider and stronger'], ['off', 'Off', 'The pen paints like a mouse']] as [value, label, hint] (value)}
		<button
			type="button"
			role="radio"
			aria-checked={$uvPenPressure === value}
			data-value={value}
			title={hint}
			class={'rounded-sm px-2 py-0.5 text-[11px] ' + ($uvPenPressure === value ? 'bg-accent-fill text-on-accent' : 'bg-surface-2 text-text-2 hover:bg-surface-active')}
			onclick={() => uvPenPressure.set(/** @type {any} */ (value))}>{label}</button>
	{/each}
</div>
<!-- 103 H2: fingers stop drawing once a pen is seen -->
<label class="mt-2 flex items-center gap-2 text-[11px] text-text-muted" title="Once a pen touches the screen, one finger does nothing and two move the view. Turn off to paint with a finger too.">
	<input id="uv-pen-only" type="checkbox" class="tp-check" checked={$penOnlyDraws}
		onchange={(e) => penOnlyDraws.set(e.currentTarget.checked)} />
	Pen only draws
</label>
<label class="mt-2 flex items-center gap-2 text-[11px] text-text-muted" title="With the brush in hand two fingers turn the view, or move the picture here. Switch this on to zoom with them too.">
	<Checkbox id="uv-pinch-zoom" label="Two-finger zoom" checked={$brushPinchZoom} onchange={(/** @type {boolean} */ v) => brushPinchZoom.set(!!v)} />
	Two-finger zoom
</label>
{#if $penSeen && $penOnlyDraws}<p id="uv-pen-only-note" class="mt-0.5 text-[10px] text-text-faint">Pen found: one finger does nothing, two move the view.</p>{/if}
<div class="mt-3 text-[11px] text-text-muted">Channel</div>
<div id="paint-channel" class="mt-1 grid grid-cols-4 gap-1" role="radiogroup" aria-label="Paint channel">
	{#each CHANNEL_CHOICES as [value, label, hint] (value)}
		<button
			type="button"
			role="radio"
			aria-checked={$paintChannel === value}
			data-value={value}
			title={hint}
			class={'rounded-sm px-1 py-0.5 text-[11px] ' + ($paintChannel === value ? 'bg-accent-fill text-on-accent' : 'bg-surface-2 text-text-2 hover:bg-surface-active')}
			onclick={() => paintChannel.set(/** @type {any} */ (value))}>{label}</button>
	{/each}
</div>
{#if $paintChannel === 'roughness' || $paintChannel === 'metalness'}
	<label class="mt-2 block text-[11px] text-text-muted" title="The value the brush paints. A map multiplies the material's own slider.">
		Value <span class="tabular-nums text-text-2">{$paintValue.toFixed(2)}</span>
		<input id="paint-value" type="range" min="0" max="1" step="0.01" class="mt-1 w-full accent-accent"
			value={$paintValue} oninput={(e) => paintValue.set(parseFloat(e.currentTarget.value) || 0)} />
	</label>
{/if}
<label class="mt-2 block text-[11px] text-text-muted" title="1 is a hard edge; lower fades the edge softly">
	Hardness <span class="tabular-nums text-text-2">{Math.round($paintHardness * 100)}%</span>
	<input id="paint-hardness" type="range" min="0" max="1" step="0.01" class="mt-1 w-full accent-accent"
		value={$paintHardness} oninput={(e) => paintHardness.set(parseFloat(e.currentTarget.value))} />
</label>
<label class="mt-2 block text-[11px] text-text-muted" title="The most one stroke can reach, however often you go over a spot">
	Opacity <span class="tabular-nums text-text-2">{Math.round($paintOpacity * 100)}%</span>
	<input id="paint-opacity" type="range" min="0.01" max="1" step="0.01" class="mt-1 w-full accent-accent"
		value={$paintOpacity} oninput={(e) => paintOpacity.set(parseFloat(e.currentTarget.value))} />
</label>
<label class="mt-2 block text-[11px] text-text-muted" title="How much each dab adds: low flow builds up as you go over a spot">
	Flow <span class="tabular-nums text-text-2">{Math.round($paintFlow * 100)}%</span>
	<input id="paint-flow" type="range" min="0.01" max="1" step="0.01" class="mt-1 w-full accent-accent"
		value={$paintFlow} oninput={(e) => paintFlow.set(parseFloat(e.currentTarget.value))} />
</label>
<!-- 103 H1: dab spacing and the stroke stabiliser -->
<label class="mt-2 block text-[11px] text-text-muted" title="The gap between dabs, as a share of the brush width: low is a smooth line, high a dotted one">
	Spacing <span class="tabular-nums text-text-2">{Math.round($paintSpacing * 100)}%</span>
	<input id="paint-spacing" type="range" min="0.05" max="1" step="0.01" class="mt-1 w-full accent-accent"
		value={$paintSpacing} oninput={(e) => paintSpacing.set(parseFloat(e.currentTarget.value))} />
</label>
<label class="mt-2 block text-[11px] text-text-muted" title="Steadies the line: the brush trails the pen on a string and only moves when you pull it. 0 is off.">
	Smoothing <span class="tabular-nums text-text-2">{Math.round($paintSmoothing * 100)}%</span>
	<input id="paint-smoothing" type="range" min="0" max="1" step="0.01" class="mt-1 w-full accent-accent"
		value={$paintSmoothing} oninput={(e) => paintSmoothing.set(parseFloat(e.currentTarget.value))} />
</label>
<div class="mt-2 flex gap-1">
	<button id="paint-erase" type="button" aria-pressed={$paintErase}
		title="Eraser: paints back to the material's own colour or value (white for colour, roughness and metalness, black for glow)"
		class={'flex flex-1 items-center justify-center gap-1 rounded-sm px-2 py-0.5 text-[11px] ' + ($paintErase ? 'bg-accent-fill text-on-accent' : 'bg-surface-2 text-text-2 hover:bg-surface-active')}
		onclick={() => paintErase.update((v) => !v)}><Icon name="eraser" size={16} aria-hidden="true" />Eraser</button>
	<button id="paint-mirror" type="button" aria-pressed={$paintMirror}
		title="Mirror X: a stroke on the model also paints its mirror across the object's own X axis (not in this 2D view)"
		class={'flex flex-1 items-center justify-center gap-1 rounded-sm px-2 py-0.5 text-[11px] ' + ($paintMirror ? 'bg-accent-fill text-on-accent' : 'bg-surface-2 text-text-2 hover:bg-surface-active')}
		onclick={() => paintMirror.update((v) => !v)}><Icon name="flip-horizontal" size={16} aria-hidden="true" />Mirror X</button>
</div>
<div class="mt-2 text-[11px] text-text-muted" title="Use an image as the brush tip: its transparency (or its dark parts) is where it paints">Stamp</div>
<div id="paint-stamp" class="mt-1 flex">
	<HudImagePicker hash={$paintStamp} onpick={(next) => paintStamp.set(next)} />
</div>
<div class="mt-2 text-[11px] text-text-muted" title="How big a new map is when a stroke paints a slot that has no image yet">New map</div>
<div id="paint-map-size" class="mt-1 flex gap-1" role="radiogroup" aria-label="New map size">
	{#each [[1024, '1k'], [2048, '2k']] as [value, label] (value)}
		<button type="button" role="radio" aria-checked={$paintMapSize === value} data-value={value}
			title={'A new map is ' + value + ' x ' + value + ' pixels'}
			class={'flex-1 rounded-sm px-2 py-0.5 text-[11px] ' + ($paintMapSize === value ? 'bg-accent-fill text-on-accent' : 'bg-surface-2 text-text-2 hover:bg-surface-active')}
			onclick={() => paintMapSize.set(/** @type {any} */ (value))}>{label}</button>
	{/each}
</div>
{#if onrule}
	<div class="mt-3 text-[11px] text-text-muted" title="Paint the whole object at once, with the brush colour (or value), channel and opacity. One undo step.">Paint by rule</div>
	<div id="paint-rule" class="mt-1 grid grid-cols-2 gap-1">
		{#each RULE_CHOICES as [value, label, hint] (value)}
			<button type="button" data-rule={value} title={hint} disabled={ruleBusy}
				class="rounded-sm bg-surface-2 px-1 py-0.5 text-[11px] text-text-2 hover:bg-surface-active disabled:opacity-50"
				onclick={() => runRule(value)}>{label}</button>
		{/each}
	</div>
	<label class="mt-2 block text-[11px] text-text-muted" title="How far from the edge (Edges, Cavity) or the other object (Contact) it paints">
		Rule width <span class="tabular-nums text-text-2">{ruleWidthCm} cm</span>
		<Slider id="paint-rule-width" class="mt-1" width="100%" min={1} max={50} step={1} readout={false}
			value={ruleWidthCm} onchange={(/** @type {number} */ v) => (ruleWidthCm = Math.round(v) || 5)} />
	</label>
	<label class="mt-2 block text-[11px] text-text-muted" title="Break the paint into patches, as real wear is. 0 paints evenly.">
		Uneven <span class="tabular-nums text-text-2">{ruleUneven} %</span>
		<Slider id="paint-rule-uneven" class="mt-1" width="100%" min={0} max={100} step={5} readout={false}
			value={ruleUneven} onchange={(/** @type {number} */ v) => (ruleUneven = Math.round(v) || 0)} />
	</label>
{/if}
<label class="mt-2 flex items-center gap-2 text-[11px] text-text-muted" title="Show the channel you are painting by itself on the model (only on your screen)">
	<input id="paint-show-channel" type="checkbox" class="tp-check" checked={$paintShowChannel}
		onchange={(e) => paintShowChannel.set(e.currentTarget.checked)} />
	Show this channel alone
</label>
{#if $paintTargetInfo?.mode === 'vertex'}
	<p id="paint-target-info" class="mt-2 rounded-sm bg-surface-2 p-1.5 text-[10px] leading-relaxed text-ink-warn" role="status">
		{$paintTargetInfo.reason}
	</p>
{/if}
<p class="mt-2 text-[10px] leading-relaxed text-text-faint">
	Paint on the model in the viewport too: drag over the selected object. <span class="text-text-2">{keyText('Alt+click')}</span>
	picks the colour (or value) under the cursor, <span class="text-text-2">[</span> and <span class="text-text-2">]</span>
	size the brush, <span class="text-text-2">Esc</span> cancels a stroke. A shared material asks whether to paint
	every object that wears it.
</p>
