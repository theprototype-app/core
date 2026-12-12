# What an AI can do in ThePrototype

An AI app you connect ([Use any AI](use-any-ai.md)) and the in-app Assistant work in your tab. This page lists what
they may do there: what they do freely, what they ask you about once, what they only prepare for you to press, and
what they never do. It is generated from the app's own code, so it says exactly what the app does.

Every change an AI makes leaves a line that names the app, with Undo or Back, for example
*Claude moved your view · Back*.

## Can do freely

Building and editing the scene: adding, changing and deleting objects, shapes, materials, animation, flow graphs,
physics, the HUD and the Timeline, and testing a game. These are the same edits you make yourself; every one can
be undone and is never paced.

On your screen, an AI may also, without asking:

- close or collapse a panel;
- go Back to how your screen was;
- read which panels are open;
- slow itself down;
- run the publish check.

## Asks you once

The first time an AI app wants to do one of these, the app asks you on screen: **Always**, **This time** or
**No**. You are asked once per app, and each of these is its own question:

- Open and close your panels and select things in them.
- Move your view.
- Open and close code tabs for you.
- Press your Undo and Redo.
- Start and stop Play for you.
- Press game buttons for you.
- See the names and values of controls in your open panels.
- Give tasks to your Assistant.
- Change this device's preferences (quality, controls, gizmo and layout).
- Answer the app's Save changes questions for you (Save or Cancel).
- Post in this session's Chat.
- Lock the objects it is working on.
- Change your preferences and screen without asking.

**Always** is kept on this device for that app. An app that shows no name (only "an AI app") is never offered
Always. **This time** and **No** last until the page reloads.

Changes to the whole scene's look ask before each one, unless you allow them for this session or always:

- Change the sky, fog and exposure.
- Change the scene lights.
- Change the post effects.
- Bake the lighting.
- Apply a look preset.

### This device's preferences

With your answer to "change this device's preferences", an AI may change these rows, and only these. It never
opens the Settings window, and it changes at most 10 a minute.

| Row | Group | Where in Settings | Values |
| --- | --- | --- | --- |
| Quality preset | Quality | Settings ▸ Scene ▸ Performance | auto, high, medium, low |
| Shift+A opens the Add menu | Controls | Settings ▸ Controls | on, off |
| Double-click to open notes | Controls | Settings ▸ Controls | on, off |
| Trackpad gestures | Controls | Settings ▸ Controls | auto, on, off |
| Two-finger pan | Controls | Settings ▸ Controls | on, off |
| Reverse trackpad pan | Controls | Settings ▸ Controls | on, off |
| Pinch zoom | Controls | Settings ▸ Controls | on, off |
| Pen only draws | Controls | Settings ▸ Controls | on, off |
| Use a connected gamepad | Controls | Settings ▸ Input | on, off |
| Swap sticks | Controls | Settings ▸ Input | on, off |
| Invert look Y | Controls | Settings ▸ Input | on, off |
| Stick deadzone | Controls | Settings ▸ Input | 0.05 to 0.4 |
| Look sensitivity | Controls | Settings ▸ Input | 0.5 to 3 |
| Speak replies | Controls | Settings ▸ AI ▸ Voice | on, off |
| Thinking | Controls | Settings ▸ AI ▸ Chat providers | default, off, low, medium, high |
| Always show details line | Controls | Settings ▸ AI | on, off |
| Node editor mouse | Controls | Settings ▸ Input | classic, select |
| Gizmo style | Gizmo | Settings ▸ Scene ▸ Gizmo | auto, separate, all in one, touch puck, box |
| Handle size | Gizmo | Settings ▸ Scene ▸ Gizmo | small, medium, large |
| Hold on gizmo centre opens | Gizmo | Settings ▸ Scene ▸ Gizmo | gizmo menu, object menu |
| Vertex dot size | Gizmo | Settings ▸ Scene ▸ Colours | 0.2 to 3 |
| Show triangulation | Gizmo | Settings ▸ Scene ▸ Colours | on, off |
| Show viewport sidebar handles | Layout | Settings ▸ Interface | auto, on, off |
| Dim the handles at rest | Layout | Settings ▸ Interface | on, off |
| Panels button | Layout | Settings ▸ Interface | auto, on, off |
| Undock button | Layout | Settings ▸ Interface | active, group |

Every other Settings row is yours alone to change.

## Prepares, you press

For publishing, an AI may run the publish check and fill in the Publish form. **Publish** and **Unpublish** are
your presses, in your tab; an AI cannot press them. Visibility, licence and contest entry are never filled in.

An AI may also open these windows for you, and close them again: Checkpoints, Templates, Modules, Sessions, Storage, Publish / Export. It opens the window and
tells you what to press. Every button inside is yours: an AI cannot press one.

## Never

No question and no setting lets an AI do these, not even prepared:

- Privacy;
- Consent and permission answers;
- Safety;
- Sign-in and account;
- AI keys and providers;
- Connection and connected apps;
- Sharing and publishing;
- Payment.

It never opens or presses these parts of the app:

| Part of the app | Why |
| --- | --- |
| Sign in, Account | Sign-in and account |
| Consent, Privacy | Consent and privacy |
| Share a moment | Sharing |
| Connected apps, Connect AI, Generate 3D | Connected apps |
| Payment | Payment |
| Settings | Settings |
| Roles, Invite, Join requests, Connect | Session access |
| Report a bug | Sends data out |

In the windows it only prepares (Checkpoints, Templates, Modules, Sessions, Storage, Publish / Export) it never presses a button.

And these rows in Settings ▸ AI are yours only: Pace and Camera moves. An AI may slow itself down, never speed up.

## Pacing

Building is never paced. What changes your screen (opening panels, moving your view, opening code) is paced, so an
AI cannot keep pulling your screen around. One pace is shared by every AI in your tab, and you pick it in
Settings ▸ AI ▸ Pace (Normal by default):

| Pace | Steps in a row | Then one more every | One camera move every |
| --- | --- | --- | --- |
| Calm | 1 | 10 s | 2 s |
| Normal | 8 | 4 s | 2 s |
| Tour | 8 | 1 s | 1 s |

Steps that add or move nothing (the ones under "Can do freely") are not counted. An AI may send up to 8 steps as
one batch, with at most one camera move, and every answer tells it how many steps it has left and when the next
one is free. While you drag or type, your screen is left alone.

Settings ▸ AI ▸ Camera moves sets how a camera move looks:
Slow (1 s flight), Normal (0.6 s flight), Instant (a cut); Normal by default. Your reduce-motion setting always makes it a cut.

## Take it back

Settings ▸ Privacy ▸ **Assistant on your screen** lists every app you said Always to and what it may do, with
**Revoke** for each, and **Revoke all**. Reloading the page ends every This time and No.
