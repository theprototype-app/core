# tools/agent: guidance for agents

Loaded when you read files in this folder. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## The connector's listing is a short form
Files: `tools/agent/src/catalog.js:505` (`connectorView`), `tools/agent/src/listingDiet.js:34` (`LISTING_BUDGET`), `tools/agent/src/listingBriefs.js:8` (`CONNECTOR_BRIEF`), `src/lib/agent/toolHelp.js:13` (`registerHelpTools`), `tools/agent/test/catalog.test.mjs:483` (brief pins)
- The short form is `tools/agent/src/listingDiet.js` plus `listingBriefs.js`, applied only in `catalog.js connectorView`. The tab, `serve` and local agents keep every tool's full text.
- Why: claude.ai receives the whole tool list at the start of every chat (measured at v1.85.0: 178.6 KB, 69.7k tokens; after the short form: 107.0 KB, 43.4k).
- A listed tool says what it is for plus the one rule. The rest is one call away: `what_can_you_do {tool, action}` (`agent/toolHelp.js`, answered in the tab from its own full tools).
- Rule 1: nothing leaves the contract. Every tool, action, field name, enum and `required` is in the listing. `catalog.test.mjs` compares the listing with the full schemas path by path and holds the total to `LISTING_BUDGET`.
- Rule 2: a sentence with `needsConfirm` / `confirmId` is consent and is never shortened. `withConsent` appends it word for word, and `dietSchema` / `leanSchema` leave such a field whole. `scene` is listed as it is. `show` keeps its refused-surface list.
- Rule 3: family actions come in two tiers. `DESCRIBED_ACTIONS` (asked for all the time) get short field descriptions. The rest are lean: field names, arrays and objects, enums, `required`, with no scalar types, limits or prose. Why: the agent reads the help first, and the tab checks the call against the full schema either way.
- Rule 4: a hand-written text (`CONNECTOR_BRIEF` per standalone tool, `ACTION_BRIEF` per fine tool) wins over the automatic first-sentence form and does not follow an edit of the tool's own description. Change both.
- Rule 4 is held by `tools/agent/test/listing-brief-pins.json`, a hash of each brief plus the description it was written from. A changed description with an unchanged brief fails. After checking the brief, run `UPDATE_BRIEF_PINS=1 node test/catalog.test.mjs`.
- Rule 5: a field described the same in two actions is written once in the family's own text (`shareFields`).
- The connector's server instructions are the `standing` GUIDANCE lines only.
- An automatic brief that cuts off the one-call way is a regression the eval shows. Example: game_setup npc lost `path: "new"`, and crate-guard was partial 3 of 3 until it got an ACTION_BRIEF.

## Help calls and the app's two copies of package tables
Files: `src/lib/agent/toolFamilies.js:12` (`FAMILY_ACTIONS`), `src/lib/connector/bridgeHelp.js:10` (status text), `src/lib/connector/dispatcher.js:131` (`helpHint`), `tools/agent/src/connectorCalls.js:51` (`resolveFamilyCall`), `tests/unit/toolHelp.test.js:1`
- The app keeps two copies of agent-package tables, pinned by `tests/unit/toolHelp.test.js`.
- `agent/toolFamilies.js` is family, then action, then tool. Why: help is asked the way the listing is written.
- `connector/bridgeHelp.js` holds the long text of status, screenshot and where_are_users, which the dispatcher answers and no app tool list carries.
- A refused call names the help call with the tool's own name in double quotes (`dispatcher.helpHint`). Why: the Worker's family wording skips a quoted name, and the help takes both.
- The family "needs an action" error names `what_can_you_do {"tool": <family>}` in both twins: core `resolveFamilyCall` and the cloud Worker's `resolveCall`.

## Detail levels: described, lean, ask first
Files: `tools/agent/src/catalog.js:660` (`actionDetailLevel`), `tools/agent/src/listingDiet.js:257` (`askFirstSchema`), `tools/agent/src/listingDiet.js:9` (`DIET`), `tools/agent/src/listingBriefs.js:171` (`FIELDS_KEPT`), `tools/agent/src/listingBriefs.js:142` (`DESCRIBED_ACTIONS`)
- `catalog.js actionDetailLevel(t)` gives the detail level. The word "tier" now means the permission tier only.
- Level 1 is DESCRIBED_ACTIONS, level 2 is lean, level 3 is a lean action whose names alone would cost `DIET.askFirst` (150) bytes or more.
- For level 3, `listingDiet.askFirstSchema` lists no fields, only the `required` names and any consent field (word for word). The action's line stays.
- Level 3 is automatic, so a new long rare action lands there by itself.
- `listingBriefs.FIELDS_KEPT` holds a named fine tool at level 2 when the eval shows that a first call needs its names. set_pivot and edit_sequence are kept at level 2 by the eval rows nod and intro-cutscene.
- Rule 1 for a level-3 action means: the action in the enum, `required` whole, consent fields whole. The help answers the fine schema (`toolHelp.test.js` walks every level-3 action).
- Each family's text names the help call once for "field names only, or no fields".
- Measured on the Worker catalog: 127,792 B / 51.8k tokens before, 119,178 B / 47.3k after, with 21 actions at level 3.

