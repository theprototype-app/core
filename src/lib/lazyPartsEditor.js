// 2.0 EDIT-06: the loaders of the editor root's first-open parts. See lazyParts.js for why they are not arrows
// in App.svelte and why the server build gets a stub (a part's stylesheet would be fetched at boot).
import { notOnServer } from './lazyParts';

export const loadCommandPalette = import.meta.env.SSR ? notOnServer : () => import('../components/menu/CommandPalette.svelte');
export const loadModulesManager = import.meta.env.SSR ? notOnServer : () => import('../components/menu/ModulesManager.svelte');
export const loadUnderlayWindow = import.meta.env.SSR ? notOnServer : () => import('../components/menu/UnderlayWindow.svelte');
