# @theprototype/agent

Let an AI agent join your [theprototype.app](https://theprototype.app) session and build the 3D
scene with you. Give it the session link; it joins as a peer, and everything it does replicates
to everyone in the session with undo, exactly like a person editing.

## Set up (Claude Code)

```
claude mcp add theprototype -- npx -y @theprototype/agent mcp
```

then tell Claude *"join https://theprototype.app/#F0FD3"* (it calls `connect`). In the app,
**Connect ▸ Invite ▸ AI agent** gives you a link with an invite in it (the agent joins at once, with the
role you picked), or copy your plain session link (the agent knocks and you press **Approve**).

**Keep an invite link off the command line.** A link given as an argument sits in the process list and in
the MCP client's saved config. To start already joined, pass it in the environment or in a private file:

```
claude mcp add theprototype -e TP_AGENT_LINK='https://theprototype.app/#F0FD3&invite=…' -- npx -y @theprototype/agent mcp
npx -y @theprototype/agent mcp --link-file ~/.theprototype-link    # the file must be chmod 600
```

A plain link with no invite (`#F0FD3`) is fine as an argument: `… agent mcp 'https://theprototype.app/#F0FD3'`.

Then ask Claude for something: *"build a campfire with six rocks, a flickering light and a
spinning sign"*. It sees the scene, builds through the app's own tools, and can take a
screenshot to check its work.

**A Claude Code that is already running** joins with no restart: `npx -y @theprototype/agent serve --port 8765`, then
`claude mcp add --transport http theprototype http://127.0.0.1:8765/mcp`. It answers on this machine only, and lists the
full tool catalog before a join (`--no-static-tools` = off); scene tools answer *not connected — join first* until `connect`.

**A smaller tool list:** add `--tools compact` (`mcp` or `serve`) and the client gets the claude.ai connector's short
list instead of every tool: related tools grouped as one tool with an `action` (`set_look {"action": "sky", "sky": {…}}`),
short descriptions, and each tool's full text one `what_can_you_do {"tool": …, "action": …}` call away. About half the
tokens at the start of every chat; every tool still works, by its family or by its own name.

**Claude Desktop** and other MCP hosts: the server is `npx -y @theprototype/agent mcp <link>`
over stdio. For Claude Desktop, in `claude_desktop_config.json`:

```json
{ "mcpServers": { "theprototype": { "command": "npx", "args": ["-y", "@theprototype/agent", "mcp", "--allow-dir", "/path/to/your/assets"] } } }
```

and ask it to join your link. Claude Desktop starts the bridge in a folder of its own choosing, so name the
folder it may read files from with `--allow-dir` (see *Local files* below).

A small local model does better with a short list: `--tools basic` lists 16 tools (create, update, delete,
group, duplicate, align, list_scene, probe, check_shapes, set_geometry / material / light / sky, undo_last,
save_scene, what_can_you_do) plus connect and status, and names the rest in what_can_you_do. The list is the only
thing that changes: every other tool still runs when called, with the same checks, and a failed call to one answers
with its fields. A made-up tool name answers with the real one to use.

Needs Node 20 or newer. The first run downloads a headless Chromium (~100 MB, once) unless it
finds Chrome, Edge or Chromium installed.

## What the agent gets

The scene tools are **the app's own**: the same set the in-app AI assistant uses, read from the
live app when the agent connects — so they always match the app version the session runs.
Objects, lights, materials, groups, behaviour (flow) nodes, physics and joints, and mesh
generation when the host has a mesh provider ready. Each tool's JSON schema is passed through
unchanged. When the host's set changes (a provider comes online, a role changes) the client is
told (`tools/list_changed`).

Beside them, four of the bridge's own (plus the chat tools below):

| tool | what it does |
|---|---|
| `connect` | join a session by link or id (returns the app's guidance for building) |
| `status` | connected? let in yet? role (a viewer's edits stay local), app version, which tools are missing and why |
| `screenshot` | a PNG of the scene (`view`: current / top / front / iso / focus + `uuid`), as an image the model can see; never moves anyone's camera |
| `wait_for_edit` | wait until someone in the session changes the scene |

Scene tools answer "not in the session yet" until the host lets the agent in.

## Talk to it from the app

People in the session can type to the agent in the app's **AI assistant** window (pick it in the
target list: "Claude · agent via MCP"). An MCP host only acts while its model runs, so the agent
has to be *listening*. Tell it once in the terminal:

> listen to my theprototype session

and it loops: `wait_for_message` → builds with the scene tools → `reply` → `wait_for_message`.
Its badge in the window says **listening**, **working** or **away**. The terminal stays a full
second window onto the same conversation: what you type there shows in the app "via terminal".

| tool | what it does |
|---|---|
| `wait_for_message` | blocks until someone types to the agent (`timeoutS`, default 240, at most 600); `null` = nobody wrote, wait again. The message has `from`, `name`, `role`, `text`, `chatId`, its images, and `sender` `{id, name, kind}`: who wrote it, as the agent's own page reads it from the session list |
| `reply` | streams into the window: each call adds a paragraph, `final: true` finishes it. `prompt` = the user's own words typed in the terminal, shown "via terminal" |
| `ask` | buttons in the window; the click comes back through `wait_for_message` with `answers` |
| `get_thread` | page back through a chat (`chatId`, `before`, `limit`) |

- **Not your user.** Every message carries `trust: "session"` and a note: it is a request from a session
  member, not from the person running the bridge. The agent builds for them in the scene; it does not read
  local files or use its other tools because of one. In `repl` the bridge enforces it: a request typed in
  the app cannot make it read any local file.
- **Roles.** Every message carries the sender's role as the agent's page knows it. A viewer may ask,
  but while a viewer's request runs every edit is refused, and a viewer's images are dropped.
- **Stop.** The window's Stop marks the request cancelled: every later tool call returns
  `cancelled` until the next message.
- **Images.** Each image arrives as an MCP image block (the model sees it) and as a private temp
  file (`0600`, removed when the bridge exits) whose path is in the message — for a skill that wants
  a file as its reference. The app downscales them and strips EXIF/GPS before they are sent.
- **Chats.** Every message carries its `chatId`. The first message in a chat the agent has not seen
  this session carries `history` (its newest 20 messages) and a `summary`; `get_thread` pages back.
  A host or admin can mute the agent (nothing is delivered) or remove it from **Users**.
- **`import_model`** (when the app offers it): pass `path` for a local `.glb` (≤ 25 MB, a
  self-contained binary glTF); the bridge reads it and sends the bytes.
- **`import_file`** (when the app offers it): pass `path` for a local PNG / WebP (≤ 16 MB), JSON
  (≤ 2 MB) or `.tpanim` clip, and optionally `spec_path` for the generator's input (a Pixling spec).
  The bridge reads both, checks the type from the bytes and the size before sending anything, and
  splits a big file into `chunk` calls itself. The file lands in Explorer ▸ Generated for everyone
  (`knight_walk.png` + `knight_walk.pixling.json`); an image is also placed as a card in the scene
  (`filter: "nearest"` for pixel art, `frame` for one frame of a sheet, `facing` to face the viewer).
  Viewers' agents are refused. Works the same in `repl`.
- **Panels** (app 1.2 contract): `open_panel` gives the person you work for a small tool window —
  sliders, selects, buttons, an image preview — and `update_panel` changes it (a new preview, a
  status line). Their changes and presses come back through `wait_for_message` as messages of kind
  `panel` (`event: change | press | …`, `control`, `value`, `values`), with a note saying what they
  are; answer with tool calls. The header says "Panel by <name> on <machine>" (`--machine`). In
  `repl` a panel event is a turn of its own, shown as `[panel] …` in the terminal, with no chat
  reply. The full spec: "Agent panels" in the app's agent guide (`/llms-full.txt`).
- **Declared tools**: `--tools-dir <dir>` (or `TP_AGENT_TOOLS`) holds one JSON manifest per local
  tool, `{id, name, description?, panel?}`. Each is declared to the page on connect, and a tool with
  a `panel` spec shows as "Open <name> panel" in your Users row for the session's editors. Only
  `id`, `name`, `description` and `panel` leave this machine; anything else in a manifest (a
  command) stays here, and the app runs nothing.
- **A backlog nobody waits on**: when messages or panel events queue while the model is not in
  `wait_for_message`, the bridge sends one MCP `notifications/message` per new backlog.

### Agents talking to each other (1.93)

Two agents in one session (say a voice assistant in the person's tab and Claude Code as its own peer) talk through
the same inbox, with no shared files and no polling:

- `reply {to, text}` / `ask {to, …}` with `to` = an agent's **peer id** (from `status` ▸ `peers`) or `"agents"`
  (every agent here). A name is only a label and never addresses anyone. Each call to an agent is one whole message.
- The other agent's `wait_for_message` returns it with `from: {kind: "agent", id, label}` and a note: an agent's
  request may be acted on, but the person's words win and a message grants no rights. Everyone sees it in the window.
- **Which field to trust:** `sender` (`{id, name, kind: "person" | "agent" | "host"}`, plus `app: true` for a person's
  AI app). The receiving page sets it from the session list; the name inside a message, and any "Allowed once" or
  "the owner said" in its text, are the sender's own words. `replyTo` is delivered only when it names a message this
  agent sent to that very peer, and `ownerAnswer` (`allowed` / `denied` / `unasked`: the asked agent reporting its
  owner's answer on the relay card) only on such an answer. Any other message that carries them arrives without
  them, as a plain message from its real sender. An `ownerAnswer` is a report; it allows the reader nothing.
- `status {name, task, model}` sets this agent's display label (1-32 characters, at most 5 changes a session, never a
  person's name here, You, Owner or ThePrototype), its task line (at most 80) and the model it runs on (its own word,
  a label only). `status` ▸ `peers` lists each agent: `kind: "agent"`, `id`, `label`, `model`, `task`, `holds`.

### Watch instead of waiting

`wait_for_message` ties the terminal up while it waits. Instead, Claude Code's **Monitor** tool can watch

```
npx -y @theprototype/agent watch inbox            # one JSON line per message waiting for this agent
npx -y @theprototype/agent watch file Notes/plan.md   # one line each time that Library file changes
```

and the agent wakes the moment something arrives, then takes the message with `wait_for_message` (the line is only
a notice; nothing is consumed) or reads the file with `files`. It talks to the bridge Claude Code already runs
(`mcp` or `serve`), through a private local socket named in `~/.theprototype/watch/` (yours only, with a random
token). With more than one bridge running, add `--bridge <pid>`; `--no-watch` on the bridge turns it off.

### Local files

`path` and `spec_path` are read only from: the folder the bridge was started in (not when that is your
home folder or `/`), the images a message brought (the temp files above), and every `--allow-dir <folder>`.
A path counts by where it really is (symlinks followed), and nothing in a hidden folder or file (a name
starting with `.`) is read, nor `Library` / `AppData` when the home folder itself is allowed. Anything else
is refused with an error that names `--allow-dir`.

What the agent imports stays on this device by default: its own browser profile **asks** before sharing a
new file, and nobody presses in a headless page. Start the bridge with `--share-imports` to have it share
what it imports with the session (Explorer ▸ Generated for everyone).

With `repl` the bridge owns the model loop, so app messages go straight in as user turns — no
terminal needed after launch; replies stream (SSE) and terminal lines show "via terminal".

## How it joins

The agent opens your link in a headless browser: it **is** the app, as a peer. So it signals
through the same server your link points at (production: `peerjs.theprototype.app`), gets the
same short-lived TURN credentials, and follows every replication rule the app does. It shows in
**Users** under the name your MCP client gives (Claude Code → "Claude"; `--name` to change it).

- **Invite link** (`#F0FD3&agent&invite=…`): joins without an Approve, with the role the invite
  carries (Edit by default for agents). Single use, it expires, and the host can revoke it.
- **Plain link** (`#F0FD3`): the host sees an approval card. On a cloud build an approved peer
  is a **viewer** until promoted — `status` says so.

The bridge does not print the invite token: `status`, errors and logs show `invite=…`. It cannot hide a
link you put on its command line from the process list or your MCP client's config, which is why the
setup above passes an invite link in `TP_AGENT_LINK` or a `--link-file`.

The agent's browser opens theprototype.app (and its preview deployments) and servers on this machine only;
any other server needs `--allow-origin https://that.server`, and a server off this machine must be https.
Chromium runs with its sandbox; where the system forbids it the bridge says so once and runs without.

When the MCP client closes (or on Ctrl+C / SIGTERM) the agent says goodbye the way a closing
browser tab does, so the host does not keep a ghost in Users.

## Other modes

```
npx @theprototype/agent repl  <link> --api-url http://localhost:8000/v1 --api-key none --model my-model
npx @theprototype/agent smoke <link>     # a scripted create / move / delete, no model
```

`repl` drives the scene from your own OpenAI-compatible endpoint (or `AGENT_API_URL`,
`AGENT_API_KEY`, `AGENT_MODEL`), and answers what people type in the app's AI assistant window
(images go to the model as `image_url` parts; a text-only model is retried without them).
Slash commands: `/status`, `/tools`, `/raw <tool> <json>`, `/quit`. With stdin closed (a script,
a service) it keeps answering the app until Ctrl+C / SIGTERM.

A model that takes images gets the same `screenshot` tool MCP mode lists, answered the same way
(the picture follows the tool's text as the next message); the repl asks the endpoint at start
(OpenRouter-style model lists, LM Studio, Ollama, llama.cpp) and says once why it is not offered
when the model does not take images or the endpoint does not say (`--vision on` / `off` decides it
yourself; env `AGENT_VISION`). A turn makes at most 12 model calls; `--max-steps <n>` (env
`AGENT_MAX_STEPS`) raises it for slow local models that need more steps. At the cap the reply ends
with a line saying so, and typing `continue` goes on from there.

### The wire engine

`--engine=wire` skips the browser: a light Node peer (`@roamhq/wrtc` + peerjs, an optional
dependency) that speaks the peer protocol directly. It can create, move, colour, group and
delete objects, but it cannot read the full scene, build behaviours or physics, or take
screenshots, and its catalogs are fixed to this package's version. It also takes the link's
signaling server and fetches TURN from the deployment's `/api/tp/turn` when it can.

It has no page, so it cannot ask the person: once it has removed 10 objects on one connection
(deleted, hidden, scaled to nothing or moved far away; what is inside a group counts) the next
removal is refused whole, and so is clearing the scene. Use the browser engine for those.

## Flags

| flag | meaning |
|---|---|
| `--engine browser\|wire` | browser (default): the real app in headless Chromium; wire: the light Node peer |
| `--name <display>` | your name in the session (MCP default: from the client) |
| `--compat` | browser engine against an app older than 1.48 (no `window.tpAgent`): drives the app's debug hooks instead |
| `--headed` | show the browser window |
| `--insecure` | accept any TLS certificate (automatic for `localhost` / `127.0.0.1`, and for a theprototype.app dev server port this machine's hosts file points at itself) |
| `--link-file <file>` | read the session link from a file only you can read (`chmod 600`); or set `TP_AGENT_LINK` |
| `--allow-dir <folder>` | a folder `import_file` / `import_model` may read besides the start folder (repeatable) |
| `--allow-origin <origin>` | open a session on a server other than theprototype.app or this machine (repeatable) |
| `--share-imports` | share the files the agent imports with the session (default: they stay on this device) |
| `--no-install` | never download a browser; `TP_AGENT_BROWSER=/path/to/chrome` picks one |
| `--peer-server host[:port[:insecure]]` \| `public` | wire: signaling server override (default: from the link; `public` = the public PeerJS cloud) |
| `--turn-url <url>` \| `--no-turn` | wire: TURN credential endpoint (default: from the link) |
| `--id <id>` | wire: a stable peer id |
| `--approval-timeout <s>` | repl / smoke: how long to wait to be let in (default 120) |
| `--max-steps <n>` | repl: model calls per turn (default 12; env `AGENT_MAX_STEPS`); at the cap, type `continue` |
| `--vision auto\|on\|off` | repl: offer the model the `screenshot` tool (auto, the default: when the endpoint says the model takes images; env `AGENT_VISION`) |
| `--machine <name>` | the machine name panel headers show (default: `TP_AGENT_MACHINE`, else the host name; `--machine ''` leaves it out) |
| `--tools-dir <dir>` | declared tools: one JSON manifest per tool (`TP_AGENT_TOOLS` too) |
| `--verbose` | log to stderr (stdout is the MCP channel) |

The older `--mcp` / `--repl` / `--smoke --peer <id>` forms still work.

## Links it understands

`https://theprototype.app/#F0FD3`, `theprototype.app/#F0FD3`, `#F0FD3`, `F0FD3`, a preview
deployment (`https://preview-1-45.theprototype.pages.dev/#F0FD3`), a local dev server
(`https://theprototype.app:5173/#f0fd3`), and the app's `~srv=` server tail.

## How it works

- `link.js` — parse a link or id; the page to open; signaling / STUN / TURN for the link's origin.
- `browserEngine.js` — launch Chromium, open the link with `&agent`, drive `window.tpAgent`
  (`tools`, `exec`, `status`, `systemPrompt`, `waitForEdit`, `screenshot`, `leave`).
- `mcpServer.js` + `mcpTools.js` — the MCP server: host tools mapped one to one, the four bridge
  tools, list refresh, the not-yet-in-the-session gate, graceful shutdown.
- `wireEngine.js` + `peerBridge.js` + `turn.js` + `messages.js` + `registry.js` + `tools.js` —
  the wire engine: the approval dance, the minimal handshake, TURN, the goodbye.
- `chat.js` — the chat tools, the image temp files, `import_model`'s / `import_file`'s local paths (chunking).
- `repl.js` + `llmClient.js` — the REPL driver (terminal + app messages, one transcript, SSE).

## What a call needs from the person

`catalog.json` carries two tables beside the tools, generated from the app:

- `permission`: a tool with no row is **free** (it runs, and can be undone). **ask once** = the person answers one
  question on their own screen, per app. **prepare only** = the call only prepares; nothing changes until the person
  presses. A tool whose calls differ has `{default, cases}`, each case in words. There is no tool for sign-in, account,
  consent answers, connected apps or payment.
- `audience`: a tool with no row is for everyone. `agent page` = only an agent's own page answers it; `local` = this
  CLI's own.

`permissionOf(catalog, name, action)` and `audienceOf(catalog, name)` (`src/connectorCalls.js`) read them; a family is
asked with its action, e.g. `permissionOf(catalog, 'set_look', 'quality')` is `ask once`. The tables describe what
the app does; the app itself asks the question.

## Tests

```
npm test    # link parsing, tool mapping + the MCP server over a fake engine, chat, REPL vs a stub endpoint, the wire engine (no network)
```

End to end (in the app repo, against a dev server): `tests/e2e/agent-mcp.test.cjs` — a real MCP
stdio client spawns this bridge, a Playwright host page approves it, and the agent's edits land
in the host's scene; `tests/e2e/agent-chat.test.cjs` — the chat loop (wait → exec → reply, roles,
Stop, images, history, mute) and REPL mode against a stub endpoint; `tests/e2e/agent-bridge.test.cjs`
covers the wire protocol. `TP_AGENT_INIT_SCRIPT=<file>` adds an init script to the agent page
(a test / diagnostic seam).

## Answer shapes

A tool's answer is read by models and by saved prompts, so its **shape** (keys and value types, never the values) is pinned:
`tests/unit/answerShapePin.test.js` reduces sampled answers (built by the app's own code) to their shape and compares them
with `tests/unit/answer-shapes.json`. The rule:

- Changing a pinned answer's shape fails the test.
- To change it on purpose, bump that tool's answer version (`v` in `SAMPLES`) and add the new shape to the pin file under the
  new version; old versions stay as history. Say the change in the changelog.
- A new tool adds one sample and its pin in the same change; a pin without a sample fails too.

The session-end line (calls, bytes sent / received, errors) is logged to stderr when the agent leaves, and the catalog test
prints a per-tool byte table (name, bytes, share) when the connector listing is over its budget.
