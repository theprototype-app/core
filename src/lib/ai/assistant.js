import { get } from 'svelte/store';
import { loadBehaviours } from '../behaviours/load.js'; // 102-boot-diet (a leaf)
import { showToast } from '../../stores/appStore.js';
import { activeAiConfig } from './providers.js';
import { explainMissing } from '../tools/toolLinks.js';
// sk3-int: the chat client loads on the first prompt (~5 KB gz off the editor boot); the error half is a leaf
import { describeAiError, explainAiError, AiHttpError } from './aiErrors.js';
import { getAiTools, executeAiTool, buildSystemPrompt, summarizeScene, repairToolCall, setTurnPictures } from './tools.js';
import { coerceArgs, hasText } from '../connector/argsSchema.js'; // 2.0 arg-coerce: one reading of text arguments for every path
import { userContent, limitPictures, hasPictures, isVisionRefusal } from './visionParts.js';
import { visionSupport } from './visionLimits.js'; // 73 AI4
import { chatProfileFor, chatTools, chatSystemPrompt, chatHelp, revealTool, withFields, HELP_TOOL } from './chatProfile.js'; // 197 chat-compact
import { wantsRecipe } from './recipes.js'; // AGEN-31 (a leaf)
import { recipeToolAnswer } from './flowTools.js'; // in this graph through tools.js
import { newStats, waitLine, stoppedLine, emptyReplyLine, trimTranscript, TRANSCRIPT_MAX } from './chatWaitCore.js'; // 197-chat-wait: a leaf
import { openHistoryLane, enterHistoryLane, leaveHistoryLane, closeHistoryLane, writerTurn, ASSISTANT_WRITER, otherWriterWords } from '$lib/history';

// Conversation orchestrator (roadmap #10, A5). Module-level state so the chat
// survives closing/reopening the window. Runs each prompt inside a single history
// batch, so one prompt = one undo step even on error/abort.

/** @typedef {import('./aiState.js').UiMessage} UiMessage */

// 2.0-int: the stores live in the aiState leaf (the chat UI reads them on boot; this module loads on the first prompt)
import { aiMessages, aiBusy, aiStatus, aiQuiet, replySpeech, speakReplies, speaking, ttsHint } from './aiState.js';
export { aiMessages, aiBusy, aiStatus };
// fw-voice-replies: spoken replies ride THIS lazy chunk (the build is at its file ceiling, and both boots are at their
// size budget: a chunk of their own would be a new build file). aiState `loadSpeech()` is the one way to them; nothing
// else may import tts.js or ttsPlayback.js.
import * as tts from './tts.js';
import * as ttsPlayback from './ttsPlayback.js';
// voice-hf-core: hands-free rides the same lazy chunk, reached the same way (speech.handsFree)
import * as handsFree from './handsFree.js';
export const speech = { tts, ttsPlayback, handsFree, state: { speakReplies, speaking, ttsHint } };

/** @type {AbortController|null} */
let controller = null;
// 197-chat-wait: THE STATUS ROW. While a prompt runs, `wait` says what it waits on and since when; the row is repainted
// on every change and once a second, so the window (and the VR panel, which mirrors aiStatus) shows a running clock:
// "Thinking 1:42 · the model is thinking". Null between prompts.
/** @type {import('./chatWaitCore.js').WaitState|null} */
let wait = null;
const paintWait = () => aiStatus.set(waitLine(wait, Date.now()));
/** @param {Partial<import('./chatWaitCore.js').WaitState> & {phase: import('./chatWaitCore.js').WaitPhase}} next */
function setWait(next) {
	if (!wait) return;
	wait = { ...next, since: wait.since };
	aiQuiet.set(next.phase === 'quiet');
	paintWait();
}
/** the running request's own handle (client.js chatOnce fills keepWaiting while it runs) */
/** @type {{keepWaiting?: (() => void) | null}} */
const control = {};
/** "Keep waiting": the silence count of the running request starts again */
export function keepWaitingAi() {
	if (control.keepWaiting) control.keepWaiting();
}
/** Full API transcript (system + user/assistant/tool turns) kept across prompts. */
/** @type {any[]} */
let apiHistory = [];
/** 197 chat-compact: the tools this conversation asked about (what_can_you_do), listed short from then on
 * @type {string[]} */
