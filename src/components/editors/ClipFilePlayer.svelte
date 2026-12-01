<script lang="ts">
	// 107b-timeline (owner 29 Nov: "open a .tpanim for viewing and editing") — THE CLIP FILE FACE of the
	// Preview window. A `.tpanim` had no viewer: a double-click assigned it to the selected character and,
	// with nothing selected, only toasted. Here it plays ON ITS OWN SKELETON (the file's rest nodes, drawn as
	// the Explorer thumbnail draws them, so no model is needed), with its facts, a transport, and the edits
	// the Animation panel's clip tools make — trim, split, loop — each written as a NEW file beside it (the
	// clip tools' rule: a different motion is a different file; peers holding the old one keep exactly that).
	// "Play on the selection" is the old double-click, kept one press away.
	import { onDestroy } from 'svelte';
	import { get } from 'svelte/store';
	import Icon from '../ui/Icon.svelte';
	import { explorerItems, itemBlob } from '$lib/explorer';
	import { showToast } from '../../stores/appStore';
	import { selectedObjects, objectsGroup } from '../../stores/sceneStore';

	let { itemId = '', name = '' }: { itemId?: string; name?: string } = $props();

	let tp: any = $state(null);
	let failed = $state('');
	let facts: any = $state(null);
	let seam: any = $state(null);
	let at = $state(0);
	let playing = $state(true);
	let side = $state(false);
	let markIn = $state(0);
	let markOut = $state(0);
	let busy = $state(false);
	let canvas: HTMLCanvasElement | null = $state(null);
	let fmt: any = null;
	let body: boolean[] = [];
	let box = { cx: 0, cy: 0, span: 1 };
	let raf = 0;
	let last = 0;

	const item = $derived(($explorerItems as any[]).find((it) => it?.id === itemId) ?? null);

	async function load(id: string) {
		tp = null;
		failed = '';
		try {
			const [f, thumb, ops] = await Promise.all([import('$lib/tpanim/format.js'), import('$lib/tpanim/thumb.js'), import('$lib/tpanim/clipOps.js')]);
			fmt = f;
			const blob = await itemBlob(id);
			if (!blob) return void (failed = 'This clip is not on this device yet.');
			const clip = f.decodeTpanim(await blob.arrayBuffer());
			if (!clip.tracks.length || clip.nodes.length < 2) return void (failed = 'This clip has no skeleton to show.');
			body = thumb.bodyLines(clip);
			facts = f.clipFacts(clip);
			seam = ops.loopSeam(clip);
			fit(clip);
			tp = clip;
			at = 0;
			markIn = 0;
			markOut = clip.duration;
		} catch (error) {
			console.log('clip viewer', error);
			failed = 'This file is not a readable animation clip.';
		}
	}
	$effect(() => {
		void load(itemId);
	});

	/** the frame every sampled pose fits in, front or side @param {any} clip */
	function fit(clip: any) {
		let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
		for (let k = 0; k <= 8; k++) {
			const p = fmt.nodePositionsAt(clip, (k / 8) * clip.duration);
			clip.nodes.forEach((node: any, i: number) => {
				if (!body[i]) return;
				for (const j of [i, node.parent]) {
					const x = p[j * 3 + (side ? 2 : 0)];
					x0 = Math.min(x0, x);
					x1 = Math.max(x1, x);
					y0 = Math.min(y0, p[j * 3 + 1]);
					y1 = Math.max(y1, p[j * 3 + 1]);
				}
			});
		}
		box = Number.isFinite(x0) ? { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, span: Math.max(x1 - x0, y1 - y0, 1e-6) } : { cx: 0, cy: 0, span: 1 };
	}

	/** a theme colour for the canvas (the drawing is chrome, so it follows the theme) */
	function ink(token: string, fallback: string) {
		try {
			return getComputedStyle(canvas ?? document.documentElement).getPropertyValue(token).trim() || fallback;
		} catch {
			return fallback;
		}
	}

	function draw() {
		const c = canvas;
		if (!c || !tp || !fmt) return;
		const w = c.clientWidth, h = c.clientHeight;
		const dpr = window.devicePixelRatio || 1;
		if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
			c.width = Math.round(w * dpr);
			c.height = Math.round(h * dpr);
		}
		const g = c.getContext('2d');
		if (!g) return;
		g.setTransform(dpr, 0, 0, dpr, 0, 0);
		g.clearRect(0, 0, w, h);
		const size = Math.min(w, h);
		const k = (size * 0.8) / box.span;
		const ax = side ? 2 : 0;
		const p = fmt.nodePositionsAt(tp, at);
		g.lineCap = 'round';
		g.strokeStyle = ink('--accent', 'currentColor');
		g.lineWidth = 3;
		g.beginPath();
		tp.nodes.forEach((node: any, i: number) => {
			if (!body[i]) return;
			const a = node.parent * 3, b = i * 3;
			g.moveTo(w / 2 + (p[a + ax] - box.cx) * k, h / 2 - (p[a + 1] - box.cy) * k);
			g.lineTo(w / 2 + (p[b + ax] - box.cx) * k, h / 2 - (p[b + 1] - box.cy) * k);
		});
		g.stroke();
	}

	function frame(now: number) {
		raf = requestAnimationFrame(frame);
		if (!tp) return;
		if (playing && last) {
			at += (now - last) / 1000;
			if (at > tp.duration) at = tp.duration > 0 ? at % tp.duration : 0;
		}
		last = now;
		draw();
	}
	$effect(() => {
		raf = requestAnimationFrame(frame);
		return () => cancelAnimationFrame(raf);
	});
	$effect(() => {
		// a new view direction needs a new frame to fit in
		void side;
		if (tp) fit(tp);
	});
	onDestroy(() => cancelAnimationFrame(raf));

	export function toggle() {
		playing = !playing;
	}

	const clock = (t: number) => (Math.round(t * 100) / 100).toFixed(2) + ' s';
	const base = $derived(String(item?.name ?? name ?? 'Clip').replace(/\.tpanim$/i, ''));

	/** write one or more clips as new files beside this one @param {[any, string][]} out */
	async function write(out: [any, string][], what: string) {
		if (busy) return;
		busy = true;
		try {
			const { saveClip } = await import('$lib/tpanim/clipEdit.js');
			const names: string[] = [];
			for (const [clip, n] of out) {
				const saved = await saveClip({ ...clip, name: n }, n, item?.hash);
				if (!saved) throw new Error('not saved');
				names.push(saved.name);
			}
			showToast(what + ': ' + names.join(', ') + ' (beside the original, which stays as it was)');
		} catch {
			showToast('The new clip could not be written to the Explorer');
		} finally {
			busy = false;
		}
	}
	async function trim() {
		if (!tp) return;
		if (Math.abs(markOut - markIn) < 1 / tp.fps) return showToast('Set the in and out marks at least a frame apart');
		const ops = await import('$lib/tpanim/clipOps.js');
		await write([[ops.trimClip(tp, markIn, markOut), base + ' (trim)']], 'Trimmed');
	}
	async function split() {
		if (!tp) return;
		if (at <= 1 / tp.fps || at >= tp.duration - 1 / tp.fps) return showToast('Move the playhead inside the clip to split it');
		const ops = await import('$lib/tpanim/clipOps.js');
		const [a, b] = ops.splitClip(tp, at);
		await write([[a, base + ' A'], [b, base + ' B']], 'Split');
	}
	async function loopIt() {
		if (!tp) return;
		const ops = await import('$lib/tpanim/clipOps.js');
		await write([[ops.makeLoop(tp), base + ' (loop)']], 'Looped');
	}
	/** the double-click's old job: play it on the selected character (the rig the selection belongs to). 108 clip-keys:
	 * it also lands in the Animation window with this clip chosen; `keys` goes on to open it there as keys */
	async function playOnSelection(keys = false) {
		const pick = [...(get(selectedObjects) as any)][0];
		const uuid = typeof pick === 'string' ? pick : pick?.uuid;
		const assets = await import('$lib/tpanim/clipAssets.js');
		if (!uuid || !item?.hash) return showToast(assets.CLIP_NEEDS_TARGET);
		const target = assets.clipTargetOf(uuid);
		const clip = target ? await assets.openClipOn(target.uuid, { hash: item.hash, name: item.name }, { play: !keys }) : null;
		if (!target || !clip) return showToast(assets.CLIP_NEEDS_TARGET);
		if (!keys) return;
		const edit = await import('$lib/tpanim/clipEdit.js');
		// the file binds on that model first (a humanoid retarget is async): bounded wait, then the refusal says why
		for (let i = 0; i < 40 && !(await import('$lib/animatedImports')).threeClipOf(target.uuid, clip); i++) await new Promise((r) => setTimeout(r, 50));
		const r = await edit.editClipAsKeys(target.uuid, clip);
		if (r && 'error' in r) showToast(r.error);
	}
	const hasSelection = $derived(($selectedObjects as any[])?.length > 0);
