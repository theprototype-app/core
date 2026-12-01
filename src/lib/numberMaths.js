// mac-number-maths (scene panel card G4) — MATHS IN NUMBER FIELDS. A LEAF (imports nothing).
//
// The ONE parser every number field uses: `2*(3+1)`, `-1.5/2`, `10 - 2,5`. A hand-written
// recursive-descent parser over a closed alphabet — digits, `.` `,` (both mean the decimal
// point), `+ - * /`, brackets and spaces. There is no `eval`, no `Function`, no identifiers and
// no exponent notation: any other character makes the whole text invalid, so the worst a hostile
// string can do is be refused. Bounded on every axis: 64 characters, 32 levels of brackets, and a
// result that is not a finite number (1/0, an overflow) is invalid too.
//
// Grammar (usual precedence, left-associative):
//   expr    := term (('+' | '-') term)*
//   term    := unary (('*' | '/') unary)*
//   unary   := ('+' | '-') unary | primary
//   primary := number | '(' expr ')'
//   number  := digits [sep [digits]] | sep digits        sep = '.' | ','
//
// A RELATIVE form, `+=2` `-=0.5` `*=1.5` `/=4` (the operand may itself be an expression), is
// parsed separately by `parseRelative`: it means "this operation on whatever value is there",
// which on a multi-selection is applied per object by the field's owner.

/** the longest text the parser reads; longer is invalid, not truncated */
export const MAX_EXPRESSION_LENGTH = 64;
/** the deepest bracket nesting accepted (64 characters cannot reach it; a second, explicit bound) */
export const MAX_BRACKET_DEPTH = 32;

const DIGIT = /[0-9]/;
const ALLOWED = /^[0-9.,+\-*/() \t]*$/;

/**
 * Evaluate an arithmetic expression. NaN for anything that is not one.
 * @param {unknown} text
 * @returns {number}
 */
export function evaluateNumber(text) {
	if (typeof text !== 'string') return NaN;
	if (text.length > MAX_EXPRESSION_LENGTH) return NaN;
	if (!ALLOWED.test(text)) return NaN;
	const src = text;
	let pos = 0;
	let depth = 0;
	/** thrown to unwind on the first error; never escapes this function */
	const FAIL = {};

	const skip = () => {
		while (pos < src.length && (src[pos] === ' ' || src[pos] === '\t')) pos++;
	};
	const fail = () => {
		throw FAIL;
	};

	/** @returns {number} */
	function number() {
		const start = pos;
		let digits = 0;
		while (pos < src.length && DIGIT.test(src[pos])) {
			pos++;
			digits++;
		}
		let body = src.slice(start, pos);
		if (src[pos] === '.' || src[pos] === ',') {
			pos++;
			const fracStart = pos;
			while (pos < src.length && DIGIT.test(src[pos])) {
				pos++;
				digits++;
			}
			body += '.' + src.slice(fracStart, pos);
		}
		if (digits === 0) fail();
		return Number(body);
	}

	/** @returns {number} */
	function primary() {
		skip();
		if (src[pos] === '(') {
			pos++;
			if (++depth > MAX_BRACKET_DEPTH) fail();
			const v = expr();
			skip();
			if (src[pos] !== ')') fail();
			pos++;
			depth--;
			return v;
		}
		return number();
	}

	/** @returns {number} */
	function unary() {
		skip();
		if (src[pos] === '-' || src[pos] === '+') {
			const neg = src[pos] === '-';
			pos++;
			// a sign chain is bounded by the length cap; the depth counter covers it too
			if (++depth > MAX_BRACKET_DEPTH) fail();
			const v = unary();
			depth--;
			return neg ? -v : v;
		}
		return primary();
	}

	/** @returns {number} */
	function term() {
		let v = unary();
		for (;;) {
			skip();
			const op = src[pos];
			if (op !== '*' && op !== '/') return v;
			pos++;
			const r = unary();
			v = op === '*' ? v * r : v / r;
		}
	}

	/** @returns {number} */
	function expr() {
		let v = term();
		for (;;) {
			skip();
			const op = src[pos];
			if (op !== '+' && op !== '-') return v;
			pos++;
			const r = term();
			v = op === '+' ? v + r : v - r;
		}
	}

	let value;
	try {
		value = expr();
		skip();
		if (pos !== src.length) return NaN; // a stray `)` or a second number after a space
	} catch (e) {
		if (e === FAIL) return NaN;
		throw e;
	}
	return tidy(value);
}

/**
 * Round away binary noise (0.1+0.2 = 0.30000000000000004) and refuse a non-finite result.
 * 15 significant digits is what a double holds exactly, so no typed digit is ever lost.
 * @param {number} v
 */
function tidy(v) {
	if (!Number.isFinite(v)) return NaN;
	const r = Number(v.toPrecision(15));
	return r === 0 ? 0 : r; // never -0
}

/**
 * The relative form `+=n` `-=n` `*=n` `/=n`. Null when the text is not one, or its operand is
 * not a valid expression.
 * @param {unknown} text
 * @returns {{op: '+'|'-'|'*'|'/', operand: number} | null}
 */
export function parseRelative(text) {
	if (typeof text !== 'string' || text.length > MAX_EXPRESSION_LENGTH) return null;
	const m = /^[ \t]*([+\-*/])=(.*)$/s.exec(text);
	if (!m) return null;
	const operand = evaluateNumber(m[2]);
	if (!Number.isFinite(operand)) return null;
	return { op: /** @type {'+'|'-'|'*'|'/'} */ (m[1]), operand };
}

/**
 * Apply a relative edit to one value. NaN when the result is not a finite number (`/=0`).
 * @param {number} old @param {{op: '+'|'-'|'*'|'/', operand: number}} rel
 */
export function applyRelative(old, rel) {
	const a = Number(old) || 0;
	const b = rel.operand;
	const v = rel.op === '+' ? a + b : rel.op === '-' ? a - b : rel.op === '*' ? a * b : a / b;
	return tidy(v);
}

/**
 * What a field's text IS, decided the same way for every field:
 *   'plain'      a bare number (or a half-typed one, or anything that is not maths) — the field's
 *                own live typing path handles it, exactly as before
 *   'expression' maths: an operator after the first character, or a bracket
 *   'relative'   `op=` at the start
 * The split is what lets a plain number keep applying LIVE while maths waits for Enter / blur.
 * @param {unknown} text
 * @returns {'plain'|'expression'|'relative'}
 */
export function classifyNumberText(text) {
	const s = typeof text === 'string' ? text.trim() : '';
	if (/^[+\-*/]=/.test(s)) return 'relative';
	if (/[*/()]/.test(s)) return 'expression';
	// a sign is maths only AFTER the first character (`-2` is a number, `5-2` is not); a sign
	// straight after an exponent `e` is the old parseFloat spelling and stays plain
	if (/(?<![eE])[+-]/.test(s.slice(1))) return 'expression';
	return 'plain';
}
