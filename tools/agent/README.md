# @theprototype/agent

Let an AI agent join your [theprototype.app](https://theprototype.app) session and build the 3D
scene with you. Give it the session link; it joins as a peer, and everything it does replicates
to everyone in the session with undo, exactly like a person editing.

## Start here

The one page an agent, or the person setting one up, reads first. Everything below it is reference.

1. **Connect.** `claude mcp add theprototype -- npx -y @theprototype/agent mcp`, then say *"join
   https://theprototype.app/#F0FD3"* (the `connect` tool). A plain link knocks and the host presses
   **Approve**; an invite link (Connect, Invite, AI agent) joins in one step with the role the host picked.
2. **Call `status`.** It says whether you are in, your role, the app version and why any tool is missing.
   A viewer can look but not edit: an edit answers `{refused: true, role: "viewer"}` and changes nothing.
   Ask the host for the editor role; do not retry.
3. **Call `what_can_you_do`.** A short summary of what you can build in this tab and what you cannot.
   With `tool` (and `action`) it returns that tool's full text, so a short tool list costs nothing.
4. **Call `list_scene` before you edit,** so every edit names a real uuid. Put all objects of one request
   in one call: one undo step, one burst on the wire.
5. **Motion and interaction are flow nodes; values and rules are code nodes.** A spin, a bounce or a
   patrol is one `create_flow_nodes` node in the object's graph with no edges. A value is a `script`
   node; game rules (score, rounds, win and lose) are one `create_behaviour`. Call `describe_node_types`
   before wiring, and `describe_node_types {"recipe": "..."}` for a worked build (a pickup, a shared
   toggle, once per round, zone damage and respawn). Definition:
   [Code nodes](https://github.com/theprototype-app/core/blob/main/NODES.md#code-nodes).
6. **Check, then say what changed.** Read the edit's `changed`; take a `screenshot` when the look
   matters. In a voice chat answer in one or two short sentences, with no uuids.
7. **"Undo that" is `undo_last`.** It takes back your own last call (`count` for several). Every peer
   can undo your edits too: there is no private side channel.

Units: Y is up, metres, radians (tool fields named in degrees say so). The ground is y = 0, so an object
of height h rests at y = h / 2. An object locked by another person is skipped and the answer says who
holds it: never fight a person for it.

What an agent never does, whatever it is asked: sign in, change account or privacy settings, answer a
consent or permission prompt, connect apps, pay, or press Publish for them.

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
live app when the agent connects, so they always match the app version the session runs.
Objects, lights, materials, groups, behaviour (flow) nodes, physics and joints, and mesh
generation when the host has a mesh provider ready. Each tool's JSON schema is passed through
unchanged. When the host's set changes (a provider comes online, a role changes) the client is
told (`tools/list_changed`).

The tools as the Claude connector lists them (a family is one tool with an `action`). This table is made from
the tool catalog by `npm run catalog`, never edited by hand:

<!-- catalog:tools -->
| tool | what it is | actions |
|---|---|---|
| `list_scene` | Read the scene |  |
| `create_objects` | Add objects |  |
| `update_objects` | Change objects |  |
| `delete_objects` | Delete objects |  |
| `group_objects` | Group objects |  |
| `clear_scene` | Clear the scene |  |
| `animate_parts` | Animate parts |  |
| `create_shape` | Make a shape | `lathe`, `tube`, `extrude`, `mesh`, `text`, `import`, `path`, `vector`, `loft`, `from_image`, `shapes` |
| `edit_shape` | Reshape or model objects | `params`, `mesh`, `update`, `duplicate`, `pivot`, `pivot_group`, `simplify`, `align`, `boolean`, `convert`, `check`, `bones`, `deform`, `form` |
| `set_look` | Materials, shaders, sky, light and post effects | `material`, `list_materials`, `get_material`, `shader`, `edit_shader`, `assign_shader`, `shader_nodes`, `shader_preview`, `shader_code`, `shader_glsl`, `post`, `get_post`, `post_graph`, `unwrap`, `uv`, `uv_islands`, `uv_transform`, `sky`, `light`, `environment`, `quality`, `preset`, `bake` |
| `run` | See and check what the game does | `inspect`, `validate`, `logs`, `photo`, `ui`, `stats`, `debug`, `play`, `press`, `record`, `tree`, `point`, `assistant`, `say` |
| `assets` | Images and assets | `search`, `place`, `prefab`, `image`, `upload`, `fonts`, `reference` |
| `effects` | Terrain, scatter, water, particles and sound | `terrain`, `scatter`, `water`, `particles`, `sound`, `music` |
| `hud` | Game HUD | `create`, `list`, `update`, `panel`, `select` |
| `game_setup` | Game setup: spawn, play camera, levels, portals, checkpoints, loading, enemies, title screen, pause, saves, dialogue | `spawn`, `play_camera`, `levels`, `portal`, `checkpoint`, `loading`, `npc`, `title`, `pause`, `saves`, `dialogue` |
| `timeline` | Timeline, clips and keys | `list`, `create`, `edit`, `keys`, `clips`, `play`, `clip_file`, `open` |
| `undo_last` | Undo your last change |  |
| `playtest` | Play the game as a test player |  |
| `probe` | Read the ground and water under a point |  |
| `rig` | Rig parts: aim, follow, limit and IK |  |
| `create_flow_nodes` | Add and wire flow nodes |  |
| `update_flow_nodes` | Change or remove flow nodes |  |
| `describe_node_types` | Look up flow node types |  |
| `create_behaviour` | Write game logic as code (a behaviour) |  |
| `edit_behaviour` | Edit a code behaviour |  |
| `set_physics` | Set physics |  |
| `create_joints` | Add physics joints |  |
| `control_simulation` | Run or stop the simulation |  |
| `import_model` | Import a 3D model |  |
| `import_file` | Import a file |  |
| `install_modules` | Install modules |  |
| `pending_offers` | List questions the app is asking |  |
| `open_panel` | Open panel |  |
| `update_panel` | Update panel |  |
| `close_panel` | Close panel |  |
| `list_panels` | List panels |  |
| `accept_offer` | Answer a question the app asks |  |
| `what_can_you_do` | What can you do here |  |
| `save_scene` | Save the scene |  |
| `files` | Work with the person's files |  |
| `show` | Show the person something on their screen |  |
| `scene` | Open the person's scenes |  |
| `generate_mesh` | Generate a 3D model |  |
| `connect` | Join a session |  |
| `status` | Session status |  |
| `screenshot` | Take a picture of the scene |  |
| `wait_for_edit` | Wait for someone to edit |  |
| `join_session` | Join a session (asks the person) |  |
| `where_are_users` | Where the people are |  |
<!-- /catalog -->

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
  file (`0600`, removed when the bridge exits) whose path is in the message, for a skill that wants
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
- **Panels** (app 1.2 contract): `open_panel` gives the person you work for a small tool window
  (sliders, selects, buttons, an image preview), and `update_panel` changes it (a new preview, a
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

With `repl` the bridge owns the model loop, so app messages go straight in as user turns, so no
terminal needed after launch; replies stream (SSE) and terminal lines show "via terminal".

## How it joins

The agent opens your link in a headless browser: it **is** the app, as a peer. So it signals
through the same server your link points at (production: `peerjs.theprototype.app`), gets the
same short-lived TURN credentials, and follows every replication rule the app does. It shows in
**Users** under the name your MCP client gives (Claude Code → "Claude"; `--name` to change it).

- **Invite link** (`#F0FD3&agent&invite=…`): joins without an Approve, with the role the invite
  carries (Edit by default for agents). Single use, it expires, and the host can revoke it.
- **Plain link** (`#F0FD3`): the host sees an approval card. On a cloud build an approved peer
  is a **viewer** until promoted: `status` says so.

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

- `link.js`: parse a link or id; the page to open; signaling / STUN / TURN for the link's origin.
- `browserEngine.js`: launch Chromium, open the link with `&agent`, drive `window.tpAgent`
  (`tools`, `exec`, `status`, `systemPrompt`, `waitForEdit`, `screenshot`, `leave`).
- `mcpServer.js` + `mcpTools.js`: the MCP server: host tools mapped one to one, the four bridge
  tools, list refresh, the not-yet-in-the-session gate, graceful shutdown.
- `wireEngine.js` + `peerBridge.js` + `turn.js` + `messages.js` + `registry.js` + `tools.js`:
  the wire engine: the approval dance, the minimal handshake, TURN, the goodbye.
- `chat.js`: the chat tools, the image temp files, `import_model`'s / `import_file`'s local paths (chunking).
- `repl.js` + `llmClient.js`: the REPL driver (terminal + app messages, one transcript, SSE).

## What a call needs from the person

`catalog.json` carries two tables beside the tools, generated from the app:

- `permission`: a tool with no row is **free** (it runs, and can be undone). **ask once** = the person answers one
  question on their own screen, per app. **prepare only** = the call only prepares; nothing changes until the person
  presses. A tool whose calls differ has `{default, cases}`, each case in words. There is no tool for sign-in, account,
  consent answers, connected apps or payment.
- `audience`: a tool with no row is for everyone. `agent page` = only an agent's own page answers it; `local` = this
  CLI's own.

The `permission` rows today (made from the catalog):

<!-- catalog:permission -->
| tool | needs |
|---|---|
| `assistant_task` | ask once |
| `bake_light` | free; do: bake = prepare only |
| `chat_say` | ask once |
| `clear_scene` | prepare only |
| `create_post_graph` | prepare only |
| `create_shader` | free; scene: true, the default for every object = prepare only |
| `delete_objects` | free; more than 10 objects in all, counting what is inside each = prepare only |
| `edit_shader` | free; the scene default ("scene") or a post graph ("post:…") = prepare only |
| `files` | free; delete: a folder with files in it, or with the Deleted bin switched off = prepare only |
| `join_session` | prepare only |
| `play_mode` | ask once |
| `press_game` | ask once |
| `scene` | free; open or new over unsaved changes, or with others in the session = prepare only; versions restore = prepare only |
| `screenshot` | free; a reference image in the picture: its holder, once per image = ask once |
| `select_hud` | ask once |
| `set_light` | prepare only |
| `set_look_preset` | prepare only |
| `set_post` | prepare only |
| `set_quality` | ask once |
| `set_sky` | prepare only |
| `shader_code` | free; scene: true, the default for every object = prepare only |
| `show` | ask once; a read (state, list, check) = free; guide marks = free; publish: the form is filled, never sent = prepare only; preference: a row of the prepare tier (a card asks, their Apply changes it) = prepare only; layout: applying one over unsaved Code tabs = prepare only; fullscreen and popout: a button for the person = prepare only |
| `show_timeline` | free; a preview that looks through camera shots (it moves their view) = ask once |
| `ui_tree` | ask once |
| `undo_last` | free; press: the person's own Undo / Redo = ask once |
| `update_objects` | free; uuid "scene": the session's Physics and Play settings, for everyone = prepare only; taking more than 10 objects out of view (hidden, scale 0, moved over 100 m) = prepare only |
<!-- /catalog -->

`permissionOf(catalog, name, action)` and `audienceOf(catalog, name)` (`src/connectorCalls.js`) read them; a family is
asked with its action, e.g. `permissionOf(catalog, 'set_look', 'quality')` is `ask once`. The tables describe what
the app does; the app itself asks the question.

## Writing about the tools: blocks, name scan, lock

A page that describes the tools (docs, a skill, a README) takes its tables from `catalog.json` instead of a copy:

```md
<!-- catalog:fields edit_shape.pivot -->
| field | type | what it is |
|---|---|---|
| `updates` (needed) | list of object |  |
| `updates[].uuid` (needed) | string |  |
| `updates[].at` | list of number | [x,y,z] world metres |
| `updates[].local` | list of number | [x,y,z] in the object's own space |
| `updates[].preset` | `"bottom"` / `"center"` / `"median"` / `"world"` / `"children"` | bottom = on its footprint, center = its box, median = its vertices, world = the scene origin, children = the middle of a group |
| `updates[].reset` | boolean | true = back to the object's own centre |
<!-- /catalog -->
```

`theprototype-agent catalog blocks <files or folders>` fills every marked block of the `.md`, `.mdx` and `.txt`
pages under them; `--check` fails when one is stale. Kinds: `tools` (the list a connected assistant gets), `names`
(the same on one line), `families`, `fields <tool>` or `fields <family>.<action>`, `permission`, `renamed` (old name,
new name). The text around a block stays yours.

`theprototype-agent catalog scan <files or folders> [--allow <file>]` is the name scan: a backticked tool, family,
action or field name in hand-written text must exist in the catalog, and a renamed one is reported with its new
name. The allow file lists words that are right but not the catalog's, one per line.

`theprototype-agent catalog lock` writes `catalog.lock` (sha256 of the catalog these pages were made from);
`catalog lock --check` fails when the installed package carries another catalog. A repo's CI runs the three checks.
`--catalog <catalog.json>` reads another file than the package's own.

## Tests

```
npm test    # link parsing, tool mapping + the MCP server over a fake engine, chat, REPL vs a stub endpoint, the wire engine (no network)
```

End to end (in the app repo, against a dev server): `tests/e2e/agent-mcp.test.cjs`: a real MCP
stdio client spawns this bridge, a Playwright host page approves it, and the agent's edits land
in the host's scene; `tests/e2e/agent-chat.test.cjs`: the chat loop (wait → exec → reply, roles,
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

## Reference: the in-page API, imports, panels, rules, versions

These sections were the page `AGENT-SESSIONS.md` until 2.0; that file now points here.

### The in-page API: `window.tpAgent` (contract 1.x)

The bridge drives this object; any driver that can evaluate JavaScript in the page can too. It
exists ONLY when the URL hash carries `&agent` (`#F0FD3&agent`) or `localStorage.agentApi = '1'`;
a normal session never loads it. Semver: new methods and fields are minor versions.

| member | what it does |
|---|---|
| `version` | the contract version, e.g. `"1.3.0"` |
| `tools()` | the in-app assistant's own tools, OpenAI function shape with FULL JSON schemas, plus the agent-only tools below |
| `systemPrompt()` | the assistant's guidance (coordinates, primitives, flow-node vocabulary, physics rules) — give it to your model |
| `exec(name, args)` | run one tool. Replicated to every peer, ONE undo step per call, calls run one at a time, never throws (`{error}` instead) |
| `snapshot(cap?)` | the scene as the assistant sees it: objects (uuid, name, transform, material, physics, flow graph), scene flow, behaviours, joints |
| `status()` | `{version, appVersion, peerId, host, joined, waiting, role, canEdit, peers, missingTools, missingModules, pendingOffers, inVR, scene, hostScene, withHost, following, loading, objects, behaviourErrors, notices}` — `joined` turns true once the host let you in AND (on a build with roles) its roles reached you, so `role`/`canEdit` are final from then on. `withHost` (1.1) is false when the host went to another scene (a Save as, opening a scene): the agent follows on its own (`following`), and `exec` refuses edits until it is there — they would not reach the host. `loading` (1.2) is true while a scene is still arriving (right after a join, or a follow), with `objects: {arrived, total}` (from the moment you join until the host's snapshot has landed) — a tool called meanwhile waits for it (15 s at most). `hostAway` (1.2): the host LEFT and no person is here — the agent is paused (edits refused, `withHost` false), knocks on the host's door until `hostAway.until` (10 minutes) and never hosts or saves; when a person remains instead it simply continues with them (`host` changes, no new invite). `behaviourErrors` (1.2, only when any) lists what the scene's code behaviours threw (`{name, where, message}`, from whichever peer runs them): fix them with `edit_behaviour`. `create_behaviour`/`edit_behaviour` also return `errors` + a `warning` when the new code threw in its first moments |
| `waitForEdit(ms?)` | resolves `{changed: true, at}` on the next scene change made by someone else, or `{changed: false, timedOut: true}` (default 30 s, max 10 min); your own `exec` never wakes it |
| `screenshot({view, uuid, size, grid})` | a clean PNG data URL (no gizmo, selection, grid or helpers) from a TEMPORARY camera: `view` = `iso` (default) · `top` · `front` · `current` (the page's own camera) · `focus` (frames `uuid`); `size` = longest side, 64–2048 (default 768); `grid: true` draws the editor grid. Never moves anyone's view. `null` in VR |
| `pendingOffers()` / `accept(id, action?)` | questions the app asked with buttons, kept until answered — the toast that showed one may have expired. Agents answer only the offers meant for them; other questions stay with a person. An offer meant for the agent (a role offered to it, "share or stash" its own scene, a proposal to load a session into its scene) is `{id, text, actions, at, answerable: true, kind}`; any other question is listed as `{id, text, actions: [], at, answerable: false, note}` so the agent can tell someone about it, and `accept` answers `{ok: false, error}` for it (1.19; `status().pendingOffers` counts the answerable ones) |
| `leave()` | a graceful goodbye: every peer drops you at once, no ghost in Users |
| `nextMessage(ms?, token?)` | 1.3: the next chat message someone typed to this agent in the AI assistant window, or `null` on timeout: `{id, chatId, from, name, role, text, images?, history?, summary?}` — `role` is the sender's role (a viewer may ask; while a viewer's request runs every edit is refused) |
| `reply({to, text, final?, prompt?})` / `ask({to, question, options})` | 1.3: stream an answer into the window (calls grow ONE reply until `final`; `prompt` = a turn typed in the agent's terminal, shown "via terminal") / buttons whose click arrives as a message with `answers` |
| `thread({chatId, before?, limit?})` / `chatStatus(s)` / `abortWait(token)` / `requeue(msg)` | 1.3: page back through a chat; pin the badge (`listening` / `working` / `away`); give up a wait; put a delivered request back. After **Stop** every `exec` answers `{error: 'cancelled', cancelled: true}` until the next message |

**Agent-only tools** (in `tools()`, run locally, allowed for viewers): `install_modules` (install the
modules other peers run that this page lacks — `status().missingModules`), `pending_offers`,
`accept_offer` (it presses a button only on an offer that is `answerable: true`; a question for a
person is refused with a plain sentence and stays in the app until someone there answers it).

**The full tool set.** In an agent session the physics tools (`set_physics`, `create_joints`,
`control_simulation` and the physics flow nodes) are always offered. `generate_mesh` is offered
when the HOST has a mesh provider ready (the call runs on the host's provider — you never bring
keys into the page — and the host sees who asked and can cancel). `control_simulation` also runs on
the HOST: an agent page never steps the physics itself (its result carries `onHost: true`).
`status().missingTools` says why any tool is absent. `update_objects` reports a field that does not
apply (a light field on a mesh, a bad material value) in that row's `errors` with `ok: false`.
`create_flow_nodes` refuses a wire whose `toHandle` (or, on a node with several outputs, `fromHandle`) the node
does not have; the error lists the node's real socket names and the call's other wires are still made.
`create_behaviour`'s description carries the behaviour format and a working example; its checker refuses an
unknown `this.` member, an unknown event and a hook-named method nothing calls (there is no per-frame hook).
`list_scene` gives a primitive's shape as `geometry {type, sizes}` (a wall's thickness, a box's depth) and can be
narrowed on a big scene: `brief` (uuids and names only), `name` (a glob such as `"Rock*"`, case-insensitive), `type`,
`near {position, radius}` (world metres); a narrowed read says how many objects `matched`. Positions are LOCAL to the
parent: an object created or moved with `parentUuid` takes its position inside that group, as `list_scene` reports it.

### Bringing models in: `import_model`

`import_model({path | data | url, name, position, rotation (degrees), scale, parent, source, licence})` imports a
self-contained binary glTF (≤ 25 MB, no external URIs, nothing executed) through the app's own import pipeline: named
nodes stay a hierarchy (returned with uuids), ONE undo step, synced to every peer, provenance recorded. Editors and
admins only. Recipe: "Better models with img2threejs" (docs site).

### Bringing files in: `import_file`

An agent can make things with tools on its OWN machine — a sprite sheet, a render, a data file, an
animation clip — and bring them into the session. `import_file` takes a PNG or WebP image
(≤ 16 MB), a JSON file (≤ 2 MB) or a `.tpanim` clip. The TYPE is read from the bytes, never from
the name, and image metadata (EXIF, XMP, text chunks) is stripped before anything is stored.

- Through the bridge, pass `path` (a local file) and optionally `spec_path` (the generator's input,
  a local `.json`): the bridge reads them, refuses a wrong type or an oversized file before sending
  anything, and splits a big file into chunks itself. In the page (`tpAgent.exec`), pass `data`
  (base64), or for a large file the parts with `chunk: {id, index, total}` (the import runs when
  the last part lands; split on a multiple of 4 base64 characters).
- The file lands in the Explorer in `folder` (default **Generated**, `"A/B"` nests), shared with
  every peer, and saves with the scene. Pass `spec` (the generator's input) and it is stored BESIDE
  the file as `<name>.<generator>.json` — `knight_walk.png` + `knight_walk.pixling.json` — so the
  next agent, or a later in-app tool, can regenerate or vary it from the exact input.
- An image is also PLACED as a card (a plane; `place: false` to skip): `filter: "nearest"` keeps
  pixel art crisp (the default when a spec is given or the image is ≤ 512 px), `frame: {w, h,
  col, row}` shows one frame of a sheet (row 0 = top), `facing: "camera-y"` turns it toward each
  viewer about Y (a standing sprite; `"camera"` faces fully), `height`/`width` size it in metres,
  `position`/`rotation` place it. The card is an ordinary object: `update_objects` moves it.
- `source`, `licence` and `prompt` are kept as the file's provenance.
- ONE undo step: the card and the files it created go together (the files to the Deleted bin, so
  Restore works). One line in the AI assistant window, with Undo.
- Editors and admins only: a viewer's agent gets `{error: "view-only: …", refused: true}` and
  nothing is filed anywhere.
- A GLB MODEL is not a file for this tool — use `import_model` (also takes a local `path`).

### Recipe: generate pixel art with Pixling and Claude Code

[Pixling](https://github.com/trinity-works/pixling) (MIT) makes game sprites from a JSON spec, on
your machine, deterministically: the same spec renders the same bytes. With the bridge connected
(the one-line setup above), ask Claude Code for a character and it runs:

```sh
uv tool install pixling          # or: pip install pixling
pixling new hero knight          # copies an example spec to specs/knight.json — edit it
pixling build specs/knight.json --clips walk --dirs S,E,N,W
# -> out/knight/knight_walk.png: 16 frames x 4 directions of 64x48 px (rows S, E, N, W)
pixling review out/knight        # a zoomed review grid — look at it before importing
```

Then one tool call brings the sheet AND its spec into the session:

```json
{ "name": "import_file", "arguments": {
    "path": "out/knight/knight_walk.png", "spec_path": "specs/knight.json",
    "frame": { "w": 64, "h": 48, "col": 0, "row": 0 }, "facing": "camera-y",
    "source": "pixling 0.3.1 build specs/knight.json --clips walk --dirs S,E,N,W", "licence": "own work" } }
```

Everyone sees Explorer ▸ Generated ▸ `knight_walk.png` + `knight_walk.pixling.json` and a crisp
knight standing at the origin, turning to face each viewer. To change it, edit the spec, build
again and import again (a new file; undo removes the old card). `pixling guide` and
`pixling pipelines` explain the styles and the spec format to your agent.

### Agent panels: give a person controls for your tool

An agent can open a small **tool window** in the app for the person it works for: sliders, choices,
buttons, an image preview. The person moves a slider, the agent re-renders and shows the new
preview; they press Render, the agent imports the result. The panel never acts by itself — every
change and press is a **message to the agent**, and every effect is the agent's own tool call
(under its role, in the AI window's log, undoable).

**Tools** (contract 1.21, listed by `tools()` and the bridge):

| tool | what it does |
|---|---|
| `open_panel` | `{spec, owner?, values?}` → `{panelId, owner, values, controls}`. `owner` = a peer id; default: the person whose message you are working on, else the host |
| `update_panel` | `{panelId, values?, controls?, title?}` — `controls` maps a control id to the fields to change (`src` of an image, `text`/`tone` of a status, `value`, `options`, `label`, `disabled`…). Every copy redraws |
| `close_panel` | `{panelId}` — closes it for everyone holding a copy |
| `list_panels` | your open panels (id, title, owner, shared, values, control ids) and your declared tools |

**Events** arrive through `wait_for_message` (`tpAgent.nextMessage` in the page), in the same queue
as chat, as `{kind: "panel", event, panelId, title, control?, label?, value?, values, from, name,
role}`. `event` is `change` (a value; sliders and text fields are sent ~200 ms after the person
stops), `press` (a button — a pending change is sent first, so Render sees the size just set),
`shared` / `unshared`, `closed` (the owner closed it), `reopened` (a saved panel came back to you)
or `opened` (a person asked for a declared tool's panel). Answer with tool calls; no chat reply is
needed. An MCP client that is not waiting gets a `notifications/message` when events queue up.

**The spec** (version 1). A panel is `{v: 1, title, icon?, toolId?, size?: {w, h}}` plus ONE of
`controls: [...]`, `sections: [{title?, controls}]` or `tabs: [{title, sections}]`. A control is
`{type, id, label, help?, disabled?}` and:

| type | fields | value |
|---|---|---|
| `slider` | `min, max, step, value, unit?` | number |
| `number` | `min?, max?, step?, value, unit?` | number |
| `select` | `options: [string \| {value, label}], value` | string |
| `toggle` | `value` | boolean |
| `colour` | `value: "#rrggbb"` | string |
| `text` / `textarea` | `value, placeholder?, maxLength?` (`rows?`) | string |
| `button` | `label, variant?: "primary" \| "secondary"` | — (a press) |
| `image` | `src: "data:image/png;base64,…", alt, pixelated?, frames?: {cols, rows, fps}` | — |
| `files` | `items: [{name, hash?}]` | — |
| `progress` | `value: 0..1 \| null, text?` | — |
| `status` | `text, tone?: info \| ok \| warn \| error` | — |
| `table` | `columns: [string], rows: [[string \| number]]` | — |

A Pixling panel:

```json
{ "name": "open_panel", "arguments": { "spec": {
    "v": 1, "title": "Pixling", "icon": "image", "toolId": "pixling",
    "sections": [{ "title": "Sprite", "controls": [
      { "type": "select", "id": "clip", "label": "Clip", "options": ["walk", "idle"], "value": "walk" },
      { "type": "slider", "id": "scale", "label": "Scale", "min": 1, "max": 8, "step": 1, "value": 2, "unit": "x" },
      { "type": "image", "id": "preview", "label": "Preview", "alt": "Pixling preview", "pixelated": true },
      { "type": "button", "id": "render", "label": "Render", "variant": "primary" },
      { "type": "status", "id": "status", "text": "Ready" } ] }] } } }
```

then the loop: `wait_for_message` → `{kind: "panel", event: "change", control: "scale", value: 3}` →
render on your machine → `update_panel {panelId, controls: {preview: {src: "data:image/png;base64,…"}}}`
→ `wait_for_message` → `{event: "press", control: "render", values}` → `import_file {path,
spec_path}` → `update_panel {controls: {status: {text: "Rendered", tone: "ok"}}}`.

**Who sees it.** A panel belongs to its OWNER. The header says whose it is ("Panel by Claude on
my-laptop" — the bridge names the machine). Only the owner holds a copy until they press **Share with
editors**; then every editor gets one and their changes come to you too (with their `from` and
`role`). A **viewer never gets a copy** and anything a viewer sends about a panel is dropped. A
person may close their copy; the owner's close closes the panel. **Close all agent panels** is in
every panel's footer.

**Saving.** The save button stores the panel as `<title>.tppanel` (the spec and the last values) in
Explorer ▸ Panels, shared like any file. Opening it shows the panel read-only, "Waiting for
<agent>", until that agent — or another declaring the same `toolId` — takes it back (a `reopened`
event with the saved values).

**Guardrails.** Refused with the reason, never repaired: password, key, token, card-number and
one-time-code fields (by type, id, label, placeholder or help); markup or links in any label (text
is drawn as text); an image that is not a `data:image/…;base64` URL (a panel never loads a link);
more than 60 controls, 8 tabs, 4 images (1.5 MB each) or 64 KB of spec without images. At most 6
panels per person: a page shows 6 and refuses a 7th (you hear `closed` with `reason: "cap"`).

**The person's own AI sees them too.** In the person's tab (the connector, the in-app assistant) an open
tool panel is a row of `show {action: "panels"}` under `custom` (title, who made it, whether this person can use
it, its controls and values). `show {action: "panel", name: "<its title>"}` brings it forward or closes it, and
`set: {controlId: value}` / `press: "<button id>"` do what the person's hand does: the agent hears a change or a
press from that person. The app's own panel names win a clash; a tool panel does not dock, move or collapse.
The four tools above are the agent page's own: the connector does not list them.

**In a headset** the focused panel is a board in front of the person; the controller's laser and
trigger press its buttons, set a slider where the laser points on its track, step number fields
(− / +) and walk its choices. Text and colour fields are read-only there.

**Declared tools.** The bridge's `--tools-dir <dir>` holds one JSON manifest per local tool:
`{id, name, description?, panel?}` (`panel` = a spec). Each tool is declared to the page, and a tool
with a panel shows as **Open <name> panel** in your row of the Users menu (not for viewers); a
press opens it for that person and you hear `opened`. Only the declaration crosses — any command
in a manifest stays on your machine and nothing in the app runs it.

### Rules a builder must respect

- **Use real uuids.** Read `snapshot()` (or `list_scene`) first; edit by uuid.
- **Batch.** Put every object of a request into ONE `create_objects` call — one undo step, one
  replication burst. A campfire with six rocks and a flame is one call with seven objects.
- **Y is up, metres, radians.** The ground is y = 0; an object of height h rests at y = h/2.
- **Motion is flow nodes.** A behaviour node (spin, bounce, pathpatrol, blink…) in an OBJECT's
  graph with no edges drives that object: one node, zero edges. Logic nodes (latch, delay,
  sequence, counter) need wires.
- **Static scenery.** New primitives may spawn dynamic; pin ground, walls and props with
  `set_physics` `mode: "static"` before anyone presses Play, or the scene collapses.
- **Never fight a person.** An object locked by another peer is skipped, and the skip names the
  object and who holds it (`"Door" (<uuid>) is locked by Ana (peer …) — they are editing it`;
  `delete_objects` and `group_objects` list them in `skippedWhy`); do not retry in a loop.
  `waitForEdit` is how you notice people's changes.
- **Everything is shared.** Every peer sees each call as it happens and can undo it. There is no
  private side channel, by design.
- **Look before you say "done".** `screenshot()` after a build; compare with the request.

### Versions

Two version numbers, and only one of them is about compatibility:
- **`tpAgent.version`** is the CONTRACT (`1.3.0` today). A new method or a new optional field is a
  minor version; a removed or renamed method, or a changed shape, is a new MAJOR. Read it first
  (`status().version` carries it too) and feature-detect methods rather than comparing minors.
- **`@theprototype/agent`** (the bridge) is versioned with the app release it shipped in, and it
  speaks one contract major. Against a page with a different major it still connects and says so
  in its log and in the `status` tool (`contractNote`), with the fix: `npx -y @theprototype/agent@latest`.
