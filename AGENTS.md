# theprototype.app: guide for agents

A collaborative, peer-to-peer 3D prototyping app. SvelteKit (static adapter), Svelte 5, Threlte 8 and three.js;
a peerjs mesh for sessions (a session needs only signalling and TURN); a node / flow editor (@xyflow/svelte) that
drives scene behaviour; a module SDK for loadable play content. The hosted site's accounts, cloud saves and
community pages are plugins behind inert seams (`OPEN-CORE.md`), never in a session's path.

This file is the shared core for every agent. It stays short: `npm run check:claude-size` (CI) fails when it and
`CLAUDE.md` together pass 10,000 bytes. A rule about one area goes next to that area (see "Where the rules live").

## Commands

```bash
npm ci                         # node and npm as .nvmrc / .mise.toml pin them; never --legacy-peer-deps
npm run certs                  # once per clone: the self-signed pair for the https dev server
npm run dev                    # https://localhost:5173
npm run build                  # must pass; postbuild checks CSP, the export manifest and the file count
npm run test:unit              # vitest; one file: npx vitest run tests/unit/<name>.test.js
npm run e2e -- <suite>         # one Playwright suite from tests/e2e (list: the e2e-verify skill)
node scripts/check-ratchet.cjs # svelte-check: no NEW errors over the baseline
```

## Golden rules

1. **Everything a person does must be visible to connected peers.** A mutation is: apply locally, then
   `$peers.send({type, ...})`; a receiver applies without sending again. Late joiners get a full-state reply.
   Details: `.claude/rules/replication.md`; the checklist is the `peer-feature` skill.
2. **`objectsGroup` is replicated, the scene root is local.** Helpers and rigs live at the scene root.
3. **Peers run the same app version and key everything by uuid.** Pick one sync model per feature
   (deterministic or authoritative) and never mix them.
4. **Old scenes must keep loading.** A change to what is saved is additive, or ships its own upgrade-on-load step
   with a test.
5. **The core is open and whole.** Cloud features plug in through the seams in `OPEN-CORE.md`; with no plugin the
   seams are inert. Never import cloud code or assume an account.
6. **The connected AI acts through the tool gates.** Never add a tool path around a confirm gate, a grant or the
   role check, and never let a tool reach sign-in, consent, payment or another person's device
   (`.claude/rules/ai-consent.md`).
7. **Boot stays small.** New editor features load lazily; the build has a file ceiling and boot has a byte budget
   (`.claude/rules/boot-diet.md`, `scripts/CLAUDE.md`).
8. **Extend the module SDK, do not fork it.** Self-contained play content is a module (`MODULES.md`,
   `src/lib/sdk/`).
9. **Text people read follows the wording house rules:** no em dash, no aside between dashes, no colour emoji in
   the UI (`.claude/rules/wording.md`).
10. **A feature ships with an e2e suite, and a check must be able to fail.** A UI change updates the suites it
    breaks in the same commit. A test is changed to make it right, never to make it pass.
11. **No dependency bumps in a feature change** (they go through the `deps` branch, `RELEASING.md`).

## How to verify a change

1. `npm run build` passes; then `node scripts/boot-size.cjs --check` when boot code or imports changed.
2. `node scripts/check-ratchet.cjs` adds no new svelte-check errors.
3. `npm run test:unit` for the units you touched.
4. The e2e suites that cover your files (`npm run e2e -- <suite>`): pick and run them with the `e2e-verify`
   skill. A red suite is run against the base before you blame the change or the test. A two-peer red is
   signalling until proven otherwise.
5. The small checks CI runs: `npm run check:wording`, `check:emoji`, `check:zindex`, `check:tokens`,
   `check:render-seam`, `check:loaders`, `check:storage`, `check:link-send`, `check:e2e`, `check:e2e-exit`, `check:e2e-catalog`,
   `check:claude-size`.
6. VR: verify the maths and state headlessly and say plainly what still needs a check on a headset.
7. Add a changelog fragment in `changes/` (one file per change, house wording).

