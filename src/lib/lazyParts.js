// 2.0 EDIT-06: the loaders of the parts BOTH pages mount through <Lazy> at their root (the confirm dialog, the
// game shell menu) and the loading line the play page shows a joining player (the editor mounts it in Toasts.svelte). They live here, not as arrows in App.svelte / PlayApp.svelte, because of ONE rule of
// SvelteKit's build: a part the page imports dynamically in BOTH the browser build and the SERVER build (the
// prerender) has its stylesheet linked in the page's html, render-blocking, fetched at boot ("avoid FOUC").
// These parts open later, on a store, so the server build must not hold their import(): `import.meta.env.SSR`
// is a build constant, the server's branch is the stub, and the stylesheet is fetched with the part.
// (An inline arrow in a root component is kept by the server build: measured +4.8 KB gz of boot CSS, 5 files.)
// Editor-only parts: lazyPartsEditor.js (a loader here would make /play reach editor surfaces).

/** the server build's loader: never settles, nothing is imported
 * @returns {Promise<any>} */
export const notOnServer = () => new Promise(() => {});

export const loadConfirmModal = import.meta.env.SSR ? notOnServer : () => import('../components/menu/dialogs/ConfirmModal.svelte');
export const loadSceneLoadBar = import.meta.env.SSR ? notOnServer : () => import('../components/menu/SceneLoadBar.svelte');
export const loadGameShellMenu = import.meta.env.SSR ? notOnServer : () => import('../components/hud/GameShellMenu.svelte');
