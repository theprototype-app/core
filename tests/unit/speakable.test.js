import { describe, it, expect } from 'vitest';
import { speakableText, splitSentences, createReplyCutter, detectLang, pickVoice, langOf, SENTENCE_MAX, SPEAK_LIMITS } from '../../src/lib/ai/speakableCore.js';
import { namesFromList, langOf as ttsLangOf } from '../../src/lib/ai/tts.js';

// fw-voice-replies: the pure half of spoken replies. What is never said (code, JSON, ids, URLs, markdown), where a
// streamed reply is cut into sentences, which language a reply is in and which voice speaks it.

describe('speakableText: what is never said', () => {
	it('drops code blocks, closed or still streaming', () => {
		expect(speakableText('Here is the code.\n```js\nconst a = 1;\n```\nDone now.')).toBe('Here is the code.\nDone now.');
		expect(speakableText('Here is the code.\n```js\nconst a = 1;')).toBe('Here is the code.');
		expect(speakableText('Start.\n~~~\nx\n~~~\nEnd of it.')).toBe('Start.\nEnd of it.');
	});
	it('drops JSON, uuids, long hex ids and URLs', () => {
		expect(speakableText('Added the box {"uuid": "abc", "x": 1} to the scene.')).toBe('Added the box to the scene.');
		expect(speakableText('Result:\n{\n"count": 3,\n"items": [1, 2]\n}\nThree things changed.')).toBe('Result:\nThree things changed.');
		expect(speakableText('The cube 3f2504e0-4f89-41d3-9a0c-0305e82c3301 is red.')).toBe('The cube is red.');
		expect(speakableText('Commit 6cc8a61f3ab2 is in.')).toBe('Commit is in.');
		expect(speakableText('See https://example.com/a/b?c=1. It explains more.')).toBe('See. It explains more.');
		expect(speakableText('Read [the guide](https://example.com/guide) first.')).toBe('Read the guide first.');
		expect(speakableText('![shot](https://example.com/a.png) A picture of it.')).toBe('A picture of it.');
	});
	it('keeps ordinary numbers and words that only look like hex', () => {
		expect(speakableText('Moved it 12345678901 units, a decade ago.')).toBe('Moved it 12345678901 units, a decade ago.');
		expect(speakableText('The facade is defaced.')).toBe('The facade is defaced.');
	});
	it('strips markdown marks, list markers, headings, tables and emoji', () => {
		expect(speakableText('## Done\n- **Three** trees\n- a *warm* light\n1. first step')).toBe('Done\nThree trees\na warm light\nfirst step');
		expect(speakableText('| a | b |\n|---|---|\n| 1 | 2 |\nThat is the table.')).toBe('That is the table.');
		expect(speakableText('Added three trees 🌲🌲🌲 by the fire ✨.')).toBe('Added three trees by the fire.');
		expect(speakableText('> quoted line\n- [x] task done')).toBe('quoted line\ntask done');
	});
	it('keeps a plain word in inline code and drops code with symbols', () => {
		expect(speakableText('Set the `speed` field, not `obj.position.x = 3`.')).toBe('Set the speed field, not.');
	});
	it('drops tool-call text and tags', () => {
		expect(speakableText('<tool_call>{"name": "create_objects"}</tool_call>I added a box.')).toBe('I added a box.');
		expect(speakableText('⚙ create_objects ran\nI added a box.')).toBe('I added a box.');
		expect(speakableText('Working <think>hmm, which one')).toBe('Working');
	});
	it('answers nothing for nothing', () => {
		expect(speakableText('')).toBe('');
		expect(speakableText(null)).toBe('');
		expect(speakableText('```\nonly code\n```')).toBe('');
		expect(speakableText('🎉')).toBe('');
	});
});

