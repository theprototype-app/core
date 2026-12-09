<script>
	// uir-chat — ONE HISTORY for both tabs of the Chat window (q-chat-save option c; was 56 C11's AI-only
	// list): the session logs this device keeps per scene (People — the scene you are in first) and the AI
	// chats (Agent chats saved in the scene as .tpchat, and your own provider's chats kept on this device),
	// newest first, with a People | AI filter, a search, and an unread dot for an agent chat whose last
	// messages have not been shown. A panel over the window body, not a menu: it holds a text field, and
	// Escape / the close button hand focus back to the History button.
	import { onMount, tick } from 'svelte';
	import ContextMenu from '../../ContextMenu.svelte';
	import Icon from '../../ui/Icon.svelte';
	import SearchField from '../../ui/SearchField.svelte';
	import Segmented from '../../ui/Segmented.svelte';
	import { minimalScroll } from '$lib/ui/minimalScroll.js';
	import { safeStorage } from '$lib/safeStorage';
	import { historyRows, samePeer } from '$lib/agentChatCore';
	import { agentChatState, chatList, seenCounts, peerLabel, myPeerId, agentTargets, activeChatId } from '$lib/agentChat';
	import { sessionLogs, aiChats, chatRoom, deleteLog, deleteAiChat, renameAiChat, saveAiChatToScene, downloadAiChatMarkdown, downloadAiTpchat } from '$lib/chat/chatSaves.js';
	import { renameChat, deleteChat, downloadChatMarkdown, downloadTpchat } from '$lib/chat/tpchatStore.js';
	import { cleanChatTitle } from '$lib/chat/chatSavesCore.js';
	import { revealItem } from '$lib/explorer';
	import { showConfirm } from '$lib/confirmDialog.js';
	import { historyList } from '$lib/chat/chatSavesCore.js';
	import { messages, showToast, explorerClose } from '../../../stores/appStore';

	/** @type {{onpick: (row: import('$lib/chat/chatSavesCore.js').HistoryRow) => void, onnew?: (() => void) | null, oncontinue?: ((row: any) => void) | null, onclose: () => void, activeId?: string | null}} */
	let { onpick, onnew = null, oncontinue = null, onclose, activeId = null } = $props();

	let query = $state('');
	let inputEl = $state(/** @type {HTMLInputElement | null} */ (null));
	let filter = $state(['all', 'people', 'ai'].includes(safeStorage.getItem('chat:historyFilter') ?? '') ? String(safeStorage.getItem('chat:historyFilter')) : 'all');
	$effect(() => {
		safeStorage.setItem('chat:historyFilter', filter);
	});

	const labelOf = $derived.by(() => {
		const targets = $agentTargets;
		return (/** @type {string} */ id) => targets.find((t) => samePeer(t.id, id))?.label ?? (id ? peerLabel(id) : '');
	});
	// chat-menu-s1: a provider chat saved to the Chats folder keeps ONE row here (its own); the folder's copy shows again once this device forgets the chat
	const agents = $derived(
		historyRows($agentChatState, $chatList, '', labelOf)
			.filter((r) => !$aiChats.some((c) => c.id === r.id))
			.map((r) => ({ ...r, label: r.label || (r.agent ? 'AI agent' : 'Assistant') }))
	);
	const liveCount = $derived($messages.filter((/** @type {any} */ m) => (m.type === 'sent' || m.type === 'received') && (!m.saved || m.saved === $chatRoom.key)).length);
	const rows = $derived(historyList({ logs: $sessionLogs, agents, ai: $aiChats, room: $chatRoom, liveCount, filter, query }));

	/** an agent chat with something from somebody else this window has not shown @param {any} r */
	function unread(r) {
		if (r.kind !== 'agent') return false;
		const chat = $agentChatState.chats[r.id];
		if (!chat || r.id === activeId) return false;
		const me = myPeerId();
		const seen = $seenCounts[r.id] ?? 0;
		return chat.messages.slice(seen).some((/** @type {any} */ m) => !samePeer(m.from, me));
	}
	/** @param {number} at */
	function when(at) {
		if (!at || at === Number.MAX_SAFE_INTEGER) return '';
		const d = new Date(at);
		const today = new Date().toDateString() === d.toDateString();
		return today ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString([], { month: 'short', day: 'numeric' });
	}
	/** @param {any} r */
	const iconOf = (r) => (r.kind === 'people' ? 'users' : r.kind === 'agent' ? 'bot' : 'sparkles');
	// ---- chat-menu-s1: the row menu (the "..." button, a right-click, a long press) ----------------------
	/** a row with a menu: every chat, and a session log of another scene (the scene you are in has none) @param {any} r */
	const hasMenu = (r) => r.kind !== 'people' || !r.current;
	/** @type {{x: number, y: number, items: any[]} | null} */
	let menu = $state(null);
	/** the row being renamed in place @type {{key: string, value: string} | null} */
	let renaming = $state(null);
	const keyOfRow = (/** @type {any} */ r) => r.kind + ':' + r.id;
	/** is this agent chat a .tpchat card in the scene's Chats folder? @param {string} id */
	const inFolder = (id) => $chatList.some((/** @type {any} */ c) => c.id === id);

	/** the Chats folder card of a chat, selected in the Explorer (opened first when closed) @param {string} cardId */
	function showCard(cardId) {
		explorerClose.set(false);
		revealItem(cardId);
	}
	/** @param {any} r */
	async function saveToExplorer(r) {
		const cardId = await saveAiChatToScene(r.id);
		if (!cardId) return showToast('That chat could not be saved to the scene.');
		showToast('Saved to Chats folder', [{ label: 'Show', action: () => showCard(cardId) }]);
	}
	/** @param {any} r */
	function startRename(r) {
		renaming = { key: keyOfRow(r), value: r.title };
		void tick().then(() => {
			const el = /** @type {HTMLInputElement | null} */ (document.querySelector('#ai-chat-history .chist-rename'));
			el?.focus();
			el?.select();
		});
	}
	/** @param {any} r @param {boolean} keep */
	function endRename(r, keep) {
		const edit = renaming;
		if (!edit || edit.key !== keyOfRow(r)) return;
		renaming = null;
		const title = cleanChatTitle(edit.value);
		if (!keep || !title || title === r.title) return;
		if (r.kind === 'ai') void renameAiChat(r.id, title);
		else if (r.kind === 'agent') {
			renameChat(r.id, title);
			agentChatState.update((s) => (s.chats[r.id] ? { ...s, chats: { ...s.chats, [r.id]: { ...s.chats[r.id], title } } } : s));
		}
	}
	/** @param {any} r */
	function remove(r) {
		if (r.kind === 'people') return void deleteLog(r.id);
		if (r.kind === 'ai') return void deleteAiChat(r.id);
		// an agent chat is the scene's: gone for everyone, so it asks (as the Explorer does)
		void showConfirm({
			title: 'Delete this chat?',
			message: `"${r.title}" will be removed from the scene for everyone. Pictures kept in References stay.`,
			confirmLabel: 'Delete'
		}).then((ok) => {
			if (!ok) return;
			if (inFolder(r.id) && !deleteChat(r.id)) return showToast('Only people who can edit the scene can delete its chats.');
			agentChatState.update((s) => {
				if (!s.chats[r.id]) return s;
				const { [r.id]: _gone, ...chats } = s.chats;
				return { ...s, chats };
			});
			if ($activeChatId === r.id) activeChatId.set(null);
		});
	}
	/** @param {any} r @returns {any[]} */
	function menuItems(r) {
		const del = { label: 'Delete', icon: 'trash-2', danger: true, tooltip: r.kind === 'agent' ? 'Remove this chat from the scene for everyone' : 'Remove from this device', action: () => remove(r) };
		if (r.kind === 'people') return [del];
		const ai = r.kind === 'ai';
		const saved = ai || inFolder(r.id);
		const agent = ai ? null : agents.find((a) => a.id === r.id)?.agent;
		return [
			{ label: 'Rename', icon: 'pencil', action: () => startRename(r) },
			{
				label: 'Continue in new chat',
				icon: 'message-square',
				disabled: !oncontinue || (!ai && !agent),
				tooltip: ai ? 'A new chat that starts with a copy of this one' : 'A new chat with the same agent',
				action: () => oncontinue?.({ ...r, agent })
			},
			ai
				? { label: 'Save to Explorer', icon: 'folder-input', tooltip: 'A chat file (.tpchat) in the scene’s Chats folder', action: () => void saveToExplorer(r) }
				: { label: 'Show in Chats folder', icon: 'folder-open', disabled: !saved, action: () => showCard('chat:' + r.id) },
			{ section: ' ' },
			{
				label: 'Download as',
				icon: 'download',
				disabled: !saved,
				children: [
					{ label: 'Chat file (.tpchat)', icon: 'message-square', action: () => void (ai ? downloadAiTpchat(r.id) : downloadTpchat(r.id)) },
					{ label: 'Markdown (.md)', icon: 'file-text', action: () => void (ai ? downloadAiChatMarkdown(r.id) : downloadChatMarkdown(r.id)) }
				]
			},
			{ section: ' ' },
			del
		];
	}
	/** @param {any} r @param {number} x @param {number} y */
	function openMenu(r, x, y) {
		menu = { x, y, items: menuItems(r) };
	}
	/** the "..." button: the menu drops from it @param {MouseEvent} e @param {any} r */
	function menuFromButton(e, r) {
		const box = /** @type {HTMLElement} */ (e.currentTarget).getBoundingClientRect();
		openMenu(r, box.left, box.bottom + 2);
	}
	/** a right-click, and a long press on a touch screen (it fires `contextmenu`) @param {MouseEvent} e @param {any} r */
	function menuFromRow(e, r) {
		if (!hasMenu(r)) return;
		e.preventDefault();
		openMenu(r, e.clientX, e.clientY);
	}

	onMount(() => {
		requestAnimationFrame(() => inputEl?.focus());
	});
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section
	id="ai-chat-history"
	class="chist"
	aria-label="Chat history"
	onkeydown={(e) => {
		if (e.key === 'Escape') {
			e.stopPropagation();
			onclose();
		}
	}}
