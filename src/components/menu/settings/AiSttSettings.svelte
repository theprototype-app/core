<script module>
	// what the I4 settings search matches this section by, beyond its row names
	export const keywords = ['voice', 'voice typing', 'speech', 'speech to text', 'stt', 'whisper', 'dictation', 'dictate', 'microphone', 'mic', 'transcription', 'openai', 'groq', 'self-hosted', 'faster-whisper', 'vr', 'ai', 'speak replies', 'spoken replies', 'text to speech', 'tts', 'read aloud', 'speaker', 'kokoro', 'piper', 'russian voice', 'hands-free', 'handsfree', 'voice mode', 'conversation', 'headphones', 'interrupt'];
</script>

<script>
	// 36-vr-ai (plan F2) — VOICE TYPING, one section in its own file, registered in Settings ▸ AI with one
	// line. The speech-to-text provider the AI assistant's mic uses, on desktop and in the headset. Three
	// presets, all the OpenAI-compatible /audio/transcriptions shape; the config is LOCAL to this device
	// (safeStorage, plaintext like every AI key here).
	//
	// 37-settings (R21): the provider is a segmented control with its status as a badge; the server form
	// is a SUB-PAGE ("AI › Voice typing server") reached by a NavRow. 59 T4: the NavRow is the Tools &
	// connections hub's Voice typing row now, and the preset picker moved into the sub-page.
	// `subpage` renders that form (the
	// AI page passes it while the sub-page is open). Same store, same key (aiStt).
	//
	// fw-voice-replies: the page is "Voice" now, typing AND replies. SPOKEN REPLIES sit below the typing form in this
	// same file (no new component: the build is at its file ceiling): the "Speak replies" switch, the engine (browser
	// voice / OpenAI / a custom OpenAI-style server / the person's own Mac or PC), a voice PER LANGUAGE (English,
	// Russian) with a Test each, speed and length. Config: lib/ai/tts.js (key aiTts) behind aiState.loadSpeech; the switch is aiState.speakReplies (key aiSpeak). This device only.
	import { noEsc } from '$lib/keyLabel.js';
	import Section from '../../ui/Section.svelte';
	import SettingRow from '../../ui/SettingRow.svelte';
	import Segmented from '../../ui/Segmented.svelte';
	import Button from '../../ui/Button.svelte';
	import Badge from '../../ui/Badge.svelte';
	import Toggle from '../../ui/Toggle.svelte';
	import Slider from '../../ui/Slider.svelte';
	import ThemedSelect from '../../ui/ThemedSelect.svelte';
	import { speakReplies, speaking, ttsHint, loadSpeech } from '$lib/ai/aiState.js';
	import { appleTouchDevice } from '$lib/deviceClass.js';
	const apple = appleTouchDevice(); // voice-hf-vr-phones: hands-free is not offered on iPhone / iPad
	import { STT_PRESETS, sttConfig, setSttConfig, applySttPreset, sttReady, sttPresetFor, transcribe, describeSttError, silentWav } from '$lib/ai/stt.js';

	/** @type {{subpage?: boolean}} */
	let { subpage = false } = $props();

	/** @type {{ok: boolean, detail: string} | null} */
	let testResult = $state(null);
	let testing = $state(false);

	/** @param {Event} e */
	const value = (e) => /** @type {HTMLInputElement} */ (e.currentTarget).value;

	async function test() {
		testing = true;
		testResult = null;
		try {
			await transcribe(silentWav());
			testResult = { ok: true, detail: 'Connected. The server accepted a recording' };
		} catch (error) {
			testResult = { ok: false, detail: describeSttError(error) };
		}
		testing = false;
	}

	const preset = $derived(sttPresetFor($sttConfig.preset));
	const ready = $derived(sttReady($sttConfig));
	// ---- fw-voice-replies: spoken replies ----
	// The engines and the queue are NOT on the boot path (aiState.loadSpeech fetches them with the assistant's chunk),
	// so this page asks for them when it opens and mirrors their two stores into local state.
	let S = $state(/** @type {Awaited<ReturnType<typeof loadSpeech>> | null} */ (null));
	let tts = $state(/** @type {import('$lib/ai/tts.js').TtsConfig | null} */ (null));
	let deviceList = $state(/** @type {SpeechSynthesisVoice[]} */ ([]));
	// voice-hf-core: the hands-free store (the headphones switch and the guard's message), mirrored the same way
	let hands = $state.raw(/** @type {{headphones: boolean, notice: string} | null} */ (null));
	$effect(() => {
		if (!subpage) return;
		let alive = true;
		/** @type {(() => void)[]} */
		const stops = [];
		void loadSpeech().then((m) => {
			if (!alive) return;
			S = m;
			stops.push(m.tts.ttsConfig.subscribe((c) => (tts = c)), m.tts.browserVoiceList.subscribe((l) => (deviceList = l)), m.handsFree.handsFree.subscribe((v) => (hands = v)));
		});
		return () => {
			alive = false;
			for (const stop of stops) stop();
		};
	});
	const ttsPreset = $derived(S && tts ? S.tts.ttsPresetFor(tts.preset) : null);
	const ttsNeeds = $derived(S && tts ? S.tts.ttsMissing(tts) : '');
	/** @type {Record<string, string>} */
	const ENGINE_NOTES = {
		browser: 'This device’s own voices: no key, no server, nothing to download. Some browser voices (Chrome, Android) send the text to a cloud service to speak it.',
		openai: 'OpenAI’s speech API with your key. Each spoken sentence is sent to OpenAI.',
		custom: 'Any server with an OpenAI-style /audio/speech call (Kokoro-FastAPI, openedai-speech and others). Each spoken sentence is sent to that server.',
		lab: 'A speech server on your own Mac or PC (Kokoro, Piper, Qwen3-TTS behind an OpenAI-style API). Type its address; the sentences stay on your machines.'
	};
	/** what the server offers, for the fields' suggestions (free text always works) */
	/** @type {{models: string[], voices: string[]}} */
	let choices = $state({ models: [], voices: [] });
	let listNote = $state('');
	let listing = $state(false);
	async function loadLists() {
		if (!S || !ttsPreset?.server) return;
		listing = true;
		choices = await S.tts.listTtsChoices();
		listing = false;
		listNote = !tts?.baseUrl
			? ''
			: choices.models.length || choices.voices.length
				? choices.models.length + ' models and ' + choices.voices.length + ' voices offered: pick from the fields’ lists, or type a name'
				: 'This server offers no lists: type the model and the voice by name';
	}
	// the lists follow the engine, the address and the key; the device's voices are read once the page is open
	$effect(() => {
		void tts?.preset;
		void tts?.baseUrl;
		void tts?.apiKey;
		if (!subpage || !S || !ttsPreset) return;
		choices = { models: [], voices: [] };
		listNote = '';
		if (ttsPreset.server) void loadLists();
		else void S.tts.loadBrowserVoices();
	});
	/** @param {string} lang */
	const deviceVoices = (lang) => deviceList.filter((v) => S?.tts.langOf(v.lang) === lang);
	/** @param {string} lang */
	const voiceItems = (lang) => [
		{ value: '', name: 'Automatic' },
		...deviceVoices(lang).map((v) => ({ value: v.voiceURI, name: v.name + (v.localService ? '' : ' (online)'), title: v.lang + (v.localService ? ', on this device' : ', may use a cloud service') }))
	];
	let ttsTest = $state(/** @type {{lang: string, ok: boolean, detail: string} | null} */ (null));
	let ttsTesting = $state('');
	/** @param {string} lang */
	async function testVoice(lang) {
		if (!S) return;
		if (ttsTesting) {
			S.ttsPlayback.stopSpeaking();
			return;
		}
		ttsTesting = lang;
		ttsTest = null;
		try {
			await S.ttsPlayback.speakTest(lang);
			ttsTest = { lang, ok: true, detail: 'Spoken' };
		} catch (error) {
			if (/** @type {any} */ (error)?.name !== 'AbortError') ttsTest = { lang, ok: false, detail: error instanceof Error && error.name === 'Error' ? error.message : S.tts.describeTtsError(error) };
		}
		ttsTesting = '';
	}

	const PRESETS = STT_PRESETS.map((p) => ({ value: p.preset, label: p.preset === 'custom' ? 'Self-hosted' : p.label, title: p.label }));