describe('splitSentences', () => {
	it('cuts at . ! ? … and line ends, English and Russian', () => {
		expect(splitSentences('Added three trees. They stand by the fire! Want more of them?')).toEqual(['Added three trees.', 'They stand by the fire!', 'Want more of them?']);
		expect(splitSentences('Добавил три дерева. Они стоят у костра! Добавить ещё?')).toEqual(['Добавил три дерева.', 'Они стоят у костра!', 'Добавить ещё?']);
		expect(splitSentences('First line here\nSecond line here')).toEqual(['First line here', 'Second line here']);
		expect(splitSentences('Thinking about it… Then it worked.')).toEqual(['Thinking about it…', 'Then it worked.']);
	});
	it('never cuts inside a number, a version or a file name', () => {
		expect(splitSentences('The scale is 0.8 now. Version v1.92.1 has it in main.js already.')).toEqual(['The scale is 0.8 now.', 'Version v1.92.1 has it in main.js already.']);
	});
	it('does not cut at abbreviations or initials', () => {
		expect(splitSentences('Use a primitive, e.g. a box or a sphere. It is quick.')).toEqual(['Use a primitive, e.g. a box or a sphere.', 'It is quick.']);
		expect(splitSentences('Это куб, т.е. шесть граней и т. д. в сцене. Готово, смотрите.')).toEqual(['Это куб, т.е. шесть граней и т. д. в сцене.', 'Готово, смотрите.']);
		expect(splitSentences('Written by A. Smith for the demo. It runs well.')).toEqual(['Written by A. Smith for the demo.', 'It runs well.']);
	});
	it('joins a piece that is too short to the next one', () => {
		expect(splitSentences('OK. I added the three trees.')).toEqual(['OK. I added the three trees.']);
		expect(splitSentences('I added the three trees. OK.')).toEqual(['I added the three trees. OK.']);
		expect(splitSentences('Done.')).toEqual(['Done.']);
	});
	it('keeps closing quotes and brackets with their sentence', () => {
		expect(splitSentences('He said "make it red." Then it was red.')).toEqual(['He said "make it red."', 'Then it was red.']);
		expect(splitSentences('Он сказал «сделай красным». Стало красным.')).toEqual(['Он сказал «сделай красным».', 'Стало красным.']);
	});
	it('cuts a very long sentence at a comma or a space', () => {
		const long = 'I added ' + Array.from({ length: 40 }, (_, i) => 'tree number ' + i).join(', ') + '.';
		const parts = splitSentences(long);
		expect(parts.length).toBeGreaterThan(1);
		for (const p of parts) expect(p.length).toBeLessThanOrEqual(SENTENCE_MAX);
		expect(parts.join(' ')).toBe(long);
	});
	it('while streaming, holds back the unfinished tail', () => {
		expect(splitSentences('Added three trees. They stand', false)).toEqual(['Added three trees.']);
		expect(splitSentences('Added three trees.', false)).toEqual([]); // "…trees.5" could still follow
		expect(splitSentences('Added three trees. ', false)).toEqual(['Added three trees.']); // white space followed the mark
		expect(splitSentences('Added three trees.\n', false)).toEqual(['Added three trees.']);
		expect(splitSentences('The scale is 0.', false)).toEqual([]);
		expect(splitSentences('The scale is 0.8 now', true)).toEqual(['The scale is 0.8 now']);
	});
});

describe('createReplyCutter: a streamed reply, sentence by sentence', () => {
	it('gives each sentence once, as soon as it is complete', () => {
		const cut = createReplyCutter({ mode: 'full' });
		expect(cut.feed('Added three')).toEqual([]);
		expect(cut.feed('Added three trees. They')).toEqual(['Added three trees.']);
		expect(cut.feed('Added three trees. They stand by the fire. Want')).toEqual(['They stand by the fire.']);
		expect(cut.feed('Added three trees. They stand by the fire. Want')).toEqual([]);
		expect(cut.feed('Added three trees. They stand by the fire. Want more of them?', true)).toEqual(['Want more of them?']);
		expect(cut.done).toBe(true);
		expect(cut.feed('anything else. And more.', true)).toEqual([]);
	});
	it('a lost partial is harmless: the final text alone gives everything', () => {
		const cut = createReplyCutter({ mode: 'full' });
		expect(cut.feed('One sentence here. Two sentences here.', true)).toEqual(['One sentence here.', 'Two sentences here.']);
	});
	it('short mode says the first two sentences and stops', () => {
		const cut = createReplyCutter();
		expect(cut.feed('First sentence here. Second sentence here. Third sentence here. Fourth')).toEqual(['First sentence here.', 'Second sentence here.']);
		expect(cut.done).toBe(true);
		expect(cut.feed('First sentence here. Second sentence here. Third sentence here. Fourth one.', true)).toEqual([]);
	});
	it('full mode stops at its character cap', () => {
		const cut = createReplyCutter({ mode: 'full' });
		const text = Array.from({ length: 60 }, (_, i) => 'This is sentence number ' + i + ' of the long reply.').join(' ');
		const said = cut.feed(text, true);
		expect(said.join(' ').length).toBeLessThanOrEqual(SPEAK_LIMITS.full.chars + said.length);
		expect(said.length).toBeLessThan(60);
		expect(said.length).toBeGreaterThan(20);
	});
	it('code that arrives mid-stream is never spoken', () => {
		const cut = createReplyCutter({ mode: 'full' });
		expect(cut.feed('Here is the script.\n```js\nconst speed = 0.8; update.\n')).toEqual(['Here is the script.']);
		expect(cut.feed('Here is the script.\n```js\nconst speed = 0.8; update.\n```\nIt spins the box slowly.', true)).toEqual(['It spins the box slowly.']);
	});
	it('a reply with nothing to say gives nothing', () => {
		expect(createReplyCutter().feed('```\ncode\n```', true)).toEqual([]);
		expect(createReplyCutter().feed('', true)).toEqual([]);
	});
});

