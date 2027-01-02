// Words another part of the editor puts into the Assistant's composer for the person to finish ("Change with AI" in
// Edit Mesh). Nothing is sent: the person completes the sentence and presses Send. The composer takes the seed once.
import { writable } from 'svelte/store';
import { openChatTab } from './chatWindow';

/** the words waiting for the composer ('' = none) */
export const composerSeed = writable('');

/** open the Assistant with these words in its composer @param {string} text */
export function seedAssistant(text) {
	composerSeed.set(text);
	openChatTab('assistant');
}

/**
 * The start of a request about what is picked in Edit Mesh. The AI reads the pick itself (edit_mesh select
 * {picked: true}), so the words only say which object and what kind of element.
 * @param {'faces' | 'edges' | 'vertices'} mode @param {string} [name]
 */
export function pickedRequest(mode, name) {
	const on = String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
	return 'Change only the ' + mode + ' I picked' + (on ? ' on "' + on + '"' : '') + ': ';
}
