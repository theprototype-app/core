// Roadmap 108 A1 (lane 108-assistant) — HAND A TASK TO THE PERSON'S OWN ASSISTANT, the runtime. Rides the connector's
// chunk (connector.js imports it; the chat client loads by the dynamic import the Assistant already uses). The rules are
// in handoverCore.js; the dispatcher answers show {action: "assistant"} through `run` here.
//
//   CONSENT   its own first-use kind `assistant`, keyed app + kind (Always for a named app / This time / No), listed in
//             Settings > Privacy with Revoke, never part of show's combined question, so no "Allow everything" covers it.
//             "This time" is THIS ONE hand-over (it spends the person's credits): it is never kept for the session.
//             A "No" holds for the session: that app's later hand-overs are refused without a card (Always, which only
//             the person sets in Settings > Privacy, still goes). One open question per app at a time.
//   HIDDEN    no hand-over starts while the person's tab is in the background (the line with Stop is what they see
//             under Always); a run already going goes on, and its closing line stays until the person closes it.
//   THE LINE  every run shows the person a line naming the app, the first 120 characters of the task and Stop, for as
//             long as it runs (Always included); the chat window's own Stop stops it too.
//   NO ESCALATION  the run calls tools only through the dispatcher's `inner` (the same allow-list, schema and scope checks
//             as the app's own calls) and tpAgent's exec, each call CARRYING the hand-over frame's own app (its connection):
//             every grant question is the app's, never the Assistant's own. Nothing tab-wide is pinned, so another app's
//             call during the run is still that other app's.
//   NO LOOPS  the run is never offered show {action: "assistant"} or the connector's own tools, and is refused them if it names one.
//   ONE STEP  the run holds ONE history batch from start to end (the inner calls open none: createConnectorAgent's
//             holdsBatch), so undo takes back the whole hand-over; Stop ends it and the step keeps what was done.
//   ONE AT A TIME  a second hand-over waits (WAIT_MS), then is refused "busy"; the app's own edits are refused "busy"
//             while a run goes (dispatcher); a hand-over while the person's own prompt runs is refused "busy".
//   WHOSE REPLY  a run and its kept reply belong to the CONNECTION whose frame handed it over (two unnamed apps are
//             both "AI app": the name alone would let one read the other's reply).
//   LOCAL     nothing is sent to another peer; the edits the run makes replicate as every edit does.

import { get } from 'svelte/store';
import { beginHistoryBatch, endHistoryBatch, undoStack, undo } from '$lib/history';
import { showInfoToast, dismissToastById, showToastById } from '../../stores/appStore.js';
import { assistantStateOf } from './connectorStore.js';
// aiState is NEVER imported here (statically or by import()): either edge split it out of its boot chunk, one file
// more with the export WATCH at 900/900. aiState registers its stores in connectorStore at boot instead.
import { aiReady, activeAiConfig } from '../ai/providers.js';
import {
	ASSISTANT_KIND,
	HANDOVER_TOOL,
	INNER_LEFT_OUT,
	STEP_LIMIT,
	WAIT_MS,
	askText,
	assistantStatus,
	checkTask,
	createPace,
	handoverPreamble,
	innerRefusal,
	lineText,
	replyOf,
	taskMessage
} from './handoverCore.js';

const LINE_ID = 'handover-line';

/**
 * @typedef {{
 *   inner: (tool: string, args: any) => Promise<any>,
 *   tools: () => any[],
 *   connection: string,
 *   scope: 'read' | 'edit'
 * }} RunCtx
 * @typedef {{id: number, app: string, owner: string, task: string, controller: AbortController, steps: {tool: string, ok: boolean}[],
 *   done: Promise<any>, reply: any | null}} Run
 */

/**
 * @param {{
 *   appOf: (connection: string) => string,
 *   ownerOf?: (connection: string) => string,
 *   viewer: () => boolean,
 *   label: (connection: string) => string,
 *   systemPrompt: () => string,
 *   scene: () => string,
 *   runChat?: (opts: any) => Promise<{content: string, iterations: number}>,
 *   now?: () => number,
 *   visible?: () => boolean
 * }} deps
 */
