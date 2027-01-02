<script lang="ts">
	// uir-chat — THE ASSISTANT TAB of the Chat window (was the AI assistant's own window: roadmap #10 A6,
	// 56 C1/C8/C11, 73 AI2/AI8/AI11, 86 B1/B2, 86-fix N1). The target picker lists your own providers
	// and the AI AGENTS in the session; with an agent picked the body is that agent's conversation
	// (AgentThread), the composer sends `agentchat` requests and Stop cancels the running one. A
	// `.tpchat` dropped here (or double-clicked in the Explorer) opens it. A conversation with your own
	// provider is kept on this device ($lib/chat/chatSaves) and comes back after a reload.
	// The element keeps the id `ai-assistant-window`: it is what every caller and suite addresses.
	import { minimalScroll } from '$lib/ui/minimalScroll.js';
	import { showToast, aiAssistantHidden } from '../../../stores/appStore';
	import Icon from '../../ui/Icon.svelte';
	import Button from '../../ui/Button.svelte';
	import EmptyState from '../../ui/EmptyState.svelte';
	import AgentLog from '../AgentLog.svelte'; // 55 A8
	import ChatAttach from './ChatAttach.svelte'; // 56 C8
	import AgentThread from '../AgentThread.svelte'; // 56 C1
	import {
		chatTarget,
		activeChatId,
		agentTargets,
		agentChatState,
		agentStatusOf,
		sendToAgent,
		stopAgentRequest,
		canStop,
		iAmViewer,
		newChat,
		openChatInAssistant,
		peerLabel
	} from '$lib/agentChat';
	import { runningRequest, samePeer } from '$lib/agentChatCore';
	import { chatIdOfItem } from '$lib/chat/tpchatStore.js';
	import { rolesInfo } from '$lib/cloudHooks';
	import ConnectClaude from '../connect/ConnectClaude.svelte'; // 86 B1/B2
	import AiWelcome from '../AiWelcome.svelte'; // 86-fix N1
	import { aiEnabled, aiProviders, aiActiveProvider, setAiActiveProvider, aiReady } from '$lib/ai/providers';
	import { visionSupport } from '$lib/ai/visionLimits.js'; // 73 AI8 + AI11
	import { aiMessages, aiBusy, aiStatus, aiQuiet, keepWaitingAi, runPrompt, resendFrom, sentMessage, stopAi, speakReplies, speaking, ttsHint, loadSpeech, replyStats } from '$lib/ai/aiState.js'; // + fw-voice-replies
	import { statsLine } from '$lib/ai/chatWaitCore.js'; // 197-chat-wait: a leaf
	import { summaryLine, sentSummary, sentDetails, replyDetails, detailsText, rawText } from '$lib/ai/chatActionsCore.js'; // 197-chat-actions: a leaf
	import { openSettingsAt } from '$lib/settings/openSettingsAt.js';
	/** 197-chat-actions: the panel open under a row (Details, Raw, or the model list of "Retry with another model") */
	let panel = $state<Record<number, 'details' | 'raw' | 'model' | undefined>>({});
	/** the row whose action row a tap opened (a pointer shows it on hover) */
	let actsFor = $state(-1);
	/** Edit & resend: the sent message now in the composer (its row), null otherwise */
	let editing = $state<number | null>(null);
	// kept by row number: a new or restored conversation starts with all of them closed
	$effect(() => {
		if ($aiMessages.length === 0) {
			panel = {};
			actsFor = -1;
		}
		if (editing !== null && $aiMessages[editing]?.role !== 'user') editing = null;
	});
	const togglePanel = (i: number, which: 'details' | 'raw' | 'model') => (panel[i] = panel[i] === which ? undefined : which);
	/** inside the press, so Safari allows it; the hidden field is for a page with no async clipboard */
	async function copyText(text: string, what: string) {
		let ok = false;
		try {
			await navigator.clipboard.writeText(text);
			ok = true;
		} catch {
			const ta = document.createElement('textarea');
			ta.value = text;
			ta.setAttribute('readonly', '');
			ta.style.cssText = 'position:fixed;opacity:0;top:0;left:0';
			document.body.appendChild(ta);
			ta.select();
			try {
				ok = document.execCommand('copy');
			} catch {}
			ta.remove();
		}
		showToast(ok ? what + ' copied' : 'Could not copy: select the text and copy it by hand');
	}
	/** Resend (a sent message) and Retry (a reply): the conversation is cut at that sent message and it runs again */
	function resend(i: number) {
		panel = {};
		actsFor = -1;
		editing = null;
		void resendFrom(i);
	}
	function retryWith(i: number, providerId: string) {
		setAiActiveProvider(providerId);
		resend(i);
	}
	/** Edit & resend: the words (and pictures) go back into the composer; Send then replaces the message */
	async function editResend(i: number) {
		const sent = await sentMessage(i);
		if (!sent || $aiBusy) return;
		editing = sent.row;
		prompt = sent.text;
		pending = sent.images;
		actsFor = -1;
		focusComposer();
	}
	function cancelEdit() {
		editing = null;
		prompt = '';
		pending = [];
	}
	/** an error that names a retired model: the model list is the provider's row in Settings ▸ AI */
	const chooseModel = () => void openSettingsAt('ai');
	/** "Switch model" on a silent request: stop it (what arrived is kept) and hand over the Talk-to list; with one
	 * provider there is nothing to switch to here, so Settings ▸ AI opens */
	function switchModel() {
		stopAi();
		const pick = document.getElementById('ai-target') as HTMLSelectElement | null;
		if (!pick || $aiProviders.length < 2) return void openSettingsAt('ai');
		pick.focus();
		try {
			pick.showPicker?.();
		} catch {}
	}
	import { sttConfig, sttReady } from '$lib/ai/stt';
	import { explainMissing, openToolRow } from '$lib/tools/toolLinks.js'; // 59 T5
	import { composerSeed } from '$lib/chat/composerSeed.js';
	import { derived } from 'svelte/store';
	import { dictation, startDictation, stopDictation } from '$lib/ai/sttCapture';
	import { phoneFirstDetents } from '$lib/ui/phoneShell.js';
	import { appleTouchDevice } from '$lib/deviceClass.js'; // voice-hf-vr-phones: no hands-free on iPhone / iPad yet
	import { onDestroy, untrack } from 'svelte';

	let { visible = true, historyOpen = false, welcome = $bindable(false) }: { visible?: boolean; historyOpen?: boolean; welcome?: boolean } = $props();

	let prompt = $state('');
	/** 56 C8: pictures for the next message, ready for a request's `images` */
	let pending: any[] = $state([]);
	let scroller: any = $state(null);
	let promptInput: any = $state(null);

	/** 59 T5: the mic's tooltip says what is missing (the press opens its row) */
	const voiceReady = derived(sttConfig, (c) => sttReady(c));

	// 56 C1: the agent this tab talks to (null = the configured provider, as before)
	const agentId = $derived($chatTarget?.kind === 'agent' ? $chatTarget.id : null);
	const agentRow = $derived(agentId ? $agentTargets.find((t) => samePeer(t.id, agentId)) ?? null : null);
	const agentInfo = $derived(agentId ? { id: agentId, name: agentRow?.name ?? peerLabel(agentId) } : null);
	const agentChat = $derived($activeChatId ? $agentChatState.chats[$activeChatId] ?? null : null);
	const running = $derived(agentId ? runningRequest(agentChat) : null);
	const agentMuted = $derived(agentId ? !!agentStatusOf($agentChatState, agentId)?.muted : false);
	// re-read on a roles change (the argument is the dependency)
	const viewerNow = (_roles: any) => iAmViewer();
	const amViewer = $derived(viewerNow($rolesInfo));
	const mayStop = $derived(!!running && canStop(running));
	// 73 AI8 + AI11: what the assistant's model takes (an agent answers for itself: null)
	const vision = $derived(agentId ? null : visionSupport($aiProviders.find((p) => p.id === $aiActiveProvider) ?? null));
	/** the picker's value: `p:<provider id>` or `a:<agent peer id>` */
	const pickValue = $derived(agentId ? 'a:' + agentId : $aiActiveProvider ? 'p:' + $aiActiveProvider : '');
	// 86-fix N1: no provider ready → the tab opens on the welcome (Connect Claude / your own provider)
	const needsSetup = $derived.by(() => {
		void [$aiEnabled, $aiProviders, $aiActiveProvider];
		return !aiReady();
	});
	$effect(() => {
		welcome = needsSetup && !$aiMessages.length && !agentId;
	});
	// 54i: on a phone the welcome sheet opens at full height until the person moves it (the window's
	// sheet key is 'chat' now; only while this tab shows the welcome)
	$effect(() => {
		const want = welcome && visible ? 'full' : '';
		phoneFirstDetents.update((m) => {
			if ((m.chat ?? '') === want) return m;
			const next = { ...m };
			if (want) next.chat = want;
			else delete next.chat;
			return next;
		});
	});

	function submit() {
		const text = prompt.trim();
		if (agentId) {
			if ((!text && !pending.length) || !agentRow || agentMuted) return;
			if (!sendToAgent(text, { agentId, images: pending })) {
				showToast('Not connected. Your message was not sent.');
				return;
			}
			prompt = '';
			pending = [];
			return;
		}
		// 73 AI2: the pictures go to the provider too. Not set up yet: runPrompt only sends you to Settings, keep what you wrote
		if ((!text && !pending.length) || $aiBusy) return;
		// 73 AI11: a model that can't see them never receives them; the tray stays for a model that can
		if (pending.length && vision?.ok === false) return showToast(vision.reason);
		const images = pending;
		const edit = editing;
		if (aiReady()) {
			prompt = '';
			pending = [];
			editing = null;
		}
		// 197-chat-actions: an edited message replaces the one it came from (and all after it)
		if (edit !== null) {
			panel = {};
			void resendFrom(edit, { text, images });
		} else runPrompt(text, images);
	}

	/** pick an agent: its newest chat in this scene, else a fresh one @param {string} id */
	function pickAgent(id: string) {
		chatTarget.set({ kind: 'agent', id });
		const chats = Object.values($agentChatState.chats).filter((c: any) => samePeer(c.agent, id));
		const newest: any = chats.sort((a: any, b: any) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0];
		if (newest) activeChatId.set(newest.id);
		else newChat();
	}

	/** the composer takes focus (after New chat) */
	export function focusComposer() {
		requestAnimationFrame(() => promptInput?.focus());
	}

	// "Change with AI" in Edit Mesh: its words start the message (never sent), in front of anything already typed
	$effect(() => {
		const seed = $composerSeed;
		if (!seed || !visible) return;
		if (agentId) return void chatTarget.set(null); // the pick is in this tab, so it is this tab's Assistant that can read it
		composerSeed.set('');
		const typed = untrack(() => prompt);
		if (!typed.startsWith(seed)) prompt = seed + typed;
		requestAnimationFrame(() => {
			promptInput?.focus();
			promptInput?.setSelectionRange?.(prompt.length, prompt.length);
		});
	});

	/** C11: a chat dragged onto the tab opens it here — a Scene ▸ chats card, a Library `.tpchat`, or a desktop file */
	const isTpchatName = (name: unknown) => /\.tpchat$/i.test(String(name ?? ''));
	function chatDragOver(e: DragEvent) {
		const types = e.dataTransfer?.types;
		if (types?.includes('application/x-explorer-item') || types?.includes('Files')) {
			e.preventDefault();
			if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
		}
	}
	async function chatDrop(e: DragEvent) {
		const file = [...(e.dataTransfer?.files ?? [])].find((f) => isTpchatName(f.name));
		const raw = e.dataTransfer?.getData('application/x-explorer-item');
		let item: any = file ?? null;
		if (!item && raw) {
			try {
				item = JSON.parse(raw);
			} catch {
				return;
			}
		}
		// images and other files are the composer's (56-media)
		if (!item || !(file || item.kind === 'tpchat' || item.kind === 'chat' || item.chatId || isTpchatName(item.name))) return;
		e.preventDefault();
		e.stopPropagation();
		const id = await chatIdOfItem(item);
		if (id) openChatInAssistant(id);
		else showToast('That file is not a chat this scene knows.');
	}

	// 36-vr-ai (F2): voice typing — click to listen, click again to stop; the transcript lands in the input,
	// EDITABLE (nothing is sent until you press Send). The VR panel's mic sends instead.
	async function toggleMic() {
		// hands-free holds the microphone: the mic button only cuts the voice (and listening goes on)
		if (hfOn) return void hf?.stopPress();
		if ($dictation.state === 'recording') {
			const text = await stopDictation();
			if (text) {
				prompt = prompt.trim() ? prompt.trimEnd() + ' ' + text : text;
				requestAnimationFrame(() => promptInput?.focus());
			} else if ($dictation.error) showToast('Voice typing: ' + $dictation.error);
			return;
		}
		if ($dictation.state !== 'idle') return;
		if (explainMissing('voiceTyping')) return; // 59 T5: says what is missing, opens its row
		const ok = await startDictation('desktop');
		if (!ok && $dictation.error) showToast('Voice typing: ' + $dictation.error);
	}

	// fw-voice-replies: "Speak replies", this device's switch. On = each reply is read out sentence by sentence as it
	// arrives; the mic, Esc, a new message and Stop cut it. The engine and the voices are in Settings > AI > Voice.
	async function toggleSpeak() {
		const on = !$speakReplies;
		speakReplies.set(on); // on also fetches the speech code (it is not on the boot path)
		if (!on) return;
		const missing = await loadSpeech().then((s) => s.tts.ttsMissing()).catch(() => '');
		if (missing) showToast('Spoken replies: ' + missing + '. Set it up in Settings > AI > Voice.');
	}
	const speakTitle = $derived(
		!$speakReplies
			? 'Speak replies (off)'
			: $ttsHint || 'Speak replies (on). Esc or the mic stops the voice. Some browser voices send the text to a cloud service; choose the voice in Settings > AI > Voice.'
	);

	// voice-hf-core: HANDS-FREE. The button starts it (after the first-start text, once per device): it listens, sends
	// what was said as this window's own message, speaks the reply and listens again. While the assistant speaks the
	// microphone is ignored (half-duplex); only with "I am wearing headphones" does talking interrupt it. The code
	// (speech.handsFree) loads with the speech modules on the first press; nothing of it is on the boot. Never
	// started by an app, never stored: it ends with this tab going out of sight, and a reload starts with it off.
	let hf: any = $state.raw(null);
	let hfView = $state.raw({ state: 'off', ask: false, notice: '', headphones: false, owner: '' });
	// a session the VR AI panel started is the panel's: this window's out-of-sight and busy rules leave it alone
	const hfMine = $derived(hfView.owner !== 'vr');
	const hfOffered = !appleTouchDevice();
	let hfUnsub: (() => void) | null = null;
	const hfOn = $derived(hfView.state !== 'off');
	const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
	async function loadHandsFree() {
		if (hf) return hf;
		const m = (await loadSpeech()).handsFree;
		hfUnsub ??= m.handsFree.subscribe((v: any) => (hfView = v));
		return (hf = m);
	}
	/** a spoken turn goes out exactly as a typed one would (same target, same policy, same confirmations) */
	function sendSpoken(text: string) {
		if (agentId) return !!agentRow && !agentMuted && sendToAgent(text, { agentId, images: [] }) === true;
		if (!aiReady() || $aiBusy) return false;
		runPrompt(text, []);
		return true;
	}
	const replyBusy = () => (agentId ? !!running : $aiBusy);
	// 197: where a spoken turn would go now. Hands-free does not start without one (it says what is missing), and a
	// turn that was not sent names the same reason.
	const spokenTarget = () => ({
		agent: agentId ? { name: agentInfo?.name, present: !!agentRow, muted: agentMuted } : null,
		aiReady: aiReady()
	});
	async function toggleHandsFree(agreed = false) {
		let m: any;
		try {
			m = await loadHandsFree();
		} catch {
			return showToast('Hands-free could not load. Check the connection and try again.');
		}
		if (hfOn) return m.stopHandsFree();
		if (!visible) return;
		await m.startHandsFree({ send: sendSpoken, canSend: () => !!agentId || !$aiBusy, busy: replyBusy, target: spokenTarget, agreed });
	}
	$effect(() => {
		const busy = agentId ? !!running : $aiBusy;
		if (hfOn && hfMine) hf?.setBusy(busy);
	});
	// out of sight = off: the microphone is never open behind a hidden tab of this window
	$effect(() => {
		// (the AI window closing hides it without unmounting this tab: aiAssistantHidden says so)
		if ((!visible || $aiAssistantHidden !== '') && (hfOn || hfView.ask) && hfMine) hf?.stopHandsFree();
	});
	onDestroy(() => {
		if (hfMine) hf?.stopHandsFree();
		hfUnsub?.();
	});
	const hfLine = $derived(
		hfView.state === 'speaking'
			? hfView.headphones
				? 'Speaking. Talk to interrupt'
				: coarse
					? 'Speaking. Tap here to stop'
					: 'Speaking. Press Esc or click here to stop'
			: hfView.state === 'sending' || hfView.state === 'thinking'
				? 'Thinking'
				: hfOn
					? 'Listening'
					: ''
	);

	// autoscroll the transcript on new content
	let lastLen = 0;
	$effect(() => {
		const len = $aiMessages.length;
		const busy = $aiBusy; // also retrigger while streaming grows the last bubble
		void busy;
		void visible;
		if (!scroller) return;
		if (len !== lastLen || busy || visible) {
			lastLen = len;
			// uir-int (connector-relay, N6 folded): with no messages the pane is the WELCOME, read from the top — its first
			// card is Connect Claude, and showing the tab scrolled it out of a short dock (191-int: the old scroll to
			// #connect-claude-button went with that button in #816; it was a dead lookup since)
			requestAnimationFrame(() => {
				if (!scroller) return;
				scroller.scrollTop = len ? scroller.scrollHeight : 0;
			});
		}
	});

	function onActiveChange(e: Event) {
		const v = (e.currentTarget as HTMLSelectElement).value;
		if (v.startsWith('a:')) {
			pickAgent(v.slice(2));
			return;
		}
		chatTarget.set(null);
		const id = v.startsWith('p:') ? v.slice(2) : v;
		setAiActiveProvider(id || null);
	}

	const placeholder = $derived.by(() => {
		if ($dictation.state === 'recording') return 'Listening… click the mic to stop';
		if ($dictation.state === 'transcribing') return 'Transcribing…';
		if (agentId) {
			if (!agentRow) return (agentInfo?.name ?? 'The agent') + ' has left this session';
			if (agentMuted) return (agentInfo?.name ?? 'The agent') + ' is muted by the host';
			return 'Message ' + (agentInfo?.name ?? 'the agent') + '…';
		}
		return 'Ask the assistant…';
	});
	// fix-ai-chat-focus: the TEXT field stays enabled while the Assistant works — disabling a focused input drops the
	// focus to <body>, so the person's next words went to the viewport mid-word. submit() and runPrompt already refuse a
	// second send while busy; the attach/mic buttons keep this rule
	const inputDisabled = $derived(agentId ? !agentRow || agentMuted : $aiBusy);