</script>

<div id="ai-stt-settings" class="contents" data-keywords={keywords.join(' ')}>
	{#if subpage}
		<!-- 59 T4: Tools & connections ▸ Voice typing ▸ Set up — the provider picker sits above the form -->
		<Section variant="card" label="Voice typing" badge="This device">
			<SettingRow id="row-stt-preset" label="Voice typing provider" description="Speech to text for the assistant’s mic, in the AI window and in VR." wide>
				<Segmented id="ai-stt-preset" label="Voice typing provider" options={PRESETS} value={$sttConfig.preset} onchange={(v) => { applySttPreset(v); testResult = null; }} />
				<span id="ai-stt-status"><Badge tone={ready ? 'ok' : 'warn'} text={ready ? 'Ready' : $sttConfig.enabled === false ? 'Switched off' : preset.needsKey ? 'Needs an API key' : 'Needs a base URL'} /></span>
			</SettingRow>
		</Section>
		<Section variant="card" label="Voice typing server" badge="This device">
			<SettingRow id="row-stt-base" label="Base URL" description="The OpenAI-compatible endpoint, ending in /v1." wide>
				<input id="ai-stt-base" class="settings-text" placeholder="https://…/v1" autocomplete="off" value={$sttConfig.baseUrl} onchange={(e) => setSttConfig({ baseUrl: value(e) })} />
			</SettingRow>
			<SettingRow id="row-stt-key" label="API key" description={preset.needsKey ? 'Needed for this provider.' : 'Only if your server asks for one.'} wide>
				<!-- new-password: keeps the browser's password manager from pairing the URL and the key -->
				<input id="ai-stt-key" class="settings-text" type="password" placeholder="API key" autocomplete="new-password" value={$sttConfig.apiKey} onchange={(e) => setSttConfig({ apiKey: value(e) })} />
			</SettingRow>
			<SettingRow id="row-stt-model" label="Model" wide>
				<input id="ai-stt-model" class="settings-text" placeholder="whisper-1" autocomplete="off" value={$sttConfig.model} onchange={(e) => setSttConfig({ model: value(e) })} />
			</SettingRow>
			<SettingRow id="row-stt-language" label="Language hint" description="For example en. Blank detects the language." wide>
				<input id="ai-stt-language" class="settings-text" placeholder="en" autocomplete="off" value={$sttConfig.language} onchange={(e) => setSttConfig({ language: value(e) })} />
			</SettingRow>
			<SettingRow id="row-stt-test" label="Test connection" description="Sends half a second of silence to the server.">
				<Button id="ai-stt-test" size="sm" variant="outline" disabled={testing} onclick={test}>{testing ? 'Testing…' : 'Test'}</Button>
				{#snippet extra()}
					{#if testResult}
						<span id="ai-stt-test-result" class={testResult.ok ? 'stt-ok' : 'stt-bad'}>{testResult.ok ? '✓' : '✗'} {testResult.detail}</span>
					{/if}
				{/snippet}
			</SettingRow>
		</Section>

		<!-- fw-voice-replies: SPOKEN REPLIES (text to speech), the other half of the Voice page -->
		<Section variant="card" label="Spoken replies" badge="This device">
			<SettingRow id="row-tts-speak" label="Speak replies" description="Reads the assistant’s replies out loud as they arrive, in the AI window and in VR. The mic, Esc, Stop or a new message cuts the voice.">
				<Toggle id="ai-tts-speak" checked={$speakReplies} label="Speak replies" onchange={() => speakReplies.set(!$speakReplies)} />
				{#snippet extra()}
					{#if $ttsHint}<span id="ai-tts-hint" class="stt-bad">{$ttsHint}</span>{/if}
				{/snippet}
			</SettingRow>
			{#if S && tts && ttsPreset}
				{@const T = S.tts}
				<SettingRow id="row-tts-preset" label="Voice engine" description={ENGINE_NOTES[tts.preset]} wide>
					<Segmented id="ai-tts-preset" label="Voice engine" options={T.TTS_PRESETS.map((p) => ({ value: p.preset, label: p.short, title: p.label }))} value={tts.preset} onchange={(v) => { T.applyTtsPreset(v); ttsTest = null; }} />
					<span id="ai-tts-status"><Badge tone={ttsNeeds ? 'warn' : 'ok'} text={ttsNeeds || 'Ready'} /></span>
				</SettingRow>
				{#if ttsPreset.server}
					<SettingRow id="row-tts-base" label="Base URL" description="The OpenAI-style endpoint, ending in /v1. From this https page a plain http address works only for this computer (localhost): use https for another machine." wide>
						<input id="ai-tts-base" class="settings-text" placeholder={ttsPreset.placeholder} autocomplete="off" value={tts.baseUrl} onchange={(e) => T.setTtsConfig({ baseUrl: value(e) })} />
					</SettingRow>
					<SettingRow id="row-tts-key" label="API key" description={ttsPreset.needsKey ? 'Needed for this provider.' : 'Only if your server asks for one.'} wide>
						<input id="ai-tts-key" class="settings-text" type="password" placeholder="API key" autocomplete="new-password" value={tts.apiKey} onchange={(e) => T.setTtsConfig({ apiKey: value(e) })} />
					</SettingRow>
					<SettingRow id="row-tts-lists" label="Models and voices" description="Asks the server for its lists (/models and /audio/voices). A server without them still works: type the names.">
						<Button id="ai-tts-lists" size="sm" variant="outline" disabled={listing || !tts.baseUrl} onclick={loadLists}>{listing ? 'Asking…' : 'Refresh'}</Button>
						{#snippet extra()}
							{#if listNote}<span id="ai-tts-lists-note" class="stt-note">{listNote}</span>{/if}
						{/snippet}
					</SettingRow>
					<datalist id="ai-tts-models">{#each choices.models as m (m)}<option value={m}></option>{/each}</datalist>
					<datalist id="ai-tts-voices">{#each choices.voices as v (v)}<option value={v}></option>{/each}</datalist>
				{/if}
				{#each T.VOICE_LANGS as lang (lang)}
					{@const name = T.LANG_NAMES[lang]}
					{@const none = !ttsPreset.server && deviceList.length > 0 && !deviceVoices(lang).length}
					<SettingRow
						id={'row-tts-voice-' + lang}
						label={name + ' voice'}
						description={ttsPreset.server
							? 'The model and the voice for ' + name + ' replies. Both blank: ' + name + ' replies stay silent.'
							: none
								? 'This device has no ' + name + ' voice: ' + name + ' replies stay silent. Add one in the system’s speech settings, or choose a speech server.'
								: 'Replies in ' + name + ' use this voice.'}
						wide
					>
						{#if ttsPreset.server}
							<input id={'ai-tts-model-' + lang} class="settings-text tts-half" list="ai-tts-models" placeholder="model" aria-label={name + ' model'} autocomplete="off" value={tts.voices[lang].model} onchange={(e) => T.setTtsVoice(lang, { model: value(e) })} />
							<input id={'ai-tts-voice-' + lang} class="settings-text tts-half" list="ai-tts-voices" placeholder="voice" aria-label={name + ' voice'} autocomplete="off" value={tts.voices[lang].voice} onchange={(e) => T.setTtsVoice(lang, { voice: value(e) })} />
						{:else if none}
							<span id={'ai-tts-novoice-' + lang}><Badge tone="warn" text={'No ' + name + ' voice'} /></span>
						{:else}
							<ThemedSelect id={'ai-tts-voice-' + lang} items={voiceItems(lang)} value={tts.voices[lang].voice} onchange={(v) => T.setTtsVoice(lang, { voice: v })} />
						{/if}
						<Button id={'ai-tts-test-' + lang} size="sm" variant="outline" disabled={!!ttsNeeds || (!!ttsTesting && ttsTesting !== lang)} onclick={() => testVoice(lang)}>{ttsTesting === lang ? ($speaking ? 'Stop' : 'Testing…') : 'Test'}</Button>
						{#snippet extra()}
							{#if ttsTest && ttsTest.lang === lang}
								<span id={'ai-tts-test-result-' + lang} class={ttsTest.ok ? 'stt-ok' : 'stt-bad'}>{ttsTest.ok ? '✓' : '✗'} {ttsTest.detail}</span>
							{/if}
						{/snippet}
					</SettingRow>
				{/each}
				<SettingRow id="row-tts-speed" label="Speed">
					<Slider id="ai-tts-speed" label="Speaking speed" min={0.5} max={2} step={0.05} value={tts.speed} format={(v) => v.toFixed(2) + '×'} onchange={(v) => T.setTtsConfig({ speed: v })} />
				</SettingRow>
				<SettingRow id="row-tts-length" label="How much to say" description="The first two sentences of each reply, or the whole reply (up to about 1,500 characters). Code, lists of numbers, links and ids are never read out.">
					<Segmented id="ai-tts-length" label="How much to say" options={[{ value: 'short', label: 'First sentences' }, { value: 'full', label: 'Whole reply' }]} value={tts.length} onchange={(v) => T.setTtsConfig({ length: v === 'full' ? 'full' : 'short' })} />
				</SettingRow>
				{#if ttsPreset.server}
					<SettingRow id="row-tts-format" label="Audio format" description="What the server is asked for. mp3 works everywhere; wav starts fastest on a local server.">
						<ThemedSelect id="ai-tts-format" items={T.TTS_FORMATS.map((f) => ({ value: f, name: f }))} value={tts.format} onchange={(v) => T.setTtsConfig({ format: v })} />
					</SettingRow>
				{/if}
			{/if}
		</Section>

		<!-- voice-hf-core: HANDS-FREE. The mode itself has no setting (its button is in the AI window; it is never stored); the one switch here widens what the microphone does, so only the person sets it -->
		<Section variant="card" label="Hands-free" badge="This device">
			<p id="ai-hf-about" class="stt-note">
				{noEsc('Start hands-free with its button in the AI window or the VR AI panel. While the assistant speaks, the microphone is ignored: press Esc, tap the Speaking line or press Stop to cut it.')}
			</p>
			{#if apple}<p id="ai-hf-ios" class="stt-note">Hands-free is not available on iPhone and iPad yet.</p>{/if}
			<SettingRow
				id="row-hf-headphones"
				label="I am wearing headphones"
				description="Lets you interrupt the assistant by talking. On speakers the assistant would hear its own voice and stop itself, so leave this off without headphones. A VR headset’s built-in speakers count as speakers."
			>
				<Toggle id="ai-hf-headphones" checked={hands?.headphones === true} label="I am wearing headphones" disabled={!S} onchange={() => S?.handsFree.setHeadphones(!hands?.headphones)} />
				{#snippet extra()}
					{#if hands?.notice && /^Voice interruption/.test(hands.notice)}<span id="ai-hf-guard" class="stt-bad">{hands.notice}</span>{/if}
				{/snippet}
			</SettingRow>
			<p id="ai-hf-tuning" class="stt-note">
				How fast it reacts (when a turn starts and ends, how much talking interrupts) was set from recordings and will be retuned with a real-room test.
			</p>
		</Section>
	{/if}
</div>

<style>
	.contents {
		display: contents;
	}
	.stt-ok {
		font-size: var(--fs-desc);
		color: var(--ink-good);
	}
	.stt-note {
		font-size: var(--fs-desc);
		color: var(--text-muted);
	}
	.tts-half {
		flex: 1 1 7rem;
		min-width: 0;
	}
	.stt-bad {
		font-size: var(--fs-desc);
		color: var(--ink-bad);
	}
</style>