Commit style: `[feat]` / `[fix]` / `[docs]` and a lowercase summary, then body bullets. One focused change per PR.

## Working rules

- **A change that cannot be made to fail is a guess.** Prove it (see it red without the fix) or drop it.
- **Measure a limit before you design around it.** The cap may not exist.
- **Never resolve a merge conflict with `--theirs` or `--ours`:** it drops that side's whole file. Take the union
  and re-read any function both sides touched; two correct changes can compose wrong.
- **Before reverting a regression, ask whether the change only exposed a latent fault.** Then fix the fault.

## Where the rules live

- **This file:** what every change needs.
- **A folder's `CLAUDE.md`:** rules for the code in that folder. Read it before you edit there (Claude Code loads
  it by itself). Folders that have one: `scripts/`, `scripts/templates/`, `src/components/`, `src/components/hud/`, `src/components/menu/`, `src/components/menu/connect/`, `src/lib/`, `src/lib/agent/`, `src/lib/ai/`, `src/lib/behaviours/`, `src/lib/connector/`, `src/lib/gizmo/`, `src/lib/kit/`, `src/lib/lattice/`, `src/lib/loft/`, `src/lib/meshKernel/`, `src/lib/moment/`, `src/lib/nodes/`, `src/lib/path/`, `src/lib/rig/`, `src/lib/sdk/`, `src/lib/shadows/`, `src/lib/sim/`, `src/lib/svg/`, `src/lib/tools/`, `src/lib/vr/`, `src/modules/`, `src/stores/`, `tests/e2e/`, `tools/agent/`.
- **`.claude/rules/<topic>.md`:** rules for files that share a topic but not a folder (`src/lib` is flat). Each
  starts with a `paths:` list; Claude Code loads the file when you read a matching path. Any other agent:
  `grep -l "<file name>" .claude/rules/*.md` before editing a file, and read what it names. Topics:
  agent-tasks, ai-animation-tools, ai-app-tools, ai-consent, ai-flow-tools, ai-mesh-tools, ai-scene-tools, ai-voice, animation, animations-window, boot-diet, breaking, build-with-code, cloth-rope, community-library, css-layout, editor-ui, explorer, export, flow, game, game-levels, games-in-vr, hair-fur, hud, input, library, materials, mesh-edit, mesh-topology, music, my-nodes, nav, network, open-core, packs, permissions, physics, physics-engine, physics-objects, play-check, reference-images, rendering, replication, rooms, scene-load, scene-objects, scene-panels, scene-settings, shaders, sound, surfaces, svelte, testing, ui-kit, uv-editor, weather, wording.
- **`.claude/skills/`:** step-by-step work: `e2e-verify` (pick, run and read e2e suites; its suite catalog is
  generated by `npm run e2e:catalog`), `peer-feature` (add a feature that replicates).
- **`.claude/agents/`:** small reviewers to hand a diff to: `replication-reviewer`, `wording-checker`,
  `e2e-triager`.
- **Reference docs:** `MODULES.md` (module authors), `NODES.md` (node reference, code nodes), `PACKS.md`,
  `OPEN-CORE.md`, `RELEASING.md`, `tools/agent/README.md` (driving the app as an agent).

To find a rule by word:
`grep -rn "<word>" AGENTS.md .claude/rules .claude/skills --exclude=suites.md $(git ls-files '*CLAUDE.md')`.

## Writing a rule

- Put it in the folder's `CLAUDE.md`, or in the rule file whose `paths:` cover the file. Not here.
- One bullet: the rule in bold, then why in one sentence, then the file and symbol. No line numbers.
- Only what is still true and still prevents a mistake. No history, dates, ticket numbers or names of people,
  machines or branches: git keeps the story. When a rule stops being true, delete it.
- Limits (bytes, CI): this file with `CLAUDE.md` 10,000; a folder `CLAUDE.md` 8,000; a rule file 8,000; a
  `SKILL.md` 15,000. A file at its limit loses its weakest rule; limits are not raised to get green.