## Field detail is on demand
Files: `tools/agent/src/listingDiet.js:184` (`slimSchema`), `tools/agent/src/listingDiet.js:149` (`dietSchema`), `tools/agent/src/listingDiet.js:78` (`consentSentences`), `tools/agent/src/listingDiet.js:50` (`sentences`)
- The listing keeps one or two lines per tool action; the rest is `what_can_you_do`. Measured: 127,171 B before, 109,987 B after.
- `listingDiet.slimSchema` runs after `dietSchema` for a level-1 action and a standalone tool: a lean frame plus the short texts.
- The slim form drops scalar `type`, numeric limits, and `items` that says only a scalar type.
- The slim form keeps every field name at every depth, text, enum, `required`, `default`, array and object types and union types. Level 1 is level 2 plus texts. A batch list keeps its own `maxItems`.
- A type or range a first call needs goes in the field's text ("0-1", "[x,y,z]", "hex"), never back into the listed schema. Example: rig `pole` said "where the knee / elbow points" and, with its `string` gone, was sent as a vector and refused 3 times of 3; the text now says it is an object.
- `consentSentences`: consent is word for word per sentence. `sentences` ends one only before a capital, so a lower-case run was one consent sentence and was listed whole (status carried its full text twice). The run is now split at every ". " and only the pieces naming needsConfirm or confirmId are appended.
- Trap from that split: a line that used to ride into the listing on a consent sentence no longer does. A line a first call needs goes in the tool's written brief (`update_objects` has one for set by path).
- Guidance: "Take a screenshot after each change" is off every edit tool. One data-first line sits on `screenshot`: check an edit by its answer, take a picture when the look matters. No edit tool's text asks for a picture; its answer says what changed.
- A family's `action` field has no text of its own. The family text says how to call it, once.
- A family with an action that takes `wait` declares `wait: number` at its top level too. Why: the repeat of a question is written {action, <action>: {...}, confirmId, wait}, and an undeclared top-level number arrived as a string. The tab's "args.wait: expected number, got string" was over half of all refused calls in `tests/agent-eval`.

## The listing budget and frozen consent sentences
Files: `tools/agent/src/listingDiet.js:34` (`LISTING_BUDGET`), `tools/agent/test/consent-sentences.json:1`, `tools/agent/test/catalog.test.mjs:483`
- `LISTING_BUDGET` is 116,000 B (`tools/agent/src/listingDiet.js`), set once: 115,394 B measured, rounded up, with a ceiling of 118,000. It was 110 KB, then 110,000 as a ratchet, before that.
- There is no per-change allowance of 600 B any more. The next raise is an integration decision, not a lane's.
- The whole 110 round added no new tool name: every row is a field or an action on an existing tool, and the agent contract stays 1.20.0.
- Consent sentences are frozen per tool in `tools/agent/test/consent-sentences.json`. Changing or adding one fails the agent tests until the fixture is updated in the same PR.
- A fixture update is a consent edit and waits for the owner's review.
- The fixture includes the screenshot {reference} sentence. An edit_shape.mesh sentence was added and then reverted, so it is not there.

## Evals for a change to connector tools
Files: `tests/agent-eval/tokens.mjs:1`, `tests/agent-eval/refusal.mjs:1`, `tests/agent-eval/requests.json:140` (`lean-retry`), `tests/agent-eval/run.mjs:36` (`READS`), `tools/agent/eval/tasks.mjs:1`
- Size table per tool: `node tests/agent-eval/tokens.mjs` (real tokens, one `claude -p` turn with and without the list).
- A release that changes connector tools runs the eval (51 requests) on both catalogs.
- The eval's mock refuses arguments like the tab does (`tests/agent-eval/refusal.mjs`, the dispatcher's words).
- The seeded `lean-retry` row needs the next call right after a real refusal.
- For a listing change, run `tools/agent/eval` 3 times before and after, and `tests/agent-eval` 3 times before and after.
- On the Mac both evals run with a stand-in for the Worker's policy module.