let revealed = [];
/** 1.99: what the last Retry / Resend / Edit & resend cut, for Undo (null once used or after a new chat)
 * @type {{messages: any[], history: any[], revealed: any[]} | null} */
let cutUndo = null;

/** the system prompt as the active provider's tool list needs it @param {import('./chatProfile.js').ChatProfile} profile */
function systemPrompt(profile) {
	return chatSystemPrompt(buildSystemPrompt({ compact: profile === 'compact' }), getAiTools({ person: true }), profile);
}

const MAX_TRANSCRIPT = TRANSCRIPT_MAX; // cap API turns so long sessions don't balloon tokens

/** Cancel the in-flight run (commits whatever already applied). */
export function stopAi() {
	replySpeech.stop(); // fw-voice-replies: Stop cuts the voice too (here, not in aiState: off the boot)
	if (controller) controller.abort();
}

/** Reset the conversation and its transcript. */
export function resetAiConversation() {
	stopAi();
	apiHistory = [];
	revealed = [];
	cutUndo = null;
	aiMessages.set([]);
}

/**
 * uir-chat: put a SAVED conversation back (a reload, a pick in History). The window shows what it
 * showed; the model gets a text-only transcript rebuilt from it (old tool calls and pictures are not
 * re-sent — the next prompt carries a fresh scene summary as always).
 * @param {UiMessage[]} list @param {{role: string, content: string}[]} turns
 */
export function restoreAiConversation(list, turns) {
	stopAi();
	cutUndo = null;
	aiMessages.set(list);
	revealed = [];
	apiHistory = turns.length ? [{ role: 'system', content: systemPrompt(chatProfileFor(activeAiConfig())) }, ...turns.slice(-(MAX_TRANSCRIPT - 1))] : [];
}

/** @param {UiMessage} msg */
function push(msg) {
	aiMessages.update((list) => [...list, msg]);
}

// fw-voice-replies: the streaming bubble is spoken sentence by sentence (aiState.replySpeech; nothing while the
// "Speak replies" switch is off). One id per bubble.
let spokenBubble = 0;
/** @param {boolean} final */
function sayBubble(final) {
	const list = get(aiMessages);
	const last = list[list.length - 1];
	if (last && last.role === 'assistant' && last.streaming) replySpeech.feed('own:' + spokenBubble, last.content, final);
	if (final) spokenBubble++;
}

/** Append text to the last streaming assistant message (or start one). @param {string} text */
function streamInto(text) {
	aiMessages.update((list) => {
		const last = list[list.length - 1];
		if (last && last.role === 'assistant' && last.streaming) {
			return [...list.slice(0, -1), { ...last, content: last.content + text }];
		}
		// reasoning models open their answer with blank lines — don't start a bubble on those
		const opening = text.replace(/^\s+/, '');
		if (!opening) return list;
		return [...list, { role: 'assistant', content: opening, streaming: true }];
	});
	sayBubble(false);
}

function endStreaming() {
	sayBubble(true);
	aiMessages.update((list) => {
		const last = list[list.length - 1];
		if (last && last.role === 'assistant' && last.streaming) {
			return [...list.slice(0, -1), { ...last, streaming: false }];
		}
		return list;
	});
}

/**
 * Replace the streaming bubble with the settled text for that turn (tool-call markup
 * recovered from TEXT is stripped after the fact — drop the bubble if only markup came).
 * @param {string} text
 */
function replaceStreaming(text) {
	const clean = (text || '').trim();
	aiMessages.update((list) => {
		const last = list[list.length - 1];
		if (!last || last.role !== 'assistant' || !last.streaming) return list;
		if (!clean) return list.slice(0, -1);
		return [...list.slice(0, -1), { ...last, content: clean }];
	});
}