</script>

<div class="cf-root" id="clip-file-viewer">
	{#if failed}
		<div class="cf-empty"><Icon name="person-standing" size={48} aria-hidden="true" /><span>{failed}</span></div>
	{:else if !tp}
		<div class="cf-empty"><Icon name="loader-circle" size={24} aria-hidden="true" /><span>Reading the clip</span></div>
	{:else}
		<canvas bind:this={canvas} class="cf-canvas" aria-label="The clip's skeleton, moving"></canvas>
		<div class="cf-facts" id="clip-file-facts">
			<span>{clock(facts.duration)}</span>
			<span>{facts.fps} fps, {facts.frames} frames</span>
			<span>{facts.humanoid ? 'humanoid' : 'skeleton'}, {facts.bones} bones</span>
			<span>{facts.tracks} tracks</span>
			<span>{facts.loop ? 'loops' : 'plays once'}</span>
			{#if seam}<span title="How far the last frame is from the first">seam {seam.angle.toFixed(1)}°</span>{/if}
		</div>
		<div class="tp-tr-strip cf-strip">
			<button id="clip-file-play" class="tp-tr-btn tp-tr-play" title={playing ? 'Pause (Space)' : 'Play (Space)'} aria-label={playing ? 'Pause' : 'Play'} onclick={toggle}>
				{#if playing}<Icon name="pause" size={16} aria-hidden="true" />{:else}<Icon name="play" size={16} aria-hidden="true" />{/if}
			</button>
			<input
				id="clip-file-seek"
				class="tp-tr-range tp-tr-seek"
				type="range"
				min="0"
				max={tp.duration}
				step={1 / tp.fps}
				aria-label="Clip position"
				value={at}
				oninput={(e) => ((playing = false), (at = Number((e.currentTarget as HTMLInputElement).value)))}
			/>
			<span class="tp-tr-time" id="clip-file-clock">{clock(at)}</span>
			<button class="tp-tr-btn" id="clip-file-side" aria-pressed={side} title={side ? 'Front view' : 'Side view'} aria-label="Side view" onclick={() => (side = !side)}>
				<Icon name="rotate-cw" size={16} aria-hidden="true" />
			</button>
		</div>
		<div class="cf-edit" id="clip-file-edit">
			<button class="cf-btn" id="clip-file-in" title="The trim starts here" onclick={() => (markIn = at)}>In {clock(markIn)}</button>
			<button class="cf-btn" id="clip-file-out" title="The trim ends here" onclick={() => (markOut = at)}>Out {clock(markOut)}</button>
			<button class="cf-btn" id="clip-file-trim" disabled={busy} title="Keep In to Out as a new clip file" onclick={trim}><Icon name="scissors" size={16} aria-hidden="true" /> Trim</button>
			<button class="cf-btn" id="clip-file-split" disabled={busy} title="Two new clip files, cut at the playhead" onclick={split}>Split here</button>
			<button class="cf-btn" id="clip-file-loop" disabled={busy} title="A new clip file whose end blends into its start" onclick={loopIt}><Icon name="repeat" size={16} aria-hidden="true" /> Loop it</button>
			<button class="cf-btn cf-primary" id="clip-file-apply" title="Play this clip on the selected character or model, for everyone" onclick={() => playOnSelection()}>
				<Icon name="person-standing" size={16} aria-hidden="true" /> Play on the selection
			</button>
			<button class="cf-btn" id="clip-file-keys" title="Open this clip on the selected character or model as keys in the Animation window (the file stays)" onclick={() => playOnSelection(true)}>
				<Icon name="spline" size={16} aria-hidden="true" /> Edit as keys
			</button>
		</div>
		{#if !hasSelection}
			<p class="cf-hint" id="clip-file-needs">Select a character or a model to play this clip on it, or to open it in the Animation window and edit it as keys.</p>
		{/if}
	{/if}
</div>

<style>
	.cf-root {
		position: absolute;
		inset: 0;
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 8px;
		color: var(--text-2);
	}
	.cf-canvas {
		flex: 1 1 auto;
		min-height: 80px;
		width: 100%;
	}
	.cf-empty {
		margin: auto;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 8px;
		font-size: 12px;
	}
	.cf-facts {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 10px;
		font-size: 11px;
		color: var(--text-muted);
	}
	.cf-edit {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}
	.cf-btn {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		border: 1px solid var(--border);
		border-radius: 4px;
		background: var(--surface-1);
		padding: 2px 8px;
		font-size: 11px;
		color: var(--text-2);
	}
	.cf-btn:hover:not(:disabled) {
		background: var(--surface-2);
		color: var(--text);
	}
	.cf-btn:disabled {
		opacity: 0.5;
	}
	.cf-hint {
		margin: 0;
		font-size: 11px;
		color: var(--text-muted);
	}
	.cf-primary {
		margin-left: auto;
		border-color: var(--accent);
		color: var(--text);
	}
</style>