export function createHandOver(deps) {
	const pace = createPace(undefined, undefined, deps.now);
	/** the person's tab is in front (a hidden tab starts no hand-over) */
	const visible = deps.visible ?? (() => typeof document === 'undefined' || document.visibilityState !== 'hidden');
	/** @type {Run | null} */
	let current = null;
	/** the last finished run's reply, kept for one `reply: true` call of the connection that handed it over
	 * @type {{owner: string, reply: any} | null} */
	let finished = null;
	/** the open hand-over question of each app (its confirmId): one at a time per app @type {Map<string, string>} */
	const openAsk = new Map();
	let seq = 0;
	/** while true the run holds the history batch (createConnectorAgent's holdsBatch) */
	let holding = false;
	const debug = { runs: 0, refused: 0, stopped: 0, last: /** @type {any} */ (null) };
	/** the person's own Assistant is running a prompt (or a hand-over) */
	const aiBusyNow = () => {
		const st = assistantStateOf();
		return st ? get(st.aiBusy) : false;
	};

	/** @param {string} msg @param {any} [extra] */
	const refuse = (msg, extra) => {
		debug.refused++;
		return { error: msg, refused: true, ...(extra ?? {}) };
	};
	/** an app the Worker could not name gets no Always (the play / press rule) @param {string} app */
	const trusted = (app) => !/^(an )?ai app$/i.test(app.trim());
	/** whose run / reply: the frame's connection (the grant id), the app's name only when a frame carries none
	 * @param {string} connection @param {string} app */
	const ownerOf = (connection, app) => (connection ? 'c:' + connection : 'app:' + app);
	const HIDDEN = 'the person\'s tab is in the background, so no hand-over starts now (the line with Stop must be on their screen). Try again when status.tab.visible is true.';
	/** resolves after `ms`, or with the run's end, whichever is first @param {Run} run @param {number} ms */
	const within = (run, ms) => Promise.race([run.done.then(() => true), new Promise((r) => setTimeout(() => r(false), ms))]);

	/** @param {Run} run */
	function running(run) {
		return {
			running: true,
			busy: true,
			steps: run.steps.slice(0, 40),
			note: 'The Assistant is still working on it. Call show {action: "assistant", assistant: {reply: true}} to wait for the reply (up to 90 s a call). Your own edits wait until it ends; the person can Stop it.'
		};
	}

	/** the reply of `run` for the app that asked, or the running answer @param {Run} run */
	async function awaitReply(run) {
		if (await within(run, WAIT_MS)) {
			if (finished && finished.reply === run.reply) finished = null;
			return run.reply;
		}
		return running(run);
	}

	/**
	 * Start the run. Synchronous up to the provider call, so two callers can never both start.
	 * @param {string} app @param {string} task @param {RunCtx} ctx @returns {Run}
	 */
	function start(app, task, ctx) {
		const controller = new AbortController();
		/** @type {Run} */
		const run = { id: ++seq, app, owner: ownerOf(ctx.connection, app), task, controller, steps: [], done: Promise.resolve(), reply: null };
		current = run;
		pace.note();
		debug.runs++;
		holding = true;
		const opened = beginHistoryBatch();
		const before = get(undoStack);
		const top = before[before.length - 1] ?? null;
		const st = /** @type {import('./connectorStore.js').AssistantState} */ (assistantStateOf()); // run() checked it
		st.aiBusy.set(true);
		st.aiStatus.set('Working on a task from ' + app + '…');
		const stop = () => controller.abort();
		st.setHandedRun(stop);
		showInfoToast(LINE_ID, lineText(app, task), [{ label: 'Stop', action: stop, keepOpen: true }], undefined, true);
		const batchLabel = deps.label(ctx.connection) + ': Assistant task “' + task.replace(/\s+/g, ' ').slice(0, 40) + '”';
		run.done = (async () => {
			/** @type {'done' | 'stopped' | 'step limit' | 'failed'} */
			let ended = 'done';
			let text = '';
			let error = '';
			try {
				const runChat = deps.runChat ?? (await import('../ai/client.js')).runChat;
				const tools = ctx.tools().filter((/** @type {any} */ t) => !INNER_LEFT_OUT.includes(String(t?.function?.name ?? t?.name ?? '')));
				const config = activeAiConfig();
				if (!config) throw Object.assign(new Error('no provider'), { noProvider: true });
				const r = await runChat({
					config,
					messages: [
						{ role: 'system', content: deps.systemPrompt() + handoverPreamble(app) },
						{ role: 'user', content: taskMessage(app, task, deps.scene()) }
					],
					tools,
					maxIterations: STEP_LIMIT,
					signal: controller.signal,
					executeTool: async (/** @type {string} */ name, /** @type {any} */ args) => {
						const no = innerRefusal(String(name), args);
						if (no) {
							run.steps.push({ tool: String(name), ok: false });
							return { error: no, refused: true };
						}
						if (controller.signal.aborted) return { error: 'stopped by the person: nothing more runs' };
						const res = await ctx.inner(String(name), args ?? {});
						run.steps.push({ tool: String(name), ok: !(res && typeof res === 'object' && res.error) });
						return res;
					}
				});
				text = String(r?.content ?? '');
				if (controller.signal.aborted) ended = 'stopped';
				else if ((r?.iterations ?? 0) >= STEP_LIMIT) ended = 'step limit';
			} catch (e) {
				const err = /** @type {any} */ (e);
				if (controller.signal.aborted || err?.name === 'AbortError') ended = 'stopped';
				else {
					ended = 'failed';
					// never the provider's account, key or address: what happened, and its HTTP status at most
					error = err?.noProvider ? 'the person has no AI provider set' : 'the Assistant stopped: its AI provider refused or failed' + (Number(err?.status) ? ' (HTTP ' + Number(err.status) + ')' : '');
				}
			} finally {
				endHistoryBatch(batchLabel, undefined, opened);
				holding = false;
				st.aiBusy.set(false);
				st.aiStatus.set('');
				st.setHandedRun(null);
				if (current === run) current = null;
			}
			const after = get(undoStack);
			const step = after[after.length - 1] ?? null;
			const made = step && step !== top && step.label === batchLabel ? step : null;
			if (ended === 'stopped') debug.stopped++;
			run.reply = replyOf({ text, steps: run.steps, ended, ...(error ? { error } : {}), undo: made ? batchLabel : null, app });
			finished = { owner: run.owner, reply: run.reply };
			debug.last = { app, ended, steps: run.steps.length, undo: !!made };
			const closing = app + '’s task for your Assistant ' + (ended === 'stopped' ? 'was stopped' : ended === 'failed' ? 'did not finish' : 'is done') + (made ? '. One undo step takes it back.' : '.');
			// the closing line stays until the person closes it (a run that ends while the tab is in the background is
			// still told when they come back): a sticky card with its close button, in place of the running line
			showInfoToast(
				LINE_ID,
				closing,
				made
					? [
							{
								label: 'Undo',
								action: () => {
									const stack = get(undoStack);
									if (stack[stack.length - 1] === made) undo();
									else showToastById(LINE_ID, 'Something else changed since, so Undo there first (Ctrl+Z).', []);
								}
							}
						]
					: []
			);
			return run.reply;
		})();
		return run;
	}

	/**
	 * The dispatcher's show {action: "assistant"} call. @param {any} args @param {RunCtx} ctx
	 * @returns {Promise<any>} the tool's answer (`{error, refused}` = a refusal the dispatcher says as one)
	 */
	async function run(args, ctx) {
		const app = deps.appOf(ctx.connection);
		const owner = ownerOf(ctx.connection, app);
		// a reply still coming: wait for it (this connection's own hand-over)
		if (args?.reply === true && (args.task === undefined || args.task === '')) {
			if (current && current.owner === owner) return awaitReply(current);
			if (finished && finished.owner === owner) {
				const r = finished.reply;
				finished = null;
				return r;
			}
			return refuse('No hand-over of yours is running or waiting to be read.');
		}
		const checked = checkTask(args?.task);
		if ('error' in checked) return refuse(checked.error);
		const task = checked.task;
		if (ctx.scope !== 'edit') return refuse('This connection is look-only, so it cannot hand over tasks.');
		if (deps.viewer()) return refuse('You are a viewer in this session, so tasks cannot be handed to the Assistant here.', { viewer: true });
		if (!assistantStateOf()) return refuse('This page has no Assistant, so nothing can be handed over.');
		if (!aiReady()) return refuse('The person has no AI provider set for their Assistant (Settings ▸ AI), so nothing can be handed over.', { providerSet: 'no' });
		if (aiBusyNow() && !current) return refuse('busy: the person is using their Assistant right now. Try again when status.assistant.busy is false.', { busy: true });
		if (!visible()) return refuse(HIDDEN, { hidden: true });
		const wait = pace.check();
		if (wait) return refuse('At most 6 hand-overs in 10 minutes: try again in ' + wait + ' s.', { retryAfter: wait });
		const go = async () => {
			// one at a time: a second waits for the first, then is refused busy
			const ahead = current;
			if (ahead && !(await within(ahead, WAIT_MS))) return refuse('busy: the Assistant is still working on an earlier task. Try again when status.assistant.busy is false.', { busy: true });
			if (current || aiBusyNow()) return refuse('busy: the Assistant is working on another task.', { busy: true });
			// the person may have left the tab while this waited (or between the card and this call)
			if (!visible()) return refuse(HIDDEN, { hidden: true });
			if (pace.check()) return refuse('At most 6 hand-overs in 10 minutes.', { retryAfter: pace.check() });
			return awaitReply(start(app, task, ctx));
		};
		const { sessionAnswers, alwaysAllowed, setAlways } = await import('../ai/showGrants.js');
		// the Privacy list's key (showGrants appKey: the name trimmed, at most 40 characters)
		const nameKey = ASSISTANT_KIND + '\n' + app.trim().slice(0, 40);
		// Always only: "This time" is never kept (each hand-over may cost credits, so each one is asked)
		if (trusted(app) && alwaysAllowed(ASSISTANT_KIND, app)) return go();
		const { askPerson, personQuestionOpen, personQuestionOwner } = await import('../ai/personAsk.js');
		// the question belongs to this call's own connection (1.88.1's question owners): another connection's confirmId
		// reads as an id that does not exist, so it can neither answer it nor run its task
		const asker = deps.ownerOf ? deps.ownerOf(ctx.connection) : 'connector:' + ctx.connection;
		// the session's No, per app; apps with no name of their own all show one name, so theirs is also keyed by the
		// connection (as show's answers are). The one-card-at-a-time slot below stays per shown name.
		const key = nameKey + (trusted(app) ? '' : '\n' + asker);
		const reading = args?.confirmId !== undefined && args?.confirmId !== null && args?.confirmId !== '';
		if (!reading) {
			// a No holds for the session: no card again
			if (sessionAnswers.get(key) === 'no')
				return refuse(
					'The person answered No to hand-overs from ' + app + ' in this session, so they were not asked again and nothing was handed over. Only the person can change that, in Settings ▸ Privacy (Give tasks to my Assistant); do the task with your own tools instead, or ask them.',
					{ denied: true }
				);
			// one open question per app: a new task does not put a second card up
			const open = openAsk.get(nameKey);
			if (open && personQuestionOpen(open))
				return personQuestionOwner(open) === asker
					? refuse('Your hand-over question is already on the person\'s screen: call again with {"confirmId": "' + open + '", "wait": 30} for their answer.', { confirmId: open })
					: refuse('A hand-over question from ' + app + ' is already on the person\'s screen: try again when it is answered.');
		}
		const r = await askPerson(HANDOVER_TOOL, args, {
			owner: asker,
			// ai-trust-toast: the app's own level and Safety rows (this run is not in the relayed-call list)
			who: app,
			summary: 'give your Assistant a task (your own AI provider: it may cost you credits)',
			prompt: askText(app, task),
			choices: [...(trusted(app) ? [{ label: 'Always', value: 'always' }] : []), { label: 'This time', value: 'once' }, { label: 'No', value: 'no', cancel: true }],
			// the No holds from the press, whether or not the app ever reads the answer
			onAnswer: (value) => {
				if (value === 'no') sessionAnswers.set(key, 'no');
			},
			apply: async (value) => {
				if (value === 'always') setAlways(ASSISTANT_KIND, true, app);
				return go();
			}
		});
		if (r?.needsConfirm && r.confirmId) openAsk.set(nameKey, String(r.confirmId));
		if (r?.cancelled) sessionAnswers.set(key, 'no');
		return r;
	}

	return {
		run,
		/** status.assistant @returns {ReturnType<typeof assistantStatus>} */
		status: () => assistantStatus({ providerSet: aiReady(), busy: !!current || aiBusyNow(), viewer: deps.viewer() }),
		/** a hand-over run is going (the dispatcher refuses the app's own edits meanwhile) */
		busy: () => !!current,
		/** the run holds the history batch (createConnectorAgent's holdsBatch) */
		holdsBatch: () => holding,
		/** the kill switch: Disconnect stops a run */
		stop: () => current?.controller.abort(),
		debug: () => ({ ...debug, running: current ? { app: current.app, steps: current.steps.length } : null }),
		/** unit / e2e: forget the pace */
		resetForTest: () => {
			pace.reset();
			finished = null;
			openAsk.clear();
		}
	};
}