/** @param {string} name @param {any} args */
function toolStatusLabel(name, args) {
	if (name === 'create_objects') return 'Creating ' + (args?.objects?.length ?? 0) + ' object(s)';
	if (name === 'update_objects') return 'Updating ' + (args?.updates?.length ?? 0) + ' object(s)';
	if (name === 'delete_objects') return 'Deleting ' + (args?.uuids?.length ?? 0) + ' object(s)';
	if (name === 'group_objects') return 'Grouping objects';
	if (name === 'clear_scene') return 'Clearing the scene';
	if (name === 'list_scene') return 'Reading the scene';
	if (name === 'create_flow_nodes') {
		// 34 D5: a call may carry its nodes as graph text instead of an array
		const fromText = typeof args?.text === 'string' ? (args.text.match(/^\s*[^\s/]+\s*=/gm) ?? []).length : 0;
		return 'Adding ' + ((args?.nodes?.length ?? 0) + fromText) + ' behavior node(s)';
	}
	if (name === 'create_behaviour') return 'Writing behaviour ' + (args?.name ?? '');
	if (name === 'edit_behaviour') return 'Editing behaviour ' + (args?.name ?? '');
	if (name === 'update_flow_nodes') {
		const removing = args?.remove?.length ?? 0;
		const updating = args?.updates?.length ?? 0;
		if (removing && !updating) return 'Removing ' + removing + ' behavior node(s)';
		return 'Updating ' + updating + ' behavior node(s)';
	}
	if (name === 'set_physics') return 'Setting physics on ' + (args?.updates?.length ?? 0) + ' object(s)';
	if (name === 'create_joints') return 'Attaching ' + (args?.joints?.length ?? 0) + ' joint(s)';
	if (name === 'control_simulation') return 'Simulation: ' + (args?.action ?? '…');
	return name;
}

/**
 * Tally what a tool result actually changed. The undo summary should count OBJECTS,
 * not tool calls: one create_objects can build a whole campfire, and a weaker model
 * often re-sends an update it already made — so objects are counted by UUID and only
 * once. Reads (list_scene) and per-item failures count for nothing.
 * @param {string} name @param {any} result
 * @param {{uuids: Set<string>, other: number}} tally
 */
function tallyChanges(name, result, tally) {
	if (name === 'list_scene' || !result || typeof result !== 'object') return;
	// read-only-style: starting/stopping the sim changes no scene content
	if (name === 'control_simulation') return;
	/** @param {any[]} list */
	const addAll = (list) => {
		for (const entry of list) {
			if (!entry || entry.error) continue;
			if (typeof entry.uuid === 'string') tally.uuids.add(entry.uuid);
			else tally.other += 1; // flow nodes / joints have no object uuid
		}
	};
	if (Array.isArray(result.created)) return addAll(result.created);
	if (Array.isArray(result.updated)) {
		addAll(result.updated);
		if (typeof result.removed === 'number') tally.other += result.removed;
		return;
	}
	if (Array.isArray(result.joints)) return addAll(result.joints);
	if (typeof result.deleted === 'number') {
		tally.other += result.deleted;
		return;
	}
	if (typeof result.cleared === 'number') {
		tally.other += result.cleared;
		return;
	}
	tally.other += 1; // group_objects / generate_mesh / anything else
}

/**
 * Roadmap 73 AI2: the picture message after a refused turn — and the transcript stops carrying pictures,
 * or every later prompt in this chat would be refused the same way. Null when pictures are not the matter.
 * @param {unknown} error @param {any} config @returns {string|null}
 */
function pictureFailure(error, config) {
	if (!(error instanceof AiHttpError) || !hasPictures(apiHistory)) return null;
	if (![400, 404, 413, 415, 422].includes(error.status)) return null;
	apiHistory = limitPictures(apiHistory, 0);
	if (isVisionRefusal(error.status, error.body)) {
		// 73 AI4: say so, and offer a model that has it
		const suggest = visionSupport(config).suggest;
		const offer = suggest && suggest !== config?.model ? ' (for example ' + suggest + ' in Settings ▸ AI)' : '';
		return (config?.model || 'This model') + ' can’t read pictures — pick a vision model' + offer + ', or ask without the picture. The picture is left out of the rest of this chat.';
	}
	return describeAiError(error, config) + ' — pictures are left out of the rest of this chat.';
}

/**
 * Run a user prompt: stream the model, execute tool calls against the scene, and
 * commit everything as one undo step.
 * @param {string} text
 * @param {{mimeType: string, data: string, name?: string}[]} [images] 73 AI2: the composer's pictures,
 *   already through attachments.prepareImage (downscaled, metadata stripped)
 */