>
	<div class="chist-head">
		<SearchField bind:value={query} bind:inputEl placeholder="Search chats" label="Search chats" size="sm" id="ai-chat-search" />
		{#if onnew}
			<button type="button" id="ai-chat-history-new" class="chist-new" onclick={onnew}>
				<Icon name="plus" size={16} aria-hidden="true" /> New chat
			</button>
		{/if}
		<button type="button" class="chist-close" aria-label="Close chat history" title="Close" onclick={onclose}>
			<Icon name="x" size={16} />
		</button>
	</div>
	<div class="chist-filter">
		<Segmented
			id="chat-history-filter"
			label="Show"
			full
			bind:value={filter}
			options={[
				{ value: 'all', label: 'All' },
				{ value: 'people', label: 'People', icon: 'users' },
				{ value: 'ai', label: 'AI', icon: 'sparkles' }
			]}
		/>
	</div>
	<div class="chist-list" use:minimalScroll>
		{#if !rows.length}
			<p class="chist-empty">{query ? 'No chat matches “' + query + '”.' : 'No AI chats yet.'}</p>
		{/if}
		<ul role="list">
			{#each rows as r (r.kind + ':' + r.id)}
				<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
				<li class="chist-item" oncontextmenu={(e) => menuFromRow(e, r)}>
					{#if renaming?.key === keyOfRow(r)}
						<div class="chist-row">
							<Icon name={iconOf(r)} size={16} aria-hidden="true" />
							<input
								class="chist-rename"
								type="text"
								maxlength="120"
								aria-label={'Rename ' + r.title}
								bind:value={renaming.value}
								onblur={() => endRename(r, true)}
								onkeydown={(e) => {
									if (e.key === 'Enter') endRename(r, true);
									else if (e.key === 'Escape') endRename(r, false);
									else return;
									e.preventDefault();
									e.stopPropagation();
								}}
							/>
						</div>
					{:else}
						<button
							type="button"
							class="chist-row"
							class:active={r.id === activeId}
							data-chat={r.id}
							data-kind={r.kind}
							aria-current={r.id === activeId ? 'true' : undefined}
							title={r.kind === 'ai' ? 'Kept on this device only. Save to Explorer puts it in the scene’s Chats folder.' : undefined}
							onclick={() => onpick(r)}
						>
							<Icon name={iconOf(r)} size={16} aria-hidden="true" />
							<span class="chist-main">
								<span class="chist-title">{r.title}</span>
								<span class="chist-sub">{r.current ? 'This scene · ' : ''}{r.sub}</span>
							</span>
							<span class="chist-when">{when(r.updatedAt)}</span>
							{#if unread(r)}<span class="chist-unread" title="New messages" aria-label="New messages"></span>{/if}
						</button>
					{/if}
					{#if hasMenu(r)}
						<button type="button" class="chist-more" aria-label={'More for ' + r.title} aria-haspopup="menu" title="More" onclick={(e) => menuFromButton(e, r)}>
							<Icon name="ellipsis" size={16} />
						</button>
					{/if}
				</li>
			{/each}
		</ul>
	</div>
</section>
{#if menu}
	<ContextMenu x={menu.x} y={menu.y} items={menu.items} sizeKey="chat-history" onclose={() => (menu = null)} />
{/if}

<style>
	.chist {
		position: absolute;
		inset: 0;
		z-index: 2;
		display: flex;
		flex-direction: column;
		background: var(--surface-1);
	}
	.chist-head {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 8px 10px;
		border-bottom: 1px solid var(--border);
	}
	.chist-head :global(.tp-search),
	.chist-head :global(label) {
		flex: 1;
		min-width: 0;
	}
	.chist-filter {
		padding: 8px 10px 4px;
	}
	.chist-new {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		flex-shrink: 0;
		height: 28px;
		padding: 0 8px;
		border-radius: var(--radius-input);
		color: var(--accent-text);
		font-size: var(--fs-desc);
	}
	.chist-new:hover,
	.chist-close:hover,
	.chist-row:hover,
	.chist-more:hover {
		background: var(--surface-hover);
	}
	.chist-close,
	.chist-more {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
		width: 28px;
		height: 28px;
		border-radius: var(--radius-input);
		color: var(--text-muted);
	}
	.chist-more {
		opacity: 0;
	}
	.chist-item:hover .chist-more,
	.chist-more:focus-visible {
		opacity: 1;
	}
	@media (pointer: coarse) {
		.chist-more {
			opacity: 1;
			width: 44px;
			height: 44px;
		}
	}
	.chist-rename {
		flex: 1;
		min-width: 0;
		height: 28px;
		padding: 0 6px;
		border: 1px solid var(--border);
		border-radius: var(--radius-input);
		background: var(--surface-2);
		color: var(--text);
		font-size: var(--fs-desc);
	}
	.chist-list {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: 4px 6px 8px;
	}
	.chist-list ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.chist-item {
		display: flex;
		align-items: center;
		gap: 2px;
	}
	.chist-empty {
		padding: 16px 8px;
		text-align: center;
		font-size: var(--fs-desc);
		color: var(--text-muted);
	}
	.chist-row {
		display: flex;
		flex: 1;
		min-width: 0;
		align-items: center;
		gap: 8px;
		padding: 6px 8px;
		border-radius: 8px;
		text-align: left;
		color: var(--text-muted);
	}
	.chist-row.active {
		background: var(--surface-active);
	}
	.chist-main {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.chist-title,
	.chist-sub {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.chist-title {
		font-size: var(--fs-desc);
		color: var(--text);
	}
	.chist-sub,
	.chist-when {
		font-size: var(--fs-badge);
		color: var(--text-faint);
	}
	.chist-when {
		flex-shrink: 0;
	}
	.chist-unread {
		width: 8px;
		height: 8px;
		flex-shrink: 0;
		border-radius: 50%;
		background: var(--accent);
	}
</style>
