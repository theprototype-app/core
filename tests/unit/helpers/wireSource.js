// NET-14: peerHandler.svelte.js is split; the text lints that pin its source read the parts through here.
import { readFileSync } from 'node:fs';

const read = (/** @type {string} */ f) => readFileSync(new URL('../../../src/lib/' + f, import.meta.url), 'utf8');

/** the link layer: the class, dial, approval, relink, leave, outbound */
export const linkSource = () => read('peerHandler.svelte.js');
/** the appliers (the APPLY table) */
export const applySource = () => read('wire/apply.js');
/** every part, link layer first: for a lint that pins a string wherever the split put it */
export const wireSource = () => [linkSource(), applySource()].join('\n');