export async function runPrompt(text, images = []) {
	const trimmed = (text || '').trim();
	if (!trimmed && !images.length) return;
	if (get(aiBusy)) return;
	replySpeech.stop(); // fw-voice-replies: a new message from the person ends the voice of the last answer

	if (explainMissing('assistant')) return; // 59 T5
	const config = activeAiConfig();
	if (!config) return;

	push({
		role: 'user',
		content: trimmed,
		...(images.length ? { images: images.map((i) => ({ url: 'data:' + i.mimeType + ';base64,' + i.data, name: i.name ?? 'picture' })) } : {})
	});
	aiBusy.set(true);
	// 102-boot-diet: behaviours load on demand; this turn's tool list and system prompt offer
	// create_behaviour only once their host has registered, so load them before either is built
	await loadBehaviours();

	// 73 AI2: JPEG on the wire, the one format every vision provider reads
	/** @type {any[]} */
	let pictures = [];
	if (images.length) {
		const { asJpeg } = await import('$lib/chat/attachments.js');
		pictures = await Promise.all(images.map((i) => asJpeg(i).catch(() => i)));
	}

	// Seed / refresh the API transcript: system prompt + a fresh scene summary each
	// turn (so "make them taller" resolves against current uuids), then this prompt.
	// 197 chat-compact: the provider decides the tool list (and may have changed since the last prompt), so the
	// system message is this turn's
	const profile = chatProfileFor(config);
	const system = { role: 'system', content: systemPrompt(profile) };
	if (apiHistory.length) apiHistory[0] = system;
	else apiHistory.push(system);
	/** the names the last request listed (a failed call to any other tool answers with its fields) @type {string[]} */
	let listedNames = [];
	const sceneText = 'Current scene:\n' + JSON.stringify(summarizeScene()) + '\n\nRequest: ';
	apiHistory.push({
		role: 'user',
		content: userContent(sceneText + (trimmed || 'See the attached picture.'), pictures)
	});
	// keep the system message + the newest turns (cut in steps: every cut moves what the provider cached)
	apiHistory = trimTranscript(apiHistory);
	apiHistory = limitPictures(apiHistory);
	setTurnPictures(pictures);

	controller = new AbortController();
	/** @type {import('./chatWaitCore.js').ReplyStats & {t0: number}} */
	const stats = { ...newStats(config), t0: Date.now(), sceneChars: sceneText.length };
	wait = { phase: 'sent', since: stats.t0 };
	paintWait();
	const ticker = setInterval(paintWait, 1000);
	let gotText = false;
	// two-writers: the prompt's step is a lane of its own, so a connected AI app's call (or the person's own edit)
	// between two of its tool calls makes its own step and takes nothing of this one
	openHistoryLane(ASSISTANT_WRITER);
	/** distinct objects touched + non-object changes (see tallyChanges) */
	const tally = { uuids: new Set(), other: 0 };
	const appliedCount = () => tally.uuids.size + tally.other;
	let failed = 0;
	/** 197-chat-actions: the client's (lazy) helper, once it is here @type {<T extends {stats?: any}>(list: T[]) => T[]} */
	let trimRaw = (list) => list;
	try {
		const { runChat, thinkingLabel, trimRawRequests } = await import('./client.js');
		stats.thinking = thinkingLabel(config);
		trimRaw = trimRawRequests;
		const result = await runChat({
			config,
			messages: apiHistory,
			// 104: the person's own assistant also works their Explorer, interface and scenes
			tools: () => {
				const list = chatTools(getAiTools({ person: true }), profile, revealed);
				listedNames = list.map((t) => t.function.name);
				return list;
			},
			// a short list still knows every name: an unlisted tool called with no arguments is a call, and one written
			// as text is recovered
			known: profile === 'compact' ? [...getAiTools({ person: true }).map((t) => t.function.name), HELP_TOOL] : undefined,
			executeTool: async (name, args) => {
				if (name === HELP_TOOL && wantsRecipe(args)) return recipeToolAnswer(args); // AGEN-31: a worked build, in both lists
				if (profile !== 'compact') return assistantCall(name, args);
				const all = getAiTools({ person: true });
				if (name === HELP_TOOL) {
					const help = chatHelp(all, args);
					if (help.reveal) revealed = revealTool(revealed, help.reveal);
					return help.answer;
				}
				return withFields(all, listedNames, repairToolCall(name, {}).name, await assistantCall(name, args));
			},
			onDelta: (t) => {
				gotText = true;
				streamInto(t);
			},
			onPhase: (w) => setWait(w),
			stats,
			control,
			onNotice: (text) => push({ role: 'tool-status', content: text }),
			onTurnText: (text) => replaceStreaming(text),
			onToolStart: (name, args) => {
				// 197 chat-compact: the lookup is not a scene tool (repairToolCall would guess one from its arguments)
				if (name === HELP_TOOL && (profile === 'compact' || wantsRecipe(args))) {
					const looking = 'Looking up ' + (wantsRecipe(args) ? 'a worked build' : String(args?.tool ?? 'a tool'));
					setWait({ phase: 'tool', detail: looking });
					return push({ role: 'tool-status', content: looking });
				}
				const call = repairToolCall(name, args);
				const label = toolStatusLabel(call.name, call.args);
				setWait({ phase: 'tool', detail: label });
				push({ role: 'tool-status', content: label });
			},
			onToolResult: (name, res) => {
				const error = res && typeof res === 'object' ? res.error : null;
				if (error) {
					failed++;
					push({ role: 'error', content: String(error).slice(0, 300) });
				} else {
					if (name !== HELP_TOOL) tallyChanges(repairToolCall(name, {}).name, res, tally);
				}
			},
			signal: controller.signal
		});
		endStreaming();
		if (!result.content && !appliedCount() && !failed) {
			// a 200 with no text and no tool call (Gemini does this at times): an error that says so, not "(no response)"
			stats.end = 'error';
			stats.errors++;
			push({ role: 'error', content: emptyReplyLine(stats), action: 'models' });
		}
	} catch (error) {
		endStreaming();
		if (error instanceof Error && error.name === 'AbortError') {
			// Stop keeps whatever arrived: the bubble stays as it is (and is in the transcript, client.js), the finished
			// tool calls stay applied, and the line says so
			stats.end = 'stopped';
			push({ role: 'stopped', content: stoppedLine({ text: gotText, toolCalls: stats.toolCalls, applied: appliedCount(), ms: Date.now() - stats.t0 }) });
		} else {
			stats.end = 'error';
			stats.errors++;
			const said = explainAiError(error, config);
			push({ role: 'error', content: pictureFailure(error, config) ?? said.text, ...(said.action ? { action: said.action } : {}) });
		}
	} finally {
		clearInterval(ticker);
		wait = null;
		aiQuiet.set(false);
		setTurnPictures([]);
		// the commit waits for the other writer's running call too (its log line counts the steps made while it ran);
		// never lost: after the wait it lands anyway
		await writerTurn(ASSISTANT_WRITER, () => closeHistoryLane(ASSISTANT_WRITER, 'AI: ' + trimmed.slice(0, 40)), { force: true });
		const applied = appliedCount();
		if (applied) push({ role: 'summary', content: 'Applied ' + applied + ' action(s) — undo (Ctrl+Z) reverts them together' });
		// the prompt's details ride every reply, error and stop line of it, and its last row (the summary): each has a
		// Details button; the always-on line prints under the last one only (statsMore on the others)
		stats.totalMs = Date.now() - stats.t0;
		const { t0: _t0, sceneChars: _sc, ...kept } = stats;
		aiMessages.update((list) => {
			let from = list.length;
			while (from > 0 && list[from - 1].role !== 'user') from--;
			const last = list.length - 1;
			// 197-chat-actions: the sent message carries them too (its own Details: what was sent)
			return trimRaw(
				list.map((m, i) =>
					i === from - 1 || (i >= from && (i === last || m.role === 'assistant' || m.role === 'error' || m.role === 'stopped'))
						? { ...m, stats: kept, ...(i === last ? {} : { statsMore: true }) }
						: m
				)
			);
		});
		aiStatus.set('');
		aiBusy.set(false);
		controller = null;
	}
}

