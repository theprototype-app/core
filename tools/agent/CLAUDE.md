# tools/agent: rules

The agent package and the connector's tool listing: the short form, its byte budget, the help call, consent text and the evals.

## The listing is a short form
- **Shorten text only in `catalog.js connectorView`.** The connector receives the whole tool list at the start of every chat, so its listing is cut by `listingDiet.js` and `listingBriefs.js`; the tab, `serve` and local agents keep every tool's full text.
- **Nothing leaves the contract.** Every tool, action, field name, enum and `required` stays in the listing; `test/catalog.test.mjs` compares the listing with the full schemas path by path and holds the total to `LISTING_BUDGET`.
- **Never shorten a sentence that names `needsConfirm` or `confirmId`.** It is consent: `withConsent` appends it word for word and `dietSchema` / `leanSchema` leave such a field whole. `scene` is listed as it is and `show` keeps its refused-surface list.
- **Consent is matched per sentence, so a line a first call needs must not ride on a consent sentence.** `consentSentences` splits at every ". " and appends only the pieces naming consent; put the needed line in the tool's written brief.
- **Changing or adding a consent sentence updates `test/consent-sentences.json` in the same PR, and that is a consent edit.** It needs the repo owner's review, never the author's own approval.
- **When you edit a tool description, check its hand-written brief too.** `CONNECTOR_BRIEF` (standalone tool) and `ACTION_BRIEF` (fine tool) win over the automatic first-sentence form and do not follow the description. `test/listing-brief-pins.json` hashes each brief with its description: after checking, run `UPDATE_BRIEF_PINS=1 node test/catalog.test.mjs`.
- **Write an `ACTION_BRIEF` when the automatic brief cuts off the one-call way.** A first sentence that drops the needed argument is a regression the eval shows as partial rows.
- **Do not raise `LISTING_BUDGET` inside a feature change.** It is set once for the whole listing; a raise is a release decision. A new feature is a field or an action on an existing tool: a new tool name changes the agent contract.
- **Describe a field shared by two actions once, in the family's own text.** (`listingDiet.js`: `shareFields`)
- **A family's `action` field has no text of its own, and each family names the help call once.** The family text says how to call it.
- **The connector's server instructions are the `standing` GUIDANCE lines only.** A line that must hold for the whole conversation is marked `standing`. (`catalog.js`)

## Detail levels
- **`actionDetailLevel(t)` decides how much of an action is listed; "tier" means the permission tier only.** Level 1 (`DESCRIBED_ACTIONS`) has short field texts, level 2 is lean (names, arrays and objects, enums, `required`), level 3 lists no fields.
- **Level 3 is automatic.** A lean action whose names alone cost `DIET.askFirst` bytes or more lists only `required` and any consent field (`askFirstSchema`); the action stays in the enum and the help answers the full schema. Unit test `toolHelp` walks every level-3 action.
- **Hold a fine tool at level 2 with `FIELDS_KEPT` only when the eval shows a first call needs its field names.** (`listingBriefs.js`)
- **The slim form drops scalar `type`, numeric limits and scalar-only `items`.** It keeps every field name at every depth, text, enum, `required`, `default`, array, object and union types, and a batch list's `maxItems`. (`listingDiet.js`: `slimSchema`)
- **Put a type or range a first call needs in the field's text ("0-1", "[x,y,z]", "hex", "an object"), never back in the listed schema.** With the scalar type gone, an ambiguous text gets the wrong shape sent and refused.
- **A family with an action that takes `wait` declares `wait: number` at its top level.** A repeated question is written `{action, <action>: {...}, confirmId, wait}`, and an undeclared top-level number arrives as a string and is refused. (`catalog.js`)
- **No edit tool's text asks for a screenshot.** One data-first line sits on `screenshot`: check an edit by its answer, take a picture when the look matters.

## Help and the app's copies
- **The app keeps two copies of package tables: update both sides.** `src/lib/agent/toolFamilies.js` (family, action, tool: help is asked the way the listing is written) and `src/lib/connector/bridgeHelp.js` (the long text of status, screenshot and where_are_users, which the dispatcher answers). Unit test `toolHelp` pins them.
- **After changing tools, regenerate the committed catalog with `npm run catalog:agent`.** The `--check` form fails when the committed `tools/agent/catalog.json` differs from the source.
- **A refused call names the help call with the tool's own name in double quotes.** The family wording skips a quoted name and the help takes both. (`dispatcher.js`: `helpHint`)
- **Keep the family "needs an action" error identical in both twins.** Core `resolveFamilyCall` (`connectorCalls.js`) and the cloud Worker's `resolveCall` both name `what_can_you_do {"tool": <family>}`.
- **The rest of a tool's detail is one call away: `what_can_you_do {tool, action}`.** The tab answers it from its own full tools. (`src/lib/agent/toolHelp.js`)

## Evals
- **A change to connector tools or the listing runs both evals before and after, three times each.** `tools/agent/eval` and `tests/agent-eval`, on both catalogs; one run is noise.
- **Size per tool comes from `node tests/agent-eval/tokens.mjs`.** It counts real tokens with and without the list.
- **The eval mock has one `case` per tool.** A second `case` for the same tool is shadowed by the first with no error, and rows then see the wrong scene. (`tests/agent-eval/mock-connector.mjs`)
- **The mock refuses arguments the way the tab does.** `tests/agent-eval/refusal.mjs` uses the dispatcher's words; keep them in step. The seeded `lean-retry` row needs the next call right after a real refusal.
