// THE HEADSET LINE, its order and timing (pure, no three, no stores). One line at a time under the view:
//   - a plain line shows for a reading time, sooner replaced when others wait;
//   - the answer to something the wearer just did (a line with its own time) comes at once and keeps its time;
//   - a question that is open on the page says that it waits, and says it again every REMIND_MS, REMINDERS times, until it is answered;
//   - a scene load is a live line: it fills the gaps and steps aside for a message.
export const MIN_MS = 2500;
export const MAX_MS = 9000;
export const REMIND_MS = 45000;
export const REMINDERS = 3;
/** plain lines that may wait behind the one shown (the oldest waiting goes first) */
export const WAITING = 4;
/** characters in a row, and rows, of the drawn card */
export const COLS = 46;
export const ROWS = 3;

/** how long a line is read: about 16 characters a second after the first second @param {string} text */
export const readMs = (text) => Math.min(MAX_MS, Math.max(MIN_MS, 1000 + text.length * 62));

/** @param {unknown} v */
export const oneLine = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

/** the words for a question somebody must answer on the page @param {string} text */
export const questionText = (text) => 'Waiting for your answer on the page: ' + oneLine(text);

/** @param {{name?: string, verb?: string, done?: number, total?: number, phase?: string}} job */
export function loadText(job) {
	const name = oneLine(job.name) || 'the scene';
	const pct = job.total ? Math.min(100, Math.floor((100 * (job.done ?? 0)) / job.total)) : 0;
	return (oneLine(job.verb) || 'Loading') + ' ' + name + (pct ? ': ' + pct + ' %' : '');
}

/** cut into at most ROWS rows of COLS characters, whole words where they fit, an ellipsis when more was said
 * @param {string} text @returns {string[]} */
export function wrap(text, cols = COLS, rows = ROWS) {
	/** @type {string[]} */
	const out = [];
	let row = '';
	for (let word of oneLine(text).split(' ')) {
		while (word) {
			const next = row ? row + ' ' + word : word;
			if (next.length <= cols) {
				row = next;
				break;
			}
			if (row) out.push(row), (row = '');
			else out.push(word.slice(0, cols)), (word = word.slice(cols));
		}
	}
	if (row) out.push(row);
	if (out.length <= rows) return out;
	const kept = out.slice(0, rows);
	kept[rows - 1] = kept[rows - 1].slice(0, cols - 1).trimEnd() + '\u2026';
	return kept;
}

/** @typedef {{key: string, text: string, question: boolean, next: number, said: number, ms?: number}} Line */

/** The queue. Times are passed in, so a test needs no clock. */
export function createLineQueue() {
	/** @type {Line[]} */
	let lines = [];
	/** @type {{line: Line, since: number} | null} */
	let shown = null;
	let live = '';
	return {
		/** a plain line; the same words already waiting or on screen are not said twice
		 * @param {string} text @param {number} [ms] the answer to what the wearer just did: shown at once, in place of the line on
		 * screen, and for this long whatever waits */
		say(text, ms) {
			const t = oneLine(text);
			if (!t) return;
			let line = lines.find((l) => l.text === t);
			if (!line) lines.push((line = { key: 'say:' + t, text: t, question: false, next: 0, said: 0 }));
			if (ms) {
				line.ms = ms;
				if (shown && shown.line !== line) {
					// a question comes back after it, a plain line had its turn
					if (!shown.line.question) lines = lines.filter((l) => l !== shown?.line);
					shown = null;
				}
				lines = [line, ...lines.filter((l) => l !== line)];
			}
			const waiting = lines.filter((l) => !l.question && !l.ms && l !== shown?.line);
			if (waiting.length > WAITING) lines = lines.filter((l) => l !== waiting[0]);
		},
		/** a question is open @param {string} key @param {string} text */
		ask(key, text) {
			const t = questionText(text);
			const old = lines.find((l) => l.key === key);
			if (old) old.text = t;
			else lines.push({ key, text: t, question: true, next: 0, said: 0 });
		},
		/** it was answered or withdrawn @param {string} key */
		answered(key) {
			lines = lines.filter((l) => l.key !== key);
			if (shown?.line.key === key) shown = null;
		},
		/** the live line ('' = none) @param {string} text */
		live(text) {
			live = text;
		},
		/** what is on screen at `now` @param {number} now @returns {string} */
		at(now) {
			const due = (/** @type {Line} */ l) => l !== shown?.line && l.next <= now;
			if (shown) {
				const age = now - shown.since;
				const { ms, text } = shown.line;
				const over = ms ? age >= ms : age >= readMs(text) || (age >= MIN_MS && lines.some(due));
				if (!over) return text;
				if (shown.line.question) shown.line.next = ++shown.line.said > REMINDERS ? Infinity : now + REMIND_MS;
				else lines = lines.filter((l) => l !== shown?.line);
				shown = null;
			}
			// the answer to a press, then questions (somebody waits for them), then the rest
			const line = lines.find((l) => l.ms && due(l)) ?? lines.find((l) => l.question && due(l)) ?? lines.find(due);
			if (!line) return live;
			shown = { line, since: now };
			return line.text;
		}
	};
}