/**
 * 197-chat-actions: Resend / Edit & resend on a sent message, Retry on a reply. The conversation is cut at that
 * sent message (the window's rows and the model's transcript alike) and the prompt runs again, with new words if
 * given. What the dropped turns changed in the scene stays (Ctrl+Z is the person's).
 * @param {number} index a row of the exchange (the sent message, or any row after it)
 * @param {{text?: string, images?: {mimeType: string, data: string, name?: string}[]}} [change]
 * @returns {Promise<boolean>} false: nothing to resend, or a prompt is running
 */
export async function resendFrom(index, change = {}) {
	if (get(aiBusy)) return false;
	const { sentRowOf, cutTranscript, rowPictures } = await import('./client.js');
	if (get(aiBusy)) return false;
	const list = get(aiMessages);
	const row = sentRowOf(list, index);
	if (row < 0) return false;
	const text = change.text ?? String(list[row].content ?? '');
	const images = change.images ?? rowPictures(list[row]);
	if (!text.trim() && !images.length) return false;
	if (explainMissing('assistant') || !activeAiConfig()) return false; // before anything is cut
	const nth = list.slice(row).filter((m) => m.role === 'user').length;
	// 1.99: remember what is cut so Undo can put it back (the rows, the model's transcript, the picture reveals)
	const before = { messages: list, history: apiHistory, revealed };
	apiHistory = cutTranscript(apiHistory, nth);
	// only a system message left: the next prompt builds a fresh one
	if (apiHistory.length === 1 && apiHistory[0]?.role === 'system') apiHistory = [];
	aiMessages.set(list.slice(0, row));
	cutUndo = before;
	if (list.length - row > 1) showToast('Conversation cut here: ' + (list.length - row) + ' rows replaced.', [{ label: 'Undo', action: () => void undoResend() }]);
	await runPrompt(text, images);
	return true;
}

