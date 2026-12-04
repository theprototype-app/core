// The debug hook's `gizmoOrientation` row (debugHooks.js): the orientation stores plus chipDock, which moved to its own
// module (int 1.92 boot diet) so e2e suites keep reading `__stores.gizmoOrientation.chipDock`. Never imported by the app.
export * from './gizmoOrientation.js';
export { chipDock } from './chipDock.js';
