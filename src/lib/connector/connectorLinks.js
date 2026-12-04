// The Claude connector's public links, for the AI window's welcome. The connector is listed in Claude's directory;
// VITE_CONNECTOR_DIRECTORY_URL overrides the address.
export const CONNECTOR_DIRECTORY_URL = import.meta.env?.VITE_CONNECTOR_DIRECTORY_URL || 'https://claude.ai/directory/connectors/theprototype';
export const CONNECTOR_MCP_URL = 'https://theprototype.app/mcp';
export const CONNECTOR_DOCS_URL = 'https://docs.theprototype.app/ai/claude-connector/';
/** 89 I2: the one page that explains both halves of Settings ▸ AI (your key / AI apps in your scene) */
export const USE_ANY_AI_DOCS_URL = 'https://docs.theprototype.app/ai/use-any-ai/';
/** ai-window-wording: the card's 'Apps we have tested' (the product lists live on the docs page, not the card) */
export const TESTED_APPS_DOCS_URL = USE_ANY_AI_DOCS_URL + '#apps-we-have-tested';
/** the AI window's setup steps fold to 'Set up another AI app' once an AI app has connected on this device */
export const SETUP_DONE_KEY = 'tp-ai-building-setup-done';

/** mac-connect-any-ai: the connector's button, in the AI window and on Settings ▸ AI's "This tab" row. Any AI app
 *  (Claude, ChatGPT, Gemini CLI, VS Code, Cursor) connects with it, so it names no app. The DOM ids keep their
 *  `connect-claude-*` / `connected-apps-connect` spelling (the e2e suites and ui_tree's id refusal read them). */
export const CONNECT_LABEL = 'Connect AI';
/** the same action where it stands away from the window (the Tools & connections row, the Settings search, the
 *  panel name `show` refuses), where a bare "Connect" would read as the session's Connect pill */
export const CONNECT_ENTRY_LABEL = 'Connect AI';