</script>

{#snippet acts(m: any, i: number, sent: boolean)}
	<!-- 197-chat-actions: one small row under a message: Copy, Details, Raw, then Resend / Edit & resend (sent) or
	     Retry / Retry with another model (a reply). A pointer shows it on hover, a tap on the message opens it.
	     Details and Raw each carry their own copy button; the summary line is the "Always show details line" setting -->
	{@const open = panel[i]}
	{@const side = sent ? 'self-end' : m.role === 'stopped' || m.role === 'summary' ? 'self-center' : 'self-start'}
	<li class="ai-acts {side}" class:ai-acts-on={actsFor === i || !!open} data-row={i} data-side={sent ? 'sent' : 'reply'}>
		<button type="button" class="ai-act" data-act="copy" title="Copy" aria-label="Copy message" onclick={() => copyText(String(m.content ?? ''), 'Message')}
			><Icon name="copy" size={16} aria-hidden="true" /></button
		>
		{#if m.stats}
			<button type="button" class="ai-act" class:ai-stats-i={!sent} data-act="details" title="Details" aria-expanded={open === 'details'} onclick={() => togglePanel(i, 'details')}
				><Icon name="info" size={16} aria-hidden="true" /><span class="ai-sr">{open === 'details' ? 'Hide details' : 'Details'}</span></button
			>
			{#if sent ? m.stats.rawRequest : m.stats.raw}
				<button type="button" class="ai-act ai-raw-i" data-act="raw" title={sent ? 'Raw request' : 'Raw answer'} aria-expanded={open === 'raw'} onclick={() => togglePanel(i, 'raw')}
					><Icon name="braces" size={16} aria-hidden="true" /><span class="ai-sr">{open === 'raw' ? 'Hide raw' : 'Raw'}</span></button
				>
			{/if}
		{/if}
		{#if sent}
			<button type="button" class="ai-act" data-act="resend" title="Resend" aria-label="Resend" disabled={$aiBusy} onclick={() => resend(i)}
				><Icon name="repeat" size={16} aria-hidden="true" /></button
			>
			<button type="button" class="ai-act" data-act="edit" title="Edit & resend" aria-label="Edit and resend" disabled={$aiBusy} onclick={() => editResend(i)}
				><Icon name="pencil" size={16} aria-hidden="true" /></button
			>
		{:else}
			<button type="button" class="ai-act" data-act="retry" title="Retry" aria-label="Retry" disabled={$aiBusy} onclick={() => resend(i)}
				><Icon name="rotate-cw" size={16} aria-hidden="true" /></button
			>
			<button type="button" class="ai-act" data-act="model" title="Retry with another model" aria-label="Retry with another model" aria-expanded={open === 'model'} disabled={$aiBusy} onclick={() => togglePanel(i, 'model')}
				><Icon name="arrow-left-right" size={16} aria-hidden="true" /></button
			>
		{/if}
	</li>
	{#if open === 'details' && m.stats}
		{@const rows = sent ? sentDetails(m.stats, String(m.content ?? ''), m.images?.length ?? 0) : replyDetails(m.stats)}
		<li class="ai-stats ai-panel {side}" data-panel="details">
			{#if !sent}<span class="ai-stats-line">{statsLine(m.stats)}</span>{/if}
			<dl class="ai-dl">
				{#each rows as [k, v] (k)}
					<dt>{k}</dt>
					<dd>{v}</dd>
				{/each}
			</dl>
			<button type="button" class="ai-pill" data-act="copy-details" onclick={() => copyText(detailsText(rows, sent ? '' : statsLine(m.stats)), 'Details')}>Copy details</button>
		</li>
	{:else if open === 'raw' && m.stats}
		<li class="ai-stats ai-panel ai-raw-row {side}" data-panel="raw">
			{#if sent}
				<pre class="ai-raw ai-raw-req" aria-label="Raw request, keys removed">{m.stats.rawRequest}</pre>
				{#if m.stats.rawTools}
					<details class="ai-raw-tools">
						<summary>Tool schemas ({m.stats.sent?.toolCount ?? 0})</summary>
						<pre class="ai-raw ai-raw-schemas">{m.stats.rawTools}</pre>
					</details>
				{/if}
			{:else}
				<pre class="ai-raw" aria-label="Raw provider answer, keys removed">{m.stats.raw}</pre>
			{/if}
			<button type="button" class="ai-pill" data-act="copy-raw" onclick={() => copyText(rawText(m.stats, sent), 'Raw JSON')}>Copy raw</button>
		</li>
	{:else if open === 'model'}
		<li class="ai-stats ai-panel {side}" data-panel="model">
			{#each $aiProviders.filter((p) => p.id !== $aiActiveProvider) as p (p.id)}
				<button type="button" class="ai-pill ai-model-pick" disabled={$aiBusy} onclick={() => retryWith(i, p.id)}>{p.label} · {p.model}</button>
			{:else}
				<span>No other model is set up.</span>
				<button type="button" class="ai-pill" onclick={chooseModel}>Open Settings ▸ AI</button>
			{/each}
		</li>
	{/if}
	{#if $replyStats && m.stats && (sent || !m.statsMore)}
		<li class="ai-stats ai-sum {side}">{sent ? sentSummary(m.stats, String(m.content ?? '')) : summaryLine(m.stats)}</li>
	{/if}
{/snippet}

<div
	id="ai-assistant-window"
	class="cha flex min-h-0 flex-1 flex-col"
	role="tabpanel"
	aria-label="AI assistant"
	aria-labelledby="chat-tab-assistant"
	data-target={agentId ? 'agent' : 'provider'}
	hidden={!visible}
	tabindex="-1"
	ondragover={chatDragOver}
	ondrop={chatDrop}
>
	<!-- 86 B1/B2: Connect Claude (signed-in cloud builds only); the welcome carries it while no provider is set up -->
	{#if !welcome}<ConnectClaude />{/if}
	<div class="ai-body relative flex min-h-0 flex-1 flex-col">
		{#if agentId}
			<!-- 56 C1: the conversation with the agent, its A8 steps interleaved -->
			<AgentThread chatId={$activeChatId} agent={agentInfo} visible={visible && !historyOpen} />
		{:else}
			<!-- 55 A8: what the AI agents in the session did, on every peer -->
			<AgentLog />

			<!-- a scroll region keyboard users can reach (axe scrollable-region-focusable): the empty state holds nothing focusable -->
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<div bind:this={scroller} class="min-h-0 flex-1 overflow-y-auto px-2 py-2" use:minimalScroll tabindex="0" role="region" aria-label="Assistant messages">
				{#if welcome}
					<AiWelcome />
				{:else if !$aiMessages.length}
					<EmptyState
						icon="sparkles"
						title="Describe a scene and I'll build it"
						description={'For example: "a small campfire ring with 6 rocks and a cone flame". Your chats are kept on this device.'}
					/>
				{/if}
				<ul class="flex flex-col gap-1.5">
					{#each $aiMessages as m, i (i)}
						{#if m.role === 'user'}
							<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
							<li class="ai-msg ai-user max-w-[85%] self-end" onclick={() => (actsFor = actsFor === i ? -1 : i)}>
								{#if m.images?.length}
									<!-- 73 AI2: local to this device; the provider chat is not replicated -->
									<span class="ai-pics">
										{#each m.images as pic, k (k)}
											<img class="ai-pic" src={pic.url} alt={pic.name} />
										{/each}
									</span>
								{/if}
								{m.content}
							</li>
						{:else if m.role === 'assistant'}
							<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
							<li class="ai-msg ai-reply max-w-[90%] self-start whitespace-pre-wrap" onclick={() => (actsFor = actsFor === i ? -1 : i)}>
								{m.content}{#if m.streaming}<span class="ai-caret" aria-hidden="true"></span>{/if}
							</li>
						{:else if m.role === 'tool-status'}
							<li class="ai-note inline-flex items-center gap-1 self-center text-center">
								<Icon name="settings" size={16} aria-hidden="true" />{m.content}
							</li>
						{:else if m.role === 'summary'}
							<li class="ai-note ai-ok self-center text-center">{m.content}</li>
						{:else if m.role === 'stopped'}
							<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
							<li class="ai-note ai-stopped self-center text-center" onclick={() => (actsFor = actsFor === i ? -1 : i)}>{m.content}</li>
						{:else if m.role === 'error'}
							<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
							<li class="ai-msg ai-err inline-flex max-w-[90%] items-start gap-1.5 self-start" onclick={() => (actsFor = actsFor === i ? -1 : i)}>
								<Icon name="triangle-alert" size={16} aria-hidden="true" /><span
									>{m.content}{#if m.action === 'models'}
										<button type="button" class="ai-err-link" onclick={chooseModel}>Choose a model</button>{/if}</span
								>
							</li>
						{/if}
						{#if m.role === 'user'}
							{@render acts(m, i, true)}
						{:else if (m.role === 'assistant' && !m.streaming) || m.role === 'error' || m.role === 'stopped' || (m.stats && !m.statsMore)}
							{@render acts(m, i, false)}
						{/if}
					{/each}
					{#if $aiBusy && $aiStatus}
						<li class="ai-note ai-wait self-center text-center" role="status">{$aiStatus}</li>
					{/if}
					{#if $aiBusy && $aiQuiet}
						<!-- 197-chat-wait: thirty silent seconds: the person decides, nothing is cut off before the limit -->
						<li class="ai-quiet inline-flex flex-wrap items-center justify-center gap-1.5 self-center">
							<Button id="ai-keep-waiting" variant="outline" size="sm" onclick={keepWaitingAi}>Keep waiting</Button>
							<Button
								id="ai-quiet-stop"
								variant="outline"
								size="sm"
								onclick={() => {
									stopAi();
									hf?.stopPress(); // the same Stop as the composer's
								}}>Stop</Button
							>
							<Button id="ai-switch-model" variant="outline" size="sm" onclick={switchModel}>Switch model</Button>
						</li>
					{/if}
				</ul>
			</div>
		{/if}
	</div>

	<div class="ai-composer shrink-0">
		{#if editing !== null && !agentId}
			<div id="ai-editing" class="ai-editing mb-1.5 flex items-center gap-1.5" role="status">
				<span class="flex-1">Editing an earlier message: Send replaces it and everything after it.</span>
				<button type="button" class="ai-pill" onclick={cancelEdit}>Cancel</button>
			</div>
		{/if}
		<div class="mb-1.5 flex items-center gap-1.5">
			{#if $aiProviders.length || $agentTargets.length || agentId}
				<select id="ai-target" class="tp-field flex-1" aria-label="Talk to" value={pickValue} onchange={onActiveChange}>
					{#if $aiProviders.length}
						<optgroup label="Assistant">
							{#each $aiProviders as p (p.id)}
								<option value={'p:' + p.id}>{p.label} · {p.model}</option>
							{/each}
						</optgroup>
					{:else}
						<option value="" disabled>No assistant set up (Settings ▸ AI)</option>
					{/if}
					{#if $agentTargets.length || agentId}
						<optgroup label="AI agents in this session">
							{#each $agentTargets as t (t.id)}
								<option value={'a:' + t.id}>{t.label}</option>
							{/each}
							{#if agentId && !agentRow}
								<option value={'a:' + agentId}>{agentInfo?.name ?? 'AI agent'} · left</option>
							{/if}
						</optgroup>
					{/if}
				</select>
			{:else}
				<!-- 38 NOTES-38 #24 (design page): the hint is the way there — 59 T5: the Chat providers
				     row in Settings › AI, the same place the provider toast opens -->
				<span class="ai-hint flex-1"
					>No chat provider yet. <button type="button" id="ai-hint-setup" class="ai-hint-link" onclick={() => openToolRow('chat')}
						>Set one up in Settings ▸ AI</button
					></span
				>
			{/if}
		</div>
		{#if hfView.ask && hfMine}
			<!-- the first start on this device: what an open microphone means, before it opens -->
			<div id="ai-handsfree-ask" class="ai-hf-ask" role="group" aria-label="Start hands-free">
				<p>Hands-free keeps the microphone on. What it hears is sent to your voice typing service and then to the assistant as your message. People near you are heard too.</p>
				<div class="flex gap-1.5">
					<Button id="ai-handsfree-start" variant="primary" size="sm" onclick={() => toggleHandsFree(true)}>Start</Button>
					<Button id="ai-handsfree-cancel" variant="outline" size="sm" onclick={() => hf?.stopHandsFree()}>Cancel</Button>
				</div>
			</div>
		{/if}
		{#if hfOn || hfView.notice}
			<div class="ai-hf-row">
				<div id="ai-handsfree-line" class="ai-hf-line" role="status" data-state={hfView.state}>
					{#if hfView.state === 'speaking'}
						<button type="button" id="ai-handsfree-stop" class="ai-hf-stop" onclick={() => hf?.stopPress()}>{hfLine}</button>
					{:else if hfOn}
						{hfLine}
					{/if}
					{#if hfView.notice}<span id="ai-handsfree-notice">{hfView.notice}</span>{/if}
				</div>
				{#if hfOn}
					<label class="ai-hf-phones"
						><input type="checkbox" id="ai-headphones" aria-label="I am wearing headphones" checked={hfView.headphones} onchange={(e) => hf?.setHeadphones(e.currentTarget.checked)} /> Headphones</label
					>
				{/if}
			</div>
		{/if}
		<div class="flex items-center gap-1.5">
			<input
				bind:this={promptInput}
				type="text"
				class="tp-field flex-1"
				{placeholder}
				aria-label={agentId ? 'Message ' + (agentInfo?.name ?? 'the agent') : 'Ask the assistant'}
				bind:value={prompt}
				disabled={agentId ? inputDisabled : false}
				onkeydown={(e) => {
					if (e.key === 'Enter') submit();
				}}
			/>
			<!-- 56 C8: pictures for the next message (+ menu, paste, drop, Explorer drag) -->
			<ChatAttach bind:pending disabled={inputDisabled} {vision} />
			<button
				id="ai-speak"
				class="ai-mic shrink-0"
				class:ai-speak-on={$speakReplies}
				class:ai-speak-now={$speaking}
				aria-label="Speak replies"
				aria-pressed={$speakReplies}
				title={speakTitle}
				data-hint={$ttsHint}
				onclick={toggleSpeak}
			>
				<Icon name={$speakReplies ? 'volume-2' : 'volume-x'} size={16} />
			</button>
			{#if hfOffered}
			<button
				id="ai-handsfree"
				class="ai-mic shrink-0"
				class:ai-speak-on={hfOn}
				aria-label={hfOn ? 'Stop hands-free' : 'Hands-free'}
				aria-pressed={hfOn}
				title={hfOn ? 'Hands-free is on. Click to stop' : 'Hands-free: talk without pressing anything'}
				disabled={agentId ? !agentRow || agentMuted : false}
				onclick={() => toggleHandsFree()}
			>
				<Icon name="audio-lines" size={16} />
			</button>
			{/if}
			<button
				id="ai-mic"
				class="ai-mic shrink-0"
				class:ai-mic-on={$dictation.state === 'recording'}
				aria-label={$dictation.state === 'recording' ? 'Stop voice typing' : 'Voice typing'}
				aria-pressed={$dictation.state === 'recording'}
				title={$dictation.state === 'recording'
					? 'Stop and type what was said'
					: $voiceReady
						? 'Voice typing'
						: 'Voice typing needs a voice typing server. Set one up in Settings ▸ AI'}
				disabled={!hfOn && (inputDisabled || $dictation.state === 'transcribing')}
				onclick={toggleMic}
			>
				<Icon name={$dictation.state === 'recording' ? 'square' : 'mic'} size={16} />
			</button>
			{#if agentId && running && mayStop}
				<!-- 56 C6: Stop the running request — `{cancel}` to the agent -->
				<Button id="ai-agent-stop" variant="outline" size="sm" onclick={() => stopAgentRequest($activeChatId ?? '')}>Stop</Button>
			{:else if !agentId && $aiBusy}
				<Button
					variant="outline"
					size="sm"
					onclick={() => {
						stopAi();
						hf?.stopPress(); // hands-free: Stop cuts the voice and listening starts at once
					}}>Stop</Button
				>
			{:else}
				<Button id="ai-send" variant="primary" size="sm" disabled={agentId ? inputDisabled : false} onclick={submit}>Send</Button>
			{/if}
		</div>
		{#if agentId && amViewer}
			<!-- 56 C5: a viewer can ask; the agent will not change the scene for them -->
			<p id="ai-viewer-hint" class="ai-hint mt-1">You can ask, but the agent won’t change the scene for a viewer.</p>
		{/if}
	</div>
</div>

<style>
	.cha[hidden] {
		display: none;
	}
	/* 38 R6: the body in the tokens — your prompt on the accent tint, replies on surface-2 */
	.ai-msg {
		padding: 6px 10px;
		border-radius: var(--radius-card);
		font-size: var(--fs-desc);
		color: var(--text);
	}
	.ai-user {
		border-bottom-right-radius: 4px;
		background: var(--accent-soft);
		color: var(--accent-soft-text);
	}
	.ai-pics {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}
	.ai-pics:not(:last-child) {
		margin-bottom: 4px;
	}
	.ai-pic {
		max-width: 120px;
		max-height: 120px;
		border-radius: var(--radius-input);
		object-fit: cover;
	}
	.ai-reply {
		border-bottom-left-radius: 4px;
		background: var(--surface-2);
		border: 1px solid var(--border);
	}
	.ai-err {
		background: color-mix(in srgb, var(--danger) 18%, transparent);
		color: var(--warn-text);
	}
	.ai-note {
		font-size: var(--fs-section);
		color: var(--text-faint);
	}
	.ai-ok {
		color: var(--accent-text);
	}
	.ai-composer {
		padding: 10px;
		border-top: 1px solid var(--border);
	}
	.ai-hint {
		font-size: var(--fs-section);
		color: var(--text-muted);
	}
	.ai-hint-link {
		padding: 0 2px;
		border: 0;
		border-radius: var(--radius-input);
		background: transparent;
		color: var(--accent-text);
		font: inherit;
		cursor: pointer;
	}
	.ai-hint-link:hover {
		background: var(--surface-hover);
	}
	.ai-mic {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: var(--icon-button);
		height: var(--icon-button);
		border: 0;
		border-radius: var(--radius-button);
		background: transparent;
		color: var(--text-muted);
		cursor: pointer;
	}
	.ai-mic:hover:not(:disabled) {
		background: var(--surface-hover);
		color: var(--text);
	}
	.ai-mic:disabled {
		opacity: 0.45;
		cursor: default;
	}
	.ai-mic-on {
		color: var(--ink-bad);
		animation: ai-blink 1.2s step-end infinite;
	}
	/* fw-voice-replies: the switch is on (accent), and a reply is being spoken right now (a soft ring) */
	.ai-speak-on {
		color: var(--accent-text);
	}
	.ai-speak-now {
		box-shadow: inset 0 0 0 1.5px var(--accent-text);
	}
	/* voice-hf-core: the hands-free state line, its first-start text and the headphones switch */
	.ai-hf-ask,
	.ai-hf-row {
		margin-bottom: 0.375rem;
		font-size: var(--fs-section);
		color: var(--text-muted);
	}
	.ai-hf-ask p {
		margin: 0 0 0.375rem;
	}
	.ai-hf-row {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	.ai-hf-line {
		flex: 1;
		min-width: 0;
	}
	.ai-hf-line[data-state='listening'],
	.ai-hf-line[data-state='hearing'] {
		color: var(--accent-text);
	}
	.ai-hf-stop {
		padding: 0;
		border: 0;
		background: none;
		color: var(--accent-text);
		font: inherit;
		text-align: left;
		text-decoration: underline;
		cursor: pointer;
	}
	/* voice-hf-vr-phones: on a touch screen the Speaking line is the stop control, so it gets a full-size target (it was 18 px) */
	@media (pointer: coarse) {
		.ai-hf-stop {
			min-height: 44px;
			width: 100%;
		}
	}
	.ai-hf-phones {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		white-space: nowrap;
	}
	/* 197-chat-wait: the running clock keeps its width; the details line is small print */
	.ai-wait {
		font-variant-numeric: tabular-nums;
	}
	.ai-stats {
		font-size: var(--text-xs, 11px);
		line-height: 1.35;
		opacity: 0.7;
		font-variant-numeric: tabular-nums;
		padding-inline: 2px;
	}
	/* 197-chat-actions: the action row. Hidden until the message is hovered, focused into or tapped; it keeps its
	   height for a pointer (nothing jumps) and takes none on a touch screen until it is opened */
	.ai-acts {
		display: flex;
		align-items: center;
		gap: 2px;
		min-height: 20px;
		margin-top: -4px;
		opacity: 0;
		transition: opacity 0.12s ease 0.25s;
	}
	:global(.ai-msg:hover) + .ai-acts,
	:global(.ai-note:hover) + .ai-acts,
	.ai-acts:hover,
	.ai-acts:focus-within,
	.ai-acts-on {
		opacity: 1;
		transition-delay: 0s;
	}
	.ai-act {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 22px;
		height: 20px;
		border-radius: 5px;
		color: var(--text-muted);
		cursor: pointer;
	}
	.ai-act:hover:not(:disabled),
	.ai-act[aria-expanded='true'] {
		background: var(--surface-hover);
		color: var(--text);
	}
	.ai-act:disabled {
		opacity: 0.4;
		cursor: default;
	}
	.ai-sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
	.ai-panel {
		max-width: 90%;
		opacity: 0.85;
		user-select: text;
	}
	.ai-stats-line {
		display: block;
	}
	.ai-dl {
		display: grid;
		grid-template-columns: max-content 1fr;
		gap: 1px 8px;
		margin: 2px 0 4px;
	}
	.ai-dl dt {
		opacity: 0.75;
	}
	.ai-dl dd {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.ai-pill {
		min-height: 18px;
		padding: 0 6px;
		margin-inline-end: 4px;
		border-radius: 9px;
		border: 1px solid currentColor;
		font-size: 11px;
		line-height: 1.4;
		opacity: 0.8;
		cursor: pointer;
	}
	.ai-pill:disabled {
		opacity: 0.4;
		cursor: default;
	}
	.ai-raw-tools summary {
		cursor: pointer;
		margin: 2px 0;
	}
	.ai-editing {
		font-size: var(--text-xs, 11px);
		color: var(--text-muted);
	}
	.ai-raw {
		/* no scroller of its own: the body is capped (errorMap.redactRaw) and the message list scrolls */
		max-width: 100%;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		font-family: var(--font-mono, ui-monospace, monospace);
		user-select: text;
	}
	.ai-raw-row {
		max-width: 90%;
	}
	.ai-err-link {
		text-decoration: underline;
		cursor: pointer;
		font: inherit;
	}
	@media (pointer: coarse) {
		/* a11y-controls A6: collapsed, not display:none: a keyboard on a touch screen (a foldable with a keyboard) still Tabs
		   into the buttons, and focus-within opens the row */
		.ai-acts:not(.ai-acts-on):not(:focus-within) {
			height: 0;
			min-height: 0;
			overflow: hidden;
			margin: 0;
		}
		.ai-acts {
			margin-top: 0;
			gap: 6px;
		}
		.ai-act {
			width: 36px;
			height: 32px;
		}
		.ai-pill {
			min-height: 32px;
			padding: 0 12px;
			border-radius: 16px;
		}
		.ai-err-link {
			min-height: 32px;
		}
	}
	/* the streaming caret: a thin bar, not a glyph */
	.ai-caret {
		display: inline-block;
		width: 0.45em;
		height: 1em;
		margin-left: 1px;
		vertical-align: text-bottom;
		background: currentColor;
		animation: ai-blink 1s step-end infinite;
	}
	@keyframes ai-blink {
		50% {
			opacity: 0;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.ai-mic-on,
		.ai-caret {
			animation: none;
		}
	}
</style>