/**
 * 1.99: put the conversation back as it was before the last Retry / Resend / Edit & resend. A run in flight is
 * stopped first. The window's rows change, so the saved chat is rewritten with them (chatSaves watches aiMessages).
 * @returns {Promise<boolean>} false: nothing to undo
 */
export async function undoResend() {
	const snap = cutUndo;
	if (!snap) return false;
	cutUndo = null;
	if (get(aiBusy)) {
		stopAi();
		for (let i = 0; i < 100 && get(aiBusy); i++) await new Promise((r) => setTimeout(r, 50));
	}
	apiHistory = snap.history;
	revealed = snap.revealed;
	aiMessages.set(snap.messages);
	return true;
}

/**
 * 197-chat-actions: the sent message a row belongs to, for Edit & resend: its row, words and pictures (in the
 * composer's shape). Null when there is none.
 * @param {number} index
 * @returns {Promise<{row: number, text: string, images: {mimeType: string, data: string, name: string}[]}|null>}
 */
export async function sentMessage(index) {
	const { sentRowOf, rowPictures } = await import('./client.js');
	const list = get(aiMessages);
	const row = sentRowOf(list, index);
	return row < 0 ? null : { row, text: String(list[row].content ?? ''), images: rowPictures(list[row]) };
}

/** words of the status line while a tool call of the Assistant waits for a connected AI app's call */
export const WAITING_WRITER = 'Waiting for the other writer…';

/** 2.0 arg-coerce: the in-app assistant's arguments get the ONE reading the connector's check and tpAgent.exec give a
 * call (argsSchema.js coerceArgs): a list or an object written as its JSON text, a number or a switch written as text.
 * Anything else stays as sent, for the tool to answer. @param {string} name @param {any} args @returns {any} */
function readArgs(name, args) {
	if (!hasText(args)) return args;
	const real = repairToolCall(name, args).name;
	const schema = getAiTools({ person: true }).find((t) => t.function.name === real)?.function?.parameters;
	return schema ? coerceArgs(schema, args).value : args;
}

/** two-writers: one tool call of the person's Assistant: its turn (a connected AI app's running call ends first),
 * recorded into the prompt's own lane @param {string} name @param {any} args @returns {Promise<any>} */
function assistantCall(name, args) {
	return writerTurn(
		ASSISTANT_WRITER,
		async () => {
			const mine = enterHistoryLane(ASSISTANT_WRITER);
			try {
				return await executeAiTool(name, readArgs(name, args), { person: true });
			} finally {
				if (mine) leaveHistoryLane(ASSISTANT_WRITER);
			}
		},
		{
			onWait: (waiting) => {
				if (wait) setWait(waiting ? { phase: 'writer', detail: 'the other writer' } : { phase: 'tool', detail: name });
				else aiStatus.set(waiting ? WAITING_WRITER : '');
			},
			busy: (other) => ({ error: 'busy: ' + otherWriterWords(other) + ' is still in the middle of a step, so ' + name + ' was not run and nothing was changed. Try it again.', busy: true })
		}
	);
}
