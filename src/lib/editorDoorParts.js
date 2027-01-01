// boot-room-3: the editor's half of editorDoor.js (see there). Imported by App.svelte only, never by code /play loads.
import { togglePanel, toggleDock } from './panelToggles';
import { toggleChatTab } from './chat/chatWindow.js';
import { explainMissing } from './tools/toolLinks.js'; // fills the tool registry (builtinTools.js) too
import { featureStatus } from './tools/toolStatus.js';
import { fillEditorDoor } from './editorDoor.js';

export const parts = { togglePanel, toggleDock, toggleChatTab, explainMissing, featureStatus };
fillEditorDoor(parts);
