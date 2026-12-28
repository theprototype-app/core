<script>
	// 95 SM2 — SHARE A MOMENT: the last seconds of Play (the moment buffer, frozen while this is
	// open), a preview that loops the trim, a 3-10 s trim, GIF or MP4 written by the 68-V9 encoders
	// with the shared export progress pill, then Download / the system share sheet / Copy picture.
	// Mounted by MomentHost while `momentOpen`. It is a MENU in Play (HudLayer frees the pointer while
	// it is open), so Escape closes it instead of leaving Play.
	import { onMount, onDestroy } from 'svelte';
	import ModalDialog from '../ui/ModalDialog.svelte';
	import Segmented from '../ui/Segmented.svelte';
	import UiButton from '../ui/Button.svelte';
	import ExportProgress from '../ui/ExportProgress.svelte';
	import Icon from '../ui/Icon.svelte';
	import { momentOpen, momentQuality, momentLogo } from '$lib/moment/momentStores.js';
	import {
		clampTrim,
		defaultTrim,
		momentOutputPlan,
		coerceMomentQuality,
		takeEndText,
		MOMENT_SECONDS,
		MOMENT_MAX_TRIM,
		MOMENT_MIN_TRIM,
		MOMENT_GIF_MAX_SECONDS,
		MOMENT_QUALITIES,
		MOMENT_QUALITY_PRESETS,
		MOMENT_LOGO_ADVICE,
		momentLogoLabel
	} from '$lib/moment/momentCore.js';
	import { publishedLink } from '$lib/export/exportStores.js';
	import { exportConfig } from '$lib/export/exportBoot.js';
	import { templateLoaded } from '$lib/sceneTemplates';
	import { gameIdentity } from '$lib/gameIdentity.js';
	import { embedMode } from '$lib/playMode';
	import { formatBytes } from '$lib/recording/videoExportCore.js';

	/** @type {{t: number, bytes: number, data: Blob}[]} */
	let frames = $state.raw([]);
	/** @type {string[]} */
	let urls = $state.raw([]);
	let size = $state({ w: 0, h: 0 });
	let fps = $state(15);
	let ready = $state(false);
	/** 102b-sound: the scene's sound under the kept frames (null = the scene made none) @type {{sampleRate: number, channels: Float32Array[]} | null} */
	let audio = $state.raw(null);
	/** put the sound in the MP4 (a GIF has none) */
	let withSound = $state(true);
	/** the buffer module (returnMoment on close) @type {any} */
	let buffer = null;

	const first = $derived(frames[0]?.t ?? 0);
	const times = $derived(frames.map((f) => f.t - first));
	// moment-capture-controls: a Start / Stop TAKE (not the last seconds): as long as it ran, trimmed up to all of it
	let isTake = $state(false);
	let maxSeconds = $state(MOMENT_SECONDS);
	/** why the take ended, in words ('' = the person pressed Stop) */
	let takeNote = $state('');
	const maxLen = $derived(isTake ? maxSeconds : MOMENT_MAX_TRIM);
	const total = $derived(frames.length ? Math.min(maxSeconds, times[times.length - 1] + 1 / fps) : 0);
	let trim = $state({ start: 0, end: 0 });
	const length = $derived(Math.max(0, trim.end - trim.start));

	let format = $state('gif');
	/** @type {Record<string, string>} */
	let blockers = $state({ gif: '', mp4: '' });
	// ---- quality (Small / Standard / High) and the logo: both remembered on this device ----------
	const qualities = MOMENT_QUALITIES.map((q) => ({ value: q, label: MOMENT_QUALITY_PRESETS[q].label }));
	/** what the file will be: the preset, never above what was captured */
	const outPlan = $derived(momentOutputPlan($momentQuality, format, { w: size.w, h: size.h, fps }));
	const gifTooLong = $derived(format === 'gif' && length > MOMENT_GIF_MAX_SECONDS + 1e-6);
	/**
	 * the Big label's words: this scene's share link name when it has one (what was published from it, an exported
	 * game's title, or a game opened from its share page and still that game), else theprototype.app. Stores only.
	 */
	const logoLabel = $derived.by(() => {
		const from = $templateLoaded;
		const entry = from?.origin === 'community' && $gameIdentity?.pendingFork ? from.entry : null;
		// a share page that named nothing loads as the stand-in "Scene": that is not a name
		const opened = entry && !(entry.title === 'Scene' && entry.slug === 'scene') ? entry.title : '';
		return momentLogoLabel({ published: $publishedLink, exported: exportConfig?.title, opened });
	});
	/** a take is not given back to the buffer: closing it unmade asks once more */
	let discardAsked = $state(false);
	const formats = $derived([
		{ value: 'gif', label: 'GIF', disabled: !!blockers.gif, title: blockers.gif || undefined },
		{ value: 'mp4', label: 'MP4', disabled: !!blockers.mp4, title: blockers.mp4 || undefined }
	]);

	// ---- the preview: loops the trim at the game's speed --------------------------------------
	let playhead = $state(0);
	let playing = $state(typeof window === 'undefined' || !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
	const shownIndex = $derived.by(() => {
		let j = 0;
		while (j + 1 < times.length && times[j + 1] <= playhead + 1e-6) j++;
		return j;
	});
	/** @type {ReturnType<typeof setInterval> | null} */
	let ticker = null;

	// ---- the file --------------------------------------------------------------------------------
	/** @type {'trim' | 'encoding' | 'done'} */
	let phase = $state('trim');
	let progress = $state({ done: 0, total: 0 });
	let error = $state('');
	/** this browser reads the view empty: the words instead of an empty clip */
	let cannot = $state('');
	let note = $state('');
	/** @type {AbortController | null} */
	let abort = null;
	/** @type {null | {blob: Blob, url: string, name: string, mime: string, frames: number, fps: number, durationMs: number, width: number, height: number, encoder: string, sound?: string | null, soundNote?: string, quality?: string, logo?: string, logoLabel?: string, bitrate?: number}} */
	let result = $state(null);
	let canShare = $state(false);

	onMount(async () => {
		buffer = await import('$lib/moment/momentBuffer.js');
		const m = buffer.takeMoment();
		if (m.frames.length) {
			void Promise.all([buffer.momentReadsEmpty(), import('$lib/render/filmCheck.js')]).then(([empty, fc]) => {
				if (!empty) return;
				abort?.abort();
				cannot = fc.CANNOT_FILM;
				frames = [];
			});
		}
		frames = m.frames;
		size = m.size;
		fps = m.fps || 15;
		audio = m.audio ?? null;
		isTake = !!m.take;
		maxSeconds = m.take ? Math.max(m.maxSeconds || 0, MOMENT_MIN_TRIM) : MOMENT_SECONDS;
		takeNote = m.take ? takeEndText(m.why, m.seconds) : '';
		urls = m.frames.map((/** @type {any} */ f) => URL.createObjectURL(f.data));
		trim = defaultTrim(total, maxLen);
		playhead = trim.start;
		ready = true;
		ticker = setInterval(() => {
			if (!playing || phase === 'encoding' || length <= 0) return;
			let next = playhead + 1 / fps;
			if (next >= trim.end - 1e-6 || next < trim.start) next = trim.start;
			playhead = next;
		}, 1000 / fps);
		if (frames.length) {
			const ex = await import('$lib/moment/momentExport.js');
			blockers = { gif: ex.momentFormatBlocker('gif', size), mp4: ex.momentFormatBlocker('mp4', size) };
			if (blockers[format] && !blockers.mp4) format = 'mp4';
		}
	});

	onDestroy(() => {
		if (ticker) clearInterval(ticker);
		abort?.abort();
		for (const u of urls) URL.revokeObjectURL(u);
		if (result) URL.revokeObjectURL(result.url);
		// the moment goes back to the buffer, so pressing again reaches back the full 10 s
		// (a take is not put back: it is not "the last seconds")
		buffer?.returnMoment(frames, isTake);
	});

	/** @param {'start'|'end'} which @param {number} value */
	function setTrim(which, value) {
		trim = clampTrim(total, which === 'start' ? value : trim.start, which === 'end' ? value : trim.end, which, maxLen);
		playhead = which === 'start' ? trim.start : Math.max(trim.start, trim.end - 1);
	}

	function close() {
		// a take that no file was made from is gone once this closes: the first press only says so
		if (isTake && !result && frames.length && !discardAsked) {
			discardAsked = true;
			note = 'This recording is not saved yet. Close again to discard it.';
			return;
		}
		momentOpen.set(false);
	}

	async function make() {
		if (phase === 'encoding' || !frames.length || gifTooLong) return;
		error = '';
		note = '';
		discardAsked = false;
		phase = 'encoding';
		progress = { done: 0, total: Math.max(1, Math.round(length * outPlan.fps)) };
		abort = new AbortController();
		try {
			const ex = await import('$lib/moment/momentExport.js');
			const out = await ex.encodeMoment({
				frames,
				start: trim.start,
				end: trim.end,
				format,
				size,
				fps,
				quality: $momentQuality,
				logo: $momentLogo,
				logoLabel,
				audio: withSound ? audio : null,
				signal: abort.signal,
				onProgress: (done, totalFrames) => (progress = { done, total: totalFrames })
			});
			if (result) URL.revokeObjectURL(result.url);
			result = { ...out, url: URL.createObjectURL(out.blob) };
			phase = 'done';
			canShare = shareable(out.blob, out.name);
			// in the editor the file also lands in Explorer ▸ Recordings (the Share as video rule); a
			// published game's player has no library, so nothing is kept for them
			if (!$embedMode) {
				const { saveToExplorer } = await import('$lib/recording/recorder.js');
				const saved = await saveToExplorer(new Uint8Array(await out.blob.arrayBuffer()), out.name, null, out.mime, out.mime.startsWith('video/') ? 'video' : 'image');
				note = [out.soundNote, saved.note].filter(Boolean).join(' ');
			}
		} catch (e) {
			const err = /** @type {any} */ (e);
			if (err?.name === 'AbortError') phase = 'trim';
			else {
				error = `Could not make the ${format.toUpperCase()}: ` + (err?.message || String(err));
				phase = 'trim';
			}
		} finally {
			abort = null;
		}
	}

	/** @param {Blob} blob @param {string} name */
	function shareable(blob, name) {
		try {
			const file = new File([blob], name, { type: blob.type });
			return typeof navigator !== 'undefined' && typeof navigator.share === 'function' && !!navigator.canShare?.({ files: [file] });
		} catch {
			return false;
		}
	}

	function download() {
		if (!result) return;
		const a = document.createElement('a');
		a.href = result.url;
		a.download = result.name;
		document.body.appendChild(a);
		a.click();
		a.remove();
	}

	async function share() {
		if (!result) return;
		try {
			const file = new File([result.blob], result.name, { type: result.mime });
			await navigator.share({ files: [file], title: 'A moment from my game' });
		} catch (e) {
			if (/** @type {any} */ (e)?.name !== 'AbortError') note = 'Could not open the share sheet: download the file instead.';
		}
	}

	/** a frame as a PNG blob @param {ImageBitmapSource} data @returns {Promise<Blob>} */
	async function framePng(data) {
		const bitmap = await createImageBitmap(data);
		const c = document.createElement('canvas');
		c.width = bitmap.width;
		c.height = bitmap.height;
		c.getContext('2d')?.drawImage(bitmap, 0, 0);
		bitmap.close?.();
		return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('no picture'))), 'image/png'));
	}

	/** the frame on screen as a PNG (the clipboard takes pictures, not GIFs or videos) */
	async function copyPicture() {
		const url = urls[shownIndex];
		if (!url) return;
		// The write is issued INSIDE the click, with the PROMISE of the picture: WebKit refuses a clipboard
		// write made once the click's task has passed, and making the PNG takes two awaits (mac-safari card 5).
		const png = framePng(frames[shownIndex].data);
		png.catch(() => {}); // its failure is reported by the write below, not as an unhandled rejection
		try {
			try {
				await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
			} catch {
				// a browser that takes only a finished Blob: the late write, as before
				await navigator.clipboard.write([new ClipboardItem({ 'image/png': await png })]);
			}
			note = 'The picture on screen is on the clipboard.';
		} catch {
			note = 'This browser would not copy a picture: download the file instead.';
		}
	}

	/** Escape closes the preview and nothing else (in Play it would otherwise also leave Play) */
	function onKey(/** @type {KeyboardEvent} */ e) {
		if (e.key !== 'Escape') return;
		e.preventDefault();
		e.stopPropagation();
		if (phase === 'encoding') abort?.abort();
		else close();
	}

	const fmtS = (/** @type {number} */ s) => s.toFixed(1) + ' s';
	const percent = $derived(progress.total ? Math.round((progress.done / progress.total) * 100) : 0);