describe('detectLang', () => {
	it('goes by the script of the letters', () => {
		expect(detectLang('Added three trees by the fire.')).toBe('en');
		expect(detectLang('Добавил три дерева у костра.')).toBe('ru');
		expect(detectLang('Добавил объект Box рядом с Tree.')).toBe('ru');
		expect(detectLang('Renamed it to Куб.')).toBe('en');
		expect(detectLang('Drei Bäume hinzugefügt.')).toBe('en'); // Latin script: the English voice's row (see the guide)
		expect(detectLang('三本の木を追加しました。')).toBe('other');
		expect(detectLang('42.')).toBe('');
		expect(detectLang('')).toBe('');
	});
});

describe('pickVoice', () => {
	const voices = [
		{ voiceURI: 'en-a', name: 'Alex', lang: 'en-US', localService: true, default: true },
		{ voiceURI: 'en-b', name: 'Google US English', lang: 'en-US', localService: false },
		{ voiceURI: 'ru-a', name: 'Google русский', lang: 'ru-RU', localService: false },
		{ voiceURI: 'ru-b', name: 'Milena', lang: 'ru_RU', localService: true }
	];
	it('the chosen voice wins when it speaks the language', () => {
		expect(pickVoice(voices, 'en', 'en-b')?.voiceURI).toBe('en-b');
		expect(pickVoice(voices, 'ru', 'Milena')?.voiceURI).toBe('ru-b');
	});
	it('a chosen voice of another language never speaks this one', () => {
		expect(pickVoice(voices, 'ru', 'en-a')?.voiceURI).toBe('ru-b');
	});
	it('otherwise the default, then an on-device voice, then the first', () => {
		expect(pickVoice(voices, 'en')?.voiceURI).toBe('en-a');
		expect(pickVoice(voices, 'ru')?.voiceURI).toBe('ru-b');
		expect(pickVoice([voices[2]], 'ru')?.voiceURI).toBe('ru-a');
	});
	it('null when the device has no voice for the language', () => {
		expect(pickVoice(voices, 'de')).toBe(null);
		expect(pickVoice([], 'en')).toBe(null);
		expect(pickVoice(voices, 'other')).toBe(null);
	});
	it('reads Android language tags', () => {
		expect(langOf('ru_RU')).toBe('ru');
		expect(langOf('EN-gb')).toBe('en');
		expect(langOf(undefined)).toBe('');
		for (const tag of ['ru_RU', 'EN-gb', 'de', '', undefined]) expect(ttsLangOf(tag)).toBe(langOf(tag)); // tts.js keeps a copy (the core imports nothing)
	});
});

describe('namesFromList: a speech server’s models and voices', () => {
	it('reads the shapes servers answer with', () => {
		expect(namesFromList({ data: [{ id: 'tts-1' }, { id: 'gpt-4o-mini-tts' }] })).toEqual(['gpt-4o-mini-tts', 'tts-1']);
		expect(namesFromList({ voices: ['bf_emma', 'af_heart', 'af_heart'] })).toEqual(['af_heart', 'bf_emma']);
		expect(namesFromList([{ voice_id: 'irina' }, { name: 'alloy' }])).toEqual(['alloy', 'irina']);
		expect(namesFromList({ voices: [{ id: 'ru_irina', name: 'Irina' }] })).toEqual(['ru_irina']);
	});
	it('answers an empty list for anything else', () => {
		expect(namesFromList(null)).toEqual([]);
		expect(namesFromList({ error: 'nope' })).toEqual([]);
		expect(namesFromList({ data: [{ id: 5 }, {}, { id: '' }, { id: 'x'.repeat(81) }] })).toEqual([]);
	});
});
