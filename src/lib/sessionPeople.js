// 1.93 B1: the ONE count of who is here (sessionPeopleCore.js says how), as a store.
import { derived } from 'svelte/store';
import { peers, userdata } from '../stores/appStore';
import { connectorState } from './connector/connectorStore';
import { displayName } from './guestName';
import { countSession } from './sessionPeopleCore.js';

export const sessionPeople = derived([peers, userdata, connectorState], ([$peers, $rows, $c]) =>
	countSession(/** @type {any} */ ($peers)?.openedPeers ?? [], /** @type {any[]} */ ($rows), /** @type {any} */ ($c), displayName)
);