</script>

<svelte:window onkeydowncapture={onKey} />

<ModalDialog title={isTake ? 'Share a recording' : 'Share a moment'} open={$momentOpen} modal outsideclose={phase !== 'encoding' && !isTake} width="md" onclose={close} oncancel={(/** @type {Event} */ e) => {
		e.preventDefault();
		if (phase !== 'encoding') close();
	}}>
	<div id="moment-dialog" class="mo-wrap" data-phase={phase} data-frames={frames.length} data-total={total.toFixed(2)} data-start={trim.start} data-end={trim.end} data-take={isTake ? '1' : '0'} data-capture="{size.w}x{size.h}@{fps}">
		{#if !ready}
			<p class="mo-dim">Getting the moment…</p>
		{:else if cannot}
			<p id="moment-cannot" class="mo-warn" role="alert">{cannot}</p>
			<div class="mo-actions"><UiButton id="moment-close" variant="secondary" onclick={close}>Close</UiButton></div>
		{:else if !frames.length}
			<p id="moment-empty" class="mo-dim">Nothing recorded yet: play a few seconds, then try again.</p>
			<div class="mo-actions"><UiButton id="moment-close" variant="secondary" onclick={close}>Close</UiButton></div>
		{:else if phase === 'done' && result}
			<div id="moment-result" class="mo-result" data-sound={result.sound ?? ''} data-width={result.width} data-height={result.height} data-quality={result.quality ?? ''} data-logo={result.logo ?? ''} data-logo-label={result.logoLabel ?? ''} data-bitrate={result.bitrate ?? 0} data-mime={result.mime} data-bytes={result.blob.size} data-frames={result.frames} data-fps={result.fps} data-duration-ms={result.durationMs}>
				{#if result.mime.startsWith('video/')}
					<!-- svelte-ignore a11y_media_has_caption -->
					<video id="moment-video" class="mo-view" src={result.url} controls loop muted playsinline autoplay={playing}></video>
				{:else}
					<img id="moment-image" class="mo-view" src={result.url} alt="The moment, looping" />
				{/if}
				<div class="mo-dim">{(result.durationMs / 1000).toFixed(1)} s · {result.width} × {result.height} · {result.fps} fps{result.sound ? ' · with sound' : ''} · {formatBytes(result.blob.size)}</div>
				<div class="mo-actions">
					<UiButton id="moment-download" variant="primary" icon="download" onclick={download}>Download</UiButton>
					{#if canShare}
						<UiButton id="moment-share-sheet" variant="secondary" icon="share-2" onclick={share}>Share…</UiButton>
					{/if}
					<UiButton id="moment-copy" variant="secondary" icon="copy" title="Copy the picture on screen (the clipboard takes pictures, not GIFs or videos)" onclick={copyPicture}>Copy picture</UiButton>
					<UiButton id="moment-again" variant="ghost" onclick={() => (phase = 'trim')}>Trim again</UiButton>
				</div>
			</div>
		{:else}
			<div class="mo-stage">
				<img id="moment-preview" class="mo-view" src={urls[shownIndex]} alt={isTake ? 'The recording' : 'The last seconds of play'} data-index={shownIndex} />
				<button
					id="moment-play"
					type="button"
					class="mo-play"
					aria-label={playing ? 'Pause the preview' : 'Play the preview'}
					aria-pressed={playing}
					onclick={() => (playing = !playing)}
				>
					<Icon name={playing ? 'pause' : 'play'} size={16} aria-hidden="true" />
				</button>
			</div>
			<div class="mo-trim">
				<label class="mo-row">
					<span>Start</span>
					<input id="moment-trim-start" type="range" min="0" max={total} step="0.1" value={trim.start} disabled={phase === 'encoding'} oninput={(e) => setTrim('start', Number(e.currentTarget.value))} />
					<span class="mo-num">{fmtS(trim.start)}</span>
				</label>
				<label class="mo-row">
					<span>End</span>
					<input id="moment-trim-end" type="range" min="0" max={total} step="0.1" value={trim.end} disabled={phase === 'encoding'} oninput={(e) => setTrim('end', Number(e.currentTarget.value))} />
					<span class="mo-num">{fmtS(trim.end)}</span>
				</label>
				<div id="moment-length" class="mo-dim">
					{#if isTake}{fmtS(length)} of the {fmtS(total)} recorded{:else}{fmtS(length)} of the last {fmtS(total)} (3 to 10 s){/if}
				</div>
				{#if takeNote}<div id="moment-take-note" class="mo-dim" role="status">{takeNote}</div>{/if}
			</div>
			<div class="mo-row">
				<span>Format</span>
				<Segmented id="moment-format" label="Format" options={formats} value={format} disabled={phase === 'encoding'} onchange={(v) => (format = v)} />
			</div>
			<div class="mo-row">
				<span>Quality</span>
				<Segmented id="moment-quality" label="Quality" options={qualities} value={$momentQuality} disabled={phase === 'encoding'} onchange={(v) => momentQuality.set(coerceMomentQuality(v))} />
			</div>
			<div id="moment-quality-line" class="mo-dim" data-limited={outPlan.limited ? '1' : '0'}>
				{outPlan.size.w} × {outPlan.size.h} · {outPlan.fps} fps{#if outPlan.limited}. This one was captured smaller: {MOMENT_QUALITY_PRESETS[$momentQuality].label} applies in full from the next capture.{/if}
			</div>
			<div class="mo-row mo-logo" role="group" aria-label="Logo in the file">
				<span>Logo</span>
				<span id="moment-logo" class="mo-logo-btns" data-value={$momentLogo}>
					<UiButton id="moment-logo-small" size="sm" variant={$momentLogo === 'small' ? 'primary' : 'secondary'} pressed={$momentLogo === 'small'} disabled={phase === 'encoding'} title="The logo, small, in the bottom-right corner" onclick={() => momentLogo.set('small')}>Small logo</UiButton>
					<UiButton id="moment-logo-big" size="sm" variant={$momentLogo === 'big' ? 'primary' : 'secondary'} pressed={$momentLogo === 'big'} disabled={phase === 'encoding'} title="The logo and {logoLabel}" data-label={logoLabel} onclick={() => momentLogo.set('big')}>Big label</UiButton>
					<UiButton id="moment-logo-off" size="sm" variant="danger" pressed={$momentLogo === 'off'} disabled={phase === 'encoding'} onclick={() => momentLogo.set('off')}>{$momentLogo === 'off' ? 'Logo removed' : 'Remove logo'}</UiButton>
				</span>
			</div>
			<div id="moment-logo-advice" class="mo-dim">{MOMENT_LOGO_ADVICE}</div>
			{#if audio}
				<label class="mo-check" title={format === 'gif' ? 'A GIF has no sound: pick MP4 to keep it' : "Put the scene's music and sound effects in the MP4 (never voices or a microphone)"}>
					<input id="moment-sound" class="tp-check" type="checkbox" checked={withSound && format !== 'gif'} disabled={format === 'gif' || phase === 'encoding'} onchange={(e) => (withSound = e.currentTarget.checked)} />
					Scene sound{format === 'gif' ? ' (MP4 only)' : ''}
				</label>
			{/if}
			{#if blockers[format]}<p class="mo-warn">{blockers[format]}</p>{/if}
			<!-- moment-webkit: the greyed-out choice says why on screen too (a phone has no hover title) -->
			{#if blockers.mp4 && format !== 'mp4'}<p id="moment-mp4-blocked" class="mo-dim">MP4: {blockers.mp4}</p>{/if}
			{#if gifTooLong}<p id="moment-gif-long" class="mo-warn">A GIF is at most {MOMENT_GIF_MAX_SECONDS} s: shorten the trim, or pick MP4.</p>{/if}
			{#if error}<p id="moment-error" class="mo-warn" role="alert">{error}</p>{/if}
			{#if phase === 'encoding'}
				<ExportProgress
					idPrefix="moment"
					inline
					status="recording"
					{percent}
					label="Making the {format.toUpperCase()}"
					detail="frame {progress.done} / {progress.total}"
					frames={progress.done}
					total={progress.total}
					oncancel={() => abort?.abort()}
				/>
			{:else}
				<div class="mo-actions">
					<UiButton id="moment-make" variant="primary" disabled={!!blockers[format] || length <= 0 || gifTooLong} onclick={make}>Make {format.toUpperCase()}</UiButton>
					<UiButton id="moment-close" variant="ghost" onclick={close}>{isTake && !result ? 'Discard' : 'Close'}</UiButton>
				</div>
			{/if}
		{/if}
		{#if note}<p id="moment-note" class="mo-dim" role="status">{note}</p>{/if}
	</div>
</ModalDialog>

<style>
	.mo-wrap {
		display: flex;
		flex-direction: column;
		gap: 10px;
		font-size: var(--fs-desc);
		color: var(--text);
	}
	.mo-logo-btns {
		display: inline-flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.mo-stage {
		position: relative;
	}
	.mo-view {
		display: block;
		width: 100%;
		max-height: 46vh;
		object-fit: contain;
		border-radius: 8px;
		background: var(--bg-app);
	}
	.mo-play {
		position: absolute;
		left: 8px;
		bottom: 8px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 32px;
		height: 32px;
		border: 1px solid var(--border);
		border-radius: 50%;
		background: var(--surface-1);
		color: var(--text);
		cursor: pointer;
	}
	.mo-play:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}
	.mo-trim {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.mo-row {
		display: flex;
		align-items: center;
		gap: 10px;
	}
	.mo-row > span:first-child {
		width: 52px;
		flex: none;
		color: var(--text-muted);
	}
	.mo-row input[type='range'] {
		flex: 1;
		accent-color: var(--accent);
	}
	.mo-check {
		display: flex;
		align-items: center;
		gap: 8px;
		color: var(--text-muted);
	}
	.mo-num {
		width: 48px;
		text-align: right;
		font-variant-numeric: tabular-nums;
	}
	.mo-dim {
		color: var(--text-muted);
		margin: 0;
	}
	.mo-warn {
		color: var(--warn-text);
		margin: 0;
	}
	.mo-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.mo-result {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	@media (pointer: coarse) {
		.mo-play {
			width: 44px;
			height: 44px;
		}
	}
</style>
