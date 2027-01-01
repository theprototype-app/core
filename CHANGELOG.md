# Changelog

<!-- This file is rendered INSIDE the app (What's new, from the logo menu) as well as
     on GitHub, so keep entries short and human: one "## <version>" heading
     per release, newest first. HTML comments like this one are stripped before
     rendering, so maintainer notes stay out of the user-facing window. No emoji from
     1.64 on (owner rule: no emoji in the UI); the app strips them from older entries. -->

## 2.11.0: Fly like a bird, walls that hunt you, and calmer fur

- **Added: fly like a bird.** The Character Controller has a new mode, glide. Going down gains speed and climbing spends it. Space beats the wings, Shift dives, Q and E roll, C loops and R turns back; a phone gets a stick with Beat, Dive and Trick. Wind and Wind Zones carry the bird, and a hard hit into a wall sends it back to the last race gate. The ground never ends a flight: the bird lifts out along the slope. Reduced motion keeps the camera calm.
- **Added: a wall that hunts you.** A new game node, Chase wall. A storm, smoke or an avalanche follows the players along a path, comes closer when they are slow and takes whoever it reaches back to their start or last race gate. Everyone in the session sees it in the same place.
- **Added:** games can read the screen shape (upright, wide or VR) with two new nodes, and a camera can have its own angle for an upright screen.
- **Added:** a connected AI can set up gliding and the Chase wall, read flight speed and wing strength with the new Read Flight node, and set the upright camera angle.

### Hair and fur

- **Added: more ways to colour hair.** The hair colour brush has three new tools: Highlights (thin strands among the rest, from the root or growing toward the tips), One strand and Inside (only the hair under the rest). Paint through all layers keeps a light lock whole in the wind, and with two or three colours a slider sets where they change. The same settings are in Properties under Colour a part.
- **Added:** new ready looks: Ombre, Balayage, Front locks and Wide highlights. A connected AI can use them by name and do the colouring in words.
- **Changed:** soaked long hair hangs in heavy, uneven clumps with a soft shine. The hard, toothed band of shine across the back is gone, and dry hair has a calmer hairline.
- **Fixed:** painted colours come out as picked (a pale blond no longer turns a little green), and painting no longer hitches about three times a second.
- **Fixed:** the hair stays as it was until a new cut is ready, then shows with its right colours, and a small "Preparing hair" line says the press worked. The colour brush works right after picking another cut.
- **Improved:** highlighted and one-colour hair draws faster on phones, and a phone or tablet that keeps up gets the finer hair on the closest head after 3 to 4 seconds instead of 12 to 32.
- **Fixed:** an animal with several coats has fur on all of them, and one coat no longer leaves another bald. Where there are more animals than your device draws fur for, the smallest in view shows its painted coat.
- **Fixed:** calmer fur: thin hairs no longer stand out like straw, no single hair sticks far out of a coat, whiskers stay whole lines and a black coat with white tips keeps its black and white near you.
- **Fixed:** in the Cinematic view, fur has no hard shadow edge across the ear, cheek and muzzle, and a coat's Shine setting now works there. A short-haired cat has no dark patch on its cheek.
- **Changed:** computers with a small built-in graphics chip start with a coat of about 70,000 wider hairs an animal, and weaker chips step down to that before going lower. Phones with the simplest fur look less spiky.
- **Fixed:** fur and the Cinematic view keep their quality on a screen or phone that saves energy by drawing 30 pictures a second.
- **Fixed:** **Add skeleton:** an ear moves alone, the forehead stays still.

### Lights, water and the view

- **Fixed: lights no longer stop the picture** when you hide or show them, update a prefab or undo, or when another person changes one. "Preparing light" shows when it takes longer than a second. A shadow softness set with Soft shadows on is now saved and reaches other people.
- **Fixed: rivers lie on the ground,** over higher land and down slopes, and no longer show through it in the Cinematic view. In the Cinematic view they move as in the normal view. Rivers you shaped or painted yourself are left as they are.
- **Fixed:** 3D labels with Japanese, Korean, emoji or other rare letters no longer stay invisible.

### VR

- **Fixed:** the first "Enter VR" from the browser no longer leaves the headset black. Plain VR asks for fewer permissions.
- **Improved:** VR menus and panels are lighter to draw and look the same.
- **Fixed:** join card in VR: a yes needs a fresh press.

### Working together

- **Fixed:** a guest who is joining also gets what other people or their assistants changed in that moment, even when the host leaves just then. Large models arrive whole.
- **Added:** a play link that joins a session shows a slim line with real numbers while the host's scene arrives.
- **Fixed:** somebody who only watches hears hits about as loud as the person running the physics.
- **Fixed:** a game request that names a person who is not in the session counts for the one who sent it.

### Loading, offline and the editor

- **Fixed:** the loading screen always says when an object did not load, with its name.
- **Fixed:** opening a window, panel or editor for the first time without a network shows a short note, and it opens by itself when the network is back.
- **Fixed:** a tab left open while a new version goes out can still autosave and share its scene.
- **Improved:** the part that restores a previous session is fetched when you press Restore, so every start is a little smaller. If it cannot be fetched, the question comes back and your saved scene stays.
- **Changed:** Configure Scene and the Inspector need fewer Tab presses: a closed section is one Tab stop. Step and hit sounds have their own section under Play.

### Known limits

- A cut to Short or Spiky picked inside the Cinematic view can show root colours on the scalp for a moment after you return to the standard view.
- Where the font server does not answer at all, a label with a rare letter appears only after about 20 seconds.
- In VR the talk panel of a dialogue, if it has no place of its own, can open to the side of your view (also in 2.10.2).
- In VR with only one hand or controller some panels cannot be pressed, such as the keyboard or a join request card. Approve guests on the page.
- In the night street example the street looks dry for the first few seconds, until the wet look is ready (also in 2.10.2). Play links do not show this.

## 2.10.2: A loading screen for play links, and a Cinematic view that starts or says why not

- **Added:** play links show a loading screen from the first moment: the scene's name, one bar and one plain line in real numbers ("Downloading 12 of 43 MB", "Loading objects 34 of 120", "Getting the picture ready"). The game starts when the ground and everything near the start stand, and far things may arrive later. After 20 seconds there is a Start anyway button, and objects that did not load are named. The game's HUD, sounds and timers stay quiet until the start.
- **Changed:** the editor's load bar is now one slim line at the top with the same numbers. Guests see it while the host's objects arrive, and it stays visible in Play started before everything is there.
- **Added:** a connected AI reads the same loading line: `status` carries `loadingLine` and `notLoaded`.

### Cinematic and the view

- **Fixed: pictures are no longer empty while the Cinematic view is on.** Saved scenes, save slots, checkpoints, scene files, film shots, exports, gallery and cloud covers, the picture through a camera object, Screenshot in the viewport menu and the view you attach in the AI chat were blank then, without a word. Covers of exports and of the cloud also leave out the editor grid and other people now, as saved scenes do, and rain, 2D sprites, splats and dust stay in every cover.
- **Fixed:** The Cinematic view no longer stays at "entering" when the graphics card does not answer. After 30 seconds without any answer it gives up with one message and the standard view comes back. You can also switch it off while it starts: press Preview again, pick Off in its menu or press Shift+Z. Water and subdivided objects look right again after such a start.
- **Fixed:** The Cinematic view no longer stays black while saying it is on. It waits for a real picture, however slow the first one is, and goes back to the standard view with a plain reason if none comes.
- **Fixed:** A recording or export no longer waits for ever when the view draws nothing: it stops and says so. A page whose graphics context is lost right after the start gets its second chance too.
- **Fixed: entering VR or AR from the Cinematic view.** The view is turned off first, then the session starts. If that takes too long, the app asks you to press again. Bake to texture says that it needs the standard view.
- **Fixed: Play in the Cinematic view keeps your camera.** A scene played from behind, from the side or from above showed the first person view, without your own figure, while Cinematic was on. A camera shake shows there now too.

- **Fixed: Cinematic keeps the quality you picked when it starts.** The first time you turned it on, the view could drop a step (High became Standard) on a fast computer too, and stay there, because it counted the slow pictures of its own start. It now waits for the first finished picture before it judges the speed. A computer that stays slow is still lowered a step.
- **Fixed: on a Mac in Chrome, switching the Cinematic view on again after switching it off no longer hangs.** It used to wait up to 20 seconds, or until it gave up; it now comes on within a few seconds.

### Hair and fur

- **Fixed: more people with long hair than your screen grows hair on** (six on a computer, two on a phone): in the Cinematic view the others were bald. They now wear painted hair in their own colour, dry and in the rain, as in the normal view.
- **Fixed:** Bare skin no longer glints through short fur close up. The lowest layer of a coat's undercoat now has no holes, in the Normal and in the Cinematic view.
- **Improved:** Short fur, as on a face, shows its hairs from a step away, where it used to blur into a smooth surface. In the Normal and in the Cinematic view, as bright as before.
- **Fixed:** Fur in the Cinematic view is lit more evenly. Short fur that lies toward the sun was nearly black there, as above a cat's eye and on its ears, and a pale film lay over some coats.
- **Fixed: long hair that stopped comes back by itself.** When drawing the hair of a head failed once, that head stayed bald until a reload. Now its hair grows anew after about two seconds.

### Files

- **Fixed: a very large scene opens again when its shapes hold a "minus zero".** Before, one such number, which is common in rounded normals and rotations, was enough to refuse the file as too big for this browser.

- **Fixed: a scene you have only just opened survives a reload.** It is saved for recovery about two seconds after it has loaded. Before, a reload in the first half minute brought back nothing.

### Working together

- **Fixed: a guest on a play link that joins a session starts as soon as the host's objects are here.** Before, one press of Play could wait up to a minute although everything had arrived.
- **Fixed:** after a reload inside a shared session, choosing Restore no longer takes an imported model, its animation keys or a multi-material object back to your last draft while the others keep the newer version. What the session holds stays, what only your draft holds comes back for everybody. If a model in your draft differs from the shared one, a message says the shared version was kept and your draft stays available as the earlier copy. That copy is no longer replaced by the next automatic save: it stays for 7 days, until you restore it outside the session or pass it over in the restore question. If that copy cannot be written because the earlier copy already holds other work, the message says your own version is not saved and offers one button, Keep mine as the earlier copy; if the browser cannot write it, the message says so and offers Try again.
- **Fixed: your own name no longer hangs over your own character** when you play from behind, from the side or from above. It was drawn there turned away from you, so you read it mirrored or as a thin line. Everyone else still sees your name as before.
- **Fixed: a photo as your face now looks at you in those views** instead of turning to the side.

### Known limits

- On a Mac in Chrome, switching the Cinematic view on again can take up to about 5 seconds.
- Someone who joins in the short moment after an assistant builds something can miss a change made in that same moment, and a model of more than 400 parts made then does not reach them.
- Curly hair seen from very close costs a phone about 2.4 ms more per picture than in 2.9.1 (about 53 instead of 58 pictures a second on an Honor foldable).

## 2.10.1: Cinematic without a crash

- **Fixed:** In Cinematic, picking a sky or opening a scene with a sky no longer ends in "This page did not load". Adding an effect such as Bloom no longer stops the picture, and two skies picked quickly both count. For a new sky the view starts again once.

### Cinematic and the view

- **Fixed:** In Cinematic, changing the light in a scene with a sky picture no longer turns the scene dark.
- **A scene that starts slowly keeps its full Cinematic quality.** Before, some were stepped down to a lower quality although the computer was fast enough.
- **Fixed:** with the Cinematic view on, the AI's first picture of a new head shows its long hair and its hand-painted colours.
- **Deleting a light and switching its shadow no longer stop the picture:** in a scene with hair or fur, deleting a light froze the view for about a second and switching on its shadow for up to four and a half. The view now goes on while the new shaders are made beside it: a deleted light goes dark at once, a shadow appears or goes a moment later. Undoing the delete brings the light back the same way. When it takes longer than a second, a small "Preparing light" line stands under the Preview button until the picture has the change.
- **Fixed:** The first time something gets wet the picture no longer stands still for up to a second.

### Hair

- **Changed:** dry bob and long hair: a softer shine from behind, a soft hairline, narrower locks and no dark slits on the crown (computer).
- **Changed:** long hair in Cinematic comes in softly at the start instead of jumping from coarse to fine.
- **Fixed:** first rain on coloured curly hair no longer turns dark for a moment.

### Working together

- **What an assistant builds reaches everyone before its next step.** A connected assistant that built an object with a program, or imported a model, and changed it right away (a coat, a moved part) could leave the others with an empty object for a while: the change went out before the shape did. The answer "built" now comes when the shape is on its way to everyone.
- **A guest gets what others were just making.** Someone who joined while another person or their assistant was still adding a model could keep an empty object, or miss it, until the next reload. Now it arrives as soon as they are linked to each other. What that person deleted in the same moment is gone for the guest too.
- **Two players who press Play at the same moment get one game.** Before, the second page could take the run over a little later: the ball stood still, or a run that was stopped came back by itself.
- **Fixed:** in a shared game the ball no longer stands still when another player's page runs the physics. An object somebody is editing during a run now starts to move once they let go of it.
- **A short network drop is no longer taken for a new version.** A style file lost on the way is now asked for a second time, as a code file already was, so the part of the app you just opened still shows. The card "A new version is ready" no longer appears, and the page no longer reloads by itself, only because the network is off.
- **Fixed:** with shadows on Soft or Far, a light that was duplicated, saved in a prefab with other objects, or brought back by Restore lost its own shadow softness. It now keeps its own, and changing Softness while Soft or Far is on is no longer lost either. A light already saved with the wrong softness stays as it is: set Softness again.

### Play, animation and saving

- **W A S D walks right away**: a button on a game's screen no longer has to be pressed first. The arrows, Tab and Enter still drive the buttons until you walk; screens marked as a menu keep the player still, as before. A game whose start screen is not marked as a menu can now be walked behind: set its input to menu.
- **Fixed:** a character with Animation states no longer gets stuck around midnight UTC. A setting made just before 00:00 UTC blocked every later one, so a bird told to fly could not be told to land; a clip that plays once, a fade between two clips and a blend by speed now go on through midnight too.
- A four-legged animal that has sat down, stood up or howled goes on from the beginning of its sitting or idle movement. Before, it went on from a random point of it, so a paw could lift or slide at once. Animals whose movements were made earlier get this when the movements are made again.
- The speed you give a movement in the Animation window now also counts for movements that play once inside the Animation states, and for the moment such a movement is over.
- **Fixed:** a lamp or glowing material driven by a light node (Light Switch, Light Intensity, Light Flicker, Light Colour Cycle) is saved with the brightness and colour you gave it, also when the save takes many frames.
- **Fixed:** a floor laid level with the ground now sounds like that floor, not like stone, when something lands on it. On Impact names it too.

### Known limits

- With Cinematic on, screenshots can come out empty, and VR may not start: turn Cinematic off first.
- With Cinematic on, a scene played from behind, from the side or from above shows the first person view; turn Cinematic off for it.
- Someone who joins in the short moment after an assistant builds something can miss a change made in that same moment, and a model of more than 400 parts made then does not reach them.
- Curly hair seen from very close costs a phone about 2.4 ms more per picture than in 2.9.1 (about 53 instead of 58 pictures a second on an Honor foldable).

## 2.10.0: Bones, movements and hair colours

### Bones and movements

- **Add skeleton: make a still animal move, on the phone too.** Open the object menu of a four-legged model without bones, then Edit & add › Add skeleton. The app guesses the joints and marks in orange the ones it is not sure of; you drag those to the right place, with a magnifier under your finger. Then look at the bones, try a walk or a sprint, and press Keep. One undo takes all of it back.
- **A connected AI can ask where the joints are** (`edit_shape` bones with `guess: true`): it gets the points and which are unsure, and nothing changes until it makes the bones.
- **Fixed:** undoing one step that had added both bones and movements could leave the Animation states behind on your own screen.
- **Animations window.** Every movement a figure can do in one place: its own clips, the ones made for its body (four legs), the Motion pack, the avatar motions, clips of other figures and clip files. Each is shown moving on your own figure. Find one by name, use it, and everyone in the session sees it. One undo takes it back. Open it from Inspector ▸ Character ▸ Animations or the object menu.
- The movements are a low row under the figure, with the scene in sight, also on a phone. One press uses a movement, one undo gives back what played before. The 87 movements of the Motion pack show as moving pictures from one small file (about 100 KB), so looking through them no longer loads 6 MB. Prefer a big page that shows a movement large first? View ▸ Place ▸ Big page. What a press does is a switch there too.
- A clip that was made for another skeleton says so in the list, with the reason, instead of being tried and looking broken.
- **Connected AI:** `animate_parts` with action `list` tells which movements fit a figure and how to use each. `creature` takes `clip` to make just one.
- The Animations window replaces the Apply clip dialog and the Make four-legged clips menu. "Moves like" (its body, wolf or dog, cat) and "Use all" are in the window.
- Two movements put on a figure right after each other: the second person sees the last one play, not the first in the list.
- A movement that was used before is played again instead of being added a second time.
- **Bones for a model you built bend better.** A head stays hard when it turns up or opens its mouth: eyes, teeth and cheeks stay where they belong. Elbows, wrists, knees and hocks keep their volume when they bend, and the skin tears far less. It works on four-legged animals and other bodies skinned as one piece, and a downloaded model takes the movement along.
- **Four-leg bones** now work with ears that point to the side and legs that stand out to the side. A model that cannot walk is refused with a plain reason.
- **Legs bend at the joint and stay straight in between.** Forearms and shins of a model you gave bones no longer bow like a hose, and wrists and knees keep their thickness. A model with very few points in its legs gets some at elbow, wrist, knee and hock when it gets its bones, so no hole opens there; undo takes them away again.
- **Scales and fur cards lie on a bent joint.** A loose piece of a model you gave bones follows all the skin it covers, not one point of it, so scales no longer stand up like spikes in a bent elbow or knee.
- **Scales and fur cards keep their shape at a bent joint.** Beside a knee or elbow they are no longer pressed into thin strips.
- **A cut mouth stays dark between closed lips.** The red inside no longer shows from the front, and it no longer disappears when the animal lifts its head. Close up, the eyes and whiskers of an animal that lifts its head no longer vanish either. A mouth that was cut before keeps its red strip until it is cut again from the closed model.
- **A behaviour's own event starts an animation**: `this.emit('open')` wired into a Play Animation node plays it. Before, only sound nodes heard such an event, and nothing said so. The same goes for every node that waits for its trigger to go up, such as Impulse and Set Expression.

### Hair

- **Colour hair by hand.** In Properties, under Hair colour, press Colour by hand: a brush colours the hair you stroke, on both sides of the head at once. Choose one colour, or two or three from root to tip, and whether a stroke takes only that place, the whole hair, the roots or the tips. Take off brings the hair's own colour back.
- **Colour a part by name:** all of it, roots, tips, inside, left, right or front.
- The colours are saved with the hair, everyone in the session sees a stroke while you draw it, one undo takes it back, and they stay when you change the haircut. A connected AI can colour parts too.
- **Colour looks for hair.** In Properties, under Hair colour, press Colour looks: eight ready colours, Honey balayage, Copper melt, Rose gold, Pink dip, Mermaid, Sunset, Galaxy and Black cherry, each with a small moving picture that turns gently from the face to both sides. One tap puts a look on the head in place of the colours it had, one undo takes it off, and a brush can go on from there. A connected AI can use a look by its name too.
- **Dark hair looks cleaner.** Thin hairs at the hairline of dark hair no longer show as light threads, and the shine on black hair in Cinematic is softer. Colours by hand have a new part, Grown-out roots, and each lock takes one colour, so two colours meet in a clean line.
- **Curls spring a little**: when a head stops, or you give hair more curl, its free curls pull up, swing past a little and settle. How much is the new slider Spring of curls; 0 turns it off.
- **Wet curls hang in solid locks**: with a lot of curl, wet hair keeps its clumps and its shine instead of looking dry. Neighbouring locks lie beside each other, not across each other as a net, they bend without corners, and their ends run out to a point. On a phone wet curls no longer turn redder than straighter wet hair.
- **Wet curls look wet at any curl**: they keep the dark, calm shine of straighter wet hair, hang in fewer, thicker locks that end in a point, and lie flat on the crown. Bends are rounder from every side.
- **On a phone** the crown of wet curls is no longer black, and long wet curls bend without corners up close.
- **Wet locks shine as a whole**: each lock of wet waves and curls has one broad, soft shine in the hair's own colour, no longer thin white threads. In the Cinematic view they are no black mass, and the colour you picked stays. On a phone wet curls bend rounder, the long hairs at the temple hang in their locks, and the forehead has fewer stray ticks.
- **Wet locks are made of strands**: up close a wet curl shows its single strands with narrow streaks of shine, no two locks are as wide, and they thin out to their ends. Tight curls hang in longer, rounder waves when they are heavy with water. On a phone the locks beside the face are no longer black.
- **Tight soaked curls up close**: on a phone, from a curl of about 0.5 on, the locks beside a face bend in smooth curves, no longer in straight pieces with corners, and no lone hair hangs over the cheek. From 0.75 on the dark ticks on the forehead are gone too. Soaked blond curls are a deep honey colour everywhere, no longer olive.
- **Soaked curls, one more round**: soaked blond curls have narrow bright streaks of water on some locks and are a little darker, and the scalp under them has the colour of wet hair, no longer mustard. On a phone the bends beside a face are round, and the forehead has no ticks, from the first waves on. As you turn the curl up, soaked hair changes slowly from waves to curls, with no jump at the middle.
- **Wet blond curls are honey**: soaked blond curls turn to a honey colour. They were khaki. Dry hair and all other hair colours stay as they are.
- **Finer hair on a phone.** On phones and tablets that keep up, the closest head gets finer after some seconds: twice the hairs, a round outline and a clean parting. It goes back when the device cannot keep up. On every head the back is no longer a dark sheet, and from near wide hairs no longer look like flat blades, curls beside the face are round, no bare skin shows between the locks there, and the hairline is soft.

### Play and the Flow editor

- **On Restart**, a new event node in the Flow editor: it fires once for everyone when the game is started over (Restart in the Play menu on a screen or in a headset, a button or node that does a full reset, or Reset game in the Users panel), so a scene made of triggers and physics can put itself back to the start.
- **Reset Physics**, a new node in the Flow editor: every physics object goes back to where it started, at rest, while Play goes on. Wire it to a Reset button or to On Restart. Spawned copies go too, so a Spawn on the same trigger deals new ones; with "target" it moves one object only.
- **A connected AI can use it** through `create_flow_nodes` (type `resetphysics`), like any other node.
- **A scene can switch the walk stick off** on touch screens: Configure Scene, Play, "Walk stick on touch screens". With it off the whole screen looks around and taps, for a scene to look at rather than walk in. A connected AI sets it as `play.walkStick`.
- **A connected AI can choose the mouse cursor of Play** (`play.cursor`: free or locked), and is told how to make a sound node when it asks for one in a flow.
- **Tap anywhere on a phone**: in Play a short tap on the left half of the screen now reaches the scene, also while the walking stick is on. Dragging there still walks, and the drawn stick stays the stick's.
- **Highlight keeps a glow that is already there**: a lit lamp shade gets brighter while you point at it instead of darker.
- **Walk on after pressing a game's button**: a button that stays on screen, such as Start again, no longer keeps W A S D and the arrows. Press it and the keys are the player's again, on a phone's move stick and a gamepad too. Tab, or the gamepad's d-pad, takes the button ring back; screens marked as a menu work as before.
- **A click is answered at once in a scene with a very large node graph.** On Click, On Grab, On Hover, On Enter, On Exit, On Hit and On Impact no longer search every wire each time.
- **Changed:** a trigger zone (Sensor on) no longer reacts to another trigger zone. Before, a moving zone that passed through a second zone set off On Enter and On Exit on both; now a zone hears objects and players only. A scene that used one moving zone to set off another needs a normal object inside the moving one. None of the app's own templates, games and examples did.
- **Fixed:** Restart now puts every Latch, Once and Light Switch set to "reset each Play" back to its start, in any scene and for everyone. Before, only a new Play did.
- **Fixed:** a Latch or Once set to both "reset each round" and "reset each Play" in a scene without rounds was never put back. Restart now puts it back there. A plain new Play still leaves it alone, so a collected gem and its score stay together.
- **Fixed:** a Latch or Once set to both "reset each round" and "reset each Play" in a scene without rounds went back on neither; it now resets each Play there.

### Working together

- **A guest who visits another scene and comes back** no longer takes the game over from the host, and has floor and walls.
- **Fixed:** a guest who presses Play while the scene is still arriving no longer gets a round that never runs. The press is kept, the app says so, and Play starts as soon as the scene is here. Pressing Play again starts at once, with what has arrived. Known gap: entering VR on a headset is not held back yet.
- **Fixed:** when the host reloaded while a guest stayed, the pieces a Spawn node had made came back beside the new ones. A new run now starts without the old copies, and when another player takes the run over, max alive counts the copies already there.

### Connected AI and the Cinematic view

- **A connected AI sees your scene again while the Cinematic view is on.** With the Cinematic view on, the AI's picture was one flat colour. It now shows the scene, with the hair colours you painted a moment ago. The picture under water and the bone weights picture are right in Cinematic too.
- **Adding a light no longer stops the picture:** in a scene with hair or fur a new light froze the standard view for about 0.8 s, a second one for about 3 s. Now no stop is longer than 0.2 s: the light is prepared beside the drawing and appears one to two seconds later, while its marker, selection and settings are there at once. The same holds for a light the connected AI or another person in the session adds.

### Speed and size

- **Many animals in one scene cost less.** A rigged animal draws only as many triangles as you can see from where you stand, and so does its undercoat. Twelve furred cats take about 40 to 50 % less time to draw on a Mac, near and across a yard. Each change is under half a pixel, and the coat keeps its brightness. It is automatic, on your own screen only: nothing about it is saved or sent. Models whose face moves by shape keys keep all their triangles.
- **Pointing at a detailed animal is cheap**: with the mouse or the crosshair near a rigged model, Play worked out every one of its triangles for every look, and a detailed cat could slow the whole scene down. The test now takes well under a millisecond and answers exactly the same, for hovers, clicks and brushes alike.
- **A leg or a tail that moves is hit where you see it**: before, a part that had swung out of the model's first pose could be missed.
- **Clicks reach a rigged model again**: an animal or a person with bones that was moved could let every click, tap and hover through to whatever stood behind it. Now it takes them wherever it stands.
- **On Hover follows a free mouse cursor**: in a game that plays with a free cursor, On Hover reacts to what the mouse points at. Before, it always took the thing in the middle of the screen.
- **A shared game starts with less to download**: file readers for sky pictures and the editor's move tool were sent to every visitor, although a game does not use them at the start. They now load only when something needs them.
- **Smaller scene files:** a picture used on several objects is now saved once in scene files, stored sessions and checkpoints. A test scene went from 34 MB to 7 MB. Older files open as before. Files saved with 2.10 show some repeated pictures as a plain colour in older versions; do not save them there.
- With five heads of long hair in view, we measured no clear difference in speed from 2.9.1 on an RTX 4090, in the Standard or the Cinematic view. On a Mac, the Cinematic view may take a few tenths of a millisecond longer per picture.
- Very close to curly hair, some phones drop from about 59 to 52 pictures a second.
- In a shared football match the ball can stay still from the start. This is an older fault, a fix comes with 2.10.1.
- Some water scenes may start the Cinematic view at Standard quality. You can set it back to High.
- In the Cinematic view, the AI's first picture of a newly added head with long hair can miss the hanging hair. The next picture has it.

### Smaller fixes

- **Fixed:** an object could stay lit for good after its Highlight went off, when the app was saving a copy in the background at that moment. The same is fixed for lights driven by the light nodes.
- **A lamp driven by a light node keeps its brightness and colour through a save:** when a save ran just as the node changed the level (at Play start, or with a flicker), the lamp's momentary value could be taken for the maker's own setting and the next save wrote it into the scene, so a lamp that was off stayed dark for good. The same for a colour cycle and for glowing materials.
- **Fixed:** while you edit, a scene's own HUD button can no longer cover the app's Play button or the toolbar. In Play the scene's HUD is on top, as before.
- **Fixed:** when a scene saved itself while you were editing a mesh, an old outline could stay on the object after you marked a face or left mesh editing.
- **Fixed:** a scene that spawns its pieces again on every Reset no longer keeps the old pieces' shapes in graphics memory.

## 2.9.1: Your work stays

### Working together

- **What others did stays when somebody reloads, drops out or joins.** The newest node values, notes and deletions are kept, and when the host reloads and restores, everybody's changes since then stay too.
- **Stash & join** brings you into the room with its scene, and the backup holds your latest edits.
- Joining with an empty scene no longer changes the host's sky or game.
- An object somebody just added shows as theirs at once, so two people do not edit it at the same time.
- A shared file download always ends: if it fails, it says so and can be started again.

### Saving, opening and Undo

- **A box, sphere or plane you reshaped keeps its shape** after save and open, delete and Undo, and in copies and prefabs. A file saved before this version does not hold the moved points.
- **Restore brings back more**: hidden objects, draw order, painted copies of a prefab, and scenes with only a menu, notes or a panel.
- **Export all keeps hidden objects**, marked as hidden. An object that cannot be read is named when the scene opens.
- A save the browser could not store is no longer reported as saved. A project file keeps old scene versions, HUD pictures, decals and looks.
- Undo stays inside the open scene, and an animated object that also falls is back at its place after Stop.
- **The image editor keeps edits made while a save is running**, and opening another image during a save no longer mixes the two up.
- An exported character prefab holds the model with its skeleton, clips and settings.
- A model exported while an autosave runs keeps its baked light and its shader colours. Earlier versions could lose them without a word.
- **Saving while physics runs** keeps the places you gave things, not where they fell to.
- Undo puts a camera back that was flown from its preview.

### Characters and rigged models

- **A skeleton edit keeps what belongs to the model**: its group, physics, constraints and the objects standing in it. They follow a bone that is renamed or deleted, and Undo turns all of it back.
- **Duplicate makes a real second character** with its own skeleton and clips. Undo after deleting a rigged model brings it back with its clips, for everyone.
- An object dropped onto a character or one of its bones in the object list follows that part, and is saved and shared.
- Ungroup on a rigged model, and changing only one part of it, now say why this cannot be kept yet and change nothing. The model as a whole can be renamed, moved, grouped and deleted as before.
- The weight tools work on models with 8-bit weights, and adding bones to a compressed model keeps its shape.
- Copies from a spawner whose template stands in a group are gone after Stop.

### Play, animation and flow

- **Reset and Undo after Play put things back where they were built**, also an object that swings and falls. A door saved open with Auto close keeps its pose.
- **Undo of a movement you or the AI gave an object puts it back for good.** The next save used to move it again, for everybody in the session.
- An object you move, turn or size by hand after its movement was stopped or paused keeps the change.
- An object a Visibility node hides is no longer saved as hidden when somebody moves it. In scenes already saved that way, show it once with the eye.
- Flow events and timers keep working after midnight UTC, and Timers wired in a ring no longer stop the flow.
- For the connected AI: keying a movement again at another place really moves the object, opening another scene keeps the edits made meanwhile, and the agent package connects again after its page has died.

### Two tabs at once

- Two tabs no longer lose each other's prefabs, and a mounted project keeps what another window saved.
- Reference images and installed modules added in one tab stay when another tab saves.
- **Lists, themes, presets and screen layouts saved in one tab stay when another tab saves.** What you remove stays removed.
- **The same assistant chat open in two tabs keeps every turn.** A deleted chat no longer comes back from another tab, and a chat that cannot be saved because storage is full says so.
- Lists that could not be read are never written over.
- Invites, AI permissions and who may join your room follow your last change in every open tab.

### Hair, fur and the view

- **Opening a scene no longer takes the fur off** on a slower computer, and fur that was taken away comes back once it is calm.
- In the Cinematic view, fur that changed while the view was opening no longer goes missing.
- **Long and curly hair stays out of the forehead.** Locks no longer swing into the forehead or a temple and come out lower with a cut-off end. A curl lies on the head where it touches it and opens as it leaves it.
- **The Curl slider goes evenly from straight hair to curls.** At 0.5 the hair used to change its cut at once.
- Close views of long and curly hair can take up to 6 % longer per frame for this.
- At the strongest curl, neighbouring locks no longer wave in step and draw a grid.
- The short haircut no longer has a band of dark specks where long hair meets short.
- If the graphics card takes the 3D view away while the page starts, the page tries once more by itself.

## 2.9.0: Hair that looks and moves like hair

### Hair

- **Long hair is drawn anew.** Every cut ends in fine single hairs, with loose hairs, a softer hairline and shade between the locks. Spiky hair is tufts of single hairs. The short cut has a fine neckline.
- **Wet hair looks wet.** It joins into clumps, gets darker and shines in the light. A wet bob covers the neck and a wet short cut ends in points.
- **Moves in the wind now goes from calm to wild.** At 0 the hair is calm. It is no longer fully still, as it was in 2.8.0. With reduced motion switched on, hair stays still.
- **New row: Hair over the face and head.** At 0 the wind leaves the face clear, at 1 locks wrap over it.
- **New row: Wet hair, tidy to soaked.** It shows when the hair is wet.
- **New choice: Hair collides with.** Off, Body only (as it comes), or Body + chosen: pick up to four objects the hair lies on, such as a chair or a bag.
- **Soaked spiky hair lies down.**
- Long straight hair falls down at the temples.
- **Hair turns with the head at once** when a character turns round in one step.
- Hair throws a soft shadow on the face it frames, not dark spots with square steps.

### Rain

- **Rain wets hair and fur on big heads, on animals and on figures made in one piece.** With Shelter on, they used to stay dry. A hat no longer counts as a roof. Under a real roof they stay dry, and out from under it they get wet over a few seconds.
- **Wet skin keeps a natural colour.** Heads, necks and faces no longer turn dark orange in the rain.

### Cinematic view

- The two nearest heads have hair drawn as thin single hairs, with warm shade between them. Curls have depth again.
- A head with long hair keeps the colour of its skin and its parting in the rain.
- Hair shows the colour you set more truly, so browns can look darker than before, and the same colour can look different in the two looks. In the normal look hair is a little brighter and warmer. Pick a lighter colour if you liked the old one.
- While the view starts, the last picture stands still instead of a dark area. Switching it on and off quickly ends as you last asked.
- When you pick another haircut, the old one stays whole until the new one is drawn. Picked quickly one after the other, the last one stays, and the head is never without hair.

### Games

- **Games remember your best.** The finish screen shows your time and score with your best on this device, and says New best! when you beat it. It works in any game and in exported games. A time counts when you win the round. The switch "time and best" on a finish screen turns it off.
- The Game Kit's own best score and best race time are now kept for each game. Games without a level set used to share one, so such an old best starts again.

### Speed

- **On phones, a scene that drops to 30 pictures a second now steps quality down** to run smoothly again.

### Smaller fixes

- A face a module shows on your screen only stays out of exports, saves and Add bones.
- Text and node editors use newer libraries: damaged fonts are handled better, and Shift no longer stays stuck in the node editor after a screenshot on a Mac.

### For the connected AI

- The AI can set the new hair rows too: `hairOver`, `hairSoaked` and `hairCollides`. `hairSway` at 0 is calm now, not still. The person picks the chosen objects in the Inspector.
- `showBest` on a finish screen turns the time and best lines on or off, and the AI can read the finished round's time, score and best in your own tab.
- When it groups an animal that walks, it is told to put the pivot on the ground first.

### Known limits

- A new haircut appears after about 0.5 to 2 seconds; the old one stays whole until the new one is drawn. In 2.8.0 it changed at once.
- Switching to the Cinematic view: the first time ever the picture stands still for about 2.8 seconds (2.8.0: about 2.5 seconds dark), later for about 1.4 seconds (2.8.0: about 1.0 seconds dark). It is a little slower than 2.8.0, but never dark. Right after it the hair first shows as simpler ribbons and gets finer.
- When you add a light or switch its shadow on while hair is in view, the picture can stand still for about one and a half to two seconds. This happens in the editor, not in Play.
- Opening a scene with hair: the first picture comes about 0.6 to 0.8 seconds later than in 2.8.0, all hair is finished about 0.6 to 0.7 seconds sooner. Until then every head has painted hair.
- On older graphics cards the Cinematic view may go back to the normal view at Standard quality.
- A scene with several heads of long hair that opens in the Cinematic view shows its hair about 1 to 2 seconds later than in 2.8.0. There 2.8.0 lowers its picture quality by itself.
- On a phone, the first visit shows dry hair after about 2.3 seconds (2.8.0: about 1.8 seconds).
- The first time rain falls on a scene with hair, the picture stands still for about 0.8 seconds with five heads (2.8.0: about 0.4 seconds).

## 2.8.0: Animals that move, steady films

### Animals

- **Animals bend like animals.** The bones step can weigh a whole body as one skin: a jaw, an ear or a tail gets its own area, small hard parts (horns, teeth, claws) stay stiff, and a closed mouth is cut and lined so the jaw opens without pulling the snout. Loose teeth and scales at an opened mouth are named, with where they are and how to fix them.
- **Make four-legged clips**: an animal on four legs gets its movement from its own skeleton: idle, walk, trot, gallop, sit and call, picked by how fast it moves. Object menu, Character. A cat moves like a cat, a dog like a wolf; the app tells them apart by the body, or you pick.
- Animation states can hold a sprint next to walk and run, and keep the steps of all three in time while the speed changes.
- **Fur by body part**: an animal with bones can have its coat worked out from them, short on the face and the legs, long on the neck and the tail, each part combed its own way. Every part's length can be changed on its own. A horse can have a mane, a forelock and a long tail.
- **Faces**: a model with face shapes (a blink, a snarl) keeps them when it is saved, replaced or shared. The Inspector has a Face slider for each, and the Set Expression node drives them too. Fur follows the face as it moves.
- Animated models made of several pieces draw faster: all pieces of one animal share one skeleton. They look and move the same.

### Films

- **Long hair no longer jerks in an exported film.** Hair, fur, cloth, physics, springs, wind, rain, water and a flow's motion go by the film's own time, so each picture shows exactly its own moment, however long it took to draw. The scene settles in its first pose before the first picture.
- **A film keeps its quality from the first picture to the last.** On a slow computer or phone the Cinematic view and the automatic quality stepped down in the middle of an export.
- Things a flow moves no longer flash back to their resting place for one picture when the scene saves itself.

### Hair and fur

- **Long hair has the row Moves in the wind**: 0 keeps it still, 0.5 is what it did before.
- **Hair says what this device does with it.** Where only a few heads grow strands (2 on a phone), the Inspector names the ones that show the painted look, and why. Of heads of the same size the longer hair grows first.
- The shadow of long hair and fur follows them while they swing, lean in the wind or get wet, and stays the same from near and far. A furry animal that stands still throws the shadow of its whole coat.
- A tuned hair style is named after the one it came from: "custom (bob, tuned)".
- On a phone a coat costs less, and far away the painted coat is shown instead.

### Cinematic view

- **Grass on a big ground** no longer turns the Cinematic view off.
- Hair and fur at the front of the picture are drawn with their own hairs. Now and then they showed large flat patches.
- A furry animal with bones, a texture and colours can be shown in the Cinematic view.
- Models with bones no longer disappear from the standard view after the Cinematic view was switched on and off. After a Cinematic view fails to start, the normal view goes on drawing.

### Brushes and touch

- **A brush in hand no longer turns the view by accident**: one finger, or the left mouse button, only paints. Beside the object it does nothing. Two fingers or a right-button drag turn the view. This holds for painting on a model, sculpting, terrain paint, scatter, bone weights and freehand drawing.
- **Two-finger zoom while brushing is off** until you switch it on beside the brush's other settings. The mouse wheel zooms as before.
- **Pen only draws**: once a pen is seen, one finger does nothing and two move the view.
- **Stop ends Play every time**, also while you look around as a possessed object. A touch screen no longer names the Esc key; the button that does the same is right there.

### Scenes and speed

- **A faster start**: the app and shared games download about 220 KB less before the first picture. The Timeline's video tools and the code for hair and fur load when a scene or a person uses them.
- **A sky on a big saved scene comes by itself.** It used to give up while the storage was busy and leave the scene black. A sky that arrives late is as bright as one that was there first.
- **New node: Light Flicker** (fire, candle, lantern). Put it on a light or a lantern model; wire a Latch into level to light it and put it out. Everyone sees the same flame.
- No outline is left behind after you deselect while the scene is being saved.
- **Undoing a replaced model** waits while another person is editing it, and a viewer can no longer do it.
- The model check has firmer limits for very large or unusual files.

### For the connected AI

- The AI can do all of this too: give an animal its skeleton from a few named points, make its four-legged clips, set the length of each part's fur, hold a face, set `hairSway` and add a `lightflicker`.
- It can name the film it makes, and knows before it starts that a phone films 20 seconds at most.
- Groups it makes have their pivot in the middle of their members. A call with a wrong field makes nothing and says what to send.
- Asset search finds what matches any of several words, the best match first. A one-sided ground that faces down is named in the answer to a build.
- When it points at a field further down a panel, the panel scrolls to it.
- Wind, rain and storm have a question of their own, and it now says so: an Always for the sky does not cover them. Nothing about what is allowed has changed.

### For module makers

- **Official modules can give your model a face**: `api.setShapes` adds shapes such as a blink to the model you have selected, as one undo step. Everyone in the session sees them, and they save with the scene. `api.holdFace` shows a face, on your screen only or for everyone.

## 2.7.1: Bigger scenes, better hair

### Saving and opening

- **Very large scenes open again**: a scene past about 127 MB in memory could end as an empty scene with no message, because the browser refused to store it as one piece. It is now stored in parts and opens. If opening still fails, a message says so. One saved session that cannot be read no longer hides the others.
- **A big rigged model is never left out of a saved scene**: a model with bones over 12 MB used to be missing from the saved scene, with only a short message. It is now saved with smaller textures, its bones and clips intact, and you are told; the model on screen does not change. When smaller textures do not help, it is saved whole.
- The connected AI can pose and animate a character of any size; one over 12 MB was refused before.

### Long hair

- Long hair looks finer: short fine hairs along the hairline and the parting that thin out, a parting that is a soft strip of skin, and smooth strand edges from a distance.
- Wet long hair joins into thick, curved, pointed locks.
- In the Cinematic view the head under long hair takes the hair's colour and shade, and the highlight takes the hair's colour.
- Long hair swings in its own natural time and calms down after a move. It used to swing twice too fast and could whip itself up.

### Looks and speed

- **Dark areas stay dark with a colour grade**: Brightness / contrast together with Hue / saturation could draw dark parts of the picture white, as dots or whole surfaces. Seen on a Mac and on an NVIDIA graphics card.
- A game with a big node graph runs smoother, most of all on phones: each frame looks only at the nodes and wires that matter to it. In a test game with about 1,200 nodes the graph takes about 40% less of each frame.

### For the connected AI

- **The connected AI judges its work the way you would.** `screenshot {look: true}` draws one sheet with the same four cameras every time, turned with the thing's front: once in the scene's light and once in plain grey, where only the form is left. The answer's `hold` brings back exactly the same cameras after a change.
- **Blind compare**: `screenshot {look: {blind: true}}` with two to four objects shows them as A, B and so on in a hidden order. The AI judges first and asks which is which afterwards.
- **The AI can look at movement.** `screenshot {strip: {seconds, frames}}` takes 2 to 12 pictures over up to 10 seconds from one still camera, with their times, on one sheet. It also says how much each picture changed, and when nothing moved.
- `screenshot {shading: "grey"}` shows any single picture in plain grey.
- A picture of one object alone no longer shows the fur or long hair of the objects it leaves out.

## 2.7.0: Breaking, long hair and fur

### Breaking

- **Things can break.** Turn on Breakable for any solid object or group (Inspector, Breakable), or add a ready-made glass pane, brick wall, stone pillar, wooden gate, crate or vase from Add, Breakable. Hit hard enough while the game runs, it comes apart: glass cracks out from the hit, brick loses bricks, wood splinters along its grain, stone breaks in chunks. What nothing holds up any more falls and breaks up where it lands, and can break what it lands on.
- The hole is a real hole: people, balls and cloth go through it, and what broke the wall flies on with part of its speed. Everyone in the session sees the same pieces come out, someone who joins later too. When the run stops the thing is whole again.
- **Strength**, **Pieces**, **Held by**, the look of the inside, dust, sound and how long the pieces stay are yours to set.
- **Nodes**: **On Break** (at the first hit, at every hit, or when nothing stands any more) and **Break** (all of it, only a place, or whole again).
- The connected AI can set all of it: `breakable.on`, `breakable.like`, `breakable.strength` and the rest.
- The ready-made crate and gate are made of boards, and every board splits along its own length. Rubble that has come to rest stays until its time is over, also when more comes down.
- Breaks look broken: stone and clay break along ragged lines with chipped edges, wood tears into fibres along each board, cracks show as bright lines in the glass that still stands. Dust rolls out low and settles around the rubble.
- The example **Castle Siege** and the ready-made pillar, gate and crate have stone, block and plank surfaces.

### Hair, fur and thick grass

- **Long hair.** Pick Short, Bob, Long, Curly or Spiky under Material in the Inspector and any object grows real strands: they hang, swing when it moves, blow in the scene wind, lie on the head and draw into dark, heavy locks when wet. Length, thickness, curl, hold, volume, colour and how it is combed are sliders.
- **Hair look** for hair that is already modelled (Natural, Silky, Coarse, Fine, Doll): a white and a coloured highlight, strands, and light coming through at the edges, on Standard and Physical materials. Connected AI apps can set all of it.
- Soaked hair and tail bones hang heavier and move less in the wind.
- Long hair costs a known amount: a screen grows it on its biggest few objects (six on a computer, two on a phone, none on a headset yet); the rest keep the hair look. It shows in the Cinematic view and in scene pictures.
- New example **Hair salon**: five turning heads, a dryer and a shower.
- **Fur.** Pick Short coat, Thick fur, Long and shaggy, Plush toy or Rug under Material in the Inspector and any object, imported model or group grows a coat: a dense undercoat with real hairs over it that bend. It follows a walking animal, blows in the scene wind and hangs dark and heavy when wet. An animal made of many parts is one coat; its eyes and claws stay bare.
- **Thick grass.** Lawn and Tall grass cover a ground of any size with blades that stand round wherever you are, on hills too, and move in the same wind.
- Length, thickness, how flat it lies, tufts, how messy it is, shine, colour and a second colour for the tips are sliders. A model can bring its own fur lengths and directions in a `_FUR` vertex attribute.
- Copies of a furry object grow their own coat, and a coat is never part of a save. Each device draws what it can: the full coat on a computer, a simpler one on phones, a painted coat in a headset, and one step less when frames are slow. Reduced motion keeps the coat still. It shows in the Cinematic view and in scene pictures. A hanging cloth or a rope gets the painted coat only. While fur or grass is in view, the soft corner shading (ambient occlusion) is weaker everywhere, because it drew dark dots between thin hairs.
- Add menu, Effects: **Fur ball** and **Tall grass**, ready to try.
- Connected AI apps can set all of it with the fields they already use for objects. In a program that builds a model (build_with_code), `.fur()` marks where hair grows, how long, and which way it lies.
- New example **Highland meadow**: shaggy cattle in tall grass, a wind lever, a rain button and a sun button.

### Games and exports

- **A game can bring its own pause screen.** A HUD button has a new `opens` field (menu, settings, accessibility or help). Put a button that opens the menu on a screen shown while the game is paused, and the Menu button and Esc pause into that screen instead of the app's menu. With someone else in Play the app's menu opens, as before.
- An exported game or play link no longer shows the camera's box and the grid behind its start card, has no Back to editor row, and hides the exit cross where the game menu is offered.
- A game that opens on its own start screen starts at once on a phone, without the start card in front of it. An export with its VR button off never waits for a headset press.
- The full screen button of an exported game now leaves full screen when the page around it (itch.io on a phone) turned it on. The browser shows a short message at that moment.
- Fixed: after leaving Play and pressing Play again, the game's camera was not used. After a pause, moves and swings started by an event came late by the length of the pause. The focus ring no longer shows on a phone before a key or pad is used.
- Fixed: a scene whose only objects are animated models said it was empty and could not be exported.
- An exported game without a VR button no longer shows the exit cross on touch screens: it covered a game's own pause button and led only to a Play button.

### Saving and baking

- **A saved scene always opens again**: a scene with many copies of detailed meshes (a forest of the same tree) could be saved and was then refused with "expands to more than 50 MB of meshes". Such a scene is now written so that it opens.
- **A scene that is too big says so**: a scene file that was refused on opening showed nothing at all, and a save that failed on size gave no reason. Both now say what happened and that your scene did not change. A scene file over 25 MB tells you that it cannot be sent to peers or published.
- **Bake light works on big surfaces**: baking a scene with a large, finely divided ground stopped with "Maximum call stack size exceeded".

### Modules

- **Build effects** can be installed from Browse in the Modules window: objects and whole groups build themselves from cubes, from their own parts or as a hologram, or come apart.
- **For module makers**: `api.sandbox.batch` runs a small function from the scene over many items (up to 10000) in the app's sandbox and gives all their positions, turns, sizes and colours back at once. The function gets numbers and returns numbers, every person in the session sees the same, and a function that is wrong or too slow turns itself off with a reason. See `MODULES.md`.

### Sessions, looks and the connected AI

- **Sky changes from others**: a change of sky, fog, exposure or lights made by someone else in the session shows at most twice a second (once in two seconds with reduced flashing), and the newest one is always the one you end on. While someone else drags a sky slider you see it move in steps.
- **Post effects changes from others**: a change of the scene's post effects made by someone else keeps to the same limit as the sky, shared with it.
- **Physics hand-over**: a running simulation moves to another device only when the device that runs it says so.
- **Undo preview**: when a connected AI previews its own undo or redo and that would bring back a storm, rain or wind, the preview says the real call would refuse.
- **Look changes in Play and on loading**: the same limit now holds where the look is drawn. A Set Look Preset or Set Look node that fires over and over, a scene loaded again and again, and the look of a person you watch change the sky and the post effects at most twice a second (once in two seconds with reduced flashing); the newest one is what you end on. A change you make by hand shows at once, as before.
- **Rain asks each time**: when a connected AI sets rain through the sky tool, you are asked on every call, as for wind and storms. The question says how hard it would rain.
- **Undo that brings a storm back asks first**: when a connected AI presses your Undo or Redo and that would start a storm with lightning, you are asked each time and the question says so.
- **Stop holds during a question**: a destructive call that one agent asked of another no longer runs when its request was stopped or replaced while the owner was still answering.
- **Agent Chat question**: an invited agent whose Chat question could not be shown, because another of its questions was open, asks again later.
- **Cloth tearing**: tears are taken from the device that decides them, and someone playing in another scene no longer starts tearing here.
- **Relief depth**: a surface is drawn no deeper than the Inspector allows, also when a file or another person set a larger depth.
- **Private scenes**: a private restore that is stopped and then declined asks the people in the session for the scene again.
- **Scripts and build programs**: an oversized answer from code made elsewhere is refused, a very long error name is cut, and a texture wrap that cannot be scaled is ignored.
- **Allow once is one call**: when you allow a destructive call that one agent asked of another, a repeat of the same call asks you again.
- **Session clock**: an absurd time or an answer nobody asked for no longer moves the shared clock.

### For contributors

- For contributors: guidance pages for scene panels, My nodes, agent tasks and the Play check.
- Dependencies: SvelteKit 3.5.3, Svelte 5.61, Vite 8.4.4, threlte extras 9.24, three-bvh-csg 0.0.19, N8AO 2.1.2, mediabunny 1.66.8, Lucide 1.94, Playwright 1.66.1 and other tooling.

## 2.6.1: Community library on play pages

- **Community library**: play pages now check the list of kits removed from the library too.

## 2.6.0: Weather, cloth and finer surfaces

### Weather

- **Your scene has wind.** Configure Scene, Wind: pick Breeze, Windy, Strong or Storm, then set how hard it blows, where to and how gusty. New plants, flags, grass you scatter, hair and other jiggle, smoke, rain, snow and confetti move in it together, the gusts roll over a field, washing streams out and lifts, a flag droops in a breeze and stands out in a storm, and everyone in the session sees the same one. Scenes you already have look the same; set an object's wind to scene and it follows too.
- **Fans and wind tunnels**: Add, Effects, Fan or Wind tunnel. Wire a lever to switch one on. In the node editor: Wind Zone (a fan, a tunnel or a blast), Read Wind (for a windmill or a weather vane) and Set Wind (a storm that starts when you say so).
- **The connected AI can set the wind** along with the sky ("make it a stormy night").
- **Fixed: Wind Sway on a single object** bends it from its own foot or pole wherever it stands. Away from the middle of the scene a flag stayed stiff and a post slid sideways.
- **Fixed: two swaying objects in the Cinematic view** each move with their own settings. Two Wind Sways (or two Body Waves) could both be drawn with the settings of one.
- **Rain and wetness** in Configure Scene: rain falls, surfaces turn dark and glossy, puddles gather on level ground, and anything under a roof stays dry. Pick a preset (Damp, Wet street, Downpour) or press Start rain and Stop rain to watch the scene soak and dry. Everyone in the session sees the same.
- **Wetness** on any object with a Standard or Physical material (Inspector, Material), and three nodes: Set Rain, Wetness, and Wet Zone (a fire keeps the ground round it dry, a sprinkler wets it). Connected AI apps can set all of it too.
- **Puddles mirror the scene** on a computer: lit windows, neon and lamps show in standing water and draw out into long lines on wet stone. Nearby lamps light the falling rain, splashes throw up small drops, and water drips off roof edges.
- **Rain in the Cinematic view**: wet surfaces, puddles and the falling rain are drawn there too.
- **New example scene: Night street in the rain**, an old town street with neon lettering, a dry spot under the awning and another by the fire.
- **Storms**: Configure Scene has a Storm section with Distant, Rolling and Violent presets: storm clouds, branching lightning, light that falls on the scene from the strike, and thunder that arrives later the farther away it is. Everyone in the session sees the same strikes, people who join later included. The Lightning, Set Storm and On Lightning nodes put it in a game, and the AI can set it with the sky.
- **Flashing lights are limited for everyone**: lightning and the Screen Flash node never flash more than twice in one second. Settings, Accessibility, Flashing lights turns them into a slow, soft glow, and follows your reduced motion setting by default.

### Cloth and ropes

- **Cloth.** Add, Cloth and rope: a flag, a curtain, an awning, a cape, a tablecloth, a sail or a banner that hangs, folds and moves in the scene's wind. Or turn any plane or mesh into cloth in the Inspector: pick silk, cotton, canvas, leather or rubber, choose which edge holds it or click the points yourself, gather it like a curtain, fasten it to a figure or one of its bones. It lies on tables and people walk through it. Light comes through thin cloth, so a sail glows with the sun behind it. Everyone sees it hang from the same place in the same wind; the small folds are each device's own, and cloth does not push things.
- **Ropes, cables and chains.** Tie each end to an object, set the length and it sags and swings. Turn on Holds weight and it carries what hangs on it while the simulation runs. A cable that never swings costs nothing.
- **Cloth and ropes in the node editor.** Hold Cloth drops a curtain or lets it blow harder, Rope Length is a winch, Read Rope says how taut a rope is.
- **The connected AI can make and change them** ("hang a red silk flag from the mast and tie the boat to the pier").
- **Cloth can tear.** Turn on Tears for a cloth (Inspector, Cloth) and it gives way while the game runs: pulled too hard by a gale, hit by something heavy, or cut by an object you pick as its blade. Weak seams give first, torn edges are ragged with loose threads, and everyone in the session sees the same tear in the same place, someone who joins later too. When the run stops the cloth is whole again.
- **Torn already**: a slider for rags and holes a cloth is made with, for old banners and pirate flags.
- **Nodes**: **On Tear** (when it starts to tear, at each new tear, or when a piece comes off) and **Tear Cloth**.
- The connected AI can set all of it: `cloth.tear`, `cloth.tearStrength`, `cloth.tearSeam`, `cloth.tearBlade`, `cloth.tearWorn`, `cloth.tearFray`.
- **Cloth looks like cloth up close.** You see its weave and uneven yarns, creases that run from its pins and from the ends of its tears the way it is pulled, and light coming through from behind. A torn edge runs clean for a stretch, then frays into its own yarns. It goes with the fabric: silk is fine and lets light through, canvas is coarse. Leather and rubber have no weave.

### Surfaces and modelling

- **Deep relief**: a height picture drawn as real depth. Stones stand out of a flat face, hide each other and shade each other, with ten ready surfaces (cobbles, bricks, stone blocks, rough stone, planks, roof tiles, cracked earth, metal panels, hexagon tiles, carved stone), or a height made from a normal map or a picture. In the Inspector under Material, Maps, Height; a **Relief Depth** node moves it, and a connected AI can put it on. In the rain, water stands flat in the gaps and the stones rise out of it.
- **Soft shading where parts meet**: a connected AI can bake contact shading into a whole model's vertex colours. It needs no UVs and keeps tiled textures. Baking an AO map can now count the objects around it too.
- **Fine relief**: a connected AI can give a surface a weave, wood grain, leather, stone, hammered, brushed or gritty structure, sized in real metres.
- **Cloth that settles**: a connected AI can let a cloth mesh fall onto what is below it, or hang it from its corners, top edge or chosen points. It keeps the folds as an ordinary mesh.
- **Paint by rule: Contact and Uneven**: Contact paints where an object touches others, Uneven breaks the paint into patches so wear does not look like an outline.
- **Vertex colours keep their transparency** when an imported model is painted, on every device in the session.
- **A light inside a group is picked with its group**: a click on a lit lantern took only the light in it, so a drag left the light behind. The first click now selects the whole lantern; click the same spot again, or Alt+click, to reach the light. A light on a locked layer can no longer be picked in the view.

### Build with a program, and the connected AI

- **Build with a program**: a connected AI app can send a short program that computes one detailed object (bevels, cloth, wood grain, cut-outs, lettering, many small parts). You are asked before every run and can open the whole program on the question; it runs shut off from the page and the network and becomes one model in one undo step.
- **Studio light for an AI's screenshot**: `shading: "studio"` shows an object in neutral light on a plain backdrop; the scene is not changed.
- **Undo of large models**: deleting a large model can be undone (it was refused over 5 MB before), and it comes back for everyone in the session.
- **Groups inside a group** arrive in their right place for people who join and after an undo.
- **Open questions stay in the bell**: newer notices no longer push out a question that waits for your answer.
- **Autosave**: a model that comes back by undo or redo is saved again within seconds.
- **Finer surfaces in Build with a program**: a program can wear down edges, put dirt in corners and grime where parts touch, give a material a fine weave, grain, leather or stone structure, let cloth settle on what is below it, and shade the places where parts meet.
- **Simple or detailed**: the connected AI is told when plain shapes are the right choice and when a detailed program is, and to look at its work from several sides.
- **Change with AI in Edit Mesh**: pick faces, edges or vertices and press **Change with AI…**. The Assistant opens with the request started, so you only say what to change; the rest of the object stays as it is. A connected AI app sees the pick too.
- **Fix**: a message in plain words (for example after opening a template) no longer shows a line of code under it.
- **Fix**: after an edit in Edit Mesh, a connected AI is no longer told that the editor's own wireframe was added or removed.
- **What you do while an AI app waits for your answer is your own undo step**: with a question open (a new sky, a light bake, opening a scene), your edits used to join the app's step, so taking back the app's change took yours back too. They now stand on their own, Undo reaches them at once, and a question nobody answers leaves no step with the app's name.
- **Too many open questions is no longer reported as a No**: with three questions of a connected AI app still open, the next one is not shown. The app was told that the host said no, and had to wait before it could ask to run a program. It now hears that the earlier questions are still open and which ones they are. The limit of three has not changed.
- **An AI's screenshot with post effects shows the scene again**: it came out black, although the answer said the effects were applied. Ambient occlusion is in the picture now too.
- **A light an AI adds stands where it was put for everyone**: a light placed and given its brightness in one step appeared at the middle of the scene for the other people in the session, so a lantern's glow stayed away from the lantern when it moved.
- **A deleted object no longer freezes another one**: when a connected AI deleted something, the group it had just made could stay locked, and physics then left that group hanging still in every later run. Deleting, undoing or leaving Play now keeps the locks exactly as they were. If a run leaves an object still because someone else has it selected, the AI's answer says which one.
- **Node values are checked for a connected AI**: when it sets a value a flow node cannot take (text for a number, a colour that is none, a number outside its limits), nothing of that node is written and it is told why. A setting name the node does not have is named, with the nearest real one.
- **Module authors**: `hardMin` / `hardMax` on a control, settings without a control described in `dataDocs`, and an optional `def.validate(patch, data)` that returns the reasons a value is refused (`MODULES.md`).

### Questions, kits and code by other people

- **Community library, the Add card shows all of a kit's code.** Scripts that sit inside a kit's objects (Script nodes, behaviours, HUD code) are now listed under View code and counted in the "Inside:" line, for example "Inside: 3 scripts, 12 objects." A kit with more code than the card can list in full is not added.
- **A kit's code stays the kit's.** Code that belongs to a kit you added always runs in that kit's own sandbox, also when the same text was saved on this device before you added the kit.
- **Code your AI app writes** counts as made on this device only in a scene that holds no code by other people and when the AI has not read the community library in this tab. Otherwise it runs like code from someone else until you edit and save it yourself.
- **Shared code editor:** when someone else typed into a code tab you both have open, your Save keeps the text but does not count it as made on this device. Your next own edit and Save does.
- **Custom HUD elements** are clipped to their own box in every case.
- **Questions from an AI app** (Allow, Always, This time, Allow everything) take a press 0.7 seconds after they are in view, so a click already on its way cannot answer one. The same holds for their copies in the notification list and the Connect drawer, and for a few questions other people or a game can raise (control of an object, travel to another scene, a project download).
- **Scene panels, a script your AI app writes** in a scene that holds panels or code by other people stays off until you press Allow in the panel.
- **Scene panels, Allow** counts for the panel as it has been on your screen for a moment. A change that arrives just before your press is not allowed by it. The Allow button is off for that moment.
- **AI assistant threads:** messages relayed to a late joiner are taken from the host; other people's copies count only for what they wrote themselves. A viewer's Stop is not shown as a stop.
- **Join requests** wait like questions do: View only, Editor access and Approve on a request card take a press 0.7 seconds after the card is in view (the toast and the Connect drawer). Admit in the Play menu and yes on the VR card count once the request has been shown for that long. Reject answers at once.
- **The offer to download other people's files** takes a press 0.7 seconds after it first shows.
- **A question that shows a program:** opening "Show the program" does not make its buttons wait a second time.
- **A question or request whose buttons move while they still wait** (another notice came or went above it) starts its wait again where it now is.
- **Community library**: a kit that was removed from the library is recognised more reliably in scenes, when you add a kit and on play pages.

### Camera

- **Camera moves in the Timeline**: the new Camera move button makes a finished shot of what you selected: Push in, Pull back, Orbit, Rise up or Follow. Set the length, the easing and how far the orbit goes; the shot lands at the playhead as normal keys you can edit, and one undo takes it away.
- **Better camera moves from the AI**: an orbit now travels on a true circle and can go all the way round, Rise up is a new move, and Follow really travels with a subject that moves in the same shot.
- **Timeline ▸ + Track** lists the selected object's properties again; it always said to select an object first.
- **Your own camera moves**: animate a camera once in the Timeline, pick its shot and press Save as my move. The move then waits in Camera move, under My moves, and fits itself to the size of any object you select, from the side you see. It makes a normal shot with keys you can edit, and one undo takes it away.
- **Camera moves are files in your Library** (the Camera moves folder), so you can share them, keep them in a project and rename or delete them. The AI can use them by name in a shot list.
- **Joining a scene opens on its opening view**: when the author, or a connected AI, has chosen where a scene opens, a guest who joins by link now starts there too, not only someone who opens the file. If you already moved your camera, it stays, and **Back to start view** takes you there.

### Physics, scripts and speed

- **The physics engine is up to date (Rapier 0.21).** Fast things no longer fly through thin walls that stay put, even with **Continuous collision** off, bouncy things bounce evenly, and stacks stand steadier. Walking, riding on turning platforms, joints and sliding feel as before.
- **Scripts keep to their time limit**: a script in a scene that works for too long is stopped after a fraction of a second whatever it is busy with, and the scene goes on. The Script node's loop limit counts every loop.
- **Play and the editor start with a smaller download.** The picture the anti-aliasing effect needs now loads with the first scene that uses it, and notes meant for developers no longer ship inside the shaders.
- **Play starts with a little less to download**: the code for Convert to mesh now loads the first time you use it.
- **Motion keeps going while the scene is saved.** An object moved by the Timeline, a motion clip or a constraint no longer jumps to its starting place when autosave writes the scene.
- **Autosave keeps the pose you authored.** With a clip or the Timeline playing, the saved copy could hold a moment of the movement, a half-faded material or a dimmed light. It now always holds the pose, look and light you set.
- The node reference on the docs site lists every node again; the script that builds it no longer skips some of them.

## 2.5.3: Private scenes, scene code and cleaner exports

- **A scene you edit privately** is handled more reliably by Restore previous session, saved sessions and checkpoints.
- **Scene code that uses too much memory is stopped**, with a notice that says so. The memory it took is given back, and the other scripts, HUD elements and behaviours go on.
- **Solid 3D text in exported files**: a .glb or .gltf export now carries the letters of solid 3D text; it carried only an empty stand-in. Text the AI names now keeps that name on every device (it read "Text" there).
- **A texture used on many objects is stored once in an exported file**: a picture or pattern on several objects was written into the .glb once per object, so a scene with one pattern on every plank could come out hundreds of MB.
- **Smaller GLB files**: meshes built or edited in the app are written with shared corners when you export a .glb or .gltf, about a third fewer vertices for a typical shape. The scene looks the same.
- **Copies keep a texture set a moment before**: a copy made right after a picture or pattern was put on an object (often by the AI) could stay white on other devices and in their exports.
- **Convert to mesh keeps vertex colours**: shapes coloured per corner (as the AI often colours them) no longer turn black when merged into one mesh.

## 2.5.2: Steadier saves and scene changes

- **Moving things no longer jump while the scene is saved**: during the automatic save, animated objects went back to their start place for a moment, in the picture and for the physics, so a platform could leave you and things on it could be thrown. They keep moving now, and the saved scene still holds their start place.
- **A scene you save is in the project at once**, also when the page is reloaded right after the save.
- **Characters moved by a script** no longer keep a bent pose after the scene is saved automatically.
- **Shapes the AI builds land where it put them for everyone**: a mesh the AI made with a position or a turn sat in the middle of the scene on every other device, and in their saves and exports, while the AI's own view showed it in place.
- **A scene keeps its own ground colour** when it is opened again or shared. Since 2.3.0 it was lost on every load.
- **Scene changes**: leaving a scene you edit privately, opening a project file over one, and changing scenes while files are being sent in a session are handled more reliably.
- **A second scan placed right after a first one** reaches everyone in the session.
- **A menu opened by holding a finger** no longer opens a submenu by itself under the finger.
- **The HUD editor shows text in the font the game uses**, so a label that fits in the game is not cut off in the editor.

## 2.5.1: Scripts carry on when one goes wrong

- **Scripts**: when one script in a scene goes badly wrong, the other scripts, HUD elements and behaviours now carry on with their state. The script that caused it stops, with a notice on its node.

## 2.5.0: Agents that work together, a community library and safer reconnects

### Agents that work together

- **AI apps can follow a task they hand to an agent**: `show {action: "say", say: {to, text}}` now answers a `taskId` (and takes `target`, the object the task is about), and `status {delegated: taskId}` says how that task goes (sent, working, asked, done, stopped, left) with the agent's latest line. Only the app that handed the task over can read it. A viewer cannot hand tasks over, an agent that is away is refused as not listening, and an app keeps at most 5 open tasks. `status {users: true}` rows for agents now say whether the agent takes tasks (listening, working or away).
- **Let an agent take tasks without asking**: on the AI agent tab of Invite, an Edit invite has a switch "Let my AI apps give this agent tasks without asking me" (off by default, this session only, kept in this tab only). With it on, your own AI apps hand that agent tasks with no question; another person's AI apps still ask them, viewers still cannot, and only the first agent that joined by that invite counts. Each task may swap the model of the one object it names, once (the same object at most once in 10 minutes, at most 5 swaps in 10 minutes); you are still asked before anything else is removed or replaced. "Ask again" on the invite's row in Users, Revoke, or a reload turns it off.
- **An agent can swap in the model it made**: `import_asset {path or data, replace: "<object uuid>"}` files the model into the Library and replaces the model of that object in place, the way Replace model does: the object keeps its uuid, name, place, flows and physics, and one undo puts the old model back. A task the host's own AI app hands over about one object (`target`) covers one such replace of that object without a further question; another person's AI app, a second replace, another object, or anything else that removes work still asks.
- **Import**: a spec file that is not JSON is refused without quoting it.
- **Passing a request that reads as risky to an agent asks you first**: when the task your AI app hands an agent uses plain English words for removing or undoing work, or for changing what is on your screen (open a form, move your view, publish), you see the task and answer This time or No. This is a check of the words in the task, not of what the agent will do: a task worded another way, or in another language, goes out without this question, and the agent's own question before it removes or replaces work stays as it is. Always and the "give this agent tasks without asking me" switch do not cover such a task, and Allow everything still asks while it asks before removing things; a No is for that task only. The question shows the whole task. An agent that another agent asks to open a tool window on your screen waits for the host's Allow once, as it already does before it removes work. What an agent reads from your AI app is marked with your name and "via their AI app".
- **Stop one task of an agent**: the Activity tab lists each open task of an agent under its row, with who asked and its own Stop task button. Stopping one task leaves the agent's other tasks running; Stop and Stop all still end everything.
- **A watch outlives its bridge**: `theprototype-agent watch inbox` and `watch file` wait for the bridge to start again (up to 30 minutes), print `reconnected` and go on; `--once` ends the watch when the bridge stops. The answer to `connect` reminds a restarted agent to read its team note again.
- **Busy markers (agents that work together)**: when an AI agent works on an object, everyone sees it marked: an outline, a label saying which agent is building it, its latest status and progress. Selecting it asks first ("Edit anyway?"), and other agents leave it alone until the work ends. A task handed to another agent marks its object while that agent works on it, and the label follows the agent's latest line. The object menu has Cancel; a marker that fails says why (the agent left, timed out, cancelled) with Keep block-out and Retry. Screen readers hear the label when it changes. Cancel on another agent's marker stays cancelled; a marker holds an object for at most an hour on your screen; Edit anyway also lets your own AI apps edit it; a model swap is refused on an object another agent is building. AI: `update_objects` takes `busy: {label, progress, status}`, `{failed}` or `false` for the agent's own markers.
- **Busy markers keep a person's answer**: a Cancel or an Edit anyway on another page's busy marker now holds when that marker leaves and comes straight back, and the one hour limit of a marker counts across such a return. A marker that was gone for ten minutes is a new one.
- **Only a handed-over task marks its object**: an agent marks an object busy for a task only when the task was handed over by a person's AI app; an ordinary message to the agent marks nothing.
- **Agents and roles**: an agent keeps the role of the person who asked while it works on their request, also when it hands part of the work to another agent.

### Community library

- **Community library**: add kits other people published (a node, a system such as a door or a race kit, or a whole scene) from Templates ▸ Community, the node palette's Community group or theprototype.app/community. Every Add asks you on its own card, every time; a kit's code runs in the sandbox and cannot read your files, your account or the network. In 2.5.0 the ThePrototype team publishes the kits; publishing for everyone follows in a 2.5 update.
- **Community library, in the app**: with a cloud plugin that offers it, Templates > Community has the chips Scenes / Systems / Nodes, and the node palette has a Community group. A kit's listing shows its author, licence, versions, pictures, what is inside, what it needs and its readme, with Add to scene, Add to My nodes or Open, and Report. Everything in a listing is shown as plain text, and a readme link opens only https addresses and shows where it goes. Adding always asks you first.
- **Fix**: What's new no longer lets a quote in a link address break out of the link.
- Add a kit from the community library: Add fetches the published version, checks the file against its published fingerprint and owner, and shows a card that says who made it, what is inside and what its code can reach. Nothing is stored before you press Add, and Add is one undo step. The card answers only your own press: no setting, no voice answer and no AI can answer it, and an AI can only suggest a kit. A kit link opens its listing, never the card. When someone in your session adds a kit, your device names it from the library itself.
- **Community library for your AI**: a connected AI app can search the community library and read a kit's listing and readme, once you say so. It asks on a card of its own ("For this session" or "Not now"), listed in Settings ▸ Privacy with Revoke; there is no Always, and "Allow everything" does not cover it. The AI gets names, summaries and readmes as plain text marked as written by other people, never a kit's code. It can suggest a kit, but adding one is always your own press on the install card.
- Code from other people runs apart. Scripts, behaviours and HUD code that were not written on this device (from someone in your session, a file, a play link or a kit) run in their own small sandbox: they reach only what this scene allows, keep their saved values in their own space, and get a time budget. Code that uses too much time is paused, with a Resume button, and the scene keeps its frame rate. Keys and HUD drawing from such code work in Play only. Scenes from the app's own templates count as made here.
- A kit you add runs on its own. Its code gets its own sandbox, saved values and time budget, and it sees only the objects it placed. Saving a kit's code without changing it does not make it yours. If a kit is taken down while its card is open, Add stops and nothing is written.
- Community library: a scene that holds code the community library has taken down is checked when it opens, when you join a session and on play pages. That code is paused with the note "This kit was removed from the community library". In the editor you can choose Keep running; on play pages it does not start.
- **Community library, the kit file format (`.tpkit`).** The groundwork for sharing nodes, systems and scenes: one file reads, checks and packs a kit. A kit is the same kind of zip as a scene file (`session.json` and `assets/` by content hash, plus `bundle.json`), written and unpacked by the same zip library. A kit is refused when it holds anything that could run outside the scene sandbox or fetch from the network, when a file is not the type its name says, when a picture, model or sound is over the limits, or when its contents do not match what it says is inside. A scan finds keys, invite links and personal data before a publish. Node ids that start with `by-` are reserved for published nodes.
- The community library works by keyboard, screen reader and touch. Opening a kit moves the keyboard into its listing, and Back returns to the kit you came from. A screen reader hears the whole install card and its answers when it appears, and the kit's pictures and code can be scrolled by keyboard. On a touch screen, folded or unfolded, the library's chips and buttons, the install card's buttons, the paused-code notice's Resume and Dismiss, and the node palette's Community button all take a full finger press.
- **Community library (docs)**: new docs pages [Community library](https://docs.theprototype.app/community-library/) (find a kit, the Add card, what a kit's code may do, reporting) and [Publish a kit](https://docs.theprototype.app/publish-a-kit/) (the checks, licences, limits, versions that never change); OPEN-CORE.md describes the library provider and the `.tpkit` format, NODES.md the `by-` ids of published nodes.

### Modelling

- **Booleans no longer freeze the page**: Union, Subtract and Intersect now cut in the background. A cut that takes longer than a moment shows what it is doing ("Subtract is working: cutting (3 of 4)") with a Cancel button, and you can keep looking around while it runs. If one of the two shapes is moved or edited before the cut lands, nothing is replaced and a toast says to run it again.
- **Mesh booleans module (Manifold)**: a new official module gives the Boolean tool an engine whose result is always a closed mesh. The first time you run a boolean the app asks "Load the Mesh booleans module?" (Load or Not now; Modules has "Load official modules when a tool needs them": Ask or Always). Without it the built-in boolean works as before. A connected AI asks you before it loads the module (Allow once, Always for official modules, Allow everything, No; Settings, AI: "Load official modules"), and its answer says which engine cut.
- **Module authors**: `api.registerBooleanBackend(key, label, load)` supplies the evaluate step of the Boolean tool; the app keeps its own checks before and its clean-up after.
- **Booleans on very big shapes stop instead of freezing the page**: when the background cut breaks (often because the shapes are too big for the device's memory), shapes over 50,000 triangles together are no longer cut again on the page itself, where there is no Cancel; the tool says they are too big. Smaller shapes still finish as before.
- **Booleans check the scene again after the Mesh booleans module loads**: a shape removed, locked or opened for editing while the module was loading is no longer cut.
- **Parametric parts edit step by step.** Inspector ▸ Model shows each recipe step of a parametric part as a card with its sliders, and buttons to move a step up or down, switch it off, remove it or add a new step (bevel, subsurf, shell, inset, array, cut, union). A slider shows the change while you drag and saves it as one undo step when you let go.
- **Drag handles on parametric parts.** Handles in Inspector ▸ Model puts dots on the part in the viewport: drag one to change the shape's width, height, depth or radius. Esc puts it back.
- **Modules can add controls to an object.** `api.registerObjectControls` gives a module sliders, toggles and buttons in Inspector ▸ Model and drag handles in the viewport (MODULES.md).
- **Recipe edits keep your hand work.** When a part's mesh was edited by hand, or objects sit parented under it, a slider, handle or recipe change asks once before rebuilding it (the AI passes `force: true`). A change that fails puts the preview back and says why; the controls are off while someone else holds the part or the simulation runs.
- **Bigger meshes edit in VR**: measured on a Quest 3, the face edit limit is now 5000 triangles (was 2500) and the vertex edit limit 1600 vertices (was 800), so denser models open in Edit Mesh in the headset and on desktop. A device that still holds the old default moves to the new one; a limit you picked yourself in Settings > VR stays.
- **Paint by rule**: paint a whole object in one go, on the same paint layer the brush paints. **Edges** paints along its outer edges (worn paint, rust), **Cavity** into its inner corners (dirt, grime), **Top** the faces that look up (snow, dust). In the UV editor's Paint panel, **Paint by rule** uses the brush colour (or value), channel and opacity, with a **Rule width**; it is one undo step and everyone in the session sees the result. A mesh without clean UVs gets vertex colours, as the brush does. Only edges inside the one mesh count, not where it touches another object.
- **For AI agents**: `set_look {action: "paint"}` (`paint_by_rule`) paints by rule: `rule` edges, cavity or top, `color` (or `channel` + `value`), `width` in metres, `angle`, `hardness`, `opacity`; a shared material is answered by `shared`, never a dialog. It answers how much was painted, or why nothing was.
- **Spread out and Pull in (an exploded view)**: select a group, or two or more objects, and Inspector > Tidy > **Spread out** moves the parts apart from their common centre so you can see how a model fits together; **Pull in** brings them back by the same amount. **Spread by** sets how far (1.5 = each part one and a half times as far out). It only moves the parts, as one undo step that everyone in the session sees.
- **AI**: `update_objects {uuid: <group>, spread: 2}` spreads a group's parts (0.5 pulls them in, 0.1 to 10); the answer says how many parts moved.
- **Randomise leaves held objects alone**: Inspector > Tidy > **Randomise** no longer moves an object someone else in the session is holding (dragging or editing it, or a part inside it); the message says how many stayed put.
- **AI**: `update_objects` now says which fields it did not use. A field it does not know (a typo such as `Visible`, or a field from another tool) is named in the answer's `ignored`, with the close spelling when there is one; the known fields in the same row still apply. A row with only unknown fields changes nothing and says so.
- **AI character motions**: the connected AI can now make a character move, not only hold a pose. `animate_parts {action: "motion"}` takes keys over time with the same joint words as a pose (`{t: 0.4, joints: {rightLowerArm: [0, 0, 30]}}`), so "make Ana wave", "nod twice" or "a small jump" become one clip on the character. Each key starts from the key before it, and the move between two keys is smooth by default (linear, ease-in, ease-out or stepped on request). Up to 40 keys and 20 seconds.
- The motion is one clip in the Animation panel (default name "Motion"), saved with the scene and played on every device in the room; like a pose it fits any humanoid character. Asking again on the same clip changes the keys at the times named and keeps the rest; one wrong joint name in any key changes nothing. One undo step per call.

### Saving, restoring and reconnecting

- **Reconnect keeps the newest copy.** When the link between two people drops for a few seconds and both go on working, each object now ends on both screens as the copy that was changed last, and an object removed meanwhile stays removed. Before, the two sides swapped copies: your change went to the other person while their old copy came back to you.
- **A host that reloads gets the session's scene, not an older autosave.** When the host's page comes back and restores a copy from before the guests' latest changes, the guests' newer objects replace it and what they removed stays removed.
- **A host that reloads while only an AI is connected gets its scene back.** The AI's page now hands the scene to its own host when the host's page comes back empty. Before, the scene stayed on the AI's page alone.
- **Save on host never writes an empty file for a full scene.** If the host's page holds no objects while the asking page does, the save is refused and says why, also for the AI's `scene` save.
- **An AI edit made while its link to the host was away is no longer undone when the link comes back**: the host keeps whichever copy of each object was changed last, takes the AI's newer ones back from the AI's page (only objects the AI changed itself, only in the same scene, judged by the host as any edit), and both pages end the same.
- **Reconnects keep your newer copy in big scenes and after painting**: a page now remembers when it last changed each object for far more objects (8192, was 512), so after a short drop in a large scene your earlier change is not traded for a peer's older copy; paint strokes on an object now count as a change of it too.
- **Save on the host waits for a half-restored scene**: a save asked of a host whose page holds under half of the objects on your page (a reload still getting the scene back) is refused with the reason, where before only a host holding none was.
- **Restore after a reload keeps the session's newer settings**: a host that reloads and presses Restore while others are still connected no longer rolls the room's sky, look, physics or sound patch back to its older draft. Each of those comes back only when the draft's copy is newer than the session's. Alone, Restore puts everything back as before.
- **A host page that comes back without the scene is told when a view-only person still has it**: view-only people cannot send the scene back, so after a reload that lost it the host is now told to restore its last version in Version history before saving (unless it cleared on purpose) instead of an empty scene that a save would keep.
- **The restore point keeps an earlier copy**: the session copy a reload offers to restore was a single copy, so one edit made before you answered the restore question replaced it. The copy from before is now kept as well: the restore question names it and has a **Restore earlier copy** button, and Manage storage lists it as "Earlier restore point". A smaller copy does not push a larger earlier one out for a week.
- **Autosave no longer writes a broken restore point**: when the scene could not be exported, or the app was put away while a scene was still loading, the restore point could be replaced by one with no objects or half the scene. The good copy now stays, autosave says when it could not write, and it tries again.
- **Restoring an earlier version asks before it replaces unsaved work**: Version history keeps the scene on screen as a version first. Where it cannot (a private scene, a scene opened from a file, a guest) it now asks, with the same Save and open / Open anyway question as opening any scene. The connected AI's restore stops and says the scene needs saving first.
- **The Library list is safer with two tabs open**: when two tabs of the app save to the Library, each save now keeps what the other tab added, renamed or removed, instead of the last tab to save replacing the whole list. The same holds for scene versions in the project.
- **A Library list that could not be read is never written over**: if the browser storage was slow or unavailable at start, the app now reads it again later instead of saving a nearly empty list over your files. A save the Library could not record says so, tries again, and keeps old scene versions until it lands.
- **An older tab no longer replaces a newer recovery copy**: a tab left open in the background does not write its older scene over the crash-recovery copy of a newer change made in another tab.
- **Open project keeps your Explorer if the open fails**: the old library is removed only after the project file's contents are in. A file that cannot be restored (for example when storage is full) leaves the Explorer exactly as it was and says so, where before it was emptied first.
- **Sessions**: two music or environment changes made in the same instant (one gesture) both reach the other people now; the second one was dropped on their side.
- Shared settings stay in step when a peer's clock runs far ahead.
- A multi-object edit is checked item by item exactly like a single edit, and shared documents (project, game variables, chats, sequences, animation, HUD values) stay in step when a peer's clock runs far ahead.
- "Require approval to join" now also asks before a guest who reloads comes back, and a guest who came in by an invite link comes back by itself only while that invite is still valid.
- In the AI assistant, only an agent's own terminal lines are shown and read as terminal lines.
- System lines from other people in a session are counted like chat lines.

### Sessions, files and scenes

- **My files in a scene: Only ones I added or shared**: a new choice in Settings, Connection, Session, for when you host people you do not know (a class, an open session). A file of yours goes to the session because the scene uses it only when it was in the scene before guests joined, or you shared it. If an Editor makes the scene use another file of yours, it stays with you and you are asked: Share or Keep private. A file the scene only points at is not pushed to the session either. The default, "Any the scene uses", works as before. The Editor role's sentence follows your choice wherever the role is given. "Only people in that scene" is now also kept when a file request is checked a second time.
- "My files in a scene: Only ones I added or shared" remembers your answers after a reload, and a saved or exported scene file holds only the files you let leave. You are told which files were left out.
- A scene file opened from disk no longer counts a Library scene with the same name as its own file.
- The assistant asks before it loads the Navigation module for an enemy ("Let APP load the Navigation module?").
- Outside Play, a Travel node (or a Levels kit hop) no longer opens another scene by itself: a card asks "The game wants to go to SCENE" with Go and Stay. Stay, or no answer, keeps your scene open. In a Play you start yourself nothing changes.
- A scene panel press changes exactly the objects it named when it started: two objects that share a name no longer confuse a press that removes or moves several things.
- When your AI starts Play or runs a Play check, a Travel node does not open another scene: your open scene stays, and the AI is told which scene the game asked for. In your own Play, Travel works as before.
- A Travel node that leaves a scene with unsaved work on your device keeps a copy in Sessions first ("Backup before ...").
- Save project as a file from your AI always waits for your press on Download, at every AI trust level.
- Scene panels keep syncing for everyone after an edit that arrived with a clock far in the future.
- Under "This project", the people who join see only the names of that project's scenes, not the other scenes on your device.
- **Scene code runs in a tighter sandbox**: scripts, behaviours, panel scripts and custom HUD elements can only call what the app hands them, by its exact name. Script nodes share one sealed environment: a script cannot change a built-in (`Math`, `Array`, `THREE` and the rest) or the app's helpers for the scripts after it, and cannot keep values on `globalThis` (keep them in the node's data or on the object). Giving an object or an array its own method of the same name as a built-in one still works. A script that recurses without end now gets an error it can catch, and the scripts after it keep running. AI: no change.

### AI apps

- **Claude can draw lines over your screen**: a guide mark of the new kind path is a hand-drawn line, with an arrow head and a few words at its end if Claude wants them. It can underline or circle buttons and rows on your panels and menus (never over a permission or trust control), and the line follows its control when the panel moves. Like every guide mark it is on your screen only, takes no clicks, hides under question cards and dialogs, and ends with Clear, Esc or the Guide marks switch in Settings ▸ Privacy; it is never sent, saved, recorded or exported. Connected apps: show guide_marks takes kind "path" with points and head.
- Connected AI: the AI can now offer to open a project file (.tp) from your device. You always get a card first, and Choose file opens your own file picker. The file you pick still asks Open project before it replaces anything, and the AI never sees the file.
- **Connected AI**: when no row of an update applies (a bone of a rigged character, a locked object), the error answer now also carries each row's fields (the character, the joint to pose, denied), not only the words.
- **Remove nodes from My nodes**: right-click one of My nodes in the node palette for **Remove from My nodes** (every saved version) or **Delete old versions** (keeps the newest). Each asks you once before anything leaves your account. Scenes that use the node keep their own copy, so a saved scene still loads and runs. The AI can only offer it: a card on your screen asks, and only your press removes anything. AI: `update_flow_nodes` takes `remove_from_my_nodes: {id, old_versions}` (prepare only).

### Easier to use

- **Fly mode: Esc goes back, Enter keeps**: in fly mode (Shift+F), Esc now cancels the flight and puts the camera back exactly where it was when fly mode started. Enter, Shift+F or a click keep the new view. Switching tab or window while flying keeps the view too. The fly chip says which is which.
- **Main menu on a landscape phone**: on a short window (500 px tall or less) with the Connect bar docked, the main menu now opens from the top bar over the Connect bar, so its Settings row no longer covers the + button in the bottom-left corner.
- **Chat file menu in the Explorer**: a chat's card in the Chats folder has the same "Download as" submenu as its menu in History (Chat file (.tpchat), Markdown (.md)), and its last row is now "Delete".
- **Easier to use by keyboard, screen reader and touch**: when an AI asks first, a screen reader now hears the answers too, not only the question. The Scene panels list takes the keyboard when you open it, Escape closes it and you are back where you were. On a touch screen the AI question's Dismiss, the Bypass on badge and every button in the Scene panels list and in a scene panel's title bar take a full finger press.
- **More of the app by keyboard and touch**: the node palette is one stop for Tab; the arrow keys move between nodes and Enter adds the one in focus, as a tap does. A screen reader now reads each node as a button (My nodes included). On a touch screen every icon button in a tool window's title bar, the Clear on an AI's guide marks and the Inspector's Tidy buttons (Spread out, Pull in and the rest) take a full finger press, on an unfolded phone too.

### Under the hood

- **Network code, behaviour unchanged**: the rules that pick one peer to decide something (who keeps the physics world, who takes it over, who runs a game round, who writes shared text, who transcribes captions) now share one helper, so every feature that chooses a peer chooses the same way. Requests an AI agent sends to the host (a mesh job, the simulation) wait for the answer through one shared helper too.
- **Network code, behaviour unchanged**: shared documents that come as a named set (shader graphs, HUDs, timeline sequences) and the scene-wide settings that hold one value each (environment, music, sound edits, scene physics, look, baked light, music transport, sound patch) now replicate through two shared helpers, so a newcomer joining a session receives them the same way everywhere.
- Clean-up with no change in the app: every message for one peer now leaves through one send function, with a check that keeps it that way. The wire panel's outbound counts now include replies and handshake lines.
- Clean-up with no change in the app: what a peer states and asks when a link opens (join, heal, the objects reply) is built from one ordered list, and a new suite pins that order.
- Clean-up with no change in the app: the peer connection code is split into five parts (links, the answer to an incoming dial, the receive checks, the appliers, the handshake); the order of the receive checks is unchanged.
- **Cleaner wording**: app messages, Settings search rows and the AI tool descriptions no longer use em dashes (a colon, comma or brackets instead). No behaviour changed.
- **Dependency**: the `semver` copy pulled in by the image tools moves to 7.8.6 (a fix for slow parsing of crafted version ranges).
- Test health with no change in the app: a split battery keeps 14 suites that only fail on a Mac (its shortcut names, keyboard focus and a busier desk) on the PC, each with its reason. The official module suites mark their stand-in sections as dev only instead of failing on a built app or the live site. Two noisy rows (a peer's received head height, the extruded text build time) wait for a settled value or measure once more before they judge.

## 2.4.0: Scene panels, My nodes and an AI Play check

- **Scene panels**: make your own tool windows for a scene. App menu ▸ Scene panels lists them; New panel starts a small tool (a slider and a "Make boxes" button) whose script changes the scene when you press it. A panel is saved in the scene, sent to the editors in a room and can be saved as a `.tppanel` file in the Explorer and opened in another scene.
- Every press is one undo step with one line in the history, and it reaches only what the scene tools can do: add, copy, move and remove objects, at most 200 changes per press, and it may remove at most 10 objects (counting what is inside each, and anything shrunk to nothing or moved far away). Viewers see panels read only. Panels close during Play and are left out of exported games and published copies.
- A panel from someone else (a room, a scene file, a `.tppanel`) shows "Scripts are off" with Allow and Not now inside the panel; nothing runs until you press Allow, and a later change to the panel turns its scripts off again. Text boxes in panels from someone else are not shown. Settings ▸ Privacy ▸ Panels you allowed lists them with Revoke.
- Scene panels reach the toolbar, the phone and the headset: pin a panel you made and the optional "Scene panels" toolbar button (Customize toolbar) opens and closes your pinned panels together. On a phone a panel is a bottom sheet. In a headset the board shows scene panels as well, and the laser presses their buttons (panels with scripts you have not allowed are shown but do nothing).
- **Edit panel**: the pencil on a scene panel opens its editor: the controls top to bottom (add, move up and down, remove, change their labels, ranges and options) beside the script, with a live preview of the panel. Save is one undo step, and a panel you save there is yours on this device, so its script runs here.
- **Tree tool example**: the Scene panels list has a Tree tool example (how many, how far, Scatter) next to New panel. One press scatters trees around the selected object as one undo step.
- **The AI builds scene panels**: a connected AI can make, change, list and delete scene panels (`hud` action `scene_panel`), and press the buttons of a panel whose script may run on your device through `show` (`panel` with `press`), asking first as any panel change does. A panel from someone else stays off until you press Allow yourself, and objects a press removes count against what the AI may remove without asking you.
- Scene panels: Allow and Revoke in one browser tab now hold in your other tabs, and a panel script no longer reads objects you have not shared yet.
- **My nodes**: keep a node you wrote in your account and add it to any scene. Right-click a node of your own (a Script node written as `node({...})`) and choose **Save to My nodes**; it appears in the Node editor's palette and add menu under **My nodes**. Saving a changed node again keeps the old one and adds the next version (1.0.0, 1.0.1, ...); scenes that use the older version are offered an **Update**, as library nodes are. A scene keeps its own copy of every node it uses, so it opens and runs for anyone, signed in or not, and a node of the same name from someone else never replaces the copy a scene holds. My nodes needs a signed-in account on the hosted site.
- **Connected AI**: `describe_node_types {source: "mine"}` reads the person's My nodes (with `search` for the best matches), and `create_flow_nodes` places one by its id (`n = mine/door`). `update_flow_nodes {save_to_my_nodes: {id}}` offers to keep a node the AI wrote: a card on the person's screen asks, and only their **Save** keeps it; `{confirmId, wait}` reads the answer. The AI cannot delete from My nodes.
- **Your AI app can test a game by itself**: a connected AI can now run a short Play check on your screen. It starts Play, can put the player at an object or a point (so walk-up triggers and pickups fire), tells the AI which nodes fired, the game state, the HUD and any errors, then stops Play and puts back what the run changed: objects, game state, HUD values, your view and your selection. It asks you first with its own question, "Let <app> test Play for you?": an earlier "Always" for starting Play does not cover a check, and "Always" on a check covers later checks only. It only runs while nobody else is connected, never in VR, and never on top of a Play or a simulation that is already running. Pressing Esc ends it early.
- **Play and game-press answers are saved when you press**: when your AI app asks to start and stop Play or to press game buttons, "Always" and "No" are now kept the moment you press them, not when the app comes back for the answer. An "Always" shows in Settings, Privacy right away, and a Revoke after it stays a revoke. A "No" holds for the session even if the app never reads it.
- **Claude can draw in your scene**: on a note it can leave arrows, rings round things and paths among your objects, to show where to walk, what to move or what it means. The drawing belongs to the note: everyone in the session sees it with the note, it is saved with it, one Undo takes it back, and the Pins switch or the Open / Resolved filter hides it. It never shows in Play, Interact or a recording. Connected apps: update_objects "note:new" and "note:<id>" take marks (arrow, ring, path); list_scene notes read them.
- **Claude can make an object glow**: a guide mark of the new kind glow outlines the object it points at, on your screen only, and clears itself after a few seconds (Clear or Esc end it sooner). It is the one guide mark that also shows in a VR headset.
- **A copied session project stays up to date**: when a host shares a project and you use Copy to my library on it, your copy now follows the host's. Each time you are in that host's session again (the same visit, a rejoin or another day), files only the host changed are updated in your copy and new files are added, with one line telling you how many. Files you deleted or never copied are not fetched. If you and the host both changed a file, or the host deleted a file you still have, one question names them: Take the host's version first puts yours into a "Backups" folder inside the copy, Keep mine leaves your copy alone and asks again only when the host changes that file again. Your copy fetches up to 50 MB or 200 files a day on its own; beyond that one line with a Download button waits for you. Nothing of yours is sent to the host. The copy follows the host device it came from: another host that shows the same project does not touch it (you are told once, and a Copy from that host gets its own folder). A connected AI cannot answer the question.
- **Copy to my library from a shared project always lands in a folder of its own**: a project whose name holds `/`, `\` or `*` could not get its folder and its files were filed by folder name into your Library instead. The folder name now drops those characters, and when the folder cannot be made nothing is copied.
- **Restore previous session brings back your latest work.** When the tab is in the background (a phone put away, or you are talking to your AI while it builds), a change is now saved within about two seconds instead of waiting for the next autosave, and a change made while a large scene was still being saved is written right after that save instead of minutes later. Closing the tab soon after an AI save no longer leaves an older copy behind.
- **The restore says when its copy is older.** If the last save could not finish (it timed out or the tab closed first), Restore previous session now says "This copy is older than your last change at (time), so the newest changes are not in it." instead of looking current. Auto-restore adds the same line to its report.
- **A save can no longer write an empty scene and call it saved.** When the file would hold no objects while the scene shows objects the scene data does not hold, the save is refused and says why, and the scene's last good version stays. Before, a scene whose data had fallen out of step with the screen after a long idle saved as a sky-only file with a normal "saved" answer.
- **A save says what the file holds.** The AI's save answer now carries `objectCount`, `bytes`, what was left out (`leftOut`: drafts, objects spawned in Play) and a `warning` when the scene shows more than the file took, also for a guest's Save on host. The "Scene saved" toast shows the file size next to the object count.
- **`list_scene` and the save read the scene that is on screen.** If the scene data points at an old copy of the scene, it is put right first and the list says so. The list also says how many objects are drafts or spawned copies that a save leaves out (`notSaved`).
- **AI building: real sizes, materials in one call, rotation order**: create_objects and update_objects take `size: [w, h, d]` in metres (a number = the largest side) and set the scale that makes an object that big, a group or model by its whole box. create_objects takes a `material` block (roughness, metalness, emissive, pattern, preset and the other set_material fields) applied with the build, one material call per distinct look. `rotationOrder` ("YXZ" and the others) says in which order a rotation turns, so a yaw and then a tilt needs no maths. Colour and glow on a 3D text now reach all its letters' materials instead of being refused.
- **AI: labels on a surface, project export**: create_text takes `on` (an object) and `face` (front, back, left, right, top, bottom) and puts the text on that face, its middle, a few millimetres out and upright, and `parentUuid` to nest it in a group. scene {action: "export"} saves the whole project as a .tp file: you are always asked first, and the download starts only when you press Download on the card.
- **Merge static parts by look**: convert_to_mesh (the AI's Convert to mesh) takes `byLook: true`: parts with the same look (equal colour, numbers and images) share one material slot and draw in one call, so a market of 70 stalls in three colours becomes one mesh drawn in three calls. The answer says how many draw calls it takes. The Preview budget chip's tooltip now names the measure that is over, for example "Lights 5 of 3".
- **terrain**: a flatten takes `level`, a world height (or "first", the first pad's height in the call), so pads along a track are one height; the pad's inner half is flat. A bowl's `rim` (0 to 40 m) raises its wall above the floor, also on flat ground.
- **create_objects** `groups[].snap: "floor"`: the whole group stands on what is under it by its lowest part, so raised parts (a banner on pillars) keep their height.
- A group made at world 0 around parts built elsewhere turns and scales about its parts' bottom-centre, and `lookAt` looks from there, instead of swinging round the world origin.
- **create_flow_nodes**: a library node's row says what it took (its params, the values given, its inputs).
- The pickup recipe no longer asks for a sensor (the pickups kit takes a coin on touch by itself), so it needs no Physics tools switch.
- On the local agent bridge, `play` and `show` (a person's own tools) answer with what the agent page has instead: `playtest` and `screenshot` views.
- **Latch and Once start each Play fresh**: a new Latch or Once node is set to "reset each Play", so a switch turned on in one Play starts the next one off. Turn the toggle off to keep the state between Plays. Nodes in scenes saved before this keep their state between Plays as they did.
- **Light Intensity takes on / off**: a true or false wired into a Light Intensity level now means full or off from the first moment of Play, so a lamp driven by a switch starts dark when the switch is off.
- **Particles and Sound can name their object**: like Set Color and Visibility, a Particles or Sound node can name the object it works on, so a button's click can start the smoke on a pot somewhere else.
- **A door that opens as you walk up**: animate_parts takes start "near" (with a radius) or "click": the clip is set to play once, and the model gets the On Enter Area or On Click and Play Animation nodes that start it.
- **The AI's test walk goes to things**: a playtest walk point may be an object; the walk stops a metre short of it. The report also lists the Checkpoint pads reached and the dialogue lines that showed.
- **A failed save to file says so**: when the browser's storage does not answer (a busy device), Save scene or project as file now says the file was not saved and why, with Try again, instead of an unexpected error and no download.
- **Animated parts stay right when the scene is shared mid-move**: a part animated by a clip (a door's lid, a lever) is saved and shared in its resting pose even while the clip plays, and a part that a peer sends again keeps playing its clip instead of freezing half way.
- **The AI's test walk is seen by the game**: a playtest walk now moves the camera Play looks through, so Checkpoint pads, talking characters and area triggers notice the walker.
- **AI edits answer fast on a slow GPU**: while a connected AI runs a tool, a device that draws fewer than 10 frames a second (a software renderer, a headless page, a very weak GPU) now draws one frame and then leaves time for the tool before the next. One `set_material` went from 12 to 25 seconds to under a tenth of a second on a software-rendered page, and `set_sky` and `set_post` from 14 to 26 seconds to the same. Faster devices, a headset and a video export draw every frame as before, and so does a call that waits more than five seconds (for your answer, for example).
- **Bold 3D text loads its own font**: flat 3D text set to bold (the AI's `create_text` with `bold: true`, or the Bold switch) now finds its weight 700 font in the app. Before, the file was missing, the console showed "Failure loading font" and the text waited on a font from the internet. Latin letters for now; bold text in another script falls back as before.
- **Space sky**: a new look preset, Space, puts stars all around on black with no ground and no landscape, so the open walls of a ship or a station show space. Pick it in Configure Scene > Environment, or the AI sets it with `set_look` sky preset `space`. A look file can ask for stars over its own background colour with `stars: true`.
- **The Editor role says what it covers**: where you give someone the Editor role (the role list, a connection request, an Edit invite) it now reads "Editors can use any file the scene can reference."
- **A zoomed page can be zoomed back**: on a phone, pinching meant for the 3D view could zoom the whole page and leave no way out. Pinching outside the view no longer zooms the page, and if the page is zoomed anyway a **Reset zoom** button appears and pinching out on a menu works again. To make text bigger use Settings > Accessibility > UI scale, or turn on Allow browser pinch zoom in Settings > Controls.
- **Games start with less to download**: the play page no longer loads the editor's snap, terrain sculpt and scatter tools, and loads VR game input only when a headset is in use. A shared game downloads about 25 KB less before its first frame (the editor about 12 KB less). Nothing a player or an editor does changes.
- **Official modules match the app version**: a module from Browse, a scene's module list or an update is installed from the copy this app version was released with, and checked against it when it installs and each time it starts. A copy that does not match is not loaded, and the app says so. A game opened by a play link on the app's own address runs its official modules for that page only.
- **Nodes keep what they do in their own definitions** (internal, no change to how scenes play): the Triggers, Input, Character, Logic, Physics, Game, HUD and Animation node families now run from their own node files instead of the shared flow runtime and physics files. Saves, sync and the AI tools are unchanged.

## 2.3.2: AI permissions, session projects and a race kit

- **What AI apps may do without asking**: Settings ▸ AI now opens with Permissions. One level covers every AI, your own Assistant included: Ask (asks before each new kind of action), Allow everything (until you close the tab; it still asks before removing or replacing work) or Bypass (never asks; 1 hour, until reload or permanent). Every question from a connected AI app also has an Allow everything button, except a question about removing or replacing work. A folded Safety section keeps some asks above the level: removing or replacing work, spending your AI credits (an AI app handing a task to your Assistant) and an AI seeing your own reference pictures (they leave this device), all on by default; "Bypass everything" turns them off. "Set per connected app" gives your Assistant and each AI app a level and Safety of their own. After you answer an AI question a short note says what you chose and for how long, with "Change in Settings"; when a 1 hour Bypass runs out, a note says so. In hands-free mode these notes are read out. While any AI is on Bypass a "Bypass on" badge shows; press it to change the level, or hide it in Permissions or Edit positions. Sign-in, account, settings, consent and payment stay out of reach at every level, and a level is kept on this device only: it never comes from a settings file, a scene, another person or the AI itself. <!-- ai-trust-toast -->
- **Session projects**: when the first person joins a session you host, you can turn it into a project so only its files are shared ("Make project" or "Not now", asked once per session). Make project puts a copy of the open scene and every file it uses into a project folder named after the scene (rename it any time). Connect gets **Work in** (your project, a new one for this session, or the Library) and a new **Guests see** choice, **This project**: guests see and can fetch only that project's files, never other Library files or other projects. Files added during the session (drops, pastes, AI imports, saved scenes and versions) land in the project; a file the scene starts using later asks you first before it is copied in. Guests see the project by its name; when the host is away it stays greyed until the same host is back. Making a project and Work in are sharing choices, so the connected AI cannot change them.
- **Groups collide per part**: a new group now gets one physics shape per object in it, each by that object's own shape (a ball stays a ball, a wall keeps its doorway), in place of one box around the whole group. Banners spread over a square no longer wall the square in, and a scene built inside one group is walkable. Properties > Physics > Collider on a group offers **Per part**; pick **Box** to get one box around the group on purpose. Groups in scenes saved before this keep their one box until you pick Per part. A dynamic group shares its mass between its parts by their size.
- **Triggers work inside groups**: an object marked as a trigger (Sensor) inside a group now fires On Enter and On Exit for bodies and for the player, and is no longer part of the group's solid shape, so pickups, finish lines and areas can stay tidy in their group. A trigger in a group stays where it stood when the run started, for bodies; the player is tested against where it is now. The connected AI can do the same: `set_physics` and `update_objects` take `collider: "compound"`, groups it makes are per part, and `set_physics` no longer warns about a trigger in a group (it still says so for a body in a group, and when the group around a trigger is one box).
- **Race kit**: new **Kit: Race** nodes make a race without wiring it by hand. Put a **Race gate** node on each gate and number them 1, 2, 3: players must pass them in that order, a gate out of order counts nothing, and the gate with the highest number is the finish line. **Start race** sets the laps and whether the first to finish wins the round. **Race time** counts up from the start and stops at the finish; wire it into a HUD Text with the format `{t}` to show it as 1:05.32. There are also values for the lap, the last and best lap time and the best time on this device, and events for a gate passed, a lap and the finish. A player who falls comes back at their last gate. Players who join through a play link cannot race yet.
- **Kart**: the Character Controller has a third mode, **drive**. Forward and back are gas and brake (hold back to reverse), left and right steer, and the kart follows the ground and stops at walls like a walker. Top speed, acceleration and turn rate are on the card. It works with keys, a gamepad stick and the touch stick; in VR the player walks. The player's own avatar is shown from behind (there is no kart model yet).
- **AI**: the connected AI can do the same. `set_play_camera` takes `mode: "kart"` with `topSpeed`, `accel` and `turnRate`, and now says when a number was outside its range instead of changing it silently. `what_can_you_do {recipe: "race"}` gives the calls for gates, laps, the clock on the HUD and the kart.
- **Walk-up logic without workarounds**: new **On Enter Area** node pulses when a player (or another object) comes within a radius of an object, with **once** for "only the first time in each Play", so a door that opens when you approach is two nodes and needs no Sensor or physics. New **Turntable** node spins an object at a set number of seconds per turn. Two new library nodes: **When True** turns any true / false value into pulses, and **Objectives** remembers up to eight steps done in any order, with an output per step, a count, how many are left, and a **done** pulse at the last one. The pickups kit gets a **goal** option: a goal pickup pulses **goal collected** instead of **collected** and is not counted towards **all collected**. Dialogue lines and choices can depend on a variable: `[if bread = 1] Aldric: Thanks!` (also `!=`, `<`, `>`, `<=`, `>=`, `[if name]`, `[if not name]`).
- **Radius rings**: select an object in the editor to see how far its Proximity, On Enter Area and walk-up talk reach, drawn as rings around it (orange for areas, yellow for proximity, teal for a talk). They are hidden in Play and never saved.
- **Connected AI**: `create_flow_nodes` takes the new node types and accepts `.out` (also `.event`, `.main`) for the main output of a node that has named outputs, and the refusal for an unknown output now lists it. `set_dialogue` takes `if` on lines and choices. `what_can_you_do` has a new recipe, `walk-up`.
- **Fix**: an event output of a library node (for example Objectives **done**) that follows an input pulse now carries that pulse's time, so a shared Set Variable "add" behind it counts once when several people are connected instead of once per person.
- **Props in the Add menu**: a Room (four walls with a door and window holes, and a floor), a Mannequin (pick a hat: cap, top hat, wizard, wide brim or helmet), lab glass (beaker, round flask, test tube, measuring cylinder, test tube rack with tubes, Bunsen burner) with a liquid you can fill and colour, a Cyclorama (a seamless studio sweep, with side curves if you like) and a Neon tube (straight, arc, ring, U or zigzag) that glows in its colour and lights what is near it. Every size and choice stays editable in the Inspector. The AI finds them with search_assets (built-in kits, offline: kit:Room, kit:Mannequin, kit:Beaker, kit:Flask, kit:TestTube, kit:MeasuringCylinder, kit:TubeRack, kit:Burner, kit:Cyclorama, kit:NeonTube), places them with place_asset and changes their choices with set_geometry.
- **Neon signs**: the AI can make a neon sign in one step (create_text with neon: true or a colour): thin, rounded letters glowing in one colour, with a light of the same colour on the sign. The same colours as the Neon tube prop.
- **Photo textures that work offline**: six CC0 textures from Poly Haven come with the app (cobbles, plaster, thatch, old planks, cast concrete, floor tiles; 162 KB in all). The AI applies them by name like a pattern (set_material pattern "cobbles"); a photo keeps its own colours unless a colour is asked for. Credits: `static/hdri/CREDITS.md` and the third-party notices page.
- **Rain looks like rain**: the Rain effect draws thin streaks along the fall instead of round specks, and rain or snow over an area may hold up to 4000 drops on quality High or Auto (2000 on Medium; 500 on Low and in a headset). The AI can ask for a density (drops per square metre) over the area instead of a count.
- **Mannequins breathe**: a Mannequin sways gently while it stands (Idle sway in the Inspector turns it off). The sway is drawn only, so physics, picking and the session keep its rest pose.
- **HUD text fits its words**: a text element the AI adds with create_hud, and no width or height of its own, is now sized to its text, so a one-line message is no longer cut mid-word in a small box. Changing the words or the font size with edit_hud grows the box to fit.
- **edit_hud finds the HUD that is there**: with no camera named and no scene HUD, edit_hud uses the only HUD in the scene, and the answer names the HUDs there are instead of saying there is none.
- **HUD Text shows the value for a format word**: a HUD Text whose format is a single Game Value word such as "text" or "number" now shows the value, not the word.
- **Each Play starts fresh**: in a scene with a HUD screen set to show "while playing", or with pickups or a score, and no Start button, menu screen or round logic of its own, pressing Play now starts a run. The "while playing" screen shows in plain Play, and pickups, the score and Latch and Once nodes set to "reset each round" start again on every Play, so a second Play no longer opens with the gems gone. Leaving Play puts the game back on the menu. Pressing Play adds no undo step. Scenes that run their own game (a menu or title screen, a Set Game State or round node) work exactly as before.
- **The AI's test walk stands on the floor**: playtest walk points may be floor points [x, z]; the walk stands on the floor there.
- **Fewer snags when an AI builds**: `create_objects` answers one name to uuid map (`ids`) with or without groups, and lists the names when a big answer is cut; `update_objects` with no object, or an unknown one, is now an error; the pickup and damage recipes call `create_hud`; lights accept the scene's shadow words (`off`, `basic`, `soft`, `far`) and the scene light accepts `low`, `medium`, `high`; `set_post` accepts common names such as `threshold` for bloom; `set_play_camera` states the speed unit and says when a value was clamped; rectangle lights can be aimed with `aim` or `lookAt`; a procedural pattern on a coloured object now sets the base colour to white so it does not come out near black; the text tools say which font each short name means.
- **Sharing follows the host's own choices**: what a session answers is decided only by the host's own sharing: files you shared, files someone shared with you and sent, the open scene's files and what your **Guests see** setting shows. Travel by name sends only your own scene files (never one you keep private), and the pictures of shared files follow **Guests see** and **Files added to a scene** the same way the files do. A file of yours that someone deleted for everyone and then restored comes back as your share.

## 2.3.1: Section cut, glTF looks and an axis menu on the gizmo

- **Section cut**: Add > Section cut puts a plane through the scene that hides everything on one side, so you can look inside a building, a machine or a model. Move and turn it with the gizmo; the arrow points at the side you keep. Properties > Section cut has **On**, **Flip side** and **Players can slide it in Play**. Several cuts can work together. Cuts are saved with the scene, everyone in the session sees them, and only editors can change them. In Play and on a shared play page, players get a slider to move each cut along its arrow on their own screen (it is never saved or sent). The cut face is open (no cap) for now. The connected AI can do the same: `create_objects` takes `kind: "section_cut"`, and `update_objects` sets `sectionCut.on`, `sectionCut.flip` and `sectionCut.visitors`.
- **GLTF export keeps what you see**: objects drawn by a shader, and objects under baked light (Bake light), are written as plain textures, so Blender, game engines and web viewers show the look you see in the app. A shader's colour goes into the colour texture; baked light goes into an emissive texture with its ambient occlusion as the occlusion texture, on a second UV set (light probes stay in the app). Maps you baked from a detailed mesh already leave as they are. The scene itself is never changed. One progress row shows the bake, with Cancel (then no file is made); a summary names every object left plain and why, for example a shader on a mesh with no UVs. Save options > Bake looks into textures (on by default) and Texture size (1024 px or 2048 px). It works for a GLTF save, For Quest / web and Save as > GLB or GLTF, on a desktop; a phone or headset exports plain materials and says so. For now a shader's colour is baked, not its roughness, metalness or glow, and a material's look animation does not follow a baked copy.
- **Bake to texture works on objects under baked light**: it said "tiling set" because it read the light bake's own map.
- **GLTF exports of several selected objects no longer carry the blue selection tint** as their glow.
- **Frame in the visible area.** A new setting (Settings > Interface > Viewport, off by default) makes Focus and Frame (F, the menus, a double-click, and the AI's camera frame) centre the object in the part of the 3D view that open side panels and the bottom dock leave free. While the view is untouched, opening, closing or resizing a panel glides the object back to the middle; orbiting ends that. Phone and VR keep the old framing. The AI's `show` panels answer reports the free rect as `visibleArea`.
- **Hold a gizmo arrow for its axis menu**: press and hold still for half a second on one arrow, ring or resize handle of the gizmo (finger or mouse) for that axis's menu: **Type X value…** (a small field at the handle: Enter applies as one undo step that everyone in the session sees, Esc cancels; degrees for a ring, a factor for resize), **Snap X to grid** (the snap step), **Reset X to 0** (to 1 for resize), **Lock X** (gizmo drags leave X alone; it uses the axis chips' lock, so the chips show it, and holding the dimmed arrow again frees it), then **Gizmo menu** with the whole gizmo menu. A hold on the gizmo's centre still opens the gizmo menu, and a press that moves before the half second is an ordinary drag. On an object another person holds, the value rows are greyed out and say who holds it. The connected AI makes the same edits with `update_objects` (position, rotation, scale).
- **A question from your AI app is easier to notice**: when a connected AI asks you something on your screen (start Play, press a button, undo, open a scene, clear, say to agents), a soft sound plays (it follows your sound levels), and Chat shows a line "Claude asks: ..." with the same question, so you see it even when the card is off-screen. In hands-free the question is read aloud, and saying "yes" or "no" (the whole phrase) answers it once, the same as pressing the button. "Always" and "Allow everything" are only ever a tap. While a question is open the AI's call answers at once with "waiting for the person on screen" instead of blocking. What is asked, when, and the buttons are unchanged.
- **Sliders on touch**: on a phone or tablet every slider works the same way: drag sideways to move it, swipe up or down to scroll the panel (the value stays), and a tap sets the value where you tapped when you lift your finger. Mouse, pen and keyboard are unchanged.
- **A clip changes only what it keys**: a clip that keys position or rotation no longer puts the colour, metalness, roughness or glow it saw at the start back every frame, so a recolour while it plays stays. A move, turn or resize typed in the Inspector or made by the connected AI after a clip stopped is kept, shows in the scene list and is saved, and a scene saved while a clip plays keeps your latest colour. When a playing clip keys what the AI edits, its answer says so (`drivenByClip`).

## 2.3.0: Review notes, light for moving objects and Animate this

- **Resolve a note thread**: the note card has Resolve and Reopen, and says who resolved it. The Notes drawer has an Open / Resolved / All switch that also picks which pins show in the scene and which notes the card's arrows step through (this device only). Resolving rides the note like a reply, is one undo step and reaches people who join later; notes saved before this load as Open.
- **Notes in a saved scene work with nobody connected**: open it, read the notes, answer and resolve them; the save keeps it all.
- **Add note here**: right-click empty space in the 3D view to pin a note at that spot, on no object.
- Connected apps: list_scene {notes: "open" | "resolved"}, and each note row has position, resolved and the note the person is at (viewing); update_objects "note:<id>" takes resolved (true resolves, false reopens) and "note:new" {position, on?, note} leaves a note at a point; show camera {note: "next" | "previous"} walks the notes as the card's arrows do and opens each card.
- **Animate this**: right-click (or long press) a value in the Inspector and pick Animate this. It adds a key at the object's playhead with the value it has now, and the Animation window opens in the bottom dock at that track. It works on Position, Rotation and Scale (the whole row, or one axis from its box), Color, Opacity, Roughness, Metalness, Emission strength and a light's Intensity. The connected AI keys the same channels with key_object and reads them with list_clips.
- **Curves in VR**: in a headset, Selected ▸ Curves opens a panel in front of you with the selected object's animation: a lane for each channel with its curve, its keys and the playhead, and it follows playback and edits as they happen. It is view only; edit curves in the Animation window on a computer or phone, where Graph view now has finger-sized tangent handles.
- **Motion starter**: a new template with five things that move, one idea each: a bouncing ball, a turning sign, a breathing lamp, a fading cube and a door that opens when you click it. Press Play to see them move, open the Animation window and pick Graph to see each curve. It is built only with the connected AI's own tools (key_object and create_flow_nodes).
- **Baked light for moving objects**: Bake light now also bakes a grid of light probes, so moving and animated objects (physics bodies, characters, objects a flow graph or a clip moves) pick up the same soft bounced light as the baked room around them, and their tint follows them from sun into shade. A new **Light moving objects** switch in Bake light turns it on or off for the whole scene (one Undo step, no new bake needed). The connected AI can do the same: `bake_light` takes `probes: true` or `false`, and its status says how many probes light the scene.
- **Scene looks as files**: a look and its named looks (Dusk, Night) now live in `.tpenv` files. `global.tpenv` in your Library holds the project's looks and default look; each scene has its own `scene.tpenv` (Code tab > Looks, and Explorer > Scene > config once it holds named looks). A name means the scene's look first, then the project's, then a built-in preset. Named scene looks save with the scene and reach everyone in the session. Saved presets from before move into `global.tpenv` the first time the app opens; a preset the file has no room for stays on this device (you are told once) and moves after you make room. While `global.tpenv` has an error, nothing writes to it: fix it in the Code tab first. A look file holds at most 32 looks and 64 KB.
- **Set Look Preset node**: blends this view to a named look in Play, over the seconds you give. Each person blends their own view; the scene look comes back when Play ends.
- **AI**: `set_look` sky takes a named look as its preset and `saveLook` saves the result as a scene look; `set_look` environment lists the named looks. Files can read and write `global.tpenv`.
- **Bake a shader into its texture**: Inspector > Material > Bake to texture draws the shader of the selected object (or of its active material slot) into that material's colour texture, so the look stays after you detach the shader. The shader stays on until you detach it, and the bake undoes as one step. Colour only for now; parts that depend on the view are baked from one fixed view in front, and time stops at the bake. Needs UVs and no tiling, on a desktop, with shaders switched on there; your own GLSL bakes once it has drawn in the view. The AI can do the same: `set_look {action: 'shader_bake'}`.
- **Bake detail from a detailed mesh**: select a detailed mesh (a sculpt or a high-poly model placed over the target), then the target, and press Inspector > Material > Bake detail from. The detail goes into the target's normal and ambient occlusion maps (its active material slot), so the light mesh looks like the heavy one. With one mesh selected the button bakes its own ambient occlusion. The rays run in the background on every core but one; click the button again to cancel. Both maps undo as one step and reach everyone in the session. Needs UVs with no overlap and no tiling, on a desktop, not under a shader. The AI can do the same: `set_look {action: 'mesh_bake'}`.
- **Bake to texture is safer with your own GLSL**: if the baking copy of your shader does not compile on this device, only that bake is refused and your shader keeps drawing; the bake's first compile no longer counts against the time limit; and if a bake draw takes too long, the object stops drawing that shader at once instead of at its next change.
- **Sharper slot textures on desktop**: material slot textures from the Explorer now keep up to 2048 px on a desktop. Phones, tablets and headsets stay at 1024 px, and a bigger texture from a desktop peer is redrawn at 1024 px there.
- **Contact shadows on phones and headsets**: the Contact shadows switch can now be On on every device. Phones and headsets draw them at half resolution (a quarter of the work); desktop stays sharp. Auto still leaves them off.
- **Sprites that share a sheet draw in one call**: a crowd of sprites with the same image is drawn as one batch, each with its own frame, flip and tint, and turned to the camera as before. On the Quest profile the 2D template with 100 animated sprites went from 269 to 72 draw calls (the budget is 150); on the desktop from 186 to 29. A selected sprite, one that casts a shadow and one with a lit or multi-map material still draw on their own. Nothing in the scene file or the session changes.
- **Command palette modes**: Ctrl+K opens with `>` for commands, as before. Delete it to search scene objects and Explorer files together, or type `@` for objects only and `#` for files only; Tab cycles the modes. The highlighted object is outlined in the 3D view; Enter selects and frames it, Shift+Enter only frames it, Ctrl+Enter selects it and moves to the Inspector. Enter on a file shows it in the Explorer, Ctrl+Enter opens it.
- **Fewer Tab stops**: each tool row (toolbox windows, the timeline bar) is one Tab stop with the arrow keys inside, and F6 reaches toolbox windows.
- **Clearer for screen readers**: the Add search, Object search and command palette are read out as a search box with a list of results, and shader and flow tree rows as tree items with their level.
- **Paste a picture or a file**: Ctrl+V (Cmd+V on Mac) over the 3D view or the Explorer adds it like a drop. A pasted picture is placed at the view centre at once (a 2:1 PNG or WebP offers Use as sky); a model file imports.
- **Connect any AI: more presets**: OpenAI, OpenRouter, Ollama, LM Studio, llama.cpp and vLLM, with a Get a key link for the hosted ones. **Find local servers** asks the usual local ports for their model list when you press it; no key or cookie is sent, and a server that blocks this site is listed with the setting to turn on.
- **The connected AI can give agents a task**: `show {action: "say"}` takes `to` (an agent id or `"agents"`): the connected AI gives agents a task from your tab, asked once per app (new Privacy row).
- **Clearer errors from your own speech server**: voice typing and spoken replies now say "The speech server is busy or not running right now" when a self-hosted server answers 503, and "does not know this model name" for an unknown model, instead of a generic provider error.
- **Sharing changes apply to sends already running.** When the host shares less (a narrower share scope, None, or a guest who can no longer see a file), a file already on its way to that guest stops at once, and so do its queued files. The guest drops the part that came and reads "Stopped by the host". Guests who still have access keep receiving. A scene file sent to everyone (a texture, the scene's music) goes only to people in that scene, and stops for someone who leaves the scene while it is on its way. Asking again for a stopped file works as soon as the stop has settled.
- **Files added to a scene: Whole session or Only people in that scene.** A new room setting in Settings, Connection, Editing together. Whole session (the default) keeps today's behaviour: textures, sounds and other files a scene uses are listed in the session's library and anyone in the session can get them. Only people in that scene keeps them to the people standing in that scene: they are not listed for the session, and someone in another scene cannot fetch them. Files shared by hand in the Explorer reach the whole session either way. The host sets it; everyone follows.
- **A just-imported object survives a reload.** A new object in the scene (an import, a drop, a placed prefab, a paste) is now saved within about two seconds, even on a heavy scene where the autosave waits minutes between saves. A page that goes hidden or closes also saves its last change right away, so a reload or a crash soon after a drop still offers it in the restore.
- **A prefab lands where you drop it.** A prefab made from several objects now turns about the bottom centre of the selection, so a dropped copy stands on the drop point with its gizmo on the meshes instead of metres away, and Place keeps it where it was saved. A prefab saved as a .glb file is written around the same point, so the file imports at the drop point too. Prefabs saved before this keep their old offset: save them again to fix them.
- **Clear all leaves no stray object.** An object that was still being read when the scene was cleared no longer appears afterwards, for you or for anyone in the session.
- **Shared shaders stay on for people who join.** When an object is sent to someone again (for example after they join), it keeps drawing its shared shader instead of its plain material.
- **Guests see old texture rotations right.** A texture rotation made before the pivot moved to the corner now looks the same for someone who joins, in an autosave and in a saved GLB.
- **Phone start cards lead with Play.** On a phone, the play link card and a game's title screen put Play first and Enter VR second; headsets and desktop keep Enter VR first.
- **Joint edits respect object locks.** A joint whose other object someone else holds is read only in Properties, and Detach joints keeps it and says why.
- **Two levels and a portal**: a fall from the tower puts you back at your checkpoint.
- **Play says when physics is still loading**, instead of a silent wait.
- **Undo no longer sends a second move** from the gizmo, and **LOD keeps working** after a render that failed.
- **Towers on a phone**: the start menu shows the touch controls (left thumb walks, drag on the right to look) and no keyboard lines. Join toasts name the host by name.
- **The people list names a newcomer at once** on every screen (it could show a nameless Guest for several seconds), and two newcomers no longer share a Guest number for a moment.
- **Under the hood**: end-to-end rows for multi-slot meshes on every send path, test health and tooling leftovers, and CI fixes (suite catalog refresh, steadier script-guard and runtime checks).


## 2.2.0: Beat nodes, hands-free in VR and module parts

- **On Beat node.** Pulses on the shared music transport every N beats or bars, with an offset in beats. Every player gets the same beats, and a Note Trigger wired to it plays exactly on the beat (the note goes to the audio clock just ahead of time).
- **Note Trigger: snap to beat.** A pulse from anywhere (a click, a key, a hit) can wait for the next 1/16, 1/8, beat or bar of the transport, so played notes land in time.
- **Pattern nodes in the Music group.** Euclidean Rhythm (k hits over n steps, with rotation), Scale Note (a note from a scale degree, or a chord tone on it), Arpeggio (a chord's notes in turn: up, down, up and down, or a seeded shuffle) and Random in Key (a random note of a scale from a seed that is part of the node, so every player hears the same melody). The connected AI can place and wire them with the flow tools.
- **Hands-free in the VR AI panel.** Press Hands-free in the panel's header: it listens, answers aloud and listens again.
- **In VR the talk button stops the voice** while the assistant speaks; it never turns hands-free on or off. Closing the panel or leaving VR ends it.
- **Hands-free is not on iPhone and iPad yet**: Safari can make the reply quiet or move it to the earpiece while the microphone is open. On Android, Bluetooth headphones switch to call quality while hands-free listens.
- **Modules can work like built-in parts.** A module can add its own rows to the Add menu and the Add search, rebuild a model it placed in place (one undo step, synced), show buttons in Inspector > Model, and open its own text in a Code tab where Save applies it. The Parametric modelling module uses these seams.
- **Parametric parts for the connected AI.** create_part makes a part from one of its six templates and goes to the Parametric modelling module when it is on; set_geometry with a recipe rebuilds a part. list_scene shows a part's recipe on one line with a short note that it is text stored on the object, and create_part and set_geometry answers name the module that made the part.
- **Model files come in as plain models.** Dropping, importing or using Replace from a file with a model that was once a parametric part (for example after an edit in Blender) gives a plain model: its old recipe no longer travels with the file, so Edit recipe does not rebuild over the outside edit.
- **Slider previews stay on your screen.** Dragging a live slider on a module node previews only in your tab; someone who joins mid-drag gets the last saved value, and the shared result follows when you let go.
- **Module buttons that fail stay quiet.** An Inspector button, an object menu row or an Add menu row from a module that fails now only logs a warning about that module.
- **New in the module gallery: Captions.** Captions the speech in your audio clips on this device (English, nothing is uploaded) and can caption voice chat for people who switch it on. Install it from Modules.

## 2.1.0 — Start points, fly mode and module models

- **Starts by rule**: mark any object as a start point (right-click > Start point, with a team from 1 to 8) and choose how players start in Configure Scene > Play: ring (around the start, as before), slots (one start point each, in order), random (every screen in a session agrees) or team (each team on its own points, 2 to 8 teams). A player who falls out of the world goes back to their start; switch it off in the same rows. Game logic can set starts too: kit.starts sets the start rule, a player's team and a player's own start, and respawns a player, as behaviour calls and flow nodes.
- **Fly mode (Shift+F)**: press Shift+F in the viewport to fly the editor camera. The mouse looks (the pointer is locked), W A S D move, Q and E go down and up, the wheel sets the speed and a small chip shows it. Shift+F, Enter or Esc leave and keep the view.
- **Drop a sky on the scene and it becomes the sky**: an HDRI dragged from the Explorer onto the viewport now lights the scene at once. A 2:1 PNG or WebP picture dropped on empty space asks whether it is a 360 photo: Use as sky, or Place as picture. Other images still become a picture.
- **Smoother throws on other people's screens**: a thrown object keeps flying through a late network update instead of stopping for a moment, then settles exactly where it landed.
- **See who is carrying what**: while someone else carries an object (Play grab, Interact carry, VR grip), their avatar dot floats over it, in Play too.
- **Modules can place a model they made**: `api.placeModel(bytes, {name, at})` puts a module-built `.glb` in the shared scene the same way a dropped `.glb` lands (peers receive the mesh, it saves with the scene, one undo step). The Sculpt part module in the modules repo uses it.
- **Live controls on module nodes**: a module node can show controls made from its own data in the node Properties panel (for example one slider per number in a recipe). A slider previews while you drag and is one undo step when you let go. Module SDK: `api.flow.setNodeData(id, patch, {history: false})` writes a module's own bookkeeping on one of its own nodes without an undo step.
- **The assistant can add a loaded module's nodes**: node types from modules you have loaded are listed for the assistant (under "From loaded modules") and accepted by its flow edits, the same nodes you can place from the palette. describe_node_types gives a loaded module node its author's doc as one short line, marked as module text.
- **AI**: `game_setup {action: 'spawn'}` takes `points` (objects to mark, with team and order), `rule`, `teams` and `fall`; `set_look {action: 'environment'}` reads them back.
- **Under the hood**: the Music nodes keep their behaviour in their own definitions, 18 short end-to-end suites are folded into four family suites, a sweep of tests that went red only on a slow page now wait for what they check, the script-guard smoke test boots its safe-mode page on its own, and CI logs list page boot times for a red suite. No change to scenes or players.

## 2.0.2 — Help where you configure the scene

- **Help links on Configure Scene sections**: Environment, Lights, Scene look, Layers, Levels, Physics, Music, Grid and Snapping (and the object Physics and LOD sections) show a small (i) at the end of the header that opens the matching docs section in a new tab.
- **Preview an environment preset by hovering it**: rest the mouse on a preset chip (or hold a finger on it) to see that sky, and move away to put yours back. The preview is only on your screen, never saved and never sent to peers. Pressing the chip still applies it.
- **Drop an image on empty space to place it as a picture**: the picture keeps its true shape, one pixel is one centimetre, the larger side is capped at 5 m, and it stands facing you. One Undo takes it back. Dropping on an object still textures it.
- **Painting together feels quicker**: paint strokes from others land about a frame after they arrive, and the painting, decal, photo and level tools load only when they are first used.
- **Asking to take over an AI's edit**: an AI agent can answer your request to take over the object it is holding, and hands it to you within a minute.
- **Keyed AI requests stay on their address**: requests that carry your own AI key (chat, speech, transcription, captions, mesh generation and the agent package) stop instead of following a redirect.
- **Person tools keep their names**: a call to `show`, `files`, `scene` or `play_mode` is no longer renamed by the call repair, even when its arguments look like those of an edit tool.
- **Clearer AI tool text**: `edit_shape` and the flow tools say how to name objects and how mesh edits behave.
- **Under the hood**: the effects nodes keep their behaviour in their own definitions, the session library and the template author script are split into smaller files, the flow editor library is updated (2.0.3), a texture upload loop is logged once, and the agent results eval can run through a connector window.

## 2.0.1 — Football goals count online

- **Football counts goals on theprototype.app**: in a hosted room, football (and any game whose rules are a behaviour that calls a module during play) never counted a goal when the room's host was not the player who pressed Play. The player running the physics now decides the game rules, so goals, the score and the final whistle work for everyone in the room.
- **Under the hood**: the release checks measure the 2.0 games again (Escape Room's texture ceiling now covers its three furnished rooms until the kit textures ship compressed), and the AI guidance files use the 2.0 tool names.

## 2.0.0 — One language for tools, nodes and sessions

- **New to 2.0? Start here**: [What is new in 2.0](https://docs.theprototype.app/whats-new-2-0/) is the short tour in plain words, and [Upgrade to 2.0](https://docs.theprototype.app/upgrade-to-2-0/) lists everything that changed name or stopped working, with what to do about each. Everyone in a session needs 2.0: a tab on 1.x is told to reload.
- Docs: the agent pages, the connector page and the agent skills use the 2.0 tool names. The Console Agent page is retired with the wire engine.

### Changed names for AI apps and agents
- **One short tool list by default** (agent package, breaking): `npx @theprototype/agent mcp` and `serve` now list the short family list, the same one the Claude connector shows: related tools are one tool with an `action` (`set_look {"action": "sky", "sky": {…}}`), with short descriptions and each tool's full text one `what_can_you_do` call away. That is under half the bytes of the long list at the start of every chat. Every tool still runs, by its family or by its own name; a failed call to a tool the list does not show answers with its fields. `--tools full` lists every tool on its own with its whole text, as before. `--tools compact` still works and is now the same as leaving the flag out.
- **`--tools basic` is removed** (agent package, breaking): the 16-tool list for small local models scored far below the other lists, because a model rarely asks for a tool it was not shown. Use the default list. A start with `--tools basic` now stops with one line that names the two lists. Tool answers no longer say "a tool that is not in this profile" for the default list: a hint names a grouped tool the way the list shows it (`set_look {action: 'environment'}`).
- **The `run` tool family is now `inspect` and `play`**: looking and checking (inspect, validate, logs, photo, ui, stats, debug, record, tree) are actions of `inspect`; acting as a player (play, press) are actions of `play`. The fields of each action are unchanged.
- **Chat lines, the ring on a control and the hand-over are actions of `show`**: `show {action: "say", say: {text}}`, `show {action: "point", point: {id}}` and `show {action: "assistant", assistant: {task}}` replace the tools `chat_say`, `point_at` and `assistant_task`. The questions the person is asked are the same as before.
- **One import**: `assets {action: "import"}` (the tool `import_asset`) replaces `import_model`, `import_file` and `create_shape {action: "import"}`. What the file is is read from its bytes: a model (`.glb`, `.gltf`, `.obj`; data, chunks or an https url) is copied into the library and placed; an image, JSON, a `.tpanim` clip or a font from a local agent lands in the Explorer as before. Changed fields: `rotation` is in radians for every kind (the old `import_model` and `import_file` took degrees), the parent is `parentUuid` (was `parent` on `import_model`), `scale` is a number or `[x, y, z]`, and a model answers `created`, `parts` and `file` (the old `import_model` answered `nodes` and `provenance`). Through the claude.ai connector the import takes model files, as before; pictures go through `assets {action: "image"}`, sounds and skies through `assets {action: "upload"}`.
- **Agent bridge**: a local `path` works for every kind the import takes, models included (`.gltf` and `.obj` too, and fonts); `--allow-dir` is unchanged.

- **Some AI tool calls changed shape in 2.0** (beside the renames): `save_scene`, `where_are_users`, `undo_last`, `create_pivot`, `create_shape {action: "shapes"}` and the UV actions of `set_look` have new forms. The old form is refused and none is kept as an alias; the table is in [Upgrade to 2.0](https://docs.theprototype.app/upgrade-to-2-0/).

- **`scene` saves too.** A connected AI saves the open scene with `scene {action: "save"}`; an agent page of its own lists `scene` with that one action. `status {users: true}` says where each person stands and looks; plain `status` is as short as before. `history` needs an `action` on every call.

- The preferences a connected AI can change on your device now have their final names, kept in one table with each row's type, default and tier. Five names change in 2.0 and the old ones are not kept as names: `quality` is now `quality_preset`, `swap_sticks` is `gamepad_swap_sticks`, `invert_look_y` is `gamepad_invert_look_y`, `stick_deadzone` is `gamepad_deadzone` and `look_sensitivity` is `gamepad_look_sensitivity`. A row's Settings label still names it (for example "Swap sticks"). `quality` now lists the quality group, and a group name with a value changes nothing and says so. From 2.0 a name in this table keeps its name; later releases only add rows.
- `show` (`action: "preference"`) lists each row with its default, so an AI can tell "never chosen" from a choice you made. What it may change is the same as before: 25 rows after the one question, 9 more that it can only prepare for your Apply. Nothing about where your choices are stored changes, so every choice you already made stays.
- Gizmo style no longer accepts `auto` from an AI. Auto has not been a style since all in one became the default on every device; the four styles are `all_in_one`, `touch_puck`, `separate` and `box`.
- The page "What an AI can do" lists the name and the default of every preference row.
- **For agents: `show` takes one object per action.** `show {action: "camera", camera: {frame: [...]}}`: the fields of an action sit in an object named after it, `steps` takes the list itself and `pace` the word, and `confirmId` and `wait` stay beside `action`. A field written beside the action is refused, and the answer says where it goes.
- **For agents: one tool for an agent page's own panels.** `panels {action: open | update | close | list}` replaces `open_panel`, `update_panel`, `close_panel` and `list_panels`.
- **For agents: what the person sees is in `show {action: "panels"}`.** Its answer has a `screen` part: selection, inspector, flow, editing, shader, timeline, camera, device, quality, permissions and dialogs. `run {action: "ui"}` is gone.
- **For agents: a photo is a mode of `screenshot`.** `screenshot {mode: "photo"}` takes the path-traced photo (`samples`, `seconds`, `denoise`, `save`), and with `video: {sequence}` it films a sequence into the Library. `take_photo` and `run {action: "photo"}` are gone. A look-only connection cannot use the photo mode, as before. The Assistant in the app no longer has a photo tool; the Photo window is unchanged.

- **Tool names changed in 2.0**: 33 tool names changed (among them `run` became `inspect` and `play`, `import_model` and `import_file` became `import_asset`, the panel tools became `panels`). A renamed tool answers only to its new name, with no alias; the full list is in [Upgrade to 2.0](https://docs.theprototype.app/upgrade-to-2-0/).

- **For agents: the npm package has one engine and one tool list.** `@theprototype/agent` no longer has `--engine wire` (the light Node peer that listed its own, smaller set of tools), the `--compat` flag (apps older than 1.48) or the optional native dependency (`@roamhq/wrtc`); the `peerjs` and `ws` packages are gone from it too, so installing it is smaller. Every call now goes through the real app in headless Chromium, so the tools are always the ones the app you join offers. The wire-only flags (`--peer-server`, `--turn-url`, `--no-turn`, `--id`) are removed with it. If you started the agent with `--engine wire` or `--compat`, drop the flag.
- `create_flow_nodes` reads graph lines only: `text` holds one line per node (`s = spin {speed: 2}`) and one per wire (`c -> l.set`). The `nodes` and `edges` arrays are gone; a call that still sends them is told the text form. Wire lines alone join nodes that already exist.
- Math, Compare, Gate, Select, Map Range and Random are library nodes everywhere. The palette, the add menu and the AI's node list name each of them once, as its library node, and a wire dragged into empty space places the library node too. An old type name in a create request (`m = math {op: "mul"}`) is not refused: it places the library node of that name, with the same inputs and settings.
- `describe_node_types` lists the built-in types and the library nodes side by side; a group also lists the library nodes of its family, and an old name in `types` answers as its library node. The `library_form` field is gone.
- Recipes moved from `describe_node_types {recipe}` to `what_can_you_do {recipe}` (`""` lists them), also in the person's own chat. Each step is now the tool call to send, with its real arguments: a behaviour's code, a flow's graph lines. They use library nodes first (Timer, Pickup, Tally, Map Range, Math) and code for rules the library has no node for.

### Working together
- 
- Graphs and the node library go only to peers the room allows: a scene you opened privately sends neither, and a library node you add reaches the people in your room, as every other graph edit does.
- 
- Opening a scene privately holds its content from the moment the load starts, so a request that arrives while it loads gets the same answer as one that arrives after.
- **One table for the properties of an object.** The 57 kinds of object property two tabs exchange (from visibility to terrain layers) are now one table with a shape check each, instead of one long chain. A message with a wrong shape is dropped before it changes anything, and the log line names the property and its fields.
- **One place for what an AI agent's page may do.** The 14 message kinds only an agent's page speaks are one family in the message table, and the rules for an agent's page (it never runs the simulation itself and never writes versions) are kept in one place.
- **One relay for "an agent asks the host".** A mesh made on the host's provider and the simulation run on the host now share one module, one waiting list and one way to say no. What an agent can ask, and the answers it gets, are the same.
- [fix] Every new object a peer sends counts toward its edit rate. What your device expects is still not counted: the scene you get when you join or follow the room, an announced import or shared scene, a scene load you accepted, and the copy a peer sends back when it holds the object you edited.
- [fix] The copy a peer sends back for an object you edited is free only for a short time and a limited count, and a free reply cannot extend its own time window. The Undo of a peer's Clear is free for one minute.
- Opening a game while a guest is already in the session now loads that game's module for the guest too, so its rules run on both sides.
- **One table for every session message.** Each kind of message two tabs exchange in a shared session (201 kinds) now has one row that says which checks it goes through: which scene it belongs to, who may send it, how it is rate limited, which object lock it respects. Before, this was spread over 12 separate lists and one 800-line chain. Sessions behave the same; the gates of every message kind were compared with 1.99 one by one.
- **Every session message has a shape check.** All the message kinds this version applies are now checked for their shape before they reach the scene; 90 of them were applied as they came. A malformed message is dropped and counted, as before. A message kind from a newer version of the app is still passed on.
- A tab that joins a room, or comes back to one, can ask for the current state of the scene in one request (`getstate`, a protocol 2 feature) where it used to send 14. The answer is the same, in the same order, and a tab without the feature is still asked and answered the old way. Nothing changes for people; later 2.x releases can build on it without a new protocol number.
- Sessions speak wire protocol 2. A tab still on 1.x cannot join a 2.0 session, and a 2.0 tab cannot join a 1.x one: the older side is told "This session uses a newer version. Reload to update." and the People list shows who needs to reload. Nothing is exchanged until both are on 2.0.
- Each tab now tells its peers a short list of the features it has, in place of the 1.x capability flags. The fallbacks that existed only for 1.x peers are gone (plain-mesh copies of vector and loft shapes, the older-peer rows in People and Deform, per-slot material repair for old tabs).
- A new object reaches the other people in a session as the object itself (name, parameters, material, place), not as the command that made it, so everyone holds exactly what was made. The same is true of a new group and a new light.
- Four message names are spelled regularly (`spectator`, `chat`, `objectparams`, `camerasettings`), four unused request types are removed, and messages no longer carry the sender's own id: the connection says who sent them.
- A saved scene, a crash-recovery copy and the node handshake hold the scene graph once, under `graphs`. The top-level `nodes` and `edges` copies are no longer written; files that have only those still open. An app from before multiple graphs will not find the scene graph in a 2.0 file.
- Saves carry the material, texture, shadow and sprite fields three.js r187 writes. 1.94 to 1.99 left them out to match older tabs; files from those versions open unchanged.

### Nodes, code and modules
- The standard node library, version 1.0.0: Math, Compare, Gate, Select, Map Range and Random now exist as library nodes (`std/math`, `std/compare`, `std/gate`, `std/select`, `std/maprange`, `std/random`). Each one is short, readable code that does exactly what the built-in node of the same name does, with the same sockets and the same settings. A scene that uses one carries a copy of that code in its save, so it opens and runs the same on any version of the app and without a network.
- Library nodes run at the speed of built-in nodes. When a scene's copy is the exact code this version of the app knows, the app runs its own matching function; any other copy runs in the code sandbox with the same result.
- Nothing changes in existing scenes yet: the built-in nodes stay as they are until a later step converts them.
- Opening a scene now converts its Math, Compare, Gate, Select, Map Range and Random nodes into the library nodes of the same name (`std/math`, `std/compare`, `std/gate`, `std/select`, `std/maprange`, `std/random`). Each node keeps its place, its name, its settings and every wire, and gives the same values as before. The scene gains a copy of the library code it uses, and the next save keeps the converted nodes. A draft that the app restores is converted the same way.
- The conversion is one way: a converted node has no "Convert back". Two edge cases read differently from the old nodes: a number output is never -0, not-a-number or infinite (it reads 0), and a not-a-number value wired into a Gate or into an extra Math input counts as empty.
- An older version of the app opens a converted scene and keeps the converted nodes and their wires, but it cannot run them, and a scene saved again by the older version loses its copy of the library code.
- A custom node is a code node now. Opening a scene turns each custom node into a code node that holds its own code and its controls: same place, same name, same values, same wires, same motion. The card shows the controls (a slider, a list, or the value of the wire), and "Edit controls" opens the Node designer on that node. "New custom node…" makes one.
- There is no shared list of custom node definitions any more, in a scene file or between people in a session: each node carries its code, so a copy can be changed without changing the others. Saving the Node designer removes the wires into a control you deleted, for everyone.
- Custom node code follows the rules of every code node: `Math.random` and `Date` are not available (the node says what to use), so every person in the session sees the same result. A control that nobody set reads its lowest value, or the first entry of its list.
- The connected AI makes and edits custom nodes with the tools it has: `create_flow_nodes` and `update_flow_nodes` take the code and the control values, and `list_scene` reads them back.
- An older version of the app opens such a scene and keeps each custom node as a code node with its code, its values and its wires.
- Scene code gives the same result on every device. Script and code nodes, behaviours and HUD code can no longer call `Math.random`, `Date` or `performance`: a call stops that node with a message that names what to use instead. Use `random()` for a number from 0 to 1, `random("name")` for a number that stays the same for that name, and `time` for the shared clock. A Script you wrote earlier that calls `Math.random` or `Date` shows that message until you change it. None of the built-in scenes are affected.
- Random numbers in scene code come from one seed per session. The seed is saved with the scene and sent to everyone who joins, so someone who joins late, or who opens the saved scene tomorrow, sees the same rolls.
- The Script checker reads the structure of the code, not its text. A method named `eval` or a property named `window` is no longer flagged, and every spelling of a call it warns about is found (`Math['random']`, `const { random } = Math`). It is advice in the code editor now: it no longer stops a Script from running.
- The assistant can use `random()` in the Script nodes it writes.
- 
- The palette on the left of the Node editor now lists library nodes beside the built-in ones, each under its family. A library node shows its name and version; hover it for what it does and its inputs and outputs. Drag it in or tap it, like any other node.
- Searching the palette is smarter: type a few words and the best matches come first, by name, then by kind, by an input or output, and by the description. Library nodes are in the same results.
- Adding a library node puts a copy of its code into the scene, so the scene keeps working offline, for everyone in the session, and on a later version of the app.
- When the app has a newer version of a library node than your scene uses, the palette says so ("1.0.0 here, 1.1.0 available") with an Update button. Nothing updates on its own. Update moves every node of that kind in the scene in one step, keeps your settings and wires, shows for everyone, and one Undo brings the old version back.
- The right-click "Add" menu in the Node editor has a Library group with the same nodes.
- 
- A code node can now be written as one `node({...})` module: its name, a short description, its inputs and outputs (each with its own id), its settings and the code, all in one text. Renaming an input or output in a module keeps its wires, because a wire follows the id and not the name. Script nodes written the old way keep running as they are.
- Scene files can carry shared library nodes: the scene holds each library module it uses once, with a fingerprint of its text, and every node made from it pins that fingerprint. A node whose module is missing, changed or unreadable does not run and its card says why; it is never swapped for something else without telling you. Nothing in the app creates library nodes yet: the standard library and its palette arrive with the next changes.
- Working together: the library modules of a scene travel with the scene, and someone who joins later gets the same module text as everyone else.
- Modules: a module now lists its flow nodes in a manifest on its default export, `provides: { nodes: [...] }`, in the same node shape the built-in nodes use (`inputs`, `outputs`, `params`, `controls`, and `eval` or `run`). The app reads the manifest before `register(api)` runs, so a module's nodes are known without running its code. The four 1.x calls (`registerNodeGroup`, `registerEffect`, `registerValueNode`, `registerNodeDefs`) are removed.
- Modules: a module must say `sdk: 2`. A module made for 1.x is not loaded and you get the notice "needs updating for this version"; the scene still opens, and that module's nodes in it show as unknown nodes until an updated module is installed. The eight built-in modules are updated; MODULES.md has the upgrade steps.
- Modules: sixteen api members that no published module used are removed (`closeToolbox`, `toggleToolbox`, `hitLog`, `registerPointerHandler`, `onClickMiss`, `onPlayMode`, `inGame`, `inScene`, `isAuthority`, `keyOf`, `letterOf`, `lod`, `sceneAssets`, `registerShaderBackend`, `registerPostEffect`, `registerPostBackend`). MODULES.md "Removed in 2.0" says what to use instead.
- 
- Every node type now has its own version. When a node type changes, a scene made before the change is brought up to date once, as it opens, and is then saved in the new shape; it behaves as it did before. A node made with a newer version of the app than the one you are running is left exactly as it is.
- Old scenes: On Impact, On Enter, On Exit, Object Selector and Proximity nodes saved before their newer settings existed now get the old behaviour written into the node as an ordinary setting when the scene opens, and a Switcher saved with a single shape gets its list of shapes with the same one picked. Nothing changes in what they do.
- Custom nodes keep a version on their definition, and it stays through edits in the node designer and through save and reopen.
- A module's node types can carry a version and upgrade steps (`v` and `upgrade` on a node group item or a shipped definition). The steps run once when the module loads and when an older scene opens later. A version above 1 without a step for every lower version is refused with a line in the console and counts as version 1.
- The node library gains three game nodes: Timer (on for some seconds after a pulse, with the time left and a pulse when it runs out), Pickup (taken until reset, with a pulse once per take) and Tally (counts what is taken, with a score, how many are left and a pulse when it has them all). They work the same on every device, and the connected AI finds them with `describe_node_types` and places them with `create_flow_nodes`.
- The "Doors, a bell and a guard" template is now a small game built from them: ring the bell, find three keys before the time runs out, and the vault opens.
- Stars Room is rebuilt from library nodes: each star is a Pickup, three Tally nodes count the lit stars and a Timer holds the short wait of a restart. A star now lights in free play too, and the stars stay lit on the Round over screen. A new round or the start screen puts them out.
- Fixed: a pulse output of a library node did not reach the nodes wired to it.
- Built-in scenes are authored with library nodes: a scene's Math, Compare, Gate, Select, Map Range and Random nodes are written as standard-library nodes, with the module text stored once in the file and each node pinned to it. A scene that would hold a node that cannot run is not written.

### Scenes and files
- The eleven kept games (Towers, Football, Jam Room, Dungeon Realms, Untangle, Waves, Marble Maze, Mini Golf, Sky Run, Target Toss, Race) were each opened in 2.0, saved again and played through a recorded session. Ten of them hold no Math, Compare, Gate, Select, Map Range or Random node, so opening them changes no node. Jam Room holds 15 (its bar count, its beat, its hint and its "eight bars" check): they are library nodes now, and the same recorded session plays to the same result as with the old nodes.
- The Jam Room file is saved in the new form: its 15 nodes as library nodes and one copy of the four library modules it uses.
- A 1.x file's custom node definitions keep the limits they had when they load into code nodes: 200 definitions, 64 KB of code each, 32 controls, 64 options of 80 characters.
- The "Level blockout" template is now a course you can walk: Play starts on a start pad, a ramp and two steps lead up to a platform with a goal on it, and three markers are hidden on the way. The goal says how many you found, and the start pad puts them back. The markers are Pickup nodes counted by a Tally from the node library.
- New template "AI starter": the one place to start building with the connected AI. A green plot with a workbench corner (table, lamp, crate, ball, door), a fire pit, a finish arch and four gems to find. It replaces "Agent workshop" and "Game plot". The scene itself is built only with the AI's own tools.
- The "Starter game" template is rebuilt with kit pieces and is now a game of two levels: a village with cottages, a well and the Guide, a portal past the gate, and a hill where you gather three logs and light the beacon. It keeps the title screen, the pause menu, the save slots and the third-person camera, and adds checkpoints and a loading screen. Its logic is library nodes only: Pickup, Tally, Timer and Gate.
- Starter Dash, the game the export presets start from, now counts its coins with library nodes: each coin is a Pickup and a Tally keeps the score. It looks and plays the same, and still exports to run with no internet.
- The Alchemist's Escape is furnished: a fireplace, bookcases, a crystal ball on the desk, a cauldron, a lectern, a telescope, tapestries and chandeliers fill its three rooms. The puzzle is the same.
- **Two starter scenes retire**: the Physics playground and Lighthouse island cards are gone. Topple tower and Island ocean show the same ideas, newer and better looking.
- 
- Crash recovery now keeps the same scene data as a saved scene, from the same code. A sound you trimmed is still trimmed after a reload and Restore; before, the trim was lost.
- Trimming a sound now counts as a change, so the scene is marked as edited and crash recovery saves it.
- A crash-recovery copy left by an older version is brought up to date the same way its scene file would be when it opens.
- New page [`SCENE-FORMAT.md`](https://github.com/theprototype-app/core/blob/main/SCENE-FORMAT.md): every top-level field of a scene file, when it is written and since which revision. It is generated from the table the app itself saves through.
- Saved scenes are unchanged: same fields, same order, same values. A brand new empty scene no longer writes an empty `sequences` field.
- 
- Four old ways a scene could say something are now brought up to date once, as the scene opens, and the scene is then saved in the new shape. It looks and plays as it did before.
- Spot lights: a spot light from a very old scene that still kept an aim point now aims by its rotation, at the same place.
- Animations: an animation from before clips existed (one movement and one easing per channel) becomes a clip with two keys per channel and plays the same.
- Walking in Play: a scene now always says whether "Walk with gravity, jumps and steps" is on. A scene saved before 1.96 opens with it off, as it always played, and the switch in Configure Scene shows that. New scenes start with it on.
- Colliders: a Wedge, Stairs, Arch or Corner from an old scene keeps its collider when you rename it. Before, the collider of such a block was told from its name, so a rename could change how it collides.
- A scene saved by this version still opens in 1.96 to 1.99 with the same lights, animations, Play and colliders.
- The node library modules a scene uses are saved through the same field table as every other part of the scene, in a scene file and in the crash-recovery draft alike.
- Custom node definitions from a scene saved before 2.0 are still read when the scene is opened, and are not written again: each custom node is a code node of its graph.
- Templates, examples and games now come from the 2.0 scene set (`scenes@format-3`) and the module gallery from the sdk 2 modules (`modules@format-2`). The 1.x refs stay as they were.

### Agents and the connected AI
- **For agents: one start page.** The README of `@theprototype/agent` now opens with "Start here": seven steps from a link to a checked build (connect, `status`, `what_can_you_do`, `list_scene`, nodes and code, check, `undo_last`). `AGENT-SESSIONS.md` points to it, its reference sections moved there, and `/llms-full.txt` inlines the README.
- **"Code node" has one definition.** `NODES.md` has a "Code nodes" section: a Script or a Behaviour is the form that tools, the connected AI and the docs write for values and game rules, while triggers, object wiring and effects stay graph nodes.
- **For contributors: the Module SDK is described in one place.** `MODULES.md` is the one hand-written description of the module api; the area guidance keeps only the rules for changing the SDK in core.
- **For contributors: the two skills are short.** `e2e-verify` is a run and pick checklist whose suite catalog is generated from `tests/e2e` (`npm run e2e:catalog`, checked in CI), and `peer-feature` is a checklist with its detail in `reference/` files. Nothing in the app changes.
- Scene check (run validate) no longer reports a Collect with "Collect on touch" on as an action with no source, and no longer reports a library value node such as Compare, wired on to another node, as an effect that acts on nothing.
- **For agents: a list or an object written as JSON text is read as meant.** Some models send an array or object argument as the string that spells it (`objects: "[{...}]"`, `position: "[0, 1, 0]"`, `hud {action: "create", create: "{...}"}`). Every tool now reads such text as the list or object it spells, on every path (the Claude connector, `@theprototype/agent` and the in-app assistant), and names each reading in the answer's `coerced`. Only JSON is read: text that is not JSON, or spells another kind, is refused as before with `expected array, got string`. In two test builds this was 281 of 287 refused calls.
- **A lighter tool list for the claude.ai connector**: no connector tool weighs more than 6,000 bytes now. Five did: `set_look` (13,314), `edit_shape` (9,786), `create_shape` (8,588), `show` (7,017) and `create_objects` (6,525). The whole list is 15,578 bytes smaller (about 3,900 tokens at the start of every chat). Nothing was removed or renamed: the worked examples, limits and field notes that left the list are answered by `what_can_you_do {tool, action}`, and calls are still checked against the full fields. `set_look`, `edit_shape {action: "mesh"}` and `create_shape {action: "text"}` list their actions without fields, so ask `what_can_you_do` for the action before the first call.
- 
- Agents look in the library first. `describe_node_types {search}` answers with the library node when a built-in type has one: a search for "math", "compare", "gate", "select", "map range" or "random" gives `std/math`, `std/compare`, `std/gate`, `std/select`, `std/maprange` or `std/random`, and no longer the old type beside it.
- `describe_node_types` with no arguments lists the library ids next to the groups, with one rule: search, place the library node, and write a node of your own only when nothing fits. The card of an old Math, Compare, Gate, Select, Map Range or Random type names its library form in `library_form`.
- `create_flow_nodes` reads a library id as a type in graph lines too: `m = std/math {params: {op: "mul"}, values: {b: 2}}`.
- A library node also takes its settings the short way (`{op: "mul", b: 2}`). A key that is neither a setting nor an input is refused with the real names, never dropped.
- A third input on a library Math or Gate node (c to h), and a third or fourth slot on Select, join in as soon as the same call gives them a value or a wire.
- New recipe `library-value` (`describe_node_types {recipe: "library-value"}`): a number or a yes / no worked out of other values, built from library nodes.
- The tool descriptions, the connector's short listing and the in-app assistant's guidance all say "library first". No new tool.
- `describe_node_types` takes `search`: the best matches over the built-in types and the library nodes, by name, description, family or socket. A library result carries its sockets, its settings and how to place it.
- `create_flow_nodes` places a library node by its id as the type, for example `{ type: "std/math", data: { params: {...}, values: {...} } }`.
- `update_flow_nodes` takes `library_update` (`{}` for the whole scene, `{ lib }` for one kind, `{ ids }` for named nodes): it moves library nodes to the newest version the app has, as one undo step. It only happens when asked. No new tool.
- `create_flow_nodes` and `update_flow_nodes` take a `node({...})` module in `code`, with `params` (by name) and `values` (by socket id). An agent that renames a socket in the module keeps the wires on it. No new tool.
- **A shorter tool list for connected AI**: every tool now sends a short description of what it is for and the one rule that matters most, and no single tool weighs more than 6,000 bytes (the heaviest was 16,843). The list a local agent receives went from 321 KB to 255 KB. Nothing was removed or renamed: a tool's full text, limits and worked examples are answered by `what_can_you_do {tool}` (or `{tool, action}`), and calls are still checked against the full fields. `tools/agent/catalog.json` keeps every tool in full and adds `listed`, the short forms.
- `inspect_runtime` says when a node was made with a newer version of its type, so an agent leaves its settings alone. The five old defaults are ordinary defaults in `describe_node_types`. No new tool.
- **The assistant costs less per request (prompt caching)**: every request of a chat sends the same tool list and instructions (about 115,000 tokens with the full tool list). With an Anthropic key they are now read from the provider's cache from the second request of a chat on, at a tenth of the input price or less; in a scripted three-prompt chat 99.7% of the input after the first request came from cache, and the input cost per request fell by 75 to 82% depending on the model. The first request of a chat costs a quarter more on that part, and a pause of more than 5 minutes starts the cache again. OpenAI, Gemini and compatible servers cache a repeated request start on their own: the chat now keeps that start byte for byte the same (older turns are sent unchanged, a long chat is cut in one step, a tool looked up later is added at the end), so their caching applies across a whole chat. The reply details say how much came from cache: "2,200 in (1,000 from cache) / 20 out tokens". No tool was added or changed.
- **A connected AI is told the right place for the gizmo rows.** The gizmo style, handle size and hold rows are under Settings, Controls, Gizmo (they moved there in 1.90); the AI page and the preference list said Settings, Scene, Gizmo.
- **Error reports from test runs are filed as dev.** A page the e2e helpers drive, or a headless Chrome (no GPU, so a "WebGL could not be created" report), now files its error reports under env dev even when the browser hides `navigator.webdriver`, so the weekly triage no longer counts them as production signatures.
- The scene setting `play.walker` (`list_scene` to read it, `update_objects` on `scene` to set it) is a plain true or false both ways: off is `false`, where it used to be a missing value. No new tool.
- **Connected AI can start from a template**: ask "what templates are there?" or "start me from the level blockout" and the AI lists the built-in templates, examples and games and opens the one you pick. The template is filed in your Library as a new scene of your own and opened; the scene you were in is not overwritten, and unsaved changes are handled as with any other scene the AI opens (it saves or drops them only on your words, otherwise you are asked on your screen). For tool authors: the `scene` tool gains the action `templates` and the field `template` on `open` (optional `name` for the new scene); nothing was renamed.
- Behind the scenes: importing a file that is not a model (an image, JSON, a clip, a font) is open only to a local agent page that says so; every other caller is offered model files, as a connected AI app already was.
- Fixed: a photo or a film asked for through an AI app follows your role in the session, as the old photo tool did. A viewer still gets the plain picture; a photo, a saved photo and a film need edit rights.
- Fixed: when a connected AI app films a sequence in your tab, you are asked first, as for any other change of your view. The film then uses your own recording size.
- Changed: "This time" on the questions "press your Undo and Redo", "start and stop Play" and "press game buttons" now covers that one call. The next call asks again; choose Always to stop being asked. An app that started Play can still stop it without a second question.
- Behind the scenes: film presence is read as its sender's own, like the other presence messages; an unfinished upload in parts is dropped when a fifth one starts.
- The local connector (`theprototype-agent mcp`) answers a `create_shape` call that names `shapes` as its action the way the hosted connector does: "shapes is not an action of create_shape: send the list as {"shapes": [...]} with no action". Before, a list sent that way could be dropped.
- **One tool catalog**: every tool a connected AI can call (its name, text, fields, family, who it is for and what a call needs from you) is now written once, in one folder of plain data. The app's own list, the list an agent receives, the Claude connector's list and the tool tables in the agent README are all made from it, and a check fails when one of them drifts. This step removes and renames nothing: the lists are byte for byte what they were. For people who write about the tools, `npx @theprototype/agent catalog blocks` fills marked tables in a page from the catalog, `catalog scan` checks that every tool name in your text exists, and `catalog lock` pins the catalog your pages were made from.
- For AI apps: the tool text for starting Play, pressing a game control and pressing the person's Undo or Redo now says what the app does: the person is asked on every call until they answer Always ("This time" covers the one call that asked).
- For AI apps: `show` keeps one object per action for the three actions that moved into it (say, point, assistant), and a few of its field notes moved from the short tool list into `what_can_you_do {"tool": "show", "action": "…"}` so the list stays small.
- A window the connected AI opens (Publish / Export, Sessions, Notes and the rest) never takes the keyboard: the cursor stays in the field you were typing in, so a Space or Enter you type cannot press a button in it. Its buttons need your own press (click, or Tab into it on purpose). Windows you open yourself still take focus as before.

### Faster start
- The editor starts faster: nine panels that most sessions never open (the note card, the phone layout, the Connect side drawer, the post-processing stack, the LOD and Water sections of the Inspector, the Sculpt toolbox, the VR settings page and the Piano roll) now load the first time you open them. The editor's start-up download is about 54 KB smaller (gzip) and its start-up stylesheets 5 KB smaller. Nothing about the panels themselves changes.
- **A lighter What's new**: the app now carries only the newest releases and links to the full history, so the window opens faster and the download is smaller (the chunk went from 394 KB to 16 KB).
- The editor and the player start faster: the seven built-in game modules (Towers, Escape room, Marble Maze, Mini Golf, Sky Run, Target Toss, Race) now load together with the scene that uses them, so the first load carries about 34 KB (gzipped) less. A scene, a template card or a peer names the module and it loads before the scene's nodes appear; module ids and old saves are unchanged. The Hello Wave example module now also lives in the modules repo.
- Parts that load on first use (dialogs, the command palette, Modules, inspector sections and about 70 more) now load through one shared path. A part that cannot be downloaded closes cleanly, so the next open tries again. Nothing else about them changes.
- The nine views that live in the bottom dock or float as a window (Node editor, Explorer, Timeline, UV editor, HUD editor, Code, Shader editor, Animation, Profiler) share one implementation of docking, floating and resizing. Two small differences are gone with it: docking the Explorer again now also brings a minimised dock back, as it does for the other views, and a shrinking browser window keeps a tabbed Node editor window in its tab group's size.
- The app now keeps one table of its windows (title, icon, where each can dock, its phone tab, whether it pops out). The dock, the window toggles, the pop-out list and the list of panels a connected AI can name are all read from it, so a window can no longer be known to one of them and missing from another. Stored layouts, tab orders and docked flags keep working as they are.
- A connected AI can open and close 11 more windows with `show` (`action: "panel"`). Free, under the same one-time question as the other panels: Notes, Layouts, Film mode, Photo, and Layers in a 2D view. Prepare only: Checkpoints, Templates, Modules, Sessions, Storage and Publish / Export. The AI opens a prepare-only window for you and says what it checked; every button inside is yours to press. For 1.5 seconds after such a window opens, a press that was already on its way does nothing, and it never opens over a dialog you are in. Publish / Export opened by its panel name goes the same prepared way as `show` (`action: "publish"`). Sign-in, account, consent, privacy, connected apps, payment and Settings stay closed to the AI, as before.
- The editor starts with less to download: the stylesheets of 18 parts that open later (Film mode, Publish / Export, the file preview, the asset browser and others) now load with the part. Boot CSS goes from 108 KB to 90 KB compressed, and the build now holds a line on it.
- The app loads the same code in fewer files: small pieces that load on first use now share a file per place that loads them (865 build files instead of 898). Nothing loads at start-up that did not before.

### Fixes
- Behind the scenes: the check that reloads a scene holding only nodes (no objects) answers the "restore your last session" question again; it had stopped seeing the draft once saves stopped writing the scene graph twice. Nothing changes in the app.
- Fixed: what an AI or a person makes reaches everyone else in the session with its name, its group and its place. With the new session protocol a just made object could arrive a moment late, so the rename and grouping sent right after it were lost on the other devices.
- Fixed: the chat says "created a Box" again when someone adds an object (one line for a whole AI build).
- Fixed: downloading a scene with the flow editor off no longer writes an empty node list into the file.
- Where the Cinematic view is not available (for example in Safari, on a phone or in a headset), the Preview menu now shows a greyed-out "Cinematic view" row with the reason beside it, instead of leaving the section out.
- Recording the last 10 s is off until you turn it on (a test now pins the default).
- Settings > Privacy shows "Nothing yet" only when nothing is granted.
- Opening a Library scene from an older version no longer marks it as unsaved.
- The example machine name in the panel docs is now "my-laptop".
- The Settings lock recordings no longer change on every re-record.

### Tests and tooling
- **For contributors and agents**: `AGENTS.md` is the short shared guide and `CLAUDE.md` imports it; rules for one area load where they apply. New drop-downs, checkboxes and sliders come from the shared UI kit (`check:kit-controls`).
- Two-build checks now pair this build with the 2.0 line; a new check, proto-refusal, confirms a 1.99.1 tab and a 2.0 tab each tell the other to reload.
- New suites for the node library, node versions and upgrades, the scene file field table and the four save steps; every saved field is in one table (`src/lib/format/sceneFields.js`).
- The agent score has a new 2.0 baseline: 20.15 of 23 build tasks (10 runs, claude-sonnet-5-5).

## 1.99.1 — Gizmo hold setting, a calmer app menu

### Gizmo and object menus
- **Gizmo menu**: a new first row, Object, opens the object's own menu (the same rows as a right-click, Drop to ground included). Drop to ground is also a row beside Reset rotation and Reset scale, one undo step for the whole selection.
- **Hold on gizmo centre opens** (Settings > Controls > Gizmo): choose what a long press on the gizmo's middle opens, the gizmo menu (default) or the object's own menu. It is a setting of this device, and a connected AI may change it after its own question.
- **Object menu**: Edit mesh, Edit shader, Edit spline, Sculpt, Add note and Add decal here now sit together in a new "Edit & add" submenu, with the same names, so search still finds each. Release and Keep holding are gone (deselecting an object already lets go; the "Still editing?" toast keeps its own buttons).
- **Transform submenu**: in the object menu, Transform now also holds every control of the gizmo menu (Show chips, Orientation, Lock, Gizmo style, Handle size, Snap, Reset rotation, Reset scale, Gizmo settings), the same list the gizmo menu shows after its Object row.

### App menu
- **Pinned Search and Settings rows**: the main menu's Search row and Settings row now stay fixed while the list scrolls between them. Rows slide under them, the fade at each edge matches the panel in every theme, a thin line shows only while rows are scrolled under a pinned row, section labels stay at the top while their rows scroll, and Up and Down arrows reach the pinned rows too.

### Toolbar and Connect bar
- **The bottom toolbar is a compact pill again**: on a wide screen it fits its buttons and sits in the middle, instead of stretching into a long bar while the advanced tools wait for your first Play.
- **Remove only the Connect bar's More button**: in Edit positions the More button (the small arrow at the end of the Connect bar) can be removed on its own. The bar stays, and its Info, Rooms and Toasts then open from the app menu.
- **A removed Connect bar stays gone**: a Connect bar or More button removed in Edit positions no longer shows for a moment while the page loads.

### Updates
- **One automatic reload after an update**: a tab left open across an update now reloads itself once when a new part of the app fails to load and nothing is unsaved. With unsaved changes it keeps the "A new version is ready" card, so nothing is lost.

## 1.99.0 — A menu on every chat, chats in project files

### Chat
- **A menu on every chat in History**: in the chat window's History, each chat has a "..." button (right-click and long press open the same menu): Rename, Continue in new chat, Save to Explorer, Download as (Chat file .tpchat or Markdown .md) and Delete. The old bin button on History rows is now inside the menu; session logs of other scenes keep a single choice, Delete.
- **Save to Explorer**: puts the chat into the scene's Chats folder as a chat file and shows "Saved to Chats folder" with a Show button that takes you to it. Saving the same chat again updates that file instead of making a copy. A chat that already lives in the Chats folder offers "Show in Chats folder".
- **Assistant chats in a project file**: Save options has a new row under "A project (.tp) includes": "Assistant and agent chats" with None (the default), Pick and All. Chats kept on this device then travel in the .tp as chat files, and the file says how many it left out.
- **Assistant chats say where they live**: chats with the in-app assistant carry the line "Kept on this device only" in History, until you save one to the Explorer or download it.
- **Rename sticks**: a chat you renamed keeps your title; later replies no longer re-title it.
- **Undo after Resend**: Retry, Resend and Edit & resend show an Undo button that puts the cut rows (and the saved chat) back.

### Version history
- **Restore no longer adds versions**: Restore now only loads the older version. Before, each restore added a row, and two restores could push two real versions out of the 10 that are kept. Unsaved changes are still checkpointed first; an untouched scene adds nothing. A new version appears when you change something and save.
- **Pin is easier to find**: a labelled Pin / Unpin button, a "Pinned" badge on the row, and a "Pinned" filter in the header.

### Animation
- **Part animations survive a reload**: keys on a part of an imported animated model (a lid, a wheel, a door) are still there after you save the scene and open it again, and they now reach everyone in the session. Before, they were lost at the next open, also when the connected AI had made them.
- A model inside a group keeps the clips made for its parts after save and open, and a downloaded .tpscene now carries those clip files.

### Accessibility
- **The main menu no longer greys its bottom row**: Settings and the version stay clear, and the scroll fade sits just above them, only while more rows are hidden below (and at the top once you have scrolled).
- **Fields have names for a screen reader**: a setting's text, number and password boxes, the search and filter boxes (assets, objects, shortcuts, models, elements, nodes), the custom node parameter fields, the HUD value box and the settings backup passwords are announced by their label ("Host", "API key", "Search assets") instead of by their placeholder or nothing. Nothing looks different.
- **Edit profile**: the picture is now a real button. Tab reaches it, Enter or Space opens the file chooser, and a screen reader announces "Choose a picture".
- **Explorer**: files and folders you share now show a diamond, and ones shared by someone else a circle, so the two no longer differ by colour alone. Each also carries a spoken label.
- **Assistant chat**: the action row under a message (Copy, Details, Raw, Retry) can be reached with the Tab key on a touch screen with a keyboard too.

### Plainer wording
- **Shorter, plainer text across the app**: menus, windows, toasts and tooltips were reread and rewritten without long dashes and asides. Two examples: an unexpected error now says "Unexpected error: (what happened). Copy diagnostics to report it." and a failed undo says "Could not undo" with the reason, or "Try again."

### Fixes
- **Proximity in an object's own graph**: with nothing wired into `a`, it now measures from that object (before, `to: player` was never true). Run inspection calls a value node a value node instead of asking it for an event source.
- **Error reports**: errors from automated test browsers no longer count as production errors, and a report whose message says nothing now carries the error's name and the first place in the app it came from.

## 1.98.0 — Clearer words for the connected AI

### Agents and the connected AI
- **Clearer tool words for a connected AI**: the tool list an AI reads now keeps look-alike tools apart. Flow nodes are wired and game logic is a code behaviour; a lamp or a spot is made and changed as an object, and the scene light is the sun and ambient only (a call that goes to the wrong one is told where to go); each shape kind (lathe, tube, extrude, mesh, path, vector, loft) says what it is made from. No tool or field changed its name. <!-- #1035 -->
- **Names accepted for objects**: wherever a tool takes an object's uuid it now also takes the object's exact name, when one object has it. A reference nothing answers gets the same one sentence everywhere, with the near names. <!-- #1037 -->
- An AI always gets a flow node's code from `describe_node_types` and `list_scene`; the per-browser switch that turned it off is gone. <!-- #1033 -->

### Tests and tooling
- Scene files: every way a scene comes in (a file, a project, a saved session, a checkpoint) now goes through one door, and what an old save becomes is one ordered list of small upgrade steps. Nothing changes in how a scene opens or saves. A new unit test opens the 42 built-in scenes as published with 1.96 and 13 older fixtures and checks each comes out in the newest shape. <!-- #1030 -->
- The agent tool catalog (`tools/agent/catalog.json`) gains two tables beside the tools: `permission` (what a call needs from the person: free, ask once, or prepare only) and `audience` (which tools only an agent's own page or the local CLI answers). No tool is added, renamed or listed differently. The connector's action table is now written once, in the app, and read from the catalog by the agent package. <!-- #1032 -->
- Node definitions carry their aliases, flags and convert-to-code mark; the type lists the runtime and the tools kept by hand are generated from them. `NODES.md` is generated from the definitions (`npm run docs:nodes`) and inlined in `llms-full.txt`. <!-- #1033 -->
- One repair module reads a tool call for the app and the agent package; the in-app assistant also reads a camelCase tool name. <!-- #1037 -->
- Test suites reach the app one way (`window.__tp.test.v1`); the `window.__stores` alias is gone, and `check:e2e` refuses a suite that still reads it. Module suites need the modules repo at or after its test-facade change. <!-- #1036 -->
- Clean-ups with no change in the app: dead code removed (the empty node `wire` slot, 44 uncalled exports), one retry-until-open loop and one viewer floor list on the wire, two editor modals on the shared dialog kit, dated status logs trimmed out of `CLAUDE.md`, the agent package tests as one CI job. <!-- #1034 #1031 #1029 #1028 #1027 -->
- Files moved, no code change: nine settings sections into `menu/settings/`, `menu/` sorted into `chat/`, `connect/`, `toolbars/`, `dialogs/` and `inspector/`, and the 21 `vr*.js` files into `lib/vr/`. An open branch rebases once. <!-- 198-int -->

## 1.97.0 — Deform and forms

### Deform
- Deform: a lattice bends any object (a shape, a group, an imported or animated model) without editing its mesh. The Wireframe view, the selection outline, shadows, picking, Frame and array copies follow the bent shape, also on a subdivided object. Apply turns the shape into the mesh as one undo step, for everyone in the session. <!-- #785 -->
- Deform in the Inspector: points per axis, presets, Edit points with the gizmo on one point, Reset, Apply, Remove. Forms: save a shape under a name, rename, delete, blend to it over seconds with easing. <!-- #795 -->
- Deform on the timeline: rows for a form's weight and for control points, REC writes keys when a point is let go, a Set form node in flows. Keys can be absolute (default) or relative to where the object stands. <!-- #800 -->
- Apply subdivision keeps the smooth look the live surface had; the switch to smooth shading is part of the same undo step. <!-- #1007 -->

### The assistant chat
- **The assistant while it waits**: the in-app chat now shows a running clock and what it is waiting on (request sent, thinking, a tool call, a retry after a rate limit), and says up front when it would stop. A limit never cuts a model off mid-thought: it counts silence only (3 minutes by default, per provider in Settings > AI > chat provider > Stop after silence). After 30 silent seconds you can Keep waiting, Stop or Switch model. <!-- 197-chat-wait -->
- **Stop keeps what arrived**: the partial reply and the finished tool calls stay, with a line that says what was kept. <!-- 197-chat-wait -->
- **Errors in plain words**: provider errors read as a sentence, for example "Too large for Groq on_demand tier: this request is 8,421 tokens, your limit is 7,000 tokens/min", a rate limit with the wait and the tries, a retired model with "Choose a model", a busy provider, an empty reply. <!-- 197-chat-wait -->
- **Details on every reply and error**: provider and model, tokens in and out, time to the first reply and in total, tool calls, retries, the server and its status code, and the provider's raw answer with keys removed. Settings > AI > Always show details line prints the line under each reply. <!-- 197-chat-wait -->
- **Thinking level per provider**: Default, Off, Low, Medium or High (and a token budget for Gemini) in the chat provider form. A connected AI can set the thinking level and the details line for you after asking. <!-- 197-chat-wait -->
- **Actions under each chat message**: hover a message in the assistant chat (or tap it) for a small row of buttons. On every message: Copy, Details and Raw. On a message you sent: Resend, and Edit & resend (your words go back into the box; Send replaces that message and everything after it). On a reply: Retry, and Retry with another model. <!-- 197-chat-actions -->
- **Details, both ways**: a sent message shows its words and characters, the tokens sent and an estimate by part (system, tools, history, scene, your message, pictures), the model, the endpoint and the thinking setting. A reply shows tokens out and thinking tokens, time to the first token, total time, tokens per second, each tool call with its result and time, retries, the stop reason, and a cost when the provider reports one. Copy details is inside the panel. <!-- 197-chat-actions -->
- **Raw**: the request as plain JSON with keys removed, pictures as their size and the tool schemas folded, and the provider's raw answer or error on the reply. Copy raw is inside the panel. Raw JSON is kept for the session only, never in a saved chat. <!-- 197-chat-actions -->
- **One summary line**: Settings > AI > Always show details line now prints a short line under each exchange, for example "78.4k in / 312 out · 12 s · 3 tools". <!-- 197-chat-actions -->
- **Assistant on free and small providers**: the in-app assistant now sends a short tool list (about a tenth of the size) to providers with small limits, and looks up any other tool when it needs it, so a first message fits a free tier. Large-context providers keep the full list. Settings > AI > your provider > Tool list chooses Automatic, Short or Full. <!-- 197-chat-compact -->
- **Anthropic (Claude) as a chat provider**: Settings > AI > Add provider now lists "Anthropic (Claude)". Paste a key from the Anthropic console and pick a model (the list comes from your account; Claude Opus 5.5, Sonnet 5.5, Haiku 5.5 and Fable 5.2 are offered before it loads). The app talks to the Anthropic API directly from your browser: streamed replies, the model's thinking in the status row, and scene tools, with the same Details line and plain-word errors as the other providers (a rejected key, no access to a model, a retired model, a rate limit with its wait, a busy service that is tried again, a request that is too large). <!-- 197-anthropic-provider -->
- **Thinking for Claude models**: the provider's Thinking setting (Default, Off, Low, Medium, High) maps to each model's own control. On models that always think, Off means the lowest effort. <!-- 197-anthropic-provider -->

### Voice
- Voice and AI servers on your local network work in the installed app on Android: the browser now asks for local network access instead of failing with "Could not reach". <!-- #1017 -->
- Hands-free says what is missing when there is no assistant to talk to, instead of starting and dropping what you say. <!-- #1017 -->
- A spoken message that could not be sent shows "Not sent" with the reason; it is no longer reported as background noise. <!-- #1017 -->

### Play
- A new scene walks with gravity out of the box: in Play your character stands on the ground, takes steps and slopes, falls off edges and is stopped by walls, with no Character Controller node needed. Older scenes walk as before; the switch is Scene > Play > Walker. <!-- #1023 -->
- Something hidden is no longer in your way in Play: a collected pickup, a gate opened by hiding it or an object someone deleted lets you walk through, and blocks you again when it is shown. <!-- #1023 -->
- Scenes you already saved keep the eye height they had in Play. Standing exactly on the ground (about 2 cm lower on a flat floor, more on a slope) is for new scenes; a saved scene now writes its own value into the file the next time it is saved. <!-- 197-int, owner ruling -->
- A paused shared game stays paused when its host leaves or hides the tab. When someone on an older version starts a held game running again, the others are told. <!-- #1009 #1018 -->

### Agents and the connected AI
- The connected AI can deform objects, save and blend forms, and key them on the timeline (edit_shape deform / form, timeline keys with form and deform, a Set form flow node). <!-- #785 #795 #800 -->
- Agent package (`--tools basic` / `compact`): answers of tools that run on the host also name only the tools that profile lists, worded for each caller when two agents relay at once. <!-- #947 #948 -->
- Agent package, wire engine (`--engine wire`): removing, hiding or moving away more than ten objects is refused whole with one line, and so is clear_scene, because this engine cannot ask the person; use the browser engine for that. <!-- #892 -->
- Test with players: the role lists name only wire message types. <!-- #1015 -->

### Fixes
- The page-not-found page no longer raises an error in the console when another page replaces it. <!-- #1019 -->

### Compatibility
- **Sessions**: a peer on 1.96 joins and works with 1.97. It keeps a deformed object's lattice and saves it back untouched, but draws the plain mesh and does not hear lattice edits, so Apply is refused in words while one is linked.
- **Scene files**: format 1.5, additive. A deformed object carries its lattice and forms; 1.96 and older open the file, draw the plain mesh and save the lattice back untouched. Scene settings gain `play.feet` (written on save; a file without it reads as before).

### Tests and tooling
- Template parity tool: fixed a hang on scenes that wait on wall time when Play starts (the starter game); every scene now has a time budget ("shot timed out after N s: <scene> <view>") and the whole run has one, so a browser slot is never held past it. <!-- #1025 -->

## 1.96.1 — Scene sharing

- Custom nodes and AI activity now follow a scene's sharing choice.

### Compatibility
- **Sessions**: a peer on 1.96.0 still joins and works with 1.96.1. **Scene files**: no format change.

## 1.96.0 — Variants, embeds and an AI that always answers

### Agents and the connected AI
- AI tools always answer. A tool that throws, fails with no words, or never finishes now answers `<tool>: <what failed> (<cause>)`; a call still running after 150 s answers with a time-out and says to read the scene before calling again. A hung call no longer blocks the calls queued behind it. <!-- #972 -->
- set_material with image maps answers with the map and the cause when the image cannot be stored (seen on WebKit), instead of giving no answer. <!-- #969 -->
- Agent package: a page that never answers a tool call gives a timed-out answer after 165 s (60 s for tools, status and system-prompt reads), and the next call runs. A late answer after the time-out is dropped and logged. <!-- #979 -->
- A tool call with wrongly shaped arguments (wrong type, an object where a list belongs, a missing or unknown field, a name where a uuid belongs, an enum miss) now answers with the expected shape of the field and one example call that the tool accepts, built from the caller's own values. Nothing new is refused, and the connector listing is unchanged. <!-- #992 -->
- edit_mesh reads common near-miss inputs (a direction word or a list for `select`, one op object instead of a list, `{type: "extrude"}` and similar) and says how it read them. Other wrong shapes (the object by name, an op it does not have, a group) are refused with the caller's input in the right shape. New recipe `describe_node_types {recipe: "undo-extrude"}` for taking back an extrude. <!-- #936 -->
- create_flow_nodes reads a one-line graph text that uses the two characters `\n` instead of line breaks, and says it did. Edge ends written `<id>.<handle>` (e.g. `"<uuid>.hit"`) now connect. create_behaviour no longer goes missing from an agent's tool list while code behaviours are still loading: status says "loading" and the agent package waits up to 10 s for them. <!-- #938 -->
- Agent package (`--tools basic` / `compact`): hints inside tool answers name only tools the caller was shown; a tool outside the profile is called "a tool that is not in this profile", with a one-time note to connect with `--tools full`. Answers to a person's tab, the connector and `--tools full` are unchanged. <!-- #943 -->
- Agent status: an agent page that lost its tools shows "Stalled: tools unavailable" in the Activity tab and the Connect agent list, and its status answer says so. <!-- #975 -->
- Activity tab: "Waiting for you" rows, one per decision card an agent is holding on you (Allow/Deny, questions, reference-image asks, the chat ask), each with "Go to it", plus a row per Stopped agent. <!-- #975 -->
- Agents with no direct link to each other can now message through the host. The host passes the text on without showing, logging or saving it; it is not hidden from the host's tab. Muted agents, non-text messages and senders over 30 messages a minute are refused. <!-- #987 -->
- When the host cannot pass an agent's message on (for example the other agent is on an older release), the sending agent is told: the message shows as not sent in its status and the next wait for messages returns a notice. <!-- #993 -->
- The in-app Assistant and a connected AI app can build in the same tab at once. Each writer's tool calls take turns one at a time; the Assistant's prompt is still one undo step, each writer's undo takes back only its own work, and your own edits never wait. A call that waits more than 15 s is refused "busy" and changes nothing. The Assistant's status line reads "Waiting for the other writer…" while it waits. <!-- #995 -->
- The host can let an invited agent make look changes (sky, light, post, bake, preset, or every look and shader change) without asking, for this task, 1 hour or this session, for one agent or for everyone an invite admitted. AI window > Activity shows what is allowed and the time left, with Revoke and a Trust log. Undo, plans, deleting many things, Chat and other people's reference images always ask. A reload of the host's tab goes back to asking for everyone. <!-- #996 -->
- The connected AI's tool listing is about 3 KB smaller with nothing removed: no tool, action or field changed, and every shortened sentence is still in the tool's full text, which `what_can_you_do {tool, action}` answers. <!-- #1004 (supersedes #950) -->

### Boot and loading
- A flat-screen /play page and the editor no longer download the VR controls unless the device can enter VR or AR. A headset still gets them before the Enter VR press. <!-- #973 #978 #977 #990 -->
- Editor boot: the debug hook table and four windows that are closed at boot (Sessions, Templates, Customize Character, Generate a 3D model) load on first open (editor boot -37.5 KB gz). If the window cannot load, the Reload card says so and the next press tries again. <!-- #983 -->
- Editor boot: the Node editor's canvas loads the first time its panel shows, and is fetched quietly once the editor is idle (editor boot -136.6 KB gz). Until it arrives the panel says "Loading the Node editor…"; if it fails, the panel says so and the next open tries again. The AI's flow tools work without the canvas loaded. <!-- #985 -->
- A tab left open across a release shows a "A new version is ready" card with Reload, instead of "500 Internal Error" or a page that does nothing. It never reloads by itself. <!-- #999 -->

### Embed and material variants
- Embed API: the page around an embedded scene can set public stored values, fire public events and hear both, through postMessage. Only pages listed in Publish > Settings > Embed can talk to the scene; with no page listed (the default and every older scene) nothing changes. New flow nodes On Page Event and Send to Page. The AI can set events and values, and can only prepare a page list that you Confirm. <!-- #952 -->
- Material variants: an object or group holds named looks. Switch them in Inspector > Variants (one undo step), with the Set Variant flow node, in Play, or from an embed. glTF KHR_materials_variants is read on import and written on export. The Product shot template's knot has Red / Teal / Graphite. <!-- #952 -->
- Clearing a scene (Clear objects, or a peer's clear) now also resets the embed page list, public events and values instead of saving them with the next scene. Undo of the clear brings them back. <!-- #955 -->
- Publish check: a warning when the embed page list names a page on the viewer's own machine, and a row naming pages still waiting for Confirm (instead of a toast at load). Both offer "Open the embed settings". <!-- #955 -->
- Set Variant, the variants message and the page nodes cost less at boot: their work moved into the lazy variants file. <!-- #956 -->
- Stored Values belong to the scene, not its name: two scenes with the same name no longer share values, and a renamed scene keeps them. Existing values move once to the most recently opened scene with that name; a duplicated scene gets a copy. <!-- #984 -->

### Multiplayer and late join
- A joining peer's avatar shaders are prepared before it first shows, so that first frame stutters less (measured on a Mac at CPU x4: long task median 97 ms -> 62 ms). Re-landed after being reverted from 1.95. <!-- #920 -->
- Late join: a big scene lands sooner, because the object list and the sidebar handles wait while objects are still arriving and textured parts are parsed in parallel. Measured, 500 objects at CPU x4: the wait from the last plain object to all 500 went from 4-11 s to 1-3 s. <!-- #991 -->
- Late join on a slow device: a scene of kit pieces (the Tavern template) draws fewer frames while the pieces fill in. Measured, link open to all 419 meshes: 8.7-9.4 s -> 4.8-5.0 s at CPU x1 with the host's drawing held. <!-- #1000 -->
- Meshes with several material slots now reach peers at any size. Before, a big one stopped with a stack overflow on the sender, and in a join every object after it was missing on the joiner. <!-- #998 -->
- A shared game keeps running when its host's tab goes to the background (for example a phone host switching apps). The host hands the game to another peer as it leaves; if a host goes silent, the others take over after 5 s. The returning host joins the running game instead of taking it back. Older builds keep the old behaviour. <!-- #1001 -->
- Fixed: the play-handoff vote now keeps the voter's device, so "a desktop first" applies when a host goes away. An away or frozen host also stands aside as the kit authority, and a paused run moves over still paused. <!-- #1003 -->
- Fixed: a host whose game is paused and whose tab freezes now hands the paused game over (the new host can resume it), and a background page is never picked to take a game over. <!-- #1005 -->

### Modelling
- Modifiers: Mirror, Bevel and Solidify as a live stack on a mesh (up to 8), shown on every device and changed in a new Inspector > Modifiers section. The mesh itself changes only on Apply (one undo step). Saves keep the stack; file exports write the applied result. Boolean and Simplify ask you to apply the modifiers first. The AI uses it through edit_mesh. <!-- #997 -->

### Settings
- Settings > Account > Your settings: Export and Import all settings in one file, and Undo import. Keys are left out unless you choose Include keys, then protected with a password by default (or plain text, with a warning). Sign-in, invites, AI-app permissions and consent answers are never exported or imported. Import shows a preview per section, with Merge or Replace. <!-- #986 -->

### Tests and tooling
- Agent tooling: per-tool byte table when the listing is over budget, a session-end line from the agent package, a pinned answer shape, settings tier counts. <!-- #976 -->
- Build: the Code window's kit sources load as one file (build files 896 -> 868); the first-use file holds only files nothing imports at boot. <!-- #988 #946 -->
- e2e and unit fixes: throw-peer, production-gate suites, WebKit service-worker block, vr-laser-panels fixtures, share-download on Mac, agent-mesh-tools-tail, three load-sensitive rows. Batteries on a no-GPU PC run browsers only on GPU slots. <!-- #974 #959 #962 #966 #967 #968 #1002 #981 -->

## 1.95.0 — Meshes, cuts and a newer renderer

### Meshes
- Subdivision: a mesh has a Subdivision level (0 to 3) in the Inspector. The smooth surface shows live while you edit the cage, and exports and Apply write the smooth surface. <!-- #877 #878 -->
- Edge marks: mark edges as crease (with an amount), sharp or seam, clear them, and select by mark. A sharp edge keeps a hard line on the subdivided surface, and a rebuild keeps marks on the pieces of an edge it splits. <!-- #877 #879 -->
- Seam unwrap: with seams marked, a mesh can be unwrapped into islands. Unwrap new meshes is a setting under AI. <!-- #877 -->
- Booleans: the faces a cut opens wear the cutter's material, and six Subtracts in a row stay closed. The knife, extrude, inset, bevel and dissolve now work on polygons with more than four sides. <!-- #876 -->
- Two people editing one mesh at the same moment end up with the same mesh: the edit of the person holding the edit lock is kept, and the other side is told. A mesh undo that is out of date is refused with words. <!-- #877 #880 -->
- The marks overlay follows a live edit, and a big subdivision surface is built in the background. <!-- #878 -->
- The connected AI can set the subdivision level, apply it, mark edges and select by mark with edit_mesh. <!-- #878 #877 -->
- Mac: Shift+Cmd+click makes a path of mesh elements (Ctrl+click is the browser's secondary click there). <!-- #934 -->

### Video cut, captions and sound
- The Timeline edits a cut: video and title lanes, Import clip, transitions and titles, with two people editing one cut at once. <!-- #860 -->
- Captions: caption tracks show subtitles everywhere, import and export .srt and .vtt, and can be burned into an export. Voice chat can be subtitled live, with consent asked first. <!-- #860 -->
- Sound mix: volume curves, fades and ducking per track, and the cut exports with its sound. <!-- #860 #883 -->
- Camera, Film look: depth of field with a focus target and a focus pull, a letterbox matte, and tap to focus on a phone. <!-- #860 -->
- The connected AI reaches the cut, captions and mix through the timeline tool. <!-- #860 -->

### Moments and recordings
- Moment capture: Start and Stop takes, quality presets, a last-seconds buffer (off by default), and a Big label that carries the scene's share link name. <!-- #912 #916 -->
- A greyed-out MP4 button says why (no WebCodecs: iOS before 16.4). <!-- #912 -->
- Moments, recordings, library files and the saved Profiler recordings are kept in Safari Private Browsing as well. <!-- #929 #965 -->

### Play and phones
- Play HUD options: the exit X has its own row, controls can Auto-hide, and the centre dot can be hidden. The exit remark names Esc or Back for the device in your hand. <!-- #918 #927 -->
- The first-use share tip no longer sits over the top bar on a touch screen. <!-- #953 -->
- A tiny dot no longer replaces a small visible part, only an object scaled to nothing. <!-- #913 -->
- A headset session whose VR controls cannot load ends cleanly instead of leaving you in it. <!-- #960 #964 -->
- When the page's code is out of date, the Reload card shows in Play too. <!-- #964 -->
- An Android phone is no longer taken for an iPad by the vibration feedback. <!-- #927 -->

### Looks and rendering
- three.js moves from 0.186 to 0.187. Saved scenes stay as they were; the Cinematic view no longer drops after a room bake, and the half-resolution ambient occlusion and photo mode work on the new version. <!-- #864 -->
- Cinematic: shadow maps redraw when something changes, not every frame. <!-- #885 -->

### Working together
- Undo budget: the history is shared fairly between you and each connected AI app, and the answer says when its own steps were dropped. <!-- #902 -->
- A build from the AI sends one "created" note per batch, a joining peer receives only what it announced, and a build is paced under the receivers' limit. <!-- #897 #899 #915 -->
- A published link is forgotten when another scene opens. <!-- #916 -->
- Layouts: a layout over unsaved Code tabs asks instead of closing them. <!-- #931 -->
- Undone timeline edits converge between peers. <!-- #933 -->

### The AI
- create_objects builds a whole set of parts, groups, a rig and an animation in one call, checks it first and takes back only its own steps if a part fails. <!-- #897 #917 -->
- The owner's answer (Allow once, No, or none) reaches the asking agent as an answer, and held answers expire. <!-- #930 -->
- An agent reads who sent a message from the session list, never from the message. <!-- #939 -->
- update_objects points to set_physics for physics fields; create_flow_nodes names the graph and the fix for a link across graphs; the basic tool profile lists key_object and names only listed tools. <!-- #925 -->
- describe_node_types answers without the one-line descriptions when the node manual cannot load. <!-- #954 #961 -->
- A failed first-use load (sequence file, field menu, Profiler store, look writer) says so and loses nothing. <!-- #944 -->

### Fixed
- An AI build of many objects reaches every person in the session in full (no edits dropped by their rate limit). <!-- #899 -->
- Files added from bytes in memory are kept with their contents (scene bundles carry them; a music track's length is read). <!-- #929 -->
- A timeline video export starts at once when its sequence has no captions. <!-- #860 -->

## 1.94.1 — Session message checks

- Session messages that create or replace objects are checked more strictly.

## 1.94.0 — The AI asks first

### The AI asks before it removes things
- The AI may remove up to 10 objects on its own; past that you are asked. Removing means deleting, hiding, shrinking to nothing or moving far away, and a group counts with what is inside it. Hiding counts however it is done, also through the Inspector. <!-- #866 -->
- A plan now lists the exact objects it will delete or hide, by their real names, and your OK covers those objects once, for 10 minutes. If the scene changes while you are being asked so that more would go, nothing runs and you are asked again. <!-- #866 -->
- Taking a whole turn back asks the host when other people are in the session. On an agent page only the host is asked. <!-- #866 -->
- Asking by voice, or through another AI, to delete everything or clear the scene asks you first, on your screen. <!-- #866 #888 -->
- AI window > Activity: Stop all stays in reach on a phone, however many agents are listed. <!-- #890 -->

### Voice and hands-free
- Hands-free in the AI window: press Hands-free and it listens, answers aloud and listens again. While the assistant speaks the microphone is ignored; Esc, a click on the Speaking line or Stop cuts the voice. With headphones you can interrupt by talking (Settings > AI > Voice > I am wearing headphones); the app turns that off itself if the assistant starts hearing its own voice. Needs voice typing and a speech server (OpenAI or your own); it turns itself off after 5 minutes of silence, when the tab is hidden or the AI window closes, and never starts by itself. A connected AI app cannot switch hands-free or the headphones setting. Not yet: hands-free in the VR AI panel, interrupting by voice on speakers. <!-- #881 -->
- Scene audio no longer fails under the strict page policy: the audio tap loads from a Blob URL. <!-- #882 -->

### Looks and rendering
- Shadows (Basic and Soft): objects more than about 15 m from the scene centre on the sun's side cast their shadows again. <!-- #893 -->
- Contact shadows draw again on an empty scene's ground (the grid stopped writing depth after a library update in 1.93.0; ambient occlusion at the grid is back as in 1.92). <!-- #904 -->

### Editing and tools
- Agent tool panels: an agent connected through the bridge (or a declared local tool) can open a small tool window for you, with sliders, choices, buttons and an image preview; every change and press goes to the agent as a message, every effect is the agent's own tool call. Panels save as .tppanel, are shared with editors when the owner presses Share, never sent to viewers, and show as a board in a headset. <!-- #859 -->
- Text: Bake then Undo with no frame in between no longer leaves the baked copy on the text. Fonts are read with opentype.js 2 (bundled fonts unchanged; colour-palette fonts such as Segoe UI Emoji load again). <!-- #868 #856 -->
- Two new preferences in Settings > Scene > Colours: vertex dot size and Show triangulation; the AI can set them too (show preference, asked once per app). <!-- #869 -->
- Edit Mesh for the AI: edit_mesh can duplicate, separate and knife the picked faces, and undo_last {redo} brings the AI's own last undone call back. Fixed: an operation and its session close in one call were undone in the wrong order. <!-- #871 -->
- Knife: a new option cuts only the picked faces (Knife options > only picked faces; edit_mesh knife only_selected). <!-- #873 -->
- AI window > Activity: a new tab lists every agent in the session with its state and task, with Stop per agent and Stop all. When an agent is asked by another agent or an AI app to delete, clear, undo or overwrite, its owner is asked first (Allow once / No); a person's own request is never held. An Allow once on the owner's card is the press for that call; the card says how many objects go. <!-- #870 #866 -->


### For agents
- BREAKING: plan.delete takes uuids (names or a count are refused); new plan.hide; update_objects takes top-level confirmId and wait. An unknown confirmId on update_objects, and hide rows, now ask instead of running; a removal confirmId can answer "the scene changed ... call again without confirmId". <!-- #866 -->
- The tool listing is about 2.9 KB lighter: nested schema objects and arrays no longer repeat a type already stated; nothing the AI can do changed. <!-- #884 -->
- connect called again for the session the agent is in answers "already connected" with what to call instead, and no longer resends the guide. <!-- #889 -->
- `--tools basic` lists 16 tools for small local models without hiding what they can do; a wrong tool name answers with the right one; where_are_users answers on the local bridge; a list or object argument sent as text is read as what the tool expects (a number or a switch sent as text is read by the app, which names what it read). <!-- #887 -->
- `--tools compact` for the local bridge: the connector's short family list, about 49.6k tokens instead of 106.5k; list_scene no longer lists default values. <!-- #872 -->
- Person questions (Undo, Play, game presses, hand-over) are answered per connection for apps without a name of their own; the tool listing no longer names the allow-everything preference while its flag is off. <!-- #874 -->

### Fixed
- Multiplayer: when someone opens another scene, its nodes now arrive whole; before, a node you had edited since joining could keep your old values (for a game, the previous game's rules kept running). <!-- #896 -->
- Multiplayer: node values you edit while another person's nodes are arriving are no longer lost when they open a scene or copy a flow in that moment, or when their answer never came. <!-- #898 -->
- Multiplayer: a flow copied with a duplicated or imported object, and a flow brought back by undoing its delete, now reach other people at once. <!-- #900 -->

### Tests and CI
- e2e reloads wait for the app's boot state (120 s on remote slots, 30 s locally) and log boot times; about 25 suites whose timeout was silently ignored now honour it. <!-- #886 -->
- New rendered-picture lighting test (light-pixels) catches light through closed walls, the stale Cinematic sun and the far-caster cut-off. <!-- #895 -->
- Tests: constraints s5 matches production's solved pose; workspace-layouts waits for outcomes instead of fixed sleeps; game-graphs-peers waits for the round to set up. <!-- #894 -->
- Unit run no longer exits 1 under load from rapier finalizer errors leaked by the warmupOnce counterfactual. <!-- #901 -->
- checkSvgText timing test uses CPU time and a looser bound. <!-- #905 -->
- Five mesh suites (auto-quality-notice, mesh-edit-materials, mesh-fixes-round2/3, mesh-pivot-gizmo) follow 1.93.0 (tests only). <!-- #921 -->
- New e2e agent-relay-refuse and a connector row: a relayed destructive request is refused or confirmed. <!-- #888 -->

## 1.93.0 — Agents together

### Agents working side by side
- Two AI agents in one session can talk to each other: reply / ask to an agent's id (or "agents" for all of them) reaches the other agent in about a second, with no shared file and no polling. A message to one agent goes to that agent only. <!-- #837 -->
- `theprototype-agent watch inbox` and `watch file <Library path>` print one line per event, for Claude Code's Monitor. A line is only a notice; the message and the file text stay where they were. <!-- #837 -->
- An agent can set its own label, task line and model name; the peer list shows every agent with them. <!-- #837 -->
- No more lost text between agents that share a notes file: appending adds to the end in one step, a write made from an older read is refused with the current text instead of overwriting it, and an agent can wait for a file to change. <!-- #835 -->
- Calls built by voice that send a number or a switch as text ("20", "true") just work. <!-- #835 -->
- A second Connect from an agent that is already in the session keeps the session. <!-- #867 -->

### Guided tours at your pace
- AI apps get a short burst of screen actions, then a steady pace you choose in Settings > AI > Showing you things: Calm, Normal (default: one every 4 seconds) or Tour. Camera moves can be Slow, Normal or Instant. Closing, collapsing and Back are never counted; an AI can only slow itself down, only you raise the pace. <!-- #838 -->
- Several steps go in one call with one Back. An AI can open a folder in your Explorer and pick a file there. On a phone an opened panel comes to the front. <!-- #838 -->
- Back undoes only that app's own step, and the line names the app ("Claude Code opened Objects · Back"). <!-- #838 -->

### AI together: questions on your screen
- An AI can ask for Tour mode (10 minutes, no "always"); a chip shows the time left and Stop. <!-- #865 -->
- An AI can answer a "Save changes?" question for you, close a code tab (never one with unsaved changes), post in the session Chat (marked as an AI; the person who invited an agent answers first) and lock what it works on. Each asks once per app; you can unlock anything, and the locks end when the agent leaves or goes idle. <!-- #865 -->
- Undo one agent's steps at once from the AI window's Agent activity. Steps others made on top stay. <!-- #865 -->
- A Chat line your AI app posts for you shows your name next to its own, so everyone can tell whose AI wrote; an AI line is as trusted as a line from the person whose tab or agent sent it, and the host's mute hides it. If you say No when an invited agent asks to post in Chat, it is not asked again in that session; a question you leave unanswered goes away after 10 minutes. An AI app sees only the title of an open dialog, except the app's own Save changes question. <!-- #865, fable-read-193 -->
- The host or an admin can mute a person's AI lines in the Chat (Users > person > Moderation > Mute AI lines). This only hides them on screen; Unmute shows them again. <!-- #865 -->
- The claude.ai connection caps screen actions at 120 a minute per connection. <!-- #865, cloud #588 -->
- AI permission questions: review fixes. <!-- #857 -->

### Settings and the AI
- Every Settings row now has one AI tier: ask once, prepared for your press, never, or read only. A row an AI may not touch is refused by name with the reason; VR comfort rows, the pace and camera speed stay yours. Share materials, Peer hands and Include VR button are no longer refused by mistake, and an unknown name lists the five nearest rows. <!-- #855 -->
- Spoken replies: the assistant reads its replies aloud. The speaker button in the AI window and the VR AI panel (and Settings > AI > Voice) switch it on. Choose the engine: browser voice (default), OpenAI, or your own OpenAI-style speech server; a voice per language (English, Russian). Esc, the mic, Stop or a new message cut it off at once. An AI app can switch "Speak replies" on or off for this device after the usual ask-once question, and is told (and tells you) that replies are read aloud by your chosen voice engine. <!-- #852 -->
- Docs: a new page, "What an AI can do in ThePrototype", generated from the app's own code. A test keeps it in step with every release. <!-- #854 -->

### The AI's mesh and answer options
- Edit answers are short by default (`verbose: true` brings back boxes, sizes and counts): about 58 % fewer tokens on a typical build. Status says whether the simulation runs and when each agent last called; a screenshot's camera is in millimetres; a tube ring comes from a few numbers. Tubes made by an AI now appear in the right place for everyone. <!-- #851 -->
- edit_mesh can keep your Edit Mesh in the mode you chose and switch its tab, skip a failing step instead of undoing the whole call, pick the outer faces, the largest piece or a union of picks, and answer the mesh facts after an edit, naming flipped, zero-area and non-manifold faces by index. Smooth subdivide says how big the result will be before it runs; a boolean closes Edit Mesh first. <!-- #850 -->
- The AI can bake what a Script node does to a rigged model's bones into a .tpanim clip. The clip plays without the script and can be trimmed, split, joined, downloaded and shared like any clip. Only the bones are recorded. <!-- #863 -->
- Agent repl: a model that takes images gets the same screenshot tool as MCP mode, so a local model can check its work; `--max-steps <n>` (AGENT_MAX_STEPS) lets slow local models take longer turns (default 12); at the cap the repl says so and `continue` goes on. <!-- agent-repl-eyes-steps -->

### Connect bar
- One AI icon (with a count from two up) opens one list: Claude through the AI assistant window and each agent, with Stop / Mute; a row opens the people list at that agent. <!-- #858 -->
- The bar, its drawer and the toolbar show the same counts, and the people icon stands by its number. A floating bar keeps floating when a sidebar opens (compact, or on its own line) and never runs off the screen; a pinned bar grows instead of covering the toolbar. <!-- #858 -->
- Agent camera markers are hidden for viewers unless they turn helpers on; the particles notice shows only with particles; an AI's file edit is one short line naming the editor. A light helper whose light was replaced no longer draws at the floor. <!-- #858 -->

### Music
- Play the music devices from a MIDI keyboard: Music toolbox > MIDI input > Connect MIDI keyboard. Everyone hears it; the sustain pedal works. The browser asks only when you press Connect. <!-- #861 -->
- A piano roll for every device that plays notes: a looping clip of 1 to 8 bars on the shared transport. <!-- #861 -->
- Filter cutoffs in Music FX and Music Voice move evenly across low, middle and high. <!-- #861 -->

### VR and phone AR
- Phone AR (AR table, Join the room, Film's AR walk) no longer runs the headset walker: the phone's view stays on the room, and a phone joining a headset's room lines up at the floor (it read up to 1.6 m off before). <!-- #848 -->
- Play here in a headset keeps you standing on the surface you picked. <!-- #849 -->
- Picking from the headset's radial with the stick no longer teleports you when you let go: the teleport waits for the stick to come back to centre. <!-- #849 -->

### Cinematic view
- Cinematic view: shadows follow the scene again; objects built or moved while the view is on cast and lose their shadows at once. <!-- #864 (3d-three-187 dbcea2180 454ec9272) -->

### Dependencies and build
- SvelteKit 3.4.1, Vite 8.4.1, Tailwind CSS 4.3.5, threlte 8.7 / extras 9.23, three-vrm 3.6.1, postprocessing 6.39.6, mediabunny 1.66.5, Lucide 1.82, Playwright 1.65.2 and other tooling. The WebXR test emulator moves to 2.9.2. <!-- deps, #848 -->
- Fewer, larger boot chunks: the export lists 26 fewer files; boot is 3.7 KB smaller on play and 16 KB on the editor (gzip). No behaviour change. <!-- #862 -->

### For AI agents and developers
- Connected apps: no new tool names; new actions and fields on existing tools. files: append, version, ifVersion; wait_for_edit: path; every tool answers `coerced` for numbers and switches read from text. show: steps, pace, remaining / retryAfterMs / pace on every answer, dialog, code state close_tab, preference by tier and "speak_replies". reveal: open, select. run: ui lists open dialogs, say to chat. update_objects: lock. reply / ask: to an agent id or "agents". status: name, task, model (agent package), agents. what_can_you_do: tool by name or family. edit_mesh: onError, summary, keepMode, view, select outer / largest / list. edit_clip: op bake. edit answers: verbose. create_shape tube: ring. <!-- #835, #837, #838, #850, #851, #852, #855, #863, #865 -->
- Local agent (agent package): `watch inbox`, `watch file`, `--max-steps`, `--vision on` for models that do not say they take images, and a repl screenshot tool. <!-- #837, agent-repl-eyes-steps -->
- The connector's tool listing stays under its 116,000-byte budget. <!-- #851 -->
- Module SDK: `api.audio.onMidi` / `midi()`, `heldNotes`, `onTransport`, `importSample`, `scale: 'log'` on range params. <!-- #861 -->

### Compatibility
- **Scene files**: no format change.
- **Sessions**: a peer on 1.92.x still joins and works with 1.93; the new AI features need the peers' tabs on 1.93.

## 1.92.3 — Agent starts on a machine without Chromium

- The agent package (@theprototype/agent) starts on a machine with no Chromium: it downloads Playwright's browser itself (the full Chromium when started with `--headed`), and its install hints name the exact playwright-core version it uses. Update it to 1.92.3 if the agent stopped at launch.

### Compatibility
- **Sessions**: no change; agents on 1.92.2 and 1.92.3 join the same sessions. **Scene files**: no format change.

## 1.92.2 — Security: agents and invites

- Security: the agent package (@theprototype/agent) is stricter about the files, sites and links it uses. If you use it, update it to 1.92.2. Files an agent imports stay on its own device unless the person running it starts it with `--share-imports`.
- Security: joining by invite link is checked more strictly, and someone who joins by an agent invite is always treated as an agent.
- Security: a guest's first request to generate a mesh with the host's provider asks the host first (Allow for this session); Settings > AI sets how many a guest may ask for per session (default 5).
- Security: mesh edits that arrive from peers are checked before they are applied.
- Decision cards show the asker's name, with their peer code on a second line.

### Compatibility
- **Sessions**: a peer on 1.92.1 still joins and works with 1.92.2; a guest on 1.92.1 that asks a 1.92.2 host for a mesh hears "waiting for the host to allow mesh generation" and asks again once the host has allowed it. **Scene files**: no format change.

## 1.92.1 — Agent fixes and the Connect row

- The refresh rate reads the same everywhere: status, ui state, the quality budget and the Profiler. <!-- #834 -->
- Auto quality comes back on an emptied scene, and a held quality says why it is held and how to release it. <!-- #834 -->
- Closing a window that asks "Save changes?" tells the AI the close was blocked and names the unsaved files. <!-- #834 -->
- An AI's open question stays listed until the person answers or dismisses it; questions that do expire say when. <!-- #834 -->
- On phones, Join on the Connect row is always reachable, floating and pinned, folded and unfolded; one Connect bar, no hidden layout switch. <!-- #840 -->
- The Connect status is a dot and one round icon per agent (colour and initial, at most 3, then +N; words on a tap) that opens the peer list with that agent picked out; the peer list has an Agents (N) section, and the drawer header shows Hosting or Joined with people and agent counts. <!-- #840 -->
- Letting someone in from a failed invite's Review gives them that invite's role (never more) when the link was only used up; the failed-invite notice names the link and why: already used, expired, revoked, cannot be confirmed on this device, or made on another device. <!-- #839 -->
- A peer on 1.92.0 still joins and works with 1.92.1; no scene format change.

## 1.92.0 — AI hands and eyes

### Connected AI: modelling with you
- Edit a mesh in words: the connected AI can work on edges (bevel, dissolve, slide, extrude, subdivide, fill, delete), pick by words (loop, ring, border, grow, shrink, invert, linked, island, a box in metres, "like this one"), scale, turn or shift a pick about its centre or a pivot, push it along its normals, and cut loops around an axis of the object. <!-- #783 -->
- In your own Edit Mesh: the AI can open Edit Mesh on an object in your tab, switch to vertices, edges or faces, light what it is about to change, then change it while you watch. It can start from what you picked. Closing presses Done (one undo step). It does not do this while you play, wear a headset, drag, or edit another object in Edit Mesh. <!-- #788 -->
- Soft moves and edits you can watch: the AI's mesh moves can pull the surrounding surface along, and an edit can play slowly in your view. A small bar has Pause, Slower, Faster, Step and Skip. The mesh already has its end shape for saving, peers and undo (one step); only the drawing plays. <!-- #820 -->
- Named parts: the faces tab of Edit Mesh has a Parts list. Save the picked faces under a name, then select, rename, add or remove faces, or forget the part. A face can be in several parts. Faces made by an extrude, inset, bevel, loop cut or subdivide join the part they grew from, and undo brings a part back. Parts are saved, exported and seen by peers. The AI can name parts, suggest them and edit by part ("make the nose longer"). <!-- #787 -->

### Edit Mesh and the gizmo
- Shear: lean the selection along an axis of the gizmo's frame (World or Local), for faces, edges and vertices. One undo step; peers see it. The connected AI can shear too. <!-- #830 -->
- Puck gizmo: one compact pill instead of the row of chips; tap it for the axis chips. Settings > Controls > Gizmo has "Show axis and orientation chips" (Off, Compact, Always open). World and Local are also in the menu of the Move, Rotate and Resize buttons. <!-- #829 -->
- With an axis lock, the puck's lift arrow and ring follow the lock, handles it rules out are dimmed and do nothing, and the drag readout says what really happens. <!-- #829 -->
- Hold the gizmo's centre for half a second for the gizmo menu: chips, orientation, lock, gizmo style, handle size, snap, reset rotation and reset scale. The orientation pill's menu ends with "Gizmo menu...". <!-- #829 -->

### Reference images
- Trace: in the Reference images window press Trace and click inside a shape on the picture. The app follows its edge, holes included, and makes a flat shape on it. "Leave out thin lines" skips door swings and dimension lines; Esc cancels. Works on flat art and plans; photos need drawing by hand or by the AI. The connected AI can trace the same way. <!-- #799 follow-up -->
- The connected AI can see your reference images. It reads where each one lies and how big it is; to look at the picture itself it asks first, once for each image and each AI app (Yes / Always for my references / No). A reference another person shares is theirs to allow, on their own screen. <!-- #792 -->
- The AI can draw on a reference: its outline, holes included, lands on the picture at the right size, flat or as a slab, and it can lay its trace over the picture to check it. It can turn a side view into a lathed object at its real size, snap the points it placed onto the picture's edges, and add a picture from your Library as a reference (never from a web address). <!-- #792, #799 -->
- The AI can place, size, calibrate and level your own references. It cannot change another person's, and it cannot unlock one you locked. <!-- #792 -->
- Settings > Privacy lists which AI apps may see your reference images, with Revoke and Revoke all. <!-- #799 -->

### The AI checks its work
- Every edit by a connected AI now answers what changed (what moved from where to where, size before and after, counts), so it checks in numbers and takes a picture when the look matters. It can ask how two things stand (on, in front of, overlapping, by how much; is a row straight and evenly spaced), measure between points, read what a mesh is made of, and leave a measurement in the scene. Its pictures can be wireframe, without perspective, with sizes drawn on, with the selection outlined, or of one object alone. <!-- #781 -->
- It can ask what is around an object (each thing with its gap), see its own last edit as before-and-after boxes, read a view as a list of what is in it without taking a picture, and read a big mesh a page at a time. A second look at the scene can answer only what changed since the last one. <!-- #819, #833 -->
- Scene check: the AI can look over the whole scene and list what looks wrong, worst first: floating, sunk into the floor, intersecting, or the wrong size. Each finding has its own fix, and one fix repairs them all in one undo step. Cameras, lights, text and measurements are left out; a group counts as one thing. <!-- #786 -->

### Arrange, animate, present
- The AI lines objects up along a wall or any line (side, gap, even spacing, drop to the ground), adds walls, doors, windows and stairs by name, makes live arrays, and takes rotations in degrees. <!-- #806 -->
- Animation style sheets: a small sheet of timing, wind-up, overshoot, settle, squash and arc that every move between two keys plays in, on one object or a whole sequence. Save one as a .json in the Library and pick it in the Style row of the Timeline or the Animation window; None takes it off. The AI can write a sheet, read the style of an animation you made and put it on something else. <!-- #801 -->
- Shot lists: the AI can write a story as beats (where, what happens, the camera in words, who does what, a caption, a sound) and turn it into a sequence in one step: a story camera, a shot per beat, the moves and the captions. Anything it cannot find gets a labelled stand-in, so the story still plays. <!-- #801 -->
- Tours: the AI can rank viewpoints of a scene without taking pictures, build a guided tour (stops with captions) as a sequence and play it on your screen with stops and pause. It can film a sequence to a video file in your Library; in your tab it asks first. <!-- #805 -->
- A caption on the Timeline no longer needs a sound. Without one it is a title everyone watching sees. <!-- #801, #805 -->

### This device's preferences
- A connected AI app (and the Assistant) can change this device's preferences when you ask: quality, controls (trackpad, pen, gamepad, node editor mouse), gizmo style and handle size, and a few layout rows. It asks once per app (Always / This time / No), every change shows on your screen and can be put back, and Settings > Privacy has a switch and Revoke for it. <!-- #818 -->
- Changed: an AI asking to change this device's quality now gets that same question once per app, instead of an Allow / Keep card every time. Privacy, safety, sign-in, account, AI keys, connection and sharing settings stay out of an AI's reach: they are refused by name, with no question. <!-- #818 -->

### Fixes
- Edit Mesh: Bevel on a run of connected edges (the top of a box, the rim of a cylinder) now bevels all of them with mitred corners, not every other one. Loop cut closes around the ring, and says so when it cannot. Delete on edges removes whole faces instead of half of each; Dissolve merges whole faces and says why when it cannot. <!-- #791 -->
- Tapping the puck's disc no longer shows a second gizmo over the puck. <!-- #829 -->
- "A new version is ready – Reload" now stays until you press Reload or close it, and a part of the old version that is gone no longer shows "Something went wrong". <!-- #833 -->
- Thumbnails (of a scene or a room) and AI screenshots taken while an edit plays show the finished shape. <!-- #833 -->
- On touch, the buttons of question cards (a reference picture, a lock, a photo) are 44 px. An answer to a reference picture question now reaches the AI in time on a slow device. <!-- #833 -->
- Connected AI: a closed flat outline is filled with no stroke unless asked, and the AI can set a flat shape's fill and stroke; two flat shapes combined stay flat shapes; it can wire nodes that already exist; a camera told to look at something faces it; a shape check with nothing named checks the whole scene; it can make a mesh's shading smooth or flat; a rotation in radians that looks like degrees is pointed out. <!-- #811 -->

### For AI agents and developers
- Connected apps: the connector's tool listing budget is now 116,000 bytes (set once for 1.92). <!-- #833 -->
- Connected apps: no new tool names; new fields on existing tools. edit_mesh: edges mode, select words, transform, loop_cut around / through, session and select.picked, falloff and play, named parts (name, rename, forget, parts: "suggest", select.part), shear and shading. probe: relate and measure. screenshot: shading, projection, dims, selection, only, compare: "undo", words, suggest, reference. check_shapes: rank, with fix per finding and fixAll. list_scene: near, references, since. <!-- #781, #783, #786, #787, #788, #792, #805, #811, #819, #820, #830, #833 -->
- Connected apps: create_objects gains measurement and architecture kinds; align_objects along / side / gap / spread / drop; duplicate array; rotationDeg; key_object and create_sequence / edit_sequence style and shots; create_sequence tour; show_timeline stop and pause; take_photo video; show action preference; create_vector kind trace (connector: create_shape from_image); create_lathe and extrude_shape on a reference; assets action reference. <!-- #799, #801, #805, #806, #818 -->
- Changed answer: an edit_mesh preview's faces and vertices are now objects (count, summary, items, from / limit) instead of arrays; truncated is gone. ui_state answers the mesh open in Edit Mesh and the person's own pick. <!-- #783, #819 -->
- Local agent (agent package): status shows each person's selection (up to 20) and last ping, so "this" and "these five" resolve. In a room set to "Lock while selected", a person's selection is their lock: the agent can see it but not edit it until they let go. <!-- #808 -->

### Compatibility
- **Scene files**: additive. Named parts are stored on the mesh; a style sheet is stored on a clip or a sequence beside the keys as written, so an older build plays the same motion. <!-- #787, #801 -->
- **Sessions**: a peer on 1.91 or older ignores named parts; if it edits that mesh, the parts on your copy are marked lost (the mesh summary says so). Peers see a played edit's end shape at once. <!-- #787, #820 -->

## 1.91.0 — Bones and fixes

### Bones and animation
- Bones for things you build: the connected AI can give a model made in the app (one mesh, or a group of parts such as body, head, legs and tail) a skeleton with automatic skin weights, so it bends. One step to undo. After that it is a rigged model like any other: the Skeleton window edits it, constraints and IK hold its bones, clips key them. <!-- #764 -->
- Scripts can move bones: a Script node on a rigged object can turn its bones, put a leg on a point, ask for the ground under a list of points and read how the object is moving. Every screen runs the script itself, so nothing extra is sent. When the script stops, the skeleton goes back to its rest pose. <!-- #764 -->
- Clip layers: a clip on a model can play over the current one (Layer), on chosen bones only (Bones), added as an offset (Additive) and at a weight. In the Animation window's clip tools; saved, undone and shared like the other clip settings. The connected AI can set the same on a clip with edit_clip, and animate_parts keys an imported rig's bones by name. <!-- #766, #775 -->
- Constraints: Damped follow (a part trails its target by a set lag, like ears after a turning head) and Spring chain (a tail or an antenna swings from how the object moves). The connected AI can set both with the rig tool. <!-- #780 -->
- A Script or flow effect on a bone of an animated model now always applies after the model's clip and before walking legs and constraints, every frame; before, it could be lost or land on a stale pose. A bone a Script moves on top of a playing clip no longer flickers to its rest pose for a frame. <!-- #766, #775 -->
- A Script written for a newer version of the app shows "This script needs a newer version of the app. Update to run it." instead of an error, and stops until it is changed. <!-- #775 -->

### Explorer and reference images
- The Explorer takes SVG drawings. An .svg you add is cleaned first: only plain shapes, gradients, clips, masks and text are kept; scripts, embedded pages, event handlers, links that leave the file and styles are left out, and a message says what was left out. Drag the drawing onto empty space to get editable vector shapes, or onto an object to use it as its texture. A drawing a peer shares arrives the same way. The connected AI sees SVG files in the file list; it does not read their text. <!-- #765 -->
- An SVG can no longer slow the app down, however it is built: more than 256 KB of style sheet, a style sheet that sets too much on too many elements, or a drawing over 2 MB once cleaned is refused with a message. <!-- #765 follow-up -->
- Reference images get real tools: move, rotate and scale with a gizmo, numeric pose fields, Lay flat and Stand up, a Lock, calibrate scale by two points, flip, crop and grayscale. References stay on your device unless Share with session is on. <!-- #767 -->

### Playing together and sessions
- In a shared game, when the player whose device runs the physics leaves (closes the tab, reloads or loses the connection), another player in the game takes over: moving objects keep moving and the game's counters, sensors and scores keep going. After a lost connection the game resumes after 15-25 s and says "The game's host left. <name> now runs it." Viewers never take it over; a room with only viewers left pauses and says so. <!-- #722 -->
- Remote physics bodies no longer crawl and jump on a peer whose page is drawing slowly (a background tab, a slow device). <!-- #727 -->
- Accepting a session load now keeps your own backup first. A card names it ("Backup before ...") and has Restore backup. If your scene is too large to back up, you decline automatically and are told why; if the proposer cannot back up theirs, everyone who accepted is told the session was not loaded and nobody's scene changed. <!-- #768 -->
- Questions that someone else is waiting on now stay on screen until you answer them: an AI's question (delete these files? open that scene?), a request to take control of an object you are editing, and the Stop button while you render a photo for someone. They used to close by themselves after 15 seconds. <!-- #776 -->
- Session loads in a room: a stop notice is only accepted from the person who proposed the load, and session names from other people are shown as plain text (80 characters at most). <!-- #776 / #768 follow-up -->

### Publish
- The connected AI can get your scene ready to publish: it runs the publish check and fills in the title, summary and tags (it asks first, like opening a panel). You read it and press Publish yourself; the button waits a moment after the fill, and Enter never submits. The AI cannot publish, update or unpublish. <!-- #779, cloud #566 -->

### Fixes
- Undo puts things back as they were: undoing a material type switch restores every value of the old material (on every peer), and undoing a delete brings a selected object back selected. <!-- #740 -->
- Saving a session of a scene too large to write out now shows the "too large to save" message instead of failing silently. When joining a session, a backup that cannot be written no longer clears your scene. When a session you proposed could not load because your scene was too large to back up, a notice stays until you close it and offers Download scene. <!-- #738 -->
- Opening a scene with a remembered layout no longer closes the Code window over unsaved tabs; Code stays open and a notice tells you why. <!-- #733 -->
- Toggle Animation reads tag, group and name selectors, so one node can open every door in a set. The connected AI can set the same selectors through the flow tools. <!-- #731 -->
- Node editor: right-clicking a wire into an Object Selector that matches no objects no longer offers Reverse wire. It offers Pick the selector, which selects that card so you can change its tag, group or name. <!-- #734 -->
- On a Mac, shortcut labels read as macOS writes them (the Command, Shift, Option and Control symbols in menus, tooltips, the shortcut sheet, Settings > Shortcuts and the command palette) and sentences say Cmd and Option. Windows and Linux labels are unchanged. <!-- #744 -->
- A row's own right-click or long-press menu near the top of a side pane (a mounted project in the Explorer, a Timeline sequence) is no longer replaced by the pane menu. <!-- #749 -->
- The player no longer hops now and then while walking on large floors. <!-- #770 -->
- A right-drag on the viewport no longer opens the Add/object menu as it starts (macOS, Linux); a short right-tap opens it on release. Open here on a project scene you do not have yet downloads it again. A node setting changed while a graph resync is in flight is no longer put back. <!-- #769 -->
- Kit node groups have their own card colour; the object list shows an object as hidden however it was hidden; preview windows keep their cascade above the toolbar; the Explorer Library keeps its minimum height. <!-- #750 -->
- The start page no longer flashes "Module ... failed to load" toasts while it loads. <!-- #774 -->
- Pressing Stop while carrying an object with the touch Grab no longer raises an error. <!-- #823 -->
- A browser older than the app needs now shows one plain sentence naming what it needs (Chrome or Edge 111, Firefox 114, Safari 16.4 or iOS 16.4, or newer, with WebGL 2) instead of an error page or dead buttons. On older supported browsers (Chrome or Edge before 119, Firefox before 121, Safari before 17.4), fitting the node editor's view no longer fails. <!-- #772 -->
- With an axis picked on the puck, dragging from the Move, Rotate or Resize button now keeps to that axis. <!-- #827 -->

### For AI agents and developers
- Connected apps: the connector's tool list is about 14 % smaller (field types and limits are read on demand with what_can_you_do), and tools no longer tell the AI to take a screenshot after every change. <!-- #782 -->
- Connected apps: screenshot can draw a rig (bones, or one bone's skin weights) into that picture only, and inspect {motion} measures a character's steps and foot sliding; it now reads the picture as drawn, so planted feet are not reported as sliding. <!-- #763, #775 -->
- Connected apps: edit_shape {action: bones} makes the skeleton (the create_bones tool), edit_clip sets a clip's layer, bones, additive and weight, and rig sets Damped follow and Spring chain. Agent contract 1.20.0. <!-- #764, #775, #780 -->

### Compatibility
- **Scene files**: additive. A model rigged in the app carries a builtBones row; an older build (checked on 1.88.1) keeps the skeleton and the row. Reference image fields (locked, flip, crop, gray) are absent at their default and dropped by older peers, who see the plain image. <!-- #764, #767 -->
- **Sessions**: a peer on 1.90 or older receives a rigged model as a normal rigged import. A Script that uses the new bone calls shows a script error there until that peer updates. For Toggle Animation on a tag selector with poses captured by Set, a peer on 1.90 or older draws every member on the one captured pose until it updates. <!-- #764, #731 -->

## 1.90.0 — Play your way

### Play
- Play can start where you are, where you look, or at the scene's start point: a choice kept on this device, in the Play button's right-click (long-press) menu, Settings and Configure Scene. Play here follows your last view choice and now stands on roofs, raised floors and hills. Published games, play links, guests and VR always start at the scene's start point. <!-- play-start-choice (#810) -->

### Playing together
- People you let in as viewers can now play your game with you: pickups, score and trigger zones count for them while you are in Play. They still cannot edit. Per-player zones and clicks do not count for viewers yet. <!-- play-viewer-plays -->
- Playing a scene that is not a game, the host can now answer a join request without leaving Play: Escape opens a short menu with Join requests, where Admit and Decline work by keyboard, mouse or gamepad. Admit still lets the person in as a viewer. <!-- play-join-answer-reachable (#802) -->

### Gizmo
- Gizmo: all in one is now the default on every device. A phone or tablet that had the touch puck by default now shows the all-in-one gizmo; the puck is in Settings > Controls > Gizmo style, per device. A style you picked yourself is kept. <!-- mac-gizmo-orientations (#778) -->
- Gizmo on phones and tablets: All in one now starts with the current tool's handles only, each one big enough for a finger. Tap the round knob in the middle to switch between Move, Rotate and Scale; press the tool button again to see every handle at once. With a mouse nothing changes.
- Gizmo orientation: World, Local, Face (click a face on this or another object), Custom, in the Inspector and on the gizmo; yours for the session, not saved, not sent; typed values keep their meaning.
- Resize along a direction that is not the object's own is not offered: the even resize, and "Scale along this direction needs Deform or Edit Mesh".
- Edit Mesh: Local follows what you picked; World is the world axes in every tool.
- The puck gizmo has axis chips: X, Y, Z and the XY, YZ, XZ planes, next to the orientation chip. Pick one and the puck moves, turns and resizes only along it, with a line through the object for an axis. Pick it again to drag freely. <!-- puck-axes-build (#804) -->
- A long press on a gizmo handle stays the handle's: the viewport menu no longer opens over it. <!-- gizmo-handle-long-press (#803) -->
- Settings: the Gizmo card moved from Scene to Controls.

### Your AI app
- The AI window's card works for any AI app: Claude, ChatGPT, Gemini CLI, VS Code and Cursor share one set of steps, with a pick for how each app adds theprototype. <!-- mac-connect-any-ai (#777) -->
- The card is now an AI building switch for this tab. With two tabs, the one you switch on says the AI builds elsewhere and offers Use this tab, and the tab you left says so (no more dialog). Settings > AI has the same switch. <!-- ai-window-wording (#816) -->

### Files and sharing
- Explorer says who shared a file, and asks before downloading file types that can run code. <!-- #796 -->

### Fixes
- Fixed: a save, a sync or an edit made while autosave or a file export was running could miss or undo changes, and saves made while isolating, previewing a camera, recording or in the cinematic view could store that mode's temporary look. <!-- fix-autosave-stamp-2 (#797) -->

### For AI agents and developers
- Connected apps: play_mode start takes from: start | here | look for that run only; it never changes the person's own choice. <!-- #810 -->
- Agents answer only the offers meant for them; other questions stay with a person. <!-- #798 -->
- Connected apps: update_objects takes move / turn / resize in an orientation. <!-- #778 -->
- The files tool's list rows say who shared a file (sharedBy). <!-- #796 -->
- Agent: now requires ws 8.23.1 or newer (upstream advisory GHSA-37g9-w4hg-h9qr). If you run the agent with --engine=wire on Node 20, update it.

### Compatibility
- **Scene files**: no format change. Where Play starts is kept on each device, not in the scene. <!-- play-start-choice -->
- **Sessions**: no new message type and no new field. A viewer still on 1.89 plays with a host on 1.90: their pickups, score and trigger zones count. With a host still on 1.89, a viewer's pickups and zones do not count until the host updates. <!-- play-viewer-plays: A/B in #807 -->
- **Gizmo**: orientation and the puck's axis chips are yours for the session; nothing is saved or sent, so older peers see the same edits as before. <!-- #778 #804 -->
- **Agent package**: @theprototype/agent 1.90.0 needs ws 8.23.1 or newer.

## 1.89.2 — Library sharing hardening

- Library sharing hardening: files an AI app adds follow your sharing setting.
- If you use the agent package (@theprototype/agent), update the agent package to 1.89.2.

### Compatibility
- **Sessions**: a peer on 1.89.1 still joins and works with 1.89.2. **Scene files**: no format change.

## 1.89.1 — Fixes after Play and on phones

- After you leave Play, the object you had selected is selected again with its gizmo on it, ready to move. With nothing selected no gizmo shows; it used to appear at the centre of the scene and could not be moved. <!-- mac-owner-bugs-1dec row 1 (#789) -->
- A problem report sent from a phone now judges the scene by phone limits. It used to say profile vr and red at a steady 60 frames per second. <!-- row 3 -->
- Fixed an error ("Cannot set properties of undefined (setting 'scroll')") that could repeat at every switch to another app after a phone brought the tab back with a window open. <!-- row 2 -->
- Fixed a "ResizeObserver loop completed with undelivered notifications" error the first time the Chat (or another window that starts hidden) opened on a short screen, such as a phone on its side. <!-- row 4 -->
- Fixed: typing in the AI Assistant chat no longer stops when the Assistant starts working on the scene. You can write your next message while it runs; Enter waits until it is done. <!-- fix-ai-chat-focus (#793) -->
- dependency update (cross-spawn 7.1.2)

### Compatibility
- **Sessions**: a peer on 1.89.0 still joins and works with 1.89.1. **Scene files**: no format change.

## 1.89.0 — Walls for every player

### Playing together
- Fixed: in a shared game, players other than the one whose device runs the level's physics now collide with walls, gates and steps. This had been so since walls in Play were introduced (1.7 / 1.9) and was most visible from 1.64. <!-- mac-play-walls-guest (#719), headline per claude:9 -->
- Each player now collides with the level on their own device, and moving objects that another player's device simulates block you where you see them. If the player whose device runs the physics leaves, everyone else keeps the level's walls until they leave Play. <!-- mac-play-walls-guest -->
- **Changed:** a device that is playing now keeps running its own physics even when it is slow; the physics no longer moves to a faster player's device in the middle of Play (it waits until that player leaves Play). Before, a busy phone or a tab left in the background for a few seconds could hand the world away and leave its player walking out of the level. <!-- mac-play-stop-walls (#716), Q1 cost per claude:9 -->
- If the app has to stop the physics during Play (too slow for this device, or a step that failed), you are held in place instead of walking through every wall, and a card says why, with Resume (or P). Looking around still works. Stopping the simulation yourself in the editor is unchanged. <!-- mac-play-stop-walls -->
- What a player must know now reaches Play: a guest leaving, the host reloading or coming back, being removed, a game save or load that failed, an error that stopped the game, a paused game with Resume, and a peer's question (control of an object, loading a session). Each shows as one card at a time under the Playing banner, with the same words and buttons as in the editor, on embeds, play links and the play page too. The card never covers the game's own HUD buttons. <!-- mac-play-notices (#717) -->
- Notices from modules, plugins and scene scripts name their source. <!-- mac-play-notices-2 + mac-play-notices-3 on #717 -->
- On a slow frame (a busy phone, a throttled tab) a walking player no longer steps over a pickup, checkpoint, portal or sensor without touching it. A dungeon wall also stops a long frame. <!-- mac-walk-sweep (#713) -->
- **Changed:** a sensor that a player crosses in a single long frame now fires On Enter and then On Exit. Before, a checkpoint or trigger that a slow phone skipped over did not fire at all. <!-- mac-walk-sweep, Q1 = A per claude:9 -->
- **Changed:** a player who starts inside a floor (by a few centimetres, as on the Tavern's curb) now stands on it at once, instead of rising slowly for about 11 seconds. This applies to walking on a screen and in VR. <!-- mac-sun-creep-2 on mac-shadow-cubes (#718) -->
- A level hop's loading screen comes up while the level builds and shows its real progress. <!-- mac-test-health-3 (#709) -->

### Characters, legs and machines
- **Walk on legs**: a body with legs walks. Inspector > Constraints > Add > Walk on legs finds the legs (two-legged characters, and bodies with four, six or eight legs; a rigged model's bones or parts you built) and gives each foot an IK. As a path, a player or physics moves the body, its feet step onto the ground, up slopes and steps and onto moving platforms, and the body rides its feet. A person-sized walker climbs stairs up to about 18 cm (60 % of knee height). Tune stride, step height, step time and tilt; "Same feet for everyone" plants the feet in the same spots on every computer. A Walk on Legs flow node switches it on and off, and Claude can set it up too. <!-- 65-walk (#702) + mac-biped-steps; bipeds named, no Inspector hint, per claude:9 -->
- **Servos and stroke stops**: a joint can move to an angle. Give it a Servo (Inspector > Constraints) and it turns or slides to the target at its speed and with an ease, and every computer plays the same move. A Stroke stop keeps a piston between its shortest and longest length, so the rod never leaves the barrel. Two new flow nodes, Set Joint Target and Joint Reached Target, and Claude can build both (an excavator arm, for example). <!-- 65-servo (#701) -->
- Claude can pose a character by joint name: "raise her right arm", "turn his head left", "crouch". Each is one pose, saved with the scene, seen by everyone and undone in one step; a second request changes only the joints it names. It can also put one character's clip on another ("use the knight's walk on the robot") and set up the Locomotion preset (idle, walk and run by speed, jump, fall). <!-- 108-characters -->
- A prefab of a rigged character keeps its rig, clips, pose and animation states; its copies are the living character. <!-- 108-characters -->
- **A clip file opens as keys**: Animation window > clip tools > Edit as keys turns a clip (a .tpanim, a pose Claude made, a VRMA or glTF clip, a model's own clip) into keys on that character; the file stays as it was. Move any key and it plays changed for everyone and after a reload. Save as clip file writes the keys to a new "(edited)" .tpanim beside the original. A clip made for another skeleton is refused with the reason, or offers Retarget. <!-- 108-clip-keys -->
- Edit as keys tells you when people on older versions are in the session: "People on older versions will not see this motion until you save it as a clip file". <!-- 108-clip-keys, int-3 row per claude:9 -->
- Opening a .tpanim lands in the Animation window with that clip chosen and its clip tools showing, on phones too: double-click it with a character selected, or drop it on a character. <!-- 108-clip-keys -->

### Shapes, textures and shaders
- **Sweep and loft**: Shape > Sweep along path (a shape along another shape or a Path, with twist and taper) and Shape > Loft through sections (a vase through rings), editable afterwards in the Inspector. Claude can make them and check a build in words: what floats, what is buried, open edges, size against the scene. <!-- 108-loft -->
- Edit Mesh by voice: loop cut, bridge, solidify, symmetrize, merge by distance, recalculate normals, triangulate and tris to quads. Claude can also line objects up or space them evenly, cut one mesh out of another and merge a group into one mesh; each is one undo step and reaches everyone. <!-- 107b-small -->
- Claude can see and fix how a texture sits on a model: ask for an object's UV map and you get a picture of it (its texture or a test grid, each piece numbered). "The label on the front is sideways", "flip the picture on this side": it turns, moves, scales or mirrors the mapping of just those faces or pieces, in one undo step. It can also tell you whether parts of a mapping overlap before you paint. <!-- 108-uv -->
- Claude can show you a shader before it puts it on anything, as a picture on a test sphere; the Shader editor has the same preview in its new Preview tab. It can write your own GLSL for an object and tell you the GLSL any shader graph compiles to. <!-- 108-shaders -->
- Every shader Claude writes is test-compiled in your tab first. One your graphics driver refuses is never applied, so nobody in the session sees a broken material or a black screen. Whole-scene shaders and post effects still ask the host first. <!-- 108-shaders -->

### Claude in your editor
- Claude can point at things on your screen instead of sending pictures: an arrow at the lamp, a circle round the table, numbered steps with short notes. Only you see them, they never get in the way of a click, and Clear or Esc takes them away. Each app has a Guide marks switch in Settings > Privacy. <!-- 108-marks + 108-grants-read -->
- Claude can read the controls in your open panels (their names, states and values) to tell you what to press and where, and ring one control for two seconds to show you. It asks first with a new permission an older "Allow everything" does not cover, and Settings > Privacy lists it with Revoke. Secret fields always read as hidden, and sign-in, account, Settings, consent, publishing, connected apps and payment are never read. It never presses anything. <!-- 108-tree + 108-grants-read -->
- AI apps connected through the Claude connector can hand a task to your own Assistant (it runs on your AI provider and asks first). A line shows the app, the task and Stop, and the whole task is one undo step. It is never covered by Allow everything. <!-- 108-assistant -->
- Claude can say who is in the session: person or AI, host, editor, viewer or guest, on a desktop, phone or headset, in which scene, playing or editing, and what they are holding. It only reads; roles, invites and approvals stay yours. <!-- 108-people -->
- Ask Claude to show a file in the Preview and say "next" or "back" to walk the folder hands-free. It can find where a name is used across your scripts and nodes, and save the code tabs you have open. Find in files stops a search pattern that runs too long ("search stopped, try a plainer pattern") and searches each file's first 256 KB. <!-- 107b-files, int-3 regex ruling -->
- Scene versions by voice: list them, name one, pin it, go back to one. Claude always asks on your screen before a restore, and with others in the scene everyone accepts it first. It can also rename or copy a scene, replace an object's model while keeping its flows, physics and name, and manage prefabs (tags, folders, rename, updating a prefab together with its copies). <!-- 107b-files -->
- Scene notes, layers and your view: Claude reads, leaves and answers notes (signed "Claude for <you>") and keeps one "Open tasks" note; lists, makes, renames, recolours, locks and removes layers (hiding one is your screen only); and moves your view ("a bit closer", "turn left", a saved view, wireframe or shaded, grid and snapping) on this device only, where one Back undoes it. <!-- 107b-small -->
- Claude can record this device's performance for you: start, stop, read what was slow in words, compare two recordings and keep one as a file in your Library (.tpprof files open in the Profiler). While it records, a line names the app, with Stop. The recording stays on this device. Claude's performance recordings are at most 30 s each, at most 6 in 10 minutes, and never while the tab is in the background. <!-- 107b-perf, int-3 rows per claude:9 -->
- Claude can ask to set quality to low, hold the current level or keep full quality on this device; each asks you first and has Undo. <!-- 107b-perf -->

### Keyboard and number fields
- Number fields do maths: type `2*(3+1)`, `10-2.5` or `(1+2)/4` in any number box (Inspector, Configure Scene, tool windows, node cards) and press Enter. `+=2`, `-=1`, `*=1.5` and `/=2` change the value that is there, and with several objects selected they change each object's own value. A comma works as the decimal point; maths that does not add up keeps the old value and says "Not a number". <!-- mac-number-maths (#714) -->
- Configure Scene and the Inspector work by keyboard alone: a row of pills is one Tab stop, the arrow keys move along it and Enter or Space picks; Escape leaves a text field without keeping what you typed; every control shows the focus ring when you move by keyboard. <!-- mac-keyboard-path (#715) -->
- The rest of the app works the same way: pill rows are one Tab stop in the Shader editor, Explorer view, Profiler, File preview, Export 3D, Recording, People, Touch controls layout and Clip tools; Escape reverts a text field in the node, HUD and Shader editors, the Timeline, Clip tools, Animation states and Settings; every text field shows the focus ring; the colour picker's colour area is one stop (Left / Right saturation, Up / Down brightness); and screen readers hear the Inspector's pill rows as named groups. <!-- mac-keyboard-path-2 (#721) -->

### Performance
- Shadows cost nothing while nothing moves: a light's shadow is redrawn only when the light, or something near it, changes. On the Tavern starter a still frame drops from 426 to 67 draw calls. While things move, shadowed point lights catch up a few per frame on lower Shadow detail settings. Statistics shows the shadow maps drawn each frame. <!-- mac-shadow-cubes (#718) -->
- In Play, the sun's shadow is no longer redrawn every frame because of resting physics objects or a slowly moving camera. <!-- mac-sun-creep-2 on #718 -->
- Faster start in the editor: the object right-click menu and the shape key rows load in the background once the editor is up. The first right-click still opens the menu. <!-- 102-boot-diet-4 (#703) -->

### Changed
- A read-only connection sees less: its status names only you and how many others are here, and no reply, logs and error messages included, names anyone else. <!-- 107b-int-3 read scope -->

### Fixes
- The bundled skies now load from our own CDN (cdn.theprototype.app) instead of jsDelivr, so a third-party package size limit can no longer break them. <!-- sky-cdn-own (deploy env VITE_HDRI_BASE) -->
- On a slow or busy device, a player who started walking the moment Play opened could walk out of the level through walls that had not been built yet. Players now wait until the level's walls exist (usually a second or two; never more than 30 s). <!-- mac-walls-load-hold on #716 / #719 -->
- A guest joining a shared game could load the physics engine several times at once; on a busy device that could corrupt the guest's walls or crash the tab. It now loads once. <!-- mac-walls-load-hold -->
- A guest whose host stops the game right as they press Play is no longer left standing. <!-- mac-walls-load-hold -->
- Test with players: a viewer bot can now enter Play, as a real view-only guest can. <!-- fix/roles-mirror-playmode (#723) -->
- A page stall is no longer taken for a slow device: the "Physics stopped - too slow" guard counts only the physics' own work. <!-- mac-play-stop-walls -->
- A walker stepping off a ledge no longer lands inside the ground, and no longer sinks a few centimetres walking on a raised floor. <!-- mac-walk-sweep -->
- Enter or Space on a focused button over a game HUD pressed the HUD's menu ring instead of the button. <!-- mac-play-notices -->
- Enter on a button in Export 3D (a format, Cancel) started the export; the arrow keys on the File preview's View / Edit switch jumped to the next file; the Touch controls layout editor could not be reached by keyboard; opening the Explorer could move your keyboard focus to its share question. <!-- mac-keyboard-path-2 -->
- The Music track menu in Configure Scene, the HUD editor's HUD menu and the Timeline event name had no name for screen readers. <!-- mac-keyboard-path + mac-keyboard-path-2 -->
- Configure Scene: Lights starts collapsed like the other sections. <!-- mac-test-health-2 (#711) -->
- Generate 3D model: the window no longer runs off the bottom of a short landscape screen. <!-- mac-test-health-2 -->
- In Safari, sound could stay silent after the page had been in the background; it now resumes as soon as the page is visible again or on your next click or key press. Copy diagnostics (Settings > About, and the error toast) and Copy picture in the Moment dialog now work in Safari. <!-- mac-safari-fixes-1 (#708) -->
- The Transfers button shows its offline icon again. <!-- mac-safari (#706) -->
- After a reload, a character playing a clip file could come back playing one of its applied clips instead. <!-- 108-characters -->
- The Locomotion preset in the Animation states window is now one undo step. <!-- 108-characters -->
- A large drawn shape or loft (tens of thousands of triangles) can now be undone after it is made or deleted. <!-- 108-loft -->
- Inspector > Constraints > Add can add the same kind twice in a row. <!-- 65-walk -->
- An object moved only by constraint flow nodes (Set Constraint Weight / Target, Set Joint Target) no longer saves or exports its moved pose as its resting one. <!-- 65-servo -->
- Undoing a model replace that Claude made works, and no longer blocks undoing Claude's step before it. Restoring a saved version while someone else is in the scene used to come undone when the scene re-synced; it is now a load everyone accepts. <!-- 107b-files -->

### For AI agents and developers
- **Agent contract 1.18.0** (additive, nothing renamed): `edit_shape` mesh operations, align / boolean / convert and `check`; `create_shape` loft; scene notes, layers and view actions; `show {preview}` and `show guide_marks` / `clear_guide_marks`; `files {find, save, replace}`; `scene {versions, label, pin, restore, rename, duplicate}`; `assets {prefab}` modes; `run {record}`, `run {tree, point}` and `run {assistant}`; `set_quality` low / hold / full / restore; `status.sceneBudget` fps, memory and stalls; `where_are_users` people fields (kind, role, device, scene, mode, holding); `screenshot {view: "uv"}` and `set_look` uv_islands / uv_transform; `set_look` shader_preview / shader_code / shader_glsl (app-written shaders compile before they are kept); `animate_parts` pose / joints / apply / locomotion / clip; `rig` kinds walk, servo and stroke. The connector lists its rarer actions with no fields (ask what_can_you_do first), which made the tool list about 8.6 KB (4.5k tokens) smaller with the agent eval no lower; the new actions above add part of that back. The connector lists 37 tools (about 127 KB). <!-- 107b-small 107b-files 107b-perf 107b-tier3 108-tree 108-grants-read 108-marks 108-people 108-uv 108-shaders 108-characters 108-clip-keys 108-loft 108-assistant 65-walk 65-servo; int-3: fill the listing size measured on the union (real Worker catalog) -->
- status and where_are_users now give the same people list in look-only connections. <!-- int-3 ruling (108-people Q3) -->
- Modules and plugins: `api.toast(message, actions, { play: true })` shows a notice to a player in Play too; use it for anything a player must read. OPEN-CORE.md updated. <!-- mac-play-notices -->
- `$lib/numberMaths` is the one parser for number fields (digits, `.` / `,`, `+ - * /` and brackets, 64 characters, no eval); DragRow / PropRow / SliderRow take an optional `onrelative(apply)` for per-object relative edits. <!-- mac-number-maths -->
- `audioEngine.resumable(state)` is the one rule for a context a resume can lift (suspended, or WebKit's interrupted); `copyDiagnostics()` must be called from the click with nothing awaited before it. <!-- mac-safari-fixes-1 -->
- Build: 48 fewer build files (the full build lists 853 of its 900-file ceiling, a slim export carries 781 of 850); the build prints its file headroom and warns from 890. <!-- mac-export-file-diet (#720) -->
- Tests: an e2e suite now always exits non-zero after a failed check (44 suites end with `h.finish(browser)`, and `npm run check:e2e-exit` refuses a bare `browser.close()`); the runner prints a FAIL line when it stops a suite at its 8-minute limit; a desk battery can skip suites that are red on its kind of host for a stated reason, never a silent skip; a skip is never green, and a skip inside the built-app pass is red; the Mac desk runs the built-app pass, real Safari (macOS only) and the Cinematic view suites on its own GPU; three long-red suites are green again. <!-- fix-e2e-exit-codes fix-test-health-1 mac-test-health-2 mac-test-health-2b mac-test-health-3 107b-mac-desk mac-built-app mac-built-app-2 mac-built-app-3 mac-safari mac-cinematic-metal -->

### Compatibility
- **Scene files**: no format change. Walk on legs, servos and stroke stops are kept as they are by older versions, which show the legs and parts at rest; a sweep or loft travels as a plain mesh an older version shows and keeps. <!-- 65-walk 65-servo 108-loft -->
- **Sessions**: no new message type. Peers on 1.84 to 1.88 see every UV and shader edit made by Claude. They keep keys made with Edit as keys but do not move bones from them until you save them as a clip file. If an older peer edits a loft's mesh, it becomes a plain mesh for everyone; with an older peer in the session, a loft over about 166,000 triangles is refused with the reason. <!-- 108-uv 108-shaders 108-clip-keys 108-loft -->
- **Older peers**: a peer on 1.88 joins and plays with 1.89. The wall fix works on each player's own device, so a guest still on 1.88 gets it once they update. <!-- int-3: confirm with a built 1.88 guest on the device lab line -->

## 1.88.1 — Steadier sessions

- Connector calls keep their app's name when several apps are connected.

### Compatibility
- **Sessions**: a peer on 1.88.0 still joins and works with 1.88.1. **Scene files**: no format change.

## 1.88.0 — Claude works the editors like you do

### Node editors and the HUD
- **Claude works the node editors like you do**: an AI app (Claude) can unplug a wire, move and tidy the cards, mute, collapse and group nodes and add notes in the Node editor and the Shader editor; put breakpoints on nodes and step through your game in your own Debugger (only on your screen, only while you play); and in the HUD it reads each element's style, lines elements up, duplicates them and shows you the ones it means in your HUD Editor. Everyone in the session sees each change, and one Undo takes a whole step back. <!-- 107b-nodes -->

### Materials and faces
- Claude can copy a whole material from one object to another in one step: every slot, the textures and their tiling. When the material is shared with copies, the answer says how many objects changed. <!-- 107b-faces + 107b-int-2 -->
- Ask for texture sizes in metres: "bricks 30 cm tall", "floor tiles half a metre". Claude works out the tiling, and every answer says how big one repeat is. <!-- 107b-faces -->
- "Put the front of the table on the same wood as its top" moves those faces onto the existing wood slot, and Claude can tell you which faces each material slot covers. Top, bottom, front, back, left and right are the object's own sides. <!-- 107b-faces -->

### Testing your game
- **Claude can test your game**: it starts and stops Play on your own screen (Play here too, never in VR) and puts your editor view back after; while you play it presses a HUD button, sets a slider, toggle, dropdown or tabs, or clicks an object as a player, and tells you which nodes fired. A press counts for everyone in the session, like your own. <!-- 107b-play -->
- If you pressed Play yourself, Claude stops it only when you ask. <!-- 107b-int-2, Q7 ruling -->

### Layouts and windows
- Claude can arrange your whole layout in one step (dock, sidebars, splits, tabs, sizes) and put it back with one Back, manage your saved layouts, maximize floating windows, open the Inspector at a section or filter it, and offers you a button for pop-out windows and full screen (the browser needs your click). <!-- 107b-layout -->
- Applying a layout while the Code editor has unsaved tabs now asks you first. <!-- 107b-layout, claude:9 -->

### Permissions
- Two new permissions, each asked on its own the first time: **Start and stop Play for me** and **Press game buttons for me**. Both are listed in **Settings ▸ Privacy** with Revoke; an "Allow everything" answer from an earlier version does not cover them. <!-- 107b-play -->

### Licences
- Every exported game now carries LICENSES.txt (the engine's MIT licence and the third-party notices) beside CREDITS.txt, and its README says: your game belongs to you; the engine inside is MIT. A new TRADEMARKS.md says the code is MIT and the name, logo and app icons are not; CONTRIBUTING says how contributions (AI-assisted too) are licensed. The copyright line is now 2024-2026 AlexZ005 and contributors. <!-- 109-licence -->

### Fixes
- Moving every face of a multi-material object back onto its first material (in the UV editor, or by Claude) now actually happens, on your screen and everyone else's; before, nothing changed. <!-- 107b-faces -->

### For AI agents and developers
- **Agent contract 1.17.0** (additive, nothing renamed): person tools `flow_debug`, `select_hud`, `play_mode` and `press_game` (the connector's `run {debug, play, press}` and `hud {select}`); `update_flow_nodes` disconnect / move / tidy / group / ungroup / muted / collapsed and note nodes; `list_scene {flow, positions}`; `edit_shader` disconnect / move / tidy; `get_material {positions}` and each slot's faces; `edit_hud` duplicate / arrange and `list_hud` styles; `set_material {from}`, faces by `slot` and by direction; `set_uv {tileSize}` and `tileMetres` in every material answer; `show` arrange, layout list / delete, floating maximize, pop-out, full screen and Inspector sections. The connector lists 37 tools (122 KB). <!-- 107b-int-2: 122,144 B / 49,529 tok (sonnet, real Worker catalog) -->

### Compatibility
- **Scene files**: no format change. **Sessions**: no new message. <!-- 107b-int-2 -->

## 1.87.0 — Claude changes anything by name

### Every setting, by its Inspector name
- **Objects**: an AI app (Claude) can read every setting of an object the way the Inspector shows it and change any of them by name: a light's cone and shadow softness, locking a crate's rotation, a decal's opacity, one tag added or removed, click-through for a wall. Out of range is refused with the range, never clamped. <!-- 107b-props -->
- **The scene, cameras and joints**: it can read and change the scene's physics and Play settings (gravity, ground, knock, reach, flying, the playing banner) and asks first, like the sky; add a camera and set its lens and framing, or move it to your view; change a joint after it is made (limits, motor, spring, rope, axis) or remove one joint. <!-- 107b-scene -->
- Nothing here reaches Settings, your account or anything on the never-touch list. Each call is one undo step. <!-- 107b-int-1 path-table walk -->

### Motion and the Timeline
- **Rig motion**: a new connector tool, `rig`, sets, reads and removes the constraints of Inspector ▸ Constraints (look at, copy, parent, limit rotation, two-bone IK, chain IK) on a whole object, a child part or a bone: a piston stays aimed at its rod end, a joint turns only between two angles, a leg reaches a point. Every peer solves them itself. <!-- 107b-rig -->
- **Cutscenes and animation**: it can make and edit cutscenes on the Timeline (shots, clips, sound with captions, events, property keys), animate any whole object with keys and easing, play, stop or loop an object's clips, and read and edit .tpanim clip files (put on, trim, split, join, loop, re-key). <!-- 107b-timeline -->
- **A .tpanim opens in the Preview**: double-click it with nothing selected (or select it with the Preview pinned). It plays on its own skeleton with its facts; Trim, Split here and Loop it make new clip files. <!-- 107b-timeline -->

### History and permissions
- **Undo, in words**: Claude can tell you what your undo steps were, who made them and when, and press your own Undo and Redo after asking you once (never over someone else's newer change). While it waits, it can say who changed what. <!-- 107b-history -->
- **Hand edits you can undo**: changing the environment, the scene physics or an object's name by hand is now one undo step (a slider drag is one step). <!-- 107b-history -->
- **Allow a look change for the whole session**: when Claude asks to change the sky, the lights, the post effects, the baked light or a look preset, you can answer **This session** or **Always**, and it stops asking for that kind. **Settings ▸ Privacy** lists what you allowed, with Revoke. A guest's assistant still asks the host, who can allow it for the session too. <!-- 107b-grants -->
- A new kind of permission is always asked on its own: an "Allow everything" answer from an earlier version covers only what it named then. <!-- 107b-int-1 -->

### Fixes
- Hiding or showing an object that has a behaviour on it (a Script node, for example) no longer turns it back on by itself a moment later, on your screen or anyone else's. <!-- 107b-props -->

### For AI agents and developers
- **Agent contract 1.16.0** (additive, nothing renamed): `list_scene {describe}` and `update_objects {set}` by path; new tools `rig` and the `timeline` family; `create_objects {kind: "camera"}`, `delete_objects` of `joint:<id>`; `undo_last {preview, history, press, to}`; `wait_for_edit {since}` with `by` / `what` / `changes`; `status {access, openQuestions}`. The connector lists 37 tools (117 KB). <!-- 107b-int-1 -->

### Compatibility
- **Scene files**: no format change. **Sessions**: no new message. <!-- 107b-int-1 -->

## 1.86.0 — A lighter start

### Faster to start
- **AI apps start faster and cost less per chat**: the tool list an AI app (Claude) receives at the start of every chat is 40 % smaller. It says what each tool is for; the details of a tool are one call away, read only when needed. <!-- 107-tool-diet #670: 178.6 -> 107.3 KB, 69.7k -> 43.4k measured tokens -->
- **Faster start in the editor**: the Animation, UV, Shader, HUD and Timeline editors, the mesh toolbox and the AI settings page now load in the background once the editor is up instead of before it: about 120 KB less to download before the editor appears. On Save-Data or a 2G link they load the first time you open them. <!-- 102-boot-diet-3 #664 -->

### For AI agents and developers
- **Agent contract 1.15.0** (additive, nothing renamed): `what_can_you_do {tool, action}` answers one tool's full description, fields, limits and examples. The connector lists a short form of every tool, and an argument refusal names the field, its type or limit, and that call. <!-- 107-int-2 Q1 -->

### Compatibility
- **Scene files**: no format change. **Sessions**: no message changed. <!-- 107-int-2 -->

## 1.85.1 — Steadier sessions

- When someone watches your performance live, a notice says so, with **Stop**.
- A detailed performance recording that someone else asks for starts only after you allow it.
- Photo requests from other people have a short cooldown.
- Chat lines have a length limit, and link handling is tighter.
- The AI assistant's log says whose tab a connected AI app works in.

### Compatibility
- **Sessions**: a peer on 1.85.0 still joins and works with 1.85.1. **Scene files**: no format change.

## 1.85.0 — AI apps that know your screen

### What an AI app sees and changes in your tab
- **Every panel by its own name**: an AI app opens, closes, focuses and moves your panels by the names you see (Animation, UV editor, Shader editor, HUD editor, Statistics and Profiler join the list); "Animation" no longer opens the Timeline. It can list every panel with what it holds and whether it is open, visible and in front; open, close and toggle the Dock and the sidebars; move a panel to the dock, a sidebar or a floating window; maximize a docked panel; fold a panel's own sidebars; and apply or save your named layouts. An unknown name opens nothing and lists the real names. <!-- 107-panels #665 -->
- **What your screen shows and your numbers**: an AI app can read your selection, the object in the Inspector, the graph in the Flow editor, the Shader editor's target, the open Timeline sequence, your view, your device and Quality (and what it lowered by itself), and your Statistics and Profiler figures by their own names. It can compare the scene for Quest, phone and desktop in one table, and take two readings and compare them. <!-- 107-ui-state -->
- **One question the first time**: the first time an app wants to change your screen it asks once for everything it has not asked yet (panels, view, code): **Always / This time / Only this / No**. Permissions are kept per app. **Settings ▸ Privacy** lists what you allowed, with **Revoke** on each and **Revoke all**. <!-- 107-ui-state -->
- **Files and selection**: an AI app can rename and move every kind of file in your Explorer (scenes, animations, sounds, videos, pictures, models) without breaking what uses them, show you a file or folder in the Explorer, select objects without moving your view, open the Flow editor on a flow or a node, and highlight code without putting the cursor (or a phone keyboard) up. <!-- 107-select-files #667 -->
- **Connector fixes**: tiling one material slot no longer moves another, and a slot made for some faces copies their tiling; modelling steps chain (extrude, inset, extrude) and a failed step changes nothing; starting the simulation says which objects became physics bodies; shader answers name the node with a problem and nodes that do nothing; a new HUD screen says where it shows; tool errors reach the AI app with their reasons, never with another person's name, their peer id or a file path. <!-- 107-look-fixes #666; 107-int error scrub -->

### Also
- The Explorer's **Rename** no longer lets two text files share a name, and deleting some selected objects keeps the rest selected. <!-- 107-select-files scout one-liners -->
- On a phone, the connector's status judges frame time by the phone's limits, like Statistics. <!-- 107-ui-state P4b -->

### For AI agents and developers
- **Agent contract 1.14.0** (additive, nothing renamed): `ui_state` and `scene_stats` (connector `run {action: "ui" | "stats"}`), `show` actions `panels` / `layout` and panel states, `show` `reveal` / `select` / `flow`, `files` rename / move for every kind, `set_uv` `shared` and per-slot answers, `edit_shader` `confirmId` / `wait`. No tool is added to the connector's list (two new `run` actions). A look-only connection may use `run` `ui`; `run` `stats` needs one that may make changes, since its `target` switches the person's Statistics. <!-- 107-int -->

### Compatibility
- **Scene files**: no format change. A scene saved by 1.84 with a texture rotation or slots sharing one image opens looking the same. **Sessions**: no message changed; a peer on 1.84.0 is unaffected. <!-- 107-int uv-rotation-184-compat -->

## 1.84.0 — Vector shapes and 2D scenes

### Vector shapes
- **Draw vector shapes**: Tools ▸ Draw shapes (Alt+V) draws rectangles, ellipses, stars and polygons with a live corner radius, and pen paths. Fill them with a colour or a gradient, give them a stroke with its own width, join, cap and dash. <!-- 64-vector D1, #652 -->
- **Combine shapes**: Union, Subtract, Intersect and Exclude, Outline stroke, Inset and Outset, each one undo step. <!-- 64-vector D3 -->
- **SVG in and out**: drop an .svg on the viewport to import it (scripts, embedded pages and outside links are taken out first), and export shapes as SVG. A path longer than a shape holds (4,000 points) is simplified to fit, and the app says so. <!-- 64-vector row 5; 64-int Q1 -->
- **Shapes and Paths**: Make Path object turns a shape's outline into a Path, and a Path's Make vector shape draws it as a pen path. <!-- 64-vector one curve -->
- **Edit shapes after drawing**: pick several points and move them together, nudge with the arrow keys, close or split a path, add and delete points, switch corner and smooth. <!-- 64-vector-edit D5 #655 -->
- **Snapping, smart guides and align in plane**: points and shapes snap to the grid and to other shapes, guide lines show when points line up, and Align in plane lines shapes up on any wall or floor. <!-- 64-vector-edit -->
- **Layer order** for flat shapes on one plane: bring forward, send backward, to front, to back (Ctrl+] / Ctrl+[). <!-- 64-vector-edit -->
- **The pen by finger and in VR**: on a phone, tap for a corner and drag for a curve (two fingers move the camera); in VR, Add ▸ Shapes ▸ Pen puts a drawing sheet in front of you. <!-- 64-vector-edit rows 4-5 -->
- **Extrude with one drag**: select a shape or a text and drag the arrow on its corner to make it a 3D solid, live for everyone. The solid has clean faces, so Edit Mesh works on it; Bake to mesh turns a shape into a plain mesh. <!-- 64-extrude D7 #657 -->

### 2D scenes
- **A 2D scene template** that opens in a flat 2D view with its own toolbar: select, pen, shapes, text, extrude and layers. Play starts the game and looks through its 2D camera. <!-- 64-2d D6 #653; 64-int template fix -->
- **Sprites and flipbooks**: pixel-sharp sprites from your images, sprite-sheet animations that loop, play once or ping-pong, and Play Animation plays them. <!-- 64-2d D4 -->
- **2D layers with parallax**, and a **Camera Follow 2D** node that follows the player. <!-- 64-2d -->
- New docs page **Vector shapes and SVG**; the 2D scenes page links its toolbar rows to it. <!-- docs #106 -->

### Also
- **Solid text** is built the same way as extruded shapes: its sides are smooth instead of faceted. <!-- 64-extrude; 64-int Q2 corner + counter fixes -->
- Fixed: an orthographic camera preview drew the scene at 1 metre per pixel. <!-- 64-2d -->
- Fixed: a module's drag in Edit / Interact is aimed at the pointer (it could be aimed at the middle of the screen). <!-- 64-vector-edit playInteract; module-drag A/B vs v1.78.1 + v1.79.0 identical: no module relied on the old ray -->

### For AI agents and developers
- Agents can draw shapes: `create_shape` gains action `'vector'` (rectangle, ellipse, star, polygon, path, SVG); the in-page tool is `create_vector`. Agent contract 1.13.0 (additive). <!-- 64-vector -->
- CI: an optional GPU battery on a self-hosted runner. Each job runs in a fresh WSL2 distro that is deleted afterwards, as a single-use just-in-time runner; only the maintainers' own runs, never a fork. Triggered by workflow_dispatch or the gpu-smoke / gpu-battery label. <!-- pc-ci-runner #647; optional, never a required check -->

### Compatibility
- **Scene files**: vector shapes, solids and sprites are new records; an older version opens them as plain meshes and textured planes, never an error. **Sessions**: a peer on an older version sees vector shapes and solids as plain meshes and sprites as textured planes; it cannot edit a shape's points. <!-- 64 old peers (vector-old-peer, sprite2d-compat, text-extrude-compat vs the v1.83.0 build) -->

## 1.83.0 — Publish your game

### Before you publish
- **Publish check**: the Publish tab opens with **Before you publish**, a short list of what a visitor would trip over, each with a fix where one exists: the scene is over the 25 MB publish limit (its biggest parts listed), textures over 2048 px (**Shrink to 2048 px**, one undo), a game with no spawn point or one outside the play area (**Start players here**), a key phone players cannot press (**Edit touch controls**), a module visitors cannot get (**Open Modules**), files that are not on this device (**Ask connected people for them**), Script nodes that read random numbers, the clock or storage (**Show the node**), and objects that will not show for players. Warnings never block publishing; **Check again** runs it again. <!-- 63-publish #614 -->
- **Unpublish and Republish** (hosted app): take a published scene or game down from Your games, the Publish dialog or its own scene page (it asks twice). Its links show a plain "No longer published" page; remixes made earlier keep their credit. **Republish** puts it back on the same link. <!-- 63-publish cloud #494 -->

### Export a game that needs no internet
- **Exported games play offline**: the zip boots the slim player (not the editor) and carries every pack piece with its LOD files, every module and every sky size the game uses; it sends no reports. A small game's zip is about 13 MB. <!-- 63-export #616 PG1 -->
- **CrazyGames preset**: their SDK, told when the game loads, plays and pauses; their size limits (50 MB before the game starts, 250 MB, 1,500 files) checked before anything downloads. <!-- 63-export PG3 -->
- **Checks before the download**: the Export tab shows the same rows as Publish plus the preset's limits (itch.io limits re-checked on 23 Nov). A red row stops the download and says why. **Made for phones too** makes the checks look for touch controls. <!-- 63-export PG2 -->
- **What weighs what**: after a build the result lists the 15 biggest files and what uses them; press one to select it. <!-- 63-export PG2 -->
- **Updating an upload**: exporting a game again keeps its zip name and export id, so an upload replaces the old build. <!-- 63-export row 7 -->
- **Starter Dash**: a new starter game, the smallest complete one, made to try the export presets end to end. <!-- 63-export row 5, scenes #40 -->
- New docs page **Publish your game**: itch.io and CrazyGames step by step, what the check rows mean, updating an upload, taking a game down. The Publish / Export window points to it the first time it opens. <!-- 63-int -->

### For AI agents and developers
- `save_scene` answers with `publishCheck` (the same rows, with fix names); publishing and every fix stay the person's press. cloudApi `publishCheck({target?, bundle?, phone?})` (additive). <!-- 63-publish -->

### Compatibility
- **Scene files**: no format change. **Sessions**: nothing new on the wire.

## 1.82.0 — Curves, sound and many objects

### Animation
- **Property tracks open as curves on the Timeline**: drag keys and handles, type exact values, copy and paste keys, pick a key mode or an ease preset (overshoot, anticipate, bounce and more). **Add track** gains **Animate a property** for the selected object. Imported cubic animation clips keep their curves in .tpanim. <!-- 102-curves #599 -->

### Sound
- **Videos and moments carry the scene's own sound**: music, sound effects and instrument sounds, never voices or a microphone ("Scene sound", on by default). A GIF has no sound. <!-- 102b-sound #610 -->
- **Trim, fade and normalise a sound** in its player window (E, or the scissors button) without changing the file: the setting belongs to the sound in this scene, is shared with the room, saved with the scene and used by sound nodes, timeline clips, the scene music and exports. <!-- 102b-sound #610 -->

### One flow, many objects
- **Tag objects** in the Inspector, and point one **Object Selector** at every object with a tag, in a group or matching a name (`Star*`). A new **Fired Object** node says which one was clicked or touched. **Give this flow to the selection**, and **update all the copies** from any one of them. <!-- 102b-flows #593 -->

### Look
- **Water in the Cinematic view**: water surfaces and tank bodies draw with the editor view's look (waves, refraction, depth colour, foam, caustics, reflections), and under the surface the view shows the water's fog, tint and caustics. "Water" no longer appears under "Not shown". In water-heavy scenes the Cinematic view may step its quality down on integrated GPUs. Fluid tanks still draw as their stand-in. <!-- 100-cover-water #642 -->
- **Contact shadows, this device**: the Preview menu has a new Look group with a Contact shadows switch (Auto / On / Off) and what it costs here. On is for computers: on a phone or a headset On is disabled and says why. When frames run late, contact shadows are the first thing the automatic quality turns off. <!-- 106-contact-switch #660; Quest On stays disabled until a Quest row is measured -->

### Faster start
- **The editor and the play page load less before they start** (about 265 KB less for the editor and 140 KB less for play, compressed): the face editor, ambient occlusion, What's new, the file preview, and the KTX2 and FBX readers now load the first time you use them. <!-- 102-boot-diet-2 #654: play 1851.4 -> 1709.6 KB, editor 2993.9 -> 2726.9 KB gz on v1.81.0 -->

### For AI agents and developers
- Agent tools: `update_objects` takes `tags`; `place_sound` and `set_music` take `trim` {start, end, fadeIn, fadeOut, normalize}. Additive: nothing renamed or removed. <!-- 102b-flows, 102b-sound -->
- Agent eval: load-proof waits, 8 new multiplayer and game tasks, new baseline 18.65 / 23 (v1.72.0, 10 runs). <!-- 2.0-eval2 #601 -->
- Dependencies: SvelteKit 3.4, @lucide/svelte 1.63. <!-- deps-2026-11 19de5dba -->
- CI: a page that a multi-page e2e step is not driving now pauses on GitHub runners, and suites that need a real GPU no longer gate the GitHub battery (the desktop and integrator batteries still run them). <!-- #649 -->

### Compatibility
- **Scene files**: no format change. **Everyone in a session should be on 1.82.0**: an older version ignores tags, so an Object Selector by tag finds nothing on its screen, and it reads curve keys without their handles.

## 1.81.0 — AI apps in your scene, and your room in VR

### Use theprototype from ChatGPT and other AI apps
- **ChatGPT and other AI apps**: the connector now accepts ChatGPT (developer mode) and any MCP app that signs in with OAuth. The approval page names where it returns, and shows a badge only for Claude's and ChatGPT's own addresses. <!-- 89-apps -->
- **The tab names the AI app at work**: "ChatGPT connected · this tab", "ChatGPT (connector)" in the log, "ChatGPT opened Explorer". An app the server cannot name reads "An AI app". <!-- 89-apps 104-int -->
- **Settings ▸ AI** (it was Tools & connections) has two cards: AI inside the app (your key) and AI apps that work in your scene, with **Connected apps** moved there from Account: each app named, **Revoke** per app. <!-- 89-apps -->
- New docs page: **Use any AI** (which one you need, the steps per app, what works where). <!-- 89-apps -->

### What an AI app can do in your tab
- **Your files, your screen, your scenes**: with your say-so, an AI app can work with the files in your Explorer (delete goes to Deleted), open a panel, move your view, open code at a line, select things, and open or make another scene. It asks the first time (**Always / This time / No**, switches in **Settings ▸ Privacy ▸ Assistant on your screen**), every change has **Back** or **Undo**, and unsaved changes are saved or kept in Sessions before a scene switch, never dropped. Text it reads from your files is treated as data, not instructions. <!-- 104-show 104-int -->
- **What is under a point**: the new **probe** tool reads the ground height, slope and surface, and any water's surface and depth (up to 64 points, or a ray). Viewers may use it; it only reads. <!-- 104-world -->
- **The camera you look through**: "where am I" knows when you look through Preview, a game camera, a sequence shot, Film on your phone or a recording, and a screenshot of what you see uses that camera's framing. An AI app does not move your view while you record or film. <!-- 104-world 104-int -->
- **Things that float**: an AI app can make things float or sink (material, density, from mass, buoyancy, water drag) and says where the waterline will sit. The Inspector's **Floats** hint reads in metres, with a new **Water drag** slider. <!-- 104-world -->
- **35 connector tools** (31 before): probe, files, show and scene are new; nothing was renamed or removed. <!-- 104-int -->

### Scan my room (Quest)
- **Scan my room**: your headset's room setup becomes named, see-through boxes at real size under **My room** (VR menu **Add ▸ Scan my room**, or the Play button menu). No camera image is used or stored. The first time, Quest Browser asks to allow the site. <!-- 104-room-scan -->
- **Scan again and each wall keeps its name**, and your edits on it, on the same real wall. A wall that is no longer in your room setup keeps its name, and the scan says so ("Wall 3 not found in this scan."). <!-- 104-wall-names -->

### For AI agents and developers
- **Agent contract 1.12.0**: `files`, `show`, `scene` (a person's own tab and the in-app assistant only; headless agent pages do not list them), `probe`, `where_are_users` `you.through`, `set_physics` `float` / `density` / `buoyancy` / `waterDrag` and its `water` answer. Additive: nothing renamed. <!-- 104-show 104-world -->
- **Eval** (40 spoken requests, sonnet): 37.5 / 40 with this release's tools, 33 / 40 with 1.75's; no request scored worse. <!-- 104-int -->

### Compatibility
- **Scene files**: no format change. **In a session with someone on an older version**: a floating setting from this release floats on their screen with the older defaults; My room boxes are ordinary boxes there.

## 1.80.0 — Bisect, smooth subdivide and path select

### Mesh editing
- **Bisect**: cut a mesh with a flat plane. Two clicks draw it, the gizmo moves and turns it, Apply (or Enter) cuts the picked faces or the whole mesh. Clear the inner or outer side, and fill the opening so a closed model stays closed. Settings ▸ Shortcuts can give it a key. <!-- 99-newops K8 #635 -->
- **Smooth subdivide**: tick **smooth** under Subdivide, or press Shift+S, to round a shape off as it splits (Catmull-Clark, levels 1 to 3). The picked faces smooth while their border stays put; with nothing picked the whole mesh smooths. Open edges keep their line and textures stay in place. In the Blender style keymap Shift+S is Subdivide, so Smooth subdivide has no key there (give it one in Settings ▸ Shortcuts). <!-- 99-newops K8 #635 -->
- **Path select**: Ctrl+click picks the shortest path of faces, edges or vertices from your last pick; tick **steps** to count steps instead of length. On touch and in VR, the **Path** toggle does the same. Shift+click still adds a single element. <!-- 99-newops K8 #635 -->
- **Loop cut**: dragging Position or Cuts shows a yellow line where the cut will land; the cut happens when you let go. While you drag, the previous cut stays visible under the line. Others in the session see the result, not the drag. Typing a value still cuts straight away. <!-- 99-scrub #656 -->
- **Moving faces on a big mesh** finishes about 3x faster, and the first move on a mesh no longer stalls. <!-- 99-scrub #656: 67k grab commit median 215 -> 70 ms, p95 400 -> 240 ms (PC); Deck row in 99-int-2 STATUS -->

### For AI agents
- `edit_mesh` gains `subdivide_smooth` (levels) and `bisect` (a point, a direction, clear and fill). `create_shape`'s subdivide now runs the same Catmull-Clark as the editor; its output is unchanged. <!-- 99-newops K8, parity 12/12 -->

### Compatibility
- **Scene files**: format unchanged; a scene saved here opens in 1.79.0. <!-- 99-int-2 s2: late-joiner-compat vs built 1.79.0 -->
- **With someone on 1.79.0**: mesh edits reach each other the same way as before; the new tools travel as ordinary mesh edits. <!-- 99-int-2 s2: mesh-commit-two-tree with a 1.79.0 peer -->

## 1.79.0 — Hands-on editing

### Keyboard and gizmo
- **Keymap presets**: Settings ▸ Shortcuts ▸ Keymap offers ThePrototype (the default), Blender style and Unity / Maya style. Your own key changes always win. <!-- 103-keys -->
- **Move now, Rotate now, Resize now**: the selection follows the pointer at once; X / Y / Z lock an axis, type a number for an exact amount, Enter keeps it, Esc cancels. In the 3D view, the UV editor and Edit Mesh. No key by default; G / R / Alt+S in the Blender preset. <!-- 103-keys -->
- **Fly with WASD** always or only while holding the right mouse button, level or where you look (Settings and the viewport menu ▸ View). The Object list and the Explorer take the arrow keys when you bring them forward. <!-- 103-keys -->
- **New gizmo styles**: All in one, Touch puck (slide, lift, turn and resize with a thumb) and Box. A mouse now gets All in one and a touch screen the Touch puck; Settings ▸ Scene ▸ Gizmo picks another (Separate is the classic), the handle size and which handles show. <!-- 103-gizmo -->
- **Press a tool again** (1 / 2 / 3 or its button) to step from its handles to all in one, then hidden. Press a tool button and drag to transform at once. <!-- 103-gizmo -->

### Painting and the UV editor
- **Pen pressure**: a light touch tints instead of painting full colour, and a stroke crossing itself no longer darkens. New Size + opacity mode, brush **Spacing** and **Smoothing** (also when painting on the model). <!-- 103-uv-touch -->
- **Fingers in the UV editor**: two fingers pinch and pan, **Pen only draws** lets fingers pan after you use a pen, and the wheel or a pinch zooms toward the pointer. <!-- 103-uv-touch -->
- **UV editor keys**: Select / Box / Lasso / Paint tool keys (W / B / C / P in the Blender preset), Space-drag pans with any tool, and **Shift-drag on empty space now box-selects** (middle-drag still pans). <!-- 103-keys -->

### Touch feedback and vibration
- **Touch feedback on phones**: a tick as a slider moves, a firmer one at defaults and whole numbers, a pulse when something snaps. Settings ▸ Touch controls ▸ Touch feedback: Off, Light, Medium or Strong, per kind. It replaces Haptic tick and stays quiet in Play. <!-- 103-ui-haptics -->
- **Games vibrate gamepads and Android phones**, not only Quest controllers: the new **Vibrate** node, a little vibration on Camera Shake, Screen Flash and Hit Pause (switchable), and Vibration settings for players. <!-- 103-haptics -->

### Around the 3D view
- **One Preview pill** at the top right replaces the Cinematic switch and the budget chip: Preview turns the Cinematic view on, and its menu holds Draw as, Quality, Judge for (several devices at once) and Statistics. <!-- 103-viewbar -->
- **New Draw as modes**: Wireframe over shaded, Ambient occlusion only, Normals, UV checker and Weights. <!-- 103-viewbar -->
- **The controls around the 3D view line up** on one grid: one top row, the same distance from the edge everywhere, and the toolbar fills the space between the corner buttons. <!-- 103-hud-align -->

### Materials and textures
- **Material slots**: Inspector ▸ Material lists an object's slots to rename, reorder, duplicate, remove, switch off or select faces by; every setting edits the slot you tap. Also in the UV editor. <!-- 105-slots -->
- **Switch material…** copies a preset or CC0 material into a slot, or links it to one already in the scene; Make unique copies it again. <!-- 105-slots -->
- **A shader per slot** from the Shader editor's slot chip, for one slot or all of them. <!-- 105-slot-shaders -->
- **Textures from the Explorer**: a folder button on every map row and UV slot opens one picker, or drag an Explorer image onto a map row, the UV canvas or an object (long-press on touch). <!-- 105-textures -->
- **Noise** in the Image editor (Edit ▸ Noise…, N), and **Fill with noise** on every map row. <!-- 105-noise -->

### Shadows and the Cinematic view
- **Shadow quality per scene** (Configure Scene ▸ Lights): Off, Basic, Soft or Far, saved with the scene. A computer draws up to Far, a phone Soft, a headset Basic. Older scenes stay Basic. <!-- 106-shadows -->
- **Reflections and Global light** switches (Auto / On / Off) in Preview ▸ Cinematic view, with their cost on this device; never saved or shared. Baked objects no longer get extra bounce light. <!-- 106-cine-toggles -->

### Faster start
- About **52 KB less to download** before the first frame: the code-behaviour runtime loads only when a scene or an agent needs it. <!-- 102-boot-diet -->

### For AI agents
- `set_material` takes `slot`, `slotName`, `slotOff`, `removeSlot` and `noise`; `create_shader`, `assign_shader` and `edit_shader` take `slot`; `set_light` takes `shadowQuality`. <!-- 105, 106-shadows -->

### Compatibility
- **Scene files**: older scenes open unchanged. A file saved here opens in 1.78.0 with every slot; there an off slot or a slot shader draws the slot's own material, and shadow quality reads Basic. <!-- 103-int-1 vs 1.78.0: material-slots-manage 7a-c, shader-slots 11a/11c, shadow-sync-106 4/6 -->
- **With someone on 1.78.0**: they see slots but draw off slots and slot shaders as normal materials, a Vibrate node does nothing for them, and they read the shadow quality as Basic: their next sky or light change sets it to Basic for everyone, so set it again once everyone has updated. <!-- 105-slots, 105-slot-shaders, 103-haptics, 106-shadows Q4 -->
## 1.78.1 — Steadier sessions

- Sessions reconnect by themselves after the host reloads.

## 1.78.0 — Faster mesh editing

### Mesh editing on a new core
- **Big meshes edit faster**: extrude, inset, move, bevel, loop cut, knife and connect run on a new mesh core. On a 67,000-triangle mesh, entering Edit Mesh and undoing are about three times faster, extruding and bevelling an edge about twice as fast, and the knife about 1.7 times. <!-- 99-ops-a, 99-int speed check -->
- **The rest of the mesh tools came along**: bridge, fill, solidify, merge, dissolve, delete, subdivide and symmetrize give the same results, faster on big meshes (dissolving vertices on a 67k-triangle scan: 6.1 s to 1.3 s). <!-- 99-ops-b -->
- **Dragging stays smooth on dense meshes**: grabbing faces, edges and vertices and scrubbing a loop cut update the mesh in place, so a 67k-triangle mesh follows the pointer instead of stepping. <!-- 99-live K5 -->
- **Sculpting is quicker** on big meshes and terrain: about 1.4 to 1.7 times faster strokes on 67k to 250k triangles. <!-- 99-live K6 -->
- **Undo after a mesh operation puts back the selection you had before it.** <!-- 99-ops-a -->
- **Undo history on big meshes holds less memory**, so more steps fit in the same budget. <!-- 99-edit-core K2 -->
- **Leaving Edit Mesh without an edit** gives the mesh back exactly as it was. <!-- 99-edit-core K3 -->
- **Merge by distance** joins every point within the distance of the first one it meets, including pairs on either side of a grid cell that used to stay apart. On a noisy scan this merges more. <!-- 99-live K6 -->

### Maintenance
- Agent tool dependencies updated. <!-- deps-fix/agent-security -->

### Compatibility
- **Scene files**: format unchanged; scenes from earlier versions open and edit the same, and a scene saved here opens in 1.77.0. <!-- 99-int save/sync rows -->
- **In a session with someone on 1.77.0**: mesh edits reach each other the same way as before. <!-- mesh-commit-two-tree -->

## 1.77.0 — Games feel complete

### Start, pause and save
- **Title screen**: a game can open on its own start screen with **Continue**, **Play** (or **New game**), **Load game** and **Settings**, over the scene, a colour or a picture. Play links and exported games open on it; Configure Scene ▸ **Game menus**. A first-use hint offers to try it. In a headset the title is skipped for now and VR Play starts the game straight away. <!-- 92-menus GC1, 92-int VR ruling -->
- **A pause menu that really pauses** when you play alone: physics, timers and the round clock hold still and the sound dips. In a shared game the others keep playing and the menu says so. New rows: Restart level, Save game, Load game, Join requests, Quit to title. <!-- 92-menus GC2 -->
- **Player settings** in the pause menu: look speed, invert look, subtitles and reduced motion, beside volume and quality, saved per game on this device. <!-- 92-menus GC2 -->
- **Three save slots** with the time, the level and a small picture; overwriting or deleting asks first, a Checkpoint saves into the slot you play, and a save from a newer version is shown but not loaded. <!-- 92-menus GC5 -->
- **Let people in without leaving the game**: a join request shows as a small card over the game, answered from the pause menu's **Join requests**; **Auto-admit while playing** lets them in by itself (agents and blocked people still ask, and so does everyone while **Require approval to join** is on). <!-- 92-menus GC8 -->

### Controllers and cameras
- **Gamepads play every built-in action** (A jump, X use, RT fire, LT grab, B crouch, L3 sprint, Y reload, RB/LB fly, Start menu). Pause menu ▸ Accessibility ▸ **Controls** remaps keys and pad buttons, and says when a new one swaps with another action. Prompts (the Playing banner, How to play, HUD key hints, the dialogue box) show your own pad's buttons or your key. <!-- 92-input GC3 -->
- **Play cameras**: the Character Controller can play in **third person** (walls pull the camera in), as a **side-scroller** or **top-down**; the mouse wheel zooms. VR stays first person. <!-- 92-input GC4a GC4 -->

### Characters who talk
- **The Dialogue node**: lines with the speaker's name and picture in a box at the bottom of the screen (a panel in VR), choices that set a variable or jump to another part, and a pulse when the talk ends. Only the player who walked up or clicked sees it. <!-- 92-dialogue GC6 -->
- **New template: Starter game** — a title screen, a pause menu, save slots, a gamepad-ready third-person camera and a character who talks. <!-- 92-int GC7 -->

### For AI agents
- `game_setup` gains `title`, `pause`, `saves` and `dialogue`; `play_camera` gains the `third`, `side` and `top` modes. No tool names changed. <!-- 92-menus 92-dialogue 92-input -->

### Fixes
- **Exported games no longer ask to restore a previous session.** <!-- 92-menus -->
- **The pause menu loads when a game first needs it**, so the editor and play links start a little lighter. <!-- 92-int boot ruling -->

### Games behave the way you expect
- **Timers start with the game**: a HUD Timer set to Autostart counts down from the round's start (or from Play in a game with no rounds), shows its full time in the editor, stops while the game is paused, and a late joiner sees the same time. <!-- 92-correct row 1 -->
- **Spawned copies act like the original**: every copy a Spawn node or a kit spawner makes runs the template's own flow (On Click, On Hover, On Grab, On Enter / Exit, On Hit), with "this object" meaning that copy. <!-- 92-correct row 2 -->
- **Each player sees their own team and score**: behaviours hear `playerJoined` / `playerLeft` and list `this.players()`, and a **Game Value** set to **For: me** shows each person their own entry. <!-- 92-correct row 3 -->
- **Movement is per second**: walking, flying, the gamepad and touch stick, the VR edit stick, kit enemies and possessed objects cover the same distance at 30, 60, 90 or 120 Hz; scenes made before keep the speed they had at 60 Hz. <!-- 92-correct row 4 -->
- **NPCs climb and jump** (Navigation module 1.1.0): the Navmesh node's **Ledge** and **Jump** let NPCs that patrol or chase climb a low ledge and jump a gap; both are off by default. <!-- 92-correct row 5, modules #63 -->

### Compatibility
- **Scene files**: format unchanged. A game made before keeps its old menu (no pause, no title) until you turn the game menus on. A file with game menus or a Dialogue opens in 1.76.0: the menus and the talk are kept but do not show there. <!-- 92-menus compat B, 92-dialogue -->
- **In a session with someone on 1.76.0**: they see no title screen, no save slots and no dialogue box; the scene itself is the same. <!-- 92 -->

## 1.76.0 — Accounts and safety

### Your account and data (theprototype.app)
- **Download my data**: one zip with your saves (every version), profile, published templates, comments, likes and contest entries. The size and count show before it starts. In the profile menu, and as step 1 of deleting your account. <!-- 71-account -->
- **Delete your account, with 30 days to change your mind**: your profile and templates are hidden at once and you are signed out everywhere. Sign in within 30 days and press **Keep my account** to undo it. <!-- 71-account -->
- **See where you are signed in** (Settings ▸ Account ▸ Devices) and **sign out everywhere** in one press. <!-- 71-account -->
- **An email when someone signs in from a new device**, once per device, never for a refresh. You can turn it off. <!-- 71-account -->
- **Block an account**: someone you block cannot join sessions you host, on any device, until you unblock them (profile menu ▸ Blocked people). <!-- 71-account -->
- The privacy page says what is kept and for how long. <!-- 71-account -->

### Rooms you can trust
- **Blocking a guest offers the real fix**: a guest can come back with a new id, so the toast offers **Require approval to join** for this session (Undo; a row in Settings ▸ Connection). <!-- 71-rooms -->
- **Invite links have limits**: up to 20 links that still work, up to 10 made in 10 minutes. The Invite sheet says why and when to try again. <!-- 71-rooms -->
- **Failed invite joins are one row**, with Review, Let in and Dismiss, so they never push a real request off the list. Many in a minute pause invite joins for 60 seconds, with **Resume now**. <!-- 71-rooms -->
- **Hide my IP**: connect through the relay server only (Settings ▸ Connection). <!-- 71-privacy -->
- **Edit and chat limits per person**, so one peer cannot flood a session (Settings ▸ Connection). <!-- 71-privacy -->

### Joining a session
- **Joining a big scene is much faster**: 500 objects arrive in seconds instead of about 40. <!-- fix-late-joiners -->
- **Hidden objects stay hidden and names arrive as written** for someone who joins late. <!-- fix-late-joiners -->
- **People who open a play link spawn apart**, never inside each other or inside a wall. <!-- fix-late-joiners -->
- **A mesh with several materials keeps them** for someone who joins late. <!-- fix-late-joiners -->
- **A deleted node graph stays deleted** when peers merge. <!-- fix-late-joiners -->

### For module authors and developers
- **Plugins**: `cloudApi.setRoomAccess` (the block toast's room fixes) and `removePeer(peerId, {block})` (OPEN-CORE.md). The join dial's `denied` result may carry a `why` (`invite-paused`, `invite-slow`); an older joiner reads it as declined. Object messages gain the additive `visible` and `slots` fields. <!-- 71-int -->

## 1.75.1 — Splats off on Meta Quest for now

- **Gaussian splats are off on Meta Quest for now.** A scan in view slowed a Quest 3 from 72 to 23 frames a second at 30,000 splats and to 6 at 150,000. A headset now draws no splats and says why; the scan stays in the scene, and a desktop or phone shows it as before. <!-- 102-int-2 1.75.1 -->

## 1.75.0 — Look, assets and animation

**Exports work again.** Every export in 1.74.0 failed its own file check (the app had grown past the 1,000-file limit an export zip may hold); the app now builds into about 700 files, and Export, the .zip and the itch.io upload work again. <!-- fix-export-files #608 -->

### Paint, decals and scans
- **Decals**: right-click a surface ▸ **Add decal here** projects an image onto it (a sign on a wall, an arrow on the floor, dirt, a crack). It wraps the surface, moves with the object it sits on, and Properties ▸ **Decal** sets its image, size, depth, opacity, roughness, wrap angle and tint. A new free pack, **Decals Starter**, has 12 CC0 decals. Not on animated characters or scattered copies yet. <!-- 102-decals M3 -->
- **Stamp Decal node**: presses a mark onto a surface while the game runs (a footprint, a scorch), for example where an **On Impact** touched; marks fade, are the same for everyone and go when the run stops. <!-- 102-decals M3 -->
- **Paint roughness, metalness and glow**, not just colour: the UV editor's **Paint** tool has a **Channel** switch, and the first stroke makes the map (1k or 2k), starting from the material's own value. <!-- 102-paint -->
- **Paint straight on the model in the viewport**, with a ring that shows the brush; **Alt+click** picks the colour. Brush **hardness**, **opacity**, **flow**, **eraser**, **Mirror X** and image **stamps**; **Show this channel alone**. A mesh without clean UVs (none, or overlapping like a default box) paints vertex colours instead, and says why. <!-- 102-paint -->
- **Painting in VR**: **Selected ▸ Paint**; the trigger paints, the stick sets size and flow, a **Paint** ring picks the channel and brush. GLB export carries the painted roughness, metalness and glow maps. <!-- 102-paint -->
- **Gaussian splats**: import a captured scene (.ply, .spz or .splat, from Polycam, Luma, Scaniverse, Postshot or a 3DGS training run) and it becomes an object in the shared scene: move, scale, group, undo, save and share it like any model. Properties ▸ **Splat** sets its opacity and trims it with a crop box. A file over 25 MB is offered a smaller .spz copy. Photo mode and the Cinematic view leave splats out and say so. Drawn by Spark (MIT), which loads only when a scene holds a splat. <!-- 102-splats M5 -->

### Models
- **Simplify mesh**: make a heavy model lighter by a percentage or a triangle count, with a live count and a preview only you see. UVs, normals, colours, skin weights and material slots are kept. Applying it is one undo step and reaches everyone in the session. **Ctrl+Alt+D**, the palette, or **Mesh ▸ Simplify…** on imported models. <!-- 102-simplify-export M1 -->
- **Export for 3D printing**: **Save as… ▸ STL** or **3MF** (in millimetres, sitting on the bed, a colour per object in 3MF), with a scale or longest-side prompt and a warning (never a block) when the mesh has holes. **Ctrl+Alt+E**. <!-- 102-simplify-export M2 -->
- **Export for AR**: **Save as… ▸ USDZ** for iPhone and iPad Quick Look, textures capped at 2k, the size shown before you download. <!-- 102-simplify-export M2 -->

### Animation
- **Constraints and IK**: make any object or bone **look at**, **copy**, **follow** (parent with offset) or **reach for** another object, with **two-bone IK** (an arm or a leg, with a pole) and **chain IK** (a tail). Properties ▸ **Constraints**; the weight can be keyed on the Timeline; two new flow nodes, **Set Constraint Weight** and **Set Constraint Target**; **Save options ▸ Bake constraints** puts the pose into GLTF files. Every computer works the pose out itself, so constraints send nothing while they run. <!-- 102-ik M7 -->

### For AI agents
- `create_objects` takes `kind: "decal"`; new `simplify_mesh` tool, over the connector as `edit_shape {action: "simplify"}`. No tool names changed. <!-- 102-decals P4, 102-simplify-export -->

### Claude and other agents in a live scene
- **On the ground means on the ground**: placing on the floor passes through water and trigger volumes, and a terrain counts as ground at any height; the answer says what it landed on. <!-- 104-bugs A1 -->
- **Islands get a rim**: a new Terrain setting, **Rim depth**, sinks an island's edge below the water (new islands from the assistant get 2 m; saved terrains are unchanged), and the water tool reports the surface, the wave height and a warning when land sits inside the waves. <!-- 104-bugs A2 -->
- **Sculpting through the assistant works like the toolbar brush** (flatten leaves a clean pad and says where). <!-- 104-bugs A3 -->
- **Screenshots frame the build, not the ocean**: a top, front or iso shot over a big water or ground backdrop frames the content and says what it left out; every screenshot describes its picture in words, and the scene list shows each water's preset, colours, level and waves. No tool names changed. <!-- 104-bugs A4, A5 -->

### Fixes
- **Water level now means how full, from 0 to 1**, as the docs always said; the water tool wrote it as a height before. <!-- 104-bugs #612 -->
- **A saved scene keeps every face of a shape with an added material slot** (after a save and reopen, a box could lose most of its faces and a sphere draw nothing). <!-- 105-slot-save-fix #609 -->
- **Unlink material** in the Inspector now reaches everyone in the session (it was local only). <!-- 102-paint -->
- **GLTF exports and autosaves store the resting pose of animated objects again** (they could carry the pose on screen). <!-- 102-ik -->

### Compatibility
- **Scene files**: format unchanged (minor 4). A file written by 1.75 opens in 1.74: a decal is kept as an invisible placeholder, a splat as an invisible box that keeps its scan (it draws again when the file comes back to 1.75), and constraints are kept but do not move anything. <!-- 102-decals 102-splats 102-ik -->
- **In a session with someone on 1.74**: decals and splats are invisible on their screen and constraints do not pose anything there. <!-- 102-decals 102-splats 102-ik -->

## 1.74.0 — Games and play

### Game values and game feel
- **Show any game value in the HUD without code**: the new **Game Value** node reads the score, your score, the best score, the clock, time left, the round, the level, stars, lives, a variable or a stored value, and writes it as words ("1:04", "3 / 10", "★★☆") ready for a **HUD Text**. Its **value** output is the number, for a **HUD Bar**. Module authors publish their own with `api.values.set`. <!-- 102b-hud -->
- **HUD buttons**: a press **sound** and a **value**. A **HUD Button** node with a screen and no element answers every button on that screen, and its **value** output says which was pressed: one node for a whole level grid. <!-- 102b-hud -->
- **Show / Hide Element**: show, hide or toggle one HUD element, on a trigger or from a wired value. <!-- 102b-hud -->
- **Variables that hold words and flags**: **Set Variable** ▸ **toggle** flips a flag, **text** stores words; **Get Variable** ▸ **text** reads them back. <!-- 102b-hud -->
- **Camera Shake, Screen Flash and Hit Pause** nodes for hits and pickups, for the player who made the hit or for everyone. **Reduced motion** turns them down. <!-- 102b-hud -->

### Physics
- **Physics per object**: gravity scale, drag and spin drag on each body (Properties ▸ Physics). <!-- 102b-physics -->
- **Four more joints**: ball, slider, spring and rope, with a **Joints** panel in Properties and gizmos in the view. <!-- 102b-physics -->
- **Joints are kept when the page reloads** (they used to be lost on every reload). <!-- 102b-physics -->
- **Joint and body values from a file or a peer are checked**, and a scene's arrays share one drawing budget (20,000 copies, 2 million triangles). <!-- 102-int-1 -->

### Arrange and tidy
- **Arrays**: repeat an object in a line, a grid, a circle or along a path, with a turn and a growth per copy. The copies stay live and follow the object until you press **Make real objects** (Properties ▸ Array). <!-- 102b-arrange -->
- **Hold B while moving an object** to snap its nearest corner onto another object's corner or edge middle. <!-- 102b-arrange -->
- **Layers**: name, colour, hide on your screen, lock for everyone (Configure Scene ▸ Layers; Properties ▸ Tidy ▸ Layer). Object list rows show the layer's colour. <!-- 102b-arrange -->
- **Tidy**: select similar (shape, material, prefab, tag, layer), rename many with a counter, and randomise turn, size and place within ranges. Each is one undo step. <!-- 102b-arrange -->

### Play
- **Your touch layout ships with the scene**: the **For players** layout is saved in the scene; a player's own layout still wins, item by item. <!-- 102b-play -->
- **Info points**: a note can be shown to visitors in Play, with one picture; Play lists them and opens each as a card with **Show the view**. <!-- 102b-play -->
- **The screen stays awake** while you play, film or hand off to a phone, and a **colour dropper** sits beside colour fields where the browser has one (or press I). <!-- 102b-play -->

### Paper cuts
- **Rounded boxes**: a Box has **Corner radius** and **Corner segs**, and saves as its size plus two numbers instead of about 270 KB of vertices. A mesh that is exactly a rounded box gets a **Convert to a rounded Box** button (never automatic, one undo). <!-- 102b-papercuts -->
- **Repeated meshes are saved once**: ten copies of one mesh store it one time. <!-- 102b-papercuts -->
- **Fog kinds**: Linear, Distance and Height (ground fog). **Cube-map skies**: Upload HDRI… takes a cube cross, a strip, six face files or an equirectangular image. <!-- 102b-papercuts -->
- **Set Shader Uniform drives colours and vectors**; **a Script node can fire an event**; **an effect that acts on nothing says so** on its card. <!-- 102b-papercuts -->

### For AI agents, module authors and developers
- **Agents**: `set_physics` takes gravity scale and drag, `create_joints` the new kinds, `update_objects` takes `array`, `makeReal` and `layer` (and `list_scene` reports them), `set_geometry` takes `radius` / `radiusSegments`, `set_sky fog` takes `kind`, `density`, `base`, `thickness`. No tool names changed. <!-- 102b-physics 102b-arrange 102b-papercuts -->
- **Module authors**: `api.values` publishes values for the Game Value node. <!-- 102b-hud -->
- **Internal**: a headless mesh kernel (src/lib/meshKernel/) for the coming mesh-editing work; not used by the editor yet. <!-- 99-kernel -->

### Compatibility
- **Scene files**: format minor 4. A file written by 1.74 opens in 1.73: rounded boxes and repeated meshes show there as plain boxes of the same size, new joint kinds as welds, arrays and layers are kept but not drawn. <!-- 102b-papercuts 102b-physics 102b-arrange -->
- **In a session with someone on 1.73**: they see rounded boxes as square boxes and Height or Distance fog as Linear, do not draw array copies, and a layer lock does not apply on their screen; the new HUD variable ops (toggle, text) are refused by a 1.73 host. <!-- 102b-papercuts 102b-arrange 102b-hud -->

## 1.73.0 — Locks that hold

### Locks that hold
- **See who is editing**: the Properties of an object someone else is editing say **<name> is editing this**, read-only, with a **Request** button; a small avatar of that person floats over the object. Its flow opens view-only. The same on a phone. <!-- 80a-locks K1 K4 -->
- **One holder, agreed by everyone**: when two people take the same object at the same moment, everyone agrees who has it and the other person is told. An edit of an object someone else holds is not applied, and the sender's copy is put back. Someone who joins late sees everything each person is holding. <!-- 80a-locks K3 -->
- **Release**: Object list rows say **Held by me** or **Held by <name>**; the row menu has **Release** and **Keep holding**. An object you hold for 5 minutes without an edit is let go (you are asked first), and your locks survive a short network drop. <!-- 80a-locks K6 -->
- **Lock mode**: a new room setting, **Settings ▸ Connection ▸ Editing together ▸ Locks**: **While selected** (the default) or **Only while editing** (an object is taken on its first change and free 3 s after the last). The host sets it and everyone follows. <!-- 80a-locks K15 -->
- **Selecting is not an edit**: selecting an object no longer sends a move to everyone; the move handle sends a position only when it moved. <!-- 80a-locks -->
- **Requests are answered on the connection they came on, and roster changes are tied to the connection that made them.** <!-- 80a-locks K12 R -->

### Drafts stay yours
- **Drafts stay private**: nothing about an object in **Local objects** reaches other people, including its edits, flows, animation and joints. Scene saves, prefabs and **Save as** leave drafts out, with their clips and joints, and say **N drafts not included — share first?**. A copy of a draft is a draft too. Older scenes that still hold drafts open with them as drafts. <!-- 80a-drafts D1 D2 -->

### Cinematic view
- **Particles, bursts, bubbles and swaying show in the Cinematic view**: particle emitters, bursts, bubbles, and jiggle, body wave, wind sway and water flow are drawn there now, the way the standard view draws them. Turning the view on in a scene with bubbles (such as the aquarium) no longer gives a blank frame and an error. <!-- 100-cover-fx C2-2 C2-4 -->

### Fixes
- **Sessions heal**: a connection that drops while your own signaling server is briefly unreachable (up to about a minute) now heals instead of ending the session. <!-- 80a-fix4-net X1 -->
- **Accepting a proposed session starts at once**: the backup of your current scene no longer re-reads every saved session first (a long Sessions list made it wait 30 s or more), and the bar says **saving a backup of this scene…**. <!-- 80a-fix4-net B1 -->
- **Undoing the delete of an object flow reaches everyone** in the session. <!-- 80a-fix4-net G24 -->
- **Round buttons are round again** on the live site (a build step had squared them). The profile button matches the menu button, and opening the profile menu no longer nudges the picture. <!-- 80a-fix4-ui O4 O5 -->
- **Sidebars**: on every layout a sidebar's edge handle shows only while that sidebar is closed; right-click (long-press) an open sidebar's header for **Hide**, **Switch sidebar side** and **Lock**. On an unfolded foldable the sidebar button is there in every tab. <!-- 80a-fix4-ui O1 O2 -->
- **On a wide phone the Connect bar is one compact row again**: your id, **Invite**, and a field to join. <!-- 80a-fix4-ui O3 -->
- **Switching the sky to High or Max no longer freezes the app for a moment**, and the sky's **Max** label names the size Max actually loads. <!-- 80a-fix4-ui G11 G3 -->
- **After the site updates, an open tab shows one "A new version is ready — Reload" prompt** (it could show two). <!-- 80a-fix4-ui aa -->
- **Nodes and HUD**: HUD node sockets sit beside their rows and are named; behaviour card buttons and long node titles stay whole. <!-- 80a-fix4-ui D2 D3 -->
- **Smaller fixes**: the Asset Browser finds an ambientCG asset by its id; Film view keeps the view where it was when you switch between phone tilt and touch, even looking straight down; one XR entry block, not two; see-through materials load see-through; a text bake that fails on someone else's screen no longer leaves a half-baked text behind. <!-- 80a-fix4-ui E2 G4 G9 G16; fix4-net G5 -->
- **Play statistics**: **Your games & stats** now shows anonymous play statistics for each published game: plays per day, time played, where players stop and which devices they use (no ids; Do Not Track, Global Privacy Control and the **Count my visits** switch are honoured). <!-- 102-stats M4 -->

## 1.72.0 — Make real games

- **Test with players**: right-click **Play** (long-press on a phone) ▸ **Test with players…** adds 1 to 3 simulated players to your session: real copies of the app in this tab, each a Player, Viewer or Editor. Watch them in small views, **Drive** one to play as it, and **Stop test** removes them all with no rows, saves or settings left behind. Phones and headsets run one; they start one after another, and one that does not start says **Did not start**. Simulated players start with the modules you have installed. <!-- 61-test G3, 61-int -->
- **Enemies that patrol, see and chase**: right-click any object ▸ **Make this an enemy…** It walks a Path or guards its spot, sees you inside its cone (walls block it) and hears noises, chases you round walls, attacks when it reaches you, gives up and walks back. Where it cannot reach you it stops at the closest point and says why. Crates you push block doorways and free them again. One player's machine runs the enemies and everyone sees them in the same place, viewers included, and they chase viewers too. **View ▸ Navmesh overlay** and **View ▸ NPC debug view** show the walkable area and each enemy's path and state on your screen only. New nodes in **Navigation**: Enemy (NPC), Move To, Chase, Flee, Wander, Patrol (Path), Make Noise, On NPC Event, NPC State, Navmesh. It comes as the **Navigation** module, installed the first time you use it: scenes without enemies download none of it. <!-- 61-nav G1 G5-G8 G10, 61-int -->
- **New template: A guard on patrol**: a walled yard with a guard walking its round, crates to hide behind and an exit to sneak to. <!-- 61-int G9 -->
- **For AI agents**: `game_setup` takes `npc` to make an object an enemy (the same recipe as the sheet). No tool names changed. <!-- 61-nav G10 -->
- **For module authors**: `api.paths`, `api.colliderGeometry`, `api.players()` (with `playing` for other peers), `api.isAuthority()`, `api.isExport()`, `api.registerViewToggle` and `api.registerObjectAction` (MODULES.md "Game world"); `api.flow.removeNodes`. A viewer's module messages do not reach the others (the roles gate), so a module that elects one peer should elect only a peer the others hear. <!-- 61-nav, 61-int -->

## 1.71.0 — Convert to code

- **Code view, on for everyone**: the Nodes editor's **Code** tab shows the current graph as code, read-only: one line per node, its changed settings and what is wired into it. Press a line to select that node; **Copy** takes the whole text. On a phone it opens as a sheet; in VR the Logic panel has a **Code** button. AI agents get the same text as `code` in `list_scene {flow}`. To hide it: `localStorage['flag:codeView'] = '0'`. <!-- 2.0-n012 2.0-int -->
- **Convert to code**: right-click a **Math**, **Compare**, **Gate**, **Select**, **Map Range**, **Random** or **HUD Text** node and pick **Convert to code**: it becomes a Script node that does exactly the same thing, with every wire kept, so you can change how it works. **Convert back** returns the built-in node while the code is unchanged. One undo step, and everyone in the session sees it. On a phone or in VR the node sheet shows the code read-only. <!-- 2.0-n3c -->
- **Custom nodes keep their definitions**: a scene with custom nodes saved and opened again (or restored after a reload) brings their sockets and code back; they used to come back empty and do nothing. <!-- 2.0-n3c -->
- **Animation Finished, Animation Marker, On Animation State and On Grab fire again**: they had read 0 since 1.23, so a marker wired to Play Animation never fired. <!-- 2.0-n3c -->
- **Games built from nodes work more often**: a behaviour input fed by a held key fires once per press (a P toggle no longer pauses and resumes in one press, also on a busy phone or headset); a pickup taken with a node-only Collect counts for the person who took it, not the host; an **On Enter** / **On Exit** in the scene graph with no sensor of its own fires for the sensors in the scene. **Collect pickup** has **Hide when collected** (on for new pickups): a taken pickup disappears for everyone until it comes back. <!-- 2.0-n3b 2.0-int -->
- **Cinematic view: text and labels**: 3D text, names over people and other labels now show in the Cinematic view instead of being left out. <!-- 100-cover-labels C2-1 -->
- **Cinematic view: a clear note when the graphics card drops out**: if the browser drops the graphics device while the Cinematic view starts, the view switches back with its own note instead of "Something went wrong", and **Preview** stays on screen, greyed out, saying why, until you reload. <!-- 2.0-int G30 -->
- **The editor starts lighter**: the AI assistant's tools load when you send your first prompt, and Convert to code when you first use it, so the editor downloads about 145 KB less before it starts. <!-- 2.0-int -->
- **For AI agents**: agent contract 1.11.0 (additive). `update_flow_nodes` takes `convert: [{id, to: "code" | "back"}]`. Every node setting can be set (**Reset each round** on Latch and Once, **Who** on On Enter / On Exit, **To** on Proximity and others were silently dropped). `validate_scene` names wiring mistakes with a one-line fix (a value such as a Gate wired into an event input, a Latch or Counter that fires on every change); `describe_node_types {recipe}` has six worked builds; a behaviour input handler hears who fired it (`on.x({by})`). <!-- 2.0-n3b 2.0-n3c -->
- **Scene files**: format minor 3 (saved custom node definitions, a per-node version, the Convert marker). Older versions still open them. <!-- 2.0-n3c -->
- **For module and script authors**: the module SDK reports `SDK_API_VERSION` 3 and scripts `api.version` 2 (`api.self`, `api.stamp`). See OPEN-CORE.md. <!-- 2.0-n3c -->
- **For developers**: `npm run eval:results` in tools/agent plays what an AI agent built through the Claude connector across 15 game tasks (one and two players) and scores whether it works: 10 / 15 on 1.68, 13.4 / 15 with this release's fixes. <!-- 2.0-n3a 2.0-n3b -->

## 1.70.0 — SvelteKit 3

- **Under the hood**: moved to SvelteKit 3 and TypeScript 6. Nothing changes for you; the app starts the same. <!-- sk3-int -->
- **For developers**: `svelte.config.js` is gone; the SvelteKit options live in `vite.config.ts` (`sveltekit({...})`). `$lib` imports still work (the project's own alias). SvelteKit's version poll is off, so the **New version — Reload** notice stays the one update prompt. The play and Back history entries go through `src/lib/shallowHistory.js`. <!-- sk3-int -->

## 1.69.0 — Cinematic view

- **Preview: the Cinematic view**: **Preview** at the top right of the 3D view (or **Shift+Z**) draws your scene with bounced light, reflections, softer shadows and glow, live while you keep editing, playing and working with other people. The arrow beside it picks **Basic**, **Standard** or **High**; when frames get slow it steps down by itself and says so. It is on this computer only: never sent to the people in your session and never saved in the scene. Offered on desktops with Chrome or Edge and a hardware graphics card; phones, tablets and headsets download nothing for it. <!-- 100-view C1 -->
- **Not shown in the Cinematic view yet**: shader-graph materials and hand-written shaders, water and fluid tanks, particles, 3D text, painted terrain layers and jiggle show as plain stand-ins, and a note under the switch names the ones in your scene. If the graphics card fails, the view switches back by itself and says why. Photo mode and video takes go through it while it is on; VR turns it off. <!-- 100-view C1 -->

## 1.68.0 — Share a moment

- **Share a moment**: while you play, the last 10 s of the game view is kept. Press **F8**, the clapperboard in the Play bar or a controller's View button to trim 3-10 s and save or share it as a GIF or MP4; **Copy picture** copies the frame on screen. Off in VR and on low-memory devices; **Settings ▸ Privacy ▸ Recording the last 10 s** turns it off. Players of a published game get it only when the author allows it (**Configure Scene ▸ Play**). The **Topple tower** starter is set up for sharing. <!-- 95 SM1-SM4 -->
- **Node types live in one registry**: each built-in node is one definition (palette entry, sockets, card, value) in `src/lib/nodes/families/`. Adding a node type is one file, and a type missing a part fails the build. No change to saved scenes or to how graphs run. <!-- 2.0-n012 N1 -->
- **Preview, off by default: the graph as code**: a read-only **Code** tab in the Nodes editor shows the graph as code (press a line to select its node, **Copy** copies it all). On a phone it is a full-width sheet; in VR the Logic panel has a **Code** button. Turn it on with `localStorage['flag:codeView']='1'`. <!-- 2.0-n012 N2 -->
- **For AI agents**: agent contract 1.10.0 (additive): with the code view on, `list_scene {flow}` also returns `code`, and `describe_node_types` cards carry a `code` shape. <!-- 2.0-n012 N2 -->

## 1.67.1 — Steadier sessions

- **Messages from other people are read within fixed limits**: a message whose stated sizes do not match the data that arrived, or that would need far more memory than its size, is skipped and counted in Diagnostics, and the connection stays up. Large messages sent in pieces are put back together within the same limits, also when their pieces arrive out of order.
- **One data channel per connection**: an extra channel opened on an existing connection is closed.

## 1.67.0 — Foundations

- **Sessions check versions**: when people join, their apps first agree that they speak the same session version. If one app is older, it is asked to reload (**This session uses a newer version. Reload to update.**) and People shows who still needs to; nothing from the scene is exchanged until they match. <!-- 101-proto F1 -->
- **Objects and materials are validated**: objects and materials from other people, from saved scenes and from glTF files are checked against the known object, material and texture types when they arrive; unknown types load as standard ones and unknown fields are left out. <!-- 101-schema F2 -->
- **Sending limits per person**: each person in a session has a generous limit on how many messages and how much data they can send per second, and on the size of one object. Anything far beyond a normal session is skipped with one notice, and the connection stays up. <!-- 101-proto F4 -->
- **For module authors**: the module api reports `api.version` 2. Renderers and render targets now come from one place inside the app, which prepares it for a future renderer switch; nothing changes on screen. <!-- 101-seam F3 F5 F6 -->
- **For self-hosting**: a build without a separate play origin lets only its own site frame the editor; the play page can still be embedded anywhere. <!-- 101-proto F4 frame-ancestors -->

## 1.66.1 — Safer loading, continued

- **Every part of an object counts towards the load limits**, and messages from other people that are not plain data are set aside. Anything that does not pass loads like a missing file, and the rest of the scene is unchanged.
- **.gltf files opened from the sidebar, and models from a model generator, get the same size check** as every other model file.

## 1.66.0 — Menus and panels, polished

### Sidebars and the dock
- **Handles stay out of the way**: when the bottom dock leaves no room above it, the sidebar handles go behind it and come back when it hides; each handle keeps its place in proportion when the window is resized. <!-- uir-polish A1/A2 -->
- **Docked windows' side panes**: a closed pane's handle sits flush against the window edge, the main area keeps its scrollbar clear of it, and **Ctrl+B** / **Ctrl+Alt+B** open and close the panes of the docked window under the mouse or holding the focus. **Switch sidebar side** moved into the handles' right-click menu. <!-- uir-polish B1-B6 -->
- **Tabs keep their names**: sidebar tabs never shrink; when they do not fit, a **...** button lists them all and the mouse wheel scrolls the strip. A menu row that moves a window reads **Move here**. <!-- uir-polish F1-F3 -->

### Properties and Configure Scene
- **No pin, no lock**: Properties follows your selection and keeps showing the last object after you click away (it closes when that object is deleted); its header always stays at the top. <!-- uir-polish E1-E4 -->
- **Configure Scene moves on its own**: drag its tab to the other sidebar and Properties stays where it is. <!-- uir-polish E5 -->

### Windows
- **Dock and Pop out in every floating header**: one icon-only **Dock** button (and **Pop out** where a window can pop out) in the Node editor, Timeline, Explorer, Objects, Chat, Free assets and the other dockable windows. Docked, a window closes from its dock tab; Code docked has no header row at all. <!-- uir-polish G1-G4 -->

### Main menu and reports
- **Layouts** is the first row of **Window**; **What's new** is the version line at the bottom, with a dot when there is something new. The menu is solid to its bottom edge, and **Help** is a grid with a bug icon on **Report a bug**. <!-- uir-polish C1-C4 -->
- **One Report a bug view**: the moment report and the bug report are one form. It names the seconds it holds ("the last 16 s"), and with no account it sends through the anonymous channel. <!-- uir-polish D1 -->

## 1.65.1 — Safer loading

- **Objects and materials from other people and from files are checked before they load.** Anything that does not pass loads like a missing file, and the rest of the scene is unchanged.


## 1.65.0 — New menus and panels

### Chat and the AI assistant
- **One window, two tabs**: Chat and the AI assistant are one window with **Session** and **Assistant** tabs. The Chat button (or C) opens it on Session, the AI button on Assistant; one **History** lists both kinds of chat, and chats come back after a reload. <!-- uir-chat -->

### People
- **Person card**: press anyone in the People list for their card: what they are doing, their connection, and every action in one place. <!-- uir-people -->
- **Invite first**: the Connect bar leads with **Invite** and **Join…**; Join takes a pasted invite link or a peer id. <!-- uir-people -->
- **Show my status**: let others see whether you are Available, Busy or Away (Settings ▸ Interface ▸ Show my status, off by default). <!-- uir-people -->
- Someone who joins with your invite is announced by name ("Guest 2 joined with your invite"), not by an id. <!-- uir-int, device-lab D4 -->

### Files and preview
- **Preview follows the Explorer**: the file preview pins to the dock as a **Preview** tab that shows whatever you select in the Explorer. <!-- uir-preview -->
- **Edit images in the preview**: images open for editing in the same window (**View | Edit**) with a filmstrip of the folder's images. The separate Image editor window is gone; a saved layout that had it opens the Preview instead. <!-- uir-preview Q5 -->

### Timeline and Generate 3D
- **Timeline panes**: the Sequences list on the left, Properties (Sequence with its frame rate | Item) on the right. <!-- uir-timeline -->
- **Generate 3D is a window**: dock it like any other; its **Jobs** and **History** survive a reload, and a running job carries on after a reload without starting again. <!-- uir-timeline -->

### Account
- **Settings ▸ Account**: Sign-in methods, Devices and Connected apps moved here. The profile menu keeps the email-updates question and Sign out, with a **Manage** link to the new page; settings search finds every row. <!-- uir-account -->

### Under the hood
- Layouts and window positions saved by earlier versions open the new windows (the AI assistant's window becomes Chat's Assistant tab, the Image editor's tab becomes Preview). <!-- uir-chat, uir-preview, uir-int uir-migration -->
- TypeScript 6. <!-- core #558 -->

## 1.64.0 — Doors, paths and levels

### Rooms that react
- **Starter recipes**: select an object, open the node editor and pick **Recipes** in the node search: **Door** (click to open), **Door that opens when you walk up**, **Bell** (click, point at or knock it) and **Guard** (walks a loop and says *Spotted!* when you step into its sight). One undo takes a recipe back, and everyone in the session sees it at once. New template: **Doors, a bell and a guard**. <!-- 78-int F27 -->
- **Why did this not fire?** Trigger nodes (On Enter, On Exit, On Hover, On Click, Collect pickup, Timer) remember their last check: the card says *fired 2 s ago*, *blocked: not the player* or *won't fire: in Edit mode (use Play)*, and the Flow debugger says who, when and what stopped it. <!-- 78-int F26 -->
- **On Hover** fires when a player's pointer, phone tap or VR laser goes over an object; **Hover Animate** swings, wobbles or pops it, and every player sees the same swing. An unwired **Highlight** now lights under the mouse in Interact and under a phone tap too. <!-- 78-nodes F2; 78-int I2 rewire -->
- **Toggle Animation** opens and closes doors, lids and drawers between poses you capture (or named poses like "ajar"); the state is shared and saved, so late joiners see the same door. <!-- 78-nodes -->
- **On Enter / On Exit work for the player** (every peer's own player, joiners too) with a new *who* option (anything / the player / objects only), and **Proximity** can measure to your own player. <!-- 78-nodes -->
- **New nodes for a room that feels alive**: Oscillate, Move To / Rotate To / Scale To, Light Switch, Light Intensity, Colour Cycle, Wind Sway, Flowing Water and Ambient Animal; **Grabbable** (pick things up in Play or with the VR grip, no physics needed); **Highlight** + **Press Button**; **Sit Spot** (click a chair to sit, a move key stands you up). <!-- 85-nodes -->
- **Node-only gems**: the Collect pickup node has *Collect on touch* (on by default), so walking over a gem takes it. <!-- 78-nodes -->
- **On Play start / On Play stop** pulse once when the session (or just you) starts or stops playing; *Game Start* is now called **Start camera**. <!-- 78-nodes -->
- **Announce** no longer flashes over the editor: in Edit its line goes to the Debugger's new **Console**; the banner shows in Play and in Interact. <!-- 78-nodes, 78-int -->

### Paths
- **Add ▸ Path** draws a route you can edit: waits, speeds, eases, jumps, facing and events per point; loop, ping-pong, once or random walks; hidden in Play. **Path patrol** walks a Path and every peer sees each walker in the same place; older patrols convert in one click. <!-- 78-path -->

### Wiring
- **Drag a wire into empty space to add a node**: a search opens right there with the nodes that fit; picking one adds the node and the wire in one undo step. **Tab** opens the same search for the selected node. <!-- 78-wire F1 -->
- **Backwards wires are flagged**: a wire from an Object Selector *into* On Click (and other triggers) is drawn dashed red with a chip that offers **Reverse wire**. <!-- 78-wire -->
- **Live state on node cards**: while the node editor is open, cards say what they are doing ("count 3", "fired 1.2 s ago", "to point 3"). <!-- 78-wire F7 -->
- **One banner for click-to-place tools** (waypoints, measuring, drawing a spline, a flatten point): it names the tool that owns your next click, and Esc leaves only the top one. <!-- 78-wire F5 -->
- **Animate in editor** (optional toolbar button): switch it off and Spin, Bounce, Orbit, Path patrol and friends rest at their pose while you edit. <!-- 78-wire F6 -->

### Levels and portals
- **Levels and progress**: one Levels table per game (Configure Scene ▸ Levels) shared by the Kit: Levels nodes, portals and Claude, with a keep-across-levels list (score, inventory, health, variables). <!-- 93-levels -->
- **Portals** to another level, scene or spot, one player at a time, with fade, iris or card transitions and background preloading; **Checkpoints** with Back to checkpoint and New game nodes. <!-- 93-levels -->
- **Loading screens** with real progress (five styles), and exported games **remember progress** and resume at the last checkpoint. New template: **Two levels and a portal**. <!-- 93-levels -->

### Physics and the game kit
- **The fastest device runs the physics**: when the device running a simulation is much slower than another player's, the run moves there by itself; a slow device alone keeps real time instead of slow motion. <!-- 78-nodes -->
- A level made only of static objects runs its physics when Play starts (walls stop you). <!-- 78-nodes; the default walker is held back, 78-int -->

### Interface
- **No emoji anywhere in the app**: icons are drawn as icons, so they look the same on every phone. <!-- 78-int PL42 -->
- **Touch**: tab rows scroll with a sideways swipe instead of tearing tabs off; moving or tearing off a tab takes a long press. <!-- panel-gestures -->
- **Hide chrome buttons you do not use** (right-click or long press ▸ Hide this button); Show buttons and Settings ▸ Customize buttons bring them back, saved per layout. <!-- panel-gestures -->
- **Bigger tap areas on touch screens** are on: small buttons answer a finger that lands just beside them. <!-- hitslop-fix -->
- **Profile menu** regrouped (Profile, Your stuff, Account), with a one-time card about email updates and **Settings ▸ Account ▸ Email**. <!-- profile-notify -->
- **The menu is regrouped**: search on top, then File, Scene, Versions, Window, Help and Settings, with the version at the foot. Its **Windows** list and **Save as…** submenu open again. <!-- showhide-v8 #547 -->
- **The dock and sidebar "+" now move a window** that is open elsewhere (floating or on the other side) to where you pressed it, instead of only bringing it to the front. <!-- showhide-v8 #547 -->
- **Docked windows on a narrow phone** show one header of views instead of side-by-side panes; panel handles show the panel's own icon. <!-- showhide-v8 #547 -->
- **The Profiler is one window**: the live profile is a row of its list, and Live opens it even when it is closed. Flow code opens in the Code window. <!-- showhide-v8 #547 -->
- **One Invite button** (person-plus) with **Person** and **AI agent** tabs replaces "Request AI"; the Person tab shows a **QR code** of the join link that a phone can scan, made on your device. <!-- 78-pl-peers PL36 PL37 -->
- **Your name when you join**: you are asked once what others should call you, and it is remembered; anyone without a name is **Guest 1**, **Guest 2**… instead of "Peer". <!-- 78-pl-peers PL34 -->
- **One avatar everywhere**: your photo, or your colour with an initial, ringed in the same colour as your cursor and locks. The People list shows its menu (⋯) and **Go to** on every row and counts people once. <!-- 78-pl-peers PL31 PL33 -->
- The Connect drawer says **Ready** when you are not in a session (no more "Offline" with a working connection), says the state once and folds the network details under one **Network** row; the Connect Claude steps name the **Sign in to connect** button when you are signed out. <!-- 78-pl-peers PL10 PL35 -->
- **A person who joins no longer appears inside your view**: an avatar near your camera fades out, and a joiner arrives beside you. <!-- 78-pl-peers PL32 -->
- **Configure Scene is tidier**: two groups, **The scene** (everyone sees it) and **This device** (only you), with only Environment and Scene look open at first. <!-- 78-pl-scene PL17 -->
- **Environment** shows six preset pills plus **More**, says what the preset sets, and after an edit shows *Studio · Modified: sun* with a one-press **Reset**; a dot beside a changed value puts it back, for everyone, in one undo step. <!-- 78-pl-scene PL15 PL16 PL12 -->
- Under each shared Configure Scene section you can see **who changed it last** and when, an AI included. <!-- 78-pl-scene PL13 -->
- The side panel has **one header**: the follow-selection pin sits in the sidebar strip (on a phone, in the tab's long-press menu, with the lock in the grab bar), and the filter box says what it filters. <!-- 78-pl-scene PL14 -->
- **Statistics** shows the baked light: atlas size, MB and objects baked / shown, or *none*. <!-- 78-pl-scene PL1 -->
- The sky-image picture cards and their tour are gone, and the *Reduce quality when heavy* switch left Configure Scene (a line says what Auto does; the switch stays in Settings). <!-- 78-pl-scene PL29 PL18 -->
- **Floating windows have Small, Half and Full sizes**: double-click or double-tap the header to cycle them, or use the header menu's **Size** row. <!-- 78-pl-windows PL39 -->
- **Chat and the AI assistant can be resized** and keep their size; the text viewer and the 3D preview keep theirs too. On a touch screen the resize corner is easier to grab. <!-- 78-pl-windows PL3 PL38 PL39 -->
- A window that opens while a sidebar is open appears beside the sidebar, not under it. <!-- 78-pl-windows PL4 -->
- **Restore and saved layouts** now bring back Chat, the AI assistant, Statistics, Free assets, the HUD editor, the Timeline and the Profiler. <!-- 78-pl-windows PL3 -->
- **On a folded phone**, Chat, the AI assistant and Free assets are tabs of the phone dock, and go back where they were when you unfold. <!-- 78-pl-windows PL23 -->
- Context-menu rows show an icon for what they do. <!-- 78-pl-windows PL2 -->

### AI apps
- Agents can build all of this: `create_shape` with `action: "path"`, `game_setup` with `portal`, `checkpoint` and `loading`, and `describe_node_types` knows the new nodes (common words like door, lamp, cat, button and hover work as aliases). `inspect_runtime` shows the game kit's round, score and pickups. <!-- 78-path, 93-levels, 85-nodes -->

### Fixes
- Someone joining a session late now sees the pickups already taken (and cannot take them again); loading or clearing a scene alone before joining no longer resets the room's game. <!-- 78-kit -->
- A kit action that cannot run right now (Win during the results, for example) says why, in the session log on every peer and to the AI. <!-- 78-kit -->
- A behaviour handler that throws is rolled back (its state, timers and events) and its error says so. <!-- 78-kit -->
- Things spawned from code that die stop counting at once and are removed after 1 second, like the Spawn node's. <!-- 78-kit -->
- The scene load bar moves while a scene's objects are being built (it used to sit still, then jump to the end). <!-- 93-levels -->
- **Phones are judged as phones**: the scene budget held a phone's frames to a headset's limits, so every phone scene showed a red cross; it now uses phone limits, and while quality is already lowered the dot is a calm grey note instead of a warning beside *Reduced quality*. <!-- 78-int PL11 PL22 -->
- *Lowered for now* names the one resolution in force instead of listing four. <!-- 78-int PL9 -->
- The AI window no longer covers the toolbar on small screens, and the main menu ends above the toolbar. <!-- 78-pl-windows PL6 PL7 -->
- The Objects filter chips and the Free assets tabs wrap instead of being cut off; Far clip lines up with the other camera rows. <!-- 78-pl-windows PL8 PL20 PL21 -->
- A walker standing on a floor that rises or sinks rides with it instead of sinking in or floating. <!-- 78-int -->
- On a slow device, a player who starts Play over a platform now lands on it: the player waits for the level's physics to be ready instead of falling into the platform or the ground. <!-- 78-int -->
- The physics no longer moves to another device while someone is carrying or has just thrown an object, so a throw keeps its speed. <!-- 78-int F25 -->
- After a hitch the physics catches up at most a quarter of a second, so crates no longer jump forward. <!-- 78-int F25 -->
- In the Animation editor, the first and last keys of a clip can be clicked and dragged again; the side-panel arrows no longer cover them. <!-- 78-fix-547 -->
- The menu's Save stays available after you cancel the unsaved-changes question or save without the scene's changes. <!-- 78-fix-547 -->
- A popped-out Inspector says Configure Scene when it shows the scene settings. <!-- 78-fix-547 -->
- Closing Configure Scene or Properties closes its sidebar at once. <!-- 78-fix-547 -->
- On a phone, a menu row brought into view no longer hides under the Settings footer. <!-- 78-fix-547 -->
- The sidebar handles now sit lower, below the profile menu, and stay put when you open the profile menu or any other menu. <!-- 78-fix-547 -->
- The sidebar handles never sit on top of the bottom dock: they slide up with it and go back to your chosen spot when it closes. <!-- 78-fix-547 -->
- In the file preview, stepping with the Left and Right arrows no longer draws a blue ring round the whole window. <!-- 78-fix-547 -->

## 1.63.0 — Pro look 📸

### 📸 Pro look
- **Pro presets, one press**: **Product shot**, **Cinematic** and **Stylised** sit beside the other Environment presets and set the sky, the light, the exposure, the tone mapping and a whole stack of post effects together. Undo takes it all back in one step; the look is saved with the scene and everyone sees it. Each device draws its own share: a phone runs lighter fog and god rays, a headset leaves fog, god rays and lens flare out. <!-- 98 P5 -->
- **Baked light** (Configure Scene ▸ Scene look): one button bakes soft corner shadows and light bouncing off walls for everything that does not move — progress, Cancel, one Undo step, an *Out of date* chip when things move, Bake again. Saved in the scene and seen by every peer; phones and headsets get a smaller copy. Objects with overlapping UVs get the corner shadows only, and the panel says so. A baked kit scene (a tavern of repeated pieces) still draws each kind of piece in one go, so the bake costs no frame time. <!-- 98 P1 + 98-int T1b -->
- **Photo mode** (Scene look ▸ **Photo…**): a path-traced still of your view — soft shadows, real reflections, glass — as a PNG. Samples and time limit, denoise, Stop any time, **Download PNG** or **Save to scene shots**. On a headset or a phone, a PC in the session renders it for you. <!-- 98 P2 -->
- **Lens flare, god rays and volumetric fog** join the look stack (Camera FX). Each is off until added, and an effect that is off costs nothing. <!-- 98 P4 -->
- **Smoother edges**: temporal anti-aliasing (**TRAA**) replaces SMAA as the default — one Anti-aliasing entry with a Method — with motion tracked on animated characters so they do not smear. Older scenes keep their SMAA. <!-- 98 P3 -->
- Ambient occlusion is cheaper on phones, and a phone keeps the full sky when Auto quality turns the look off (it used to drop to the headset's 512 px sky). <!-- 98 P3, fix-batch-4 G12 -->
- A new starter scene, **Product shot**, and a tip on the Bake button show the way: preset, bake, photo. <!-- 98 P6 -->
- AI apps: `set_look` takes `action: "preset"` and `action: "bake"`, and `run` takes `action: "photo"` — no new tool names. <!-- 98 P5 P1 P2 -->

### 📱 Phones and tablets
- **Android Back closes what is on top**: a menu, a dialog, a window or the bottom panel closes with the Back button or gesture, one at a time, instead of leaving the app. Play mode and shared play links keep their own Back. <!-- phone-polish 1 -->
- **The keyboard no longer covers Save**: dialogs with a text field (Layouts, Report a problem, the command palette and others) move up above the on-screen keyboard, and on a touch screen they no longer pop the keyboard open by themselves. <!-- phone-polish 2 -->
- **Bigger on touch screens when you want it**: **Settings ▸ Accessibility ▸ UI scale** grows the whole interface, panel tab strips and menus included. <!-- phone-polish 3 (the invisible 44 px tap areas ship off in 1.63: lane hitslop-fix) -->
- **Tablets**: with the Properties column pinned full height, the toolbar moves over and centres in the space beside it instead of hiding under it. <!-- phone-polish 4 -->
- **Long menus scroll**: the profile menu (and every other long menu) stays on screen in landscape and scrolls with a finger or the wheel. <!-- phone-polish 6 -->
- Smaller ones: the animation player's controls wrap in landscape; the logo menu has a **Command palette** row; the "lowered the scene look" card sits at the bottom on touch screens so it does not cover the panels at the top; the **Towers** start screen has a touch line. <!-- phone-polish 5 -->

### 🪟 Panels and sidebars
- **Windows and menus stay out of the side columns**: the toolbar, floating windows and menus use the space between the open columns, and the toolbar centres there, pinned or not. When the bottom panel leaves a column too little room, the column hides itself and comes back when there is room again. <!-- dock-fixes 4, A', E -->
- **Every column has its hide button**, the AI button opens and closes its own tab (an emptied column folds away), and the AI window keeps its size when you drag it partly off the screen. <!-- dock-fixes 1-3 -->
- **A Panels button** on unfolded phones and tablets brings the side columns back with one tap. <!-- dock-fixes 8 -->
- Smaller ones: the main menu opens over the left column instead of pushing it; **Free assets** opens where you are working; segmented buttons wrap instead of squeezing; long rows of filter chips and long menus fade at the edge that scrolls; dock tab menus have icons; a window that opened short can be made taller with its corner grip. <!-- dock-fixes B C D, PC-4, UI-6, 98-int 4a -->

### 🥽 Play links on headsets and phones
- **Enter VR works from a play link**: on a headset the game no longer starts flat by itself; the start card stays with **Enter VR** first, and pressing it opens VR (it used to start flat play on the screen instead). Leaving VR brings the card back. <!-- fix-play-link 1 -->
- **"This scene uses modules" asks less, and looks right**: a module from the official modules collection installs by itself when you open a game's play link, a module you installed is remembered on the next visit, and **Load anyway** is remembered for that version. The question is styled like the rest of the app. <!-- fix-play-link 1 -->
- **The play page is styled on every device** (it showed a plain serif font on some phones). <!-- fix-play-link 2 -->
- Joining a game from a play link **no longer puts your camera inside another player's head**: you start a step away from them, also when two players join at the same moment. <!-- fix-play-link 4 + 98-int F4 -->
- **Game menus fit narrow screens**: a menu made on a computer shrinks to fit a folded phone instead of running off both sides. <!-- fix-play-link 5 -->
- **Sky quality ▸ Max** says what it loads on your device: "up to 8K" where the 8K sky loads, "4K" elsewhere. <!-- fix-play-link 6 -->
- For developers: `window.tpPlay.state` reaches `ready` after a play link joins a session. <!-- fix-play-link 3 -->

## 1.62.0 — Sign in from another device 🔑

### 🔑 Sign in from another device (on theprototype.app)
- **No typing passwords on a headset**: a device that is not signed in shows a short code (and a QR code behind a small icon). Open **theprototype.app/link** on a phone or computer where you are signed in, check which device is asking, and approve it. Works in every direction: Quest from a PC or phone, a PC from a phone, one browser from another. <!-- 88 L1-L4 -->
- **Approve only a device you are holding**: the approve sheet says which device, browser and system is asking and how long ago; a device it cannot recognise needs a second tap. <!-- 88 L3 L9 -->
- **Borrowed browsers stay short**: a sign-in made with a code lasts at most 24 hours, unless you tick **Trust this device** on it. <!-- 88 L8 -->
- **Account ▸ Devices** lists every device signed in to your account (how it signed in, when it was last used), with **Sign out** per device and **Sign out all other devices**. Signing out now also ends that device's session on the server. <!-- 88 L7 -->
- Five wrong codes pause approving for 15 minutes. Codes, secrets and sign-ins are never written to any log. <!-- 88 L4 L5 -->

### 🔧 Fixes
- **Bake to mesh, Undo, Redo in quick succession** now bakes the text on your own screen too: it could stay a text for you while everyone else in the session saw the mesh. <!-- fix-bake (1.61 Q1) -->

## 1.61.0 — Write in 3D ✍️

### ✍️ 3D text
- **Signs and titles in 3D**: Add ▸ Text writes words into the scene — **flat** letters with an outline, or **solid** letters with depth and a bevel. Switch between the two and the words and style stay. <!-- 64-text TX1 -->
- **Every setting live, one undo each**: align, wrap width, line and letter spacing, bold / italic, size in metres, where it is anchored, and for solid letters the side colour, metal, roughness and glow. <!-- 64-text TX2 -->
- **Six fonts built in** (sans, serif, mono, rounded, pixel and IBM Plex Sans), loaded only when a text uses them. **Add your own**: upload a TTF, OTF, WOFF or WOFF2 file, or type a **Google Fonts** name. Either way the font is stored once in your Library, travels with the scene and the exported game, and never has to be fetched again. <!-- 64-text TX3 -->
- **Font licences in view**: the Inspector shows a font's licence, and a font that does not allow embedding gets the usual licence warning when you export. <!-- 64-text TX3b -->
- Everyone in the session sees the same text, built from its settings; a scene saves the words and settings, not a heavy mesh. <!-- 64-text TX4 -->
- **Bake to mesh** turns solid text into a normal mesh you can edit vertex by vertex (one undo step). <!-- 64-text TX5 -->
- Phones and headsets keep a lower letter count per text so they stay smooth; past it you get a plain message. <!-- 64-text TX6 -->
- **Agents write too**: "a solid HELLO with a bevel" works from an AI app, and an agent can list the fonts it may use. A new starter scene, **Text sign**, shows both kinds. <!-- 64-text TX7 TX8 -->
- For developers: `create_shape {action: "text"}` (= `create_text`), `edit_shape {action: "params"}` on a text, `assets {action: "fonts"}` (= `list_fonts`), `import_file` takes font files; no new connector tool names. <!-- 64-text TX7 -->

### 🦊 Fixes from an agent's diorama build
- **Groups come back as groups** after "Restore previous session": a group used to return as a plain node, so its parts looked loose and an agent could not build into it. <!-- mcp-diorama2 1 -->
- An agent that names a **group that is not there** now gets an error and nothing is made, instead of a part dropped at the middle of the scene; any object (not a light or camera) can hold parts. <!-- mcp-diorama2 1 -->
- A mesh an agent **paints per vertex** keeps its true colours: no random pastel tint on top, and colours mean what a colour picker means (sRGB), with `#rrggbb` per vertex allowed. <!-- mcp-diorama2 2, 3 -->
- Agents can make **tiny parts** of every shape alike (down to 1 mm; an octahedron used to stop at 10 cm). <!-- mcp-diorama2 5 -->
- When a mesh's colour, vertex or UV list is wrong, the agent hears **how many entries arrived and which one is bad**. <!-- mcp-diorama2 6 -->
- An agent's **screenshot can show the post effects** (bloom, vignette, grade) as your screen draws them, and says when your screen does not draw them and why. <!-- mcp-diorama2 7 -->
- **Phones that hide post effects to stay smooth are no longer a mystery**: the agent says so, and can ask you for higher quality on your own device — a card with **Allow / Keep**, then Undo; nobody else's device changes. <!-- mcp-diorama2 7 -->
- Agents can **copy and mirror** what they build: a row of fence posts, or a left ear made into the right one, its faces turned the right way. One undo step, and everyone sees it. <!-- mcp-diorama2 8 -->
- **Scatter keeps paths clear** and can spread **real copies of something you built** (up to 200, each one editable) instead of simple instances; the same seed gives the same layout. <!-- mcp-diorama2 8 -->
- Agents can **bring in a model file** — glTF, GLB or OBJ, sent in parts or from a public https address. It goes into your library first, and its named parts (a lid, a wheel) can be animated. Nothing in a model runs, and a file that points at other files is refused. <!-- mcp-diorama2 9 -->
- New shader nodes: **Polar coordinates, Twirl and Rotate UV** (whirlpools, portals, spinning patterns), and the **GLSL expression** node takes colours and vectors as they are. <!-- mcp-diorama2 10 -->
- An agent can see **what makes your scene heavy** (the objects drawing the most triangles and draw calls) and can tell a slow scene from a screen that simply refreshes at 60 Hz. <!-- mcp-diorama2 14 -->
- Agents can **turn shadows on or off per part** as they build or import it. <!-- mcp-diorama2 13 -->
- Ask Claude "what can you do?" and it now mentions the **sky, background and fog**, and the **opening view** players start from. <!-- mcp-diorama2 12 -->
- **Claude on claude.ai reads the right words again**: tool replies no longer turn ordinary words like "logs" into tool names (`status` had a field called "run {action: 'logs'}"). <!-- mcp-diorama2 4 -->
- Claude on claude.ai **keeps your names and ids as they are**: prefab ids, object names, undo lines and messages no longer come back with tool wording mixed in. <!-- mcp-diorama2 15 -->
- **"Allow" now does what it says**: when an agent asks to change the whole look and you press Allow, its change goes through (a repeated ask used to open a new question each time), and the agent hears pending, allowed, denied or expired. Going back to a checkpoint is asked as exactly that. <!-- mcp-diorama2 17 -->
- **Pings land where you point**: Ctrl+Alt+click and "Ping this object" mark the spot you clicked, not the middle of a nearby object. Building a group at a ping no longer breaks its position, and an agent waiting for you wakes up when you ping. <!-- mcp-diorama2 19 -->
- **Game rounds keep going with view-only guests**: a guest is never the one who decides the round; the host (or an editor) is. <!-- mcp-diorama2 20 -->
- A **round pond** is the size you ask for ([diameter, depth, diameter]), sits on its spot, and its colour tints the whole water. <!-- mcp-diorama2 18 -->
- A particle effect placed on its own (fireflies, rain) no longer shows a **ball** where it comes from. <!-- mcp-diorama2 21 -->
- An agent can light the scene with a **Poly Haven sky** it found in search (it lands in your library first), or **send its own HDR sky**. <!-- mcp-diorama2 16 -->
- Agents find the **sounds in the sound packs** (a fire crackle, wind, rain) and use them straight away; they are copied into your library the first time. An agent can also **send its own sound or music** to the library, so a site that blocks downloads no longer matters. <!-- mcp-diorama2 24 -->
- **Terrain does what an agent asks**: "6 m high" is the highest peak, island edges sink into the water, colour layers show straight away, and the layers can be painted by height for you (sand low, rock and snow on top). <!-- mcp-diorama2 22 -->
- **Scatter keeps a circle clear** round a spot or an object (the campfire, the tent door), and several kinds of plant or rock in one call make one set with the name the agent gives it. <!-- mcp-diorama2 23 -->
- An agent can say **which way a model faces** (`front: "+x"`), so a fox placed "facing you" or "looking at the fire" turns its nose, not its side. <!-- mcp-diorama2 25 -->
- An agent's **screenshot leaves the people out** (a clean picture of the scene), can **show the game HUD** on top, and can **look through one of your scene cameras**. <!-- mcp-diorama2 26 -->
- An agent no longer calls a scene **slow when your screen simply refreshes at its own rate** (a headset at 72 Hz included), and it can see **where the draw calls come from**: your objects, shadows, effects, or camera previews. <!-- mcp-diorama2 27 -->
- An agent asking **"what is in this area?"** can count a long wall or a big rock that only reaches into it, not only things whose middle is there. <!-- mcp-diorama2 28 -->
- For developers: `tpAgent` contract 1.8.0 (`edit_shape {action: "duplicate"}`, `create_shape {action: "import"}`, `set_look {quality}`, screenshot `postEffects`, `sceneBudget.top` / `vsync`, scatter `source` / `avoid`, `assets {action: "upload"}` = `upload_asset`, `set_look sky {hdri: "cc0:polyhaven/<id>"}`, pack sound ids `pack:<name>/<file>`, terrain `paintBy` / `peak`, scatter `id` + avoid circles, `front` on lookAt / face_user, screenshot `view: "camera"` / `hud` / `avatars`, `sceneBudget.callsBySource`, list_scene `near.by` / `bounds.by`); no new connector tool names. <!-- mcp-diorama2 -->

## 1.60.0 — An agent builds the game around your scene 🎮

### 🌲 Agents build whole places
- **Terrain, forests and water**: an agent can make hills and paint them, scatter a forest or rocks over them (kept off steep slopes and to the right paint), and add a pool, a lake or the sea. One undo step each, and everyone sees it at once.
- **Fire, smoke and fireflies**: particles by name, on their own or on an object. **Fireflies** is a new preset in Add ▸ Effects too.
- **Sounds where they belong**: a crackle on the campfire, a sound when something is clicked or entered, and the scene's background music. A sound from a web address goes into the library first and must really be a sound file.
- **Find and place assets**: agents search your library, the model packs, your prefabs and free CC0 materials, then place them or save a group as a prefab.
- **Textures by name**: wood, planks, brick, marble, stone, grass … drawn on the spot and kept in the library.
- **Smoother models**: a mesh an agent makes can be smoothed as it is made, and changed afterwards with new vertices.

### 🤖 Agents set up the game
- Agents can **make a HUD**: screens with text, timers, bars, buttons and images on the nine anchors, plus **panels** for a pause menu or a scoreboard. They get the ids back to wire live values.
- They can set the **sky, fog and light**: a look preset or a sky image, a background colour or gradient, fog by distance or density, exposure, the sun, the ambient light and extra lights. These change everyone's view, so the agent **asks the host first**.
- They can say **where Play starts** and which way the player faces, switch on **first-person walking or flying**, and set the view a scene **opens with**. Lights an agent places take a **shadow quality**.

### 🔍 Agents test and fix games
- **Check my game**: an agent lists what would not work when someone presses Play (a selector wired the wrong way, an action nothing triggers, walking with no start spot, a HUD bound to nothing, an unlit scene …), each with its fix, and explains why a node did not fire.
- **A test player** on the agent's own page walks, looks, clicks, grabs and presses keys and HUD buttons, then says what fired and what the HUD showed.
- **Checkpoints**: an agent can save a named point and go back to it in one step; with people present the host is asked first.
- `status` shows the last few errors and toasts, and the full log is one call away.

### 👉 "Put a lamp here"
- **Point at a spot** (a ping) and say "put a lamp here": the agent builds at your ping, stands things on the floor or a table, backs a painting onto a wall, and turns things to face you. Pings now remember what they landed on and follow it if it moves.
- Agents know where you are and how tall you are ("a table at hip height"), and in a headset nothing they make appears inside you; what they make fades in.

### 🔌 On claude.ai
- The connector gains **four tools**: `hud`, `game_setup`, `effects` and `run`; `set_look` gains `sky`, `light` and `environment`, `assets` gains `search`, `place` and `prefab`. Claude sees them after the connector reconnects.

### 🧰 Also
- **Templates ▸ Game plot**: an empty plot to try it on — ask for hills with a forest and a lake, a campfire, a race HUD and a start spot, then "check my game".
- While Claude is connected, the **Connect Claude** row says what is new until it has used one of these tools.

## 1.59.0 — Looks finished everywhere ✨

### 🎨 Materials with real surface detail
- **Inspector ▸ Material ▸ Maps**: give a material a **normal, roughness, metalness, emission and AO map** beside its colour image, with **tiling, offset and rotation** per material and a strength for normal and AO.
- **Load a set of maps…** picks several files at once and sorts them into slots by name (`wood_normal.png`, `wood_roughness.jpg` …).
- Everyone in the session sees them, it is one undo step, and they are saved in scenes, presets and GLB. Agents can set them too.

### 🌄 Much sharper skies
- Skies now come as **UltraHDR images up to 4K** (8K for Meadow): a small one shows at once, then the sharp one swaps in.
- **Configure scene ▸ Sky quality**: Auto, Standard, High or Max, plus a **minimum quality**. While a scene says Auto, players can pick theirs in the game options. Exported games keep the option.
- A headset, a phone or a slow connection gets a lighter sky on Auto, and a headset never goes past High. The lighting always comes from the small file, so it looks the same at every quality.

### 🥽 Your look in VR
- A scene's **look now shows in a headset**: tone mapping, hue / saturation, brightness / contrast, LUTs (approximate) and vignette, with no extra rendering pass.
- The Look panel marks what stays desktop-only (bloom, AO, grain, chromatic aberration, pixelation, scanlines, dot screen, post graphs).

### 📦 GLB export
- **GLB files now carry look animation**: material changes, fades and visibility, lights and a camera's field of view, through `KHR_animation_pointer`. The Animation window has a new **Field of view** channel, and camera markers export as real glTF cameras.
- The Quest / web preset leaves look animation out and says so.

### 🎬 Film
- **Film on a phone's Walk no longer shows the VR welcome** or any headset menu, and the view no longer leaves trails when the camera moves (the AR view is cleared every frame — the Android AR table and headset passthrough get the same fix).
- **Film hides every headset menu and panel** while it is open, in any session.
- **Choose how the camera moves**: tap the pill for Phone tilt, Touch, Walk (Android AR), Tripod, or Keyboard + mouse on a desktop. The pill always says which one is on, and the choice is remembered on this device.
- **Walk view**: what you see behind the scene — Off (the scene's sky), On (the room), or Dimmed — and the walking scale ×0.5 / ×1 / ×2 / ×5. Only the live view changes, never the recording.
- **If Walk can't start or loses tracking**, the take pauses at a mark, a short message says why, and Film carries on with the thumbstick (with **Recentre**).
- **First-use cards** (look, move, record and cut) with "Don't show again"; Settings ▸ How to film shows them again.
- **Shots on this camera**: a shots pill opens a list with a thumbnail, name, length and Cut / Move per shot. Tap to preview with a scrub bar; Trim, Rename, Retake, Delete (with Undo) and Edit in timeline. Export all or only the ticked shots, as one video or one file per shot.

### 🤖 Agents build models part by part
- **Shapes made inside a group stay in the group's own space**: a mesh, lathe, extrusion or tube made with a parent lands where it was asked, relative to the group, and turns with it. Before, a part made in a moved or turned group ended up in the wrong place.
- Agents can make **up to 50 shapes in one step** (one undo), and **colour a mesh as they make it**: a colour per vertex, or a material per face, with a flat low-poly look on request.
- **Shadows, copies and facing** for any object: switch an object's shadows on or off, make a row or ring of copies (with a little random turn and size), and turn something to face a point or another object.
- Agents see each mesh's size and corners in the scene list, how heavy the scene is (and when it is past its budget) in their status, and the names of the ready-made materials.
- Making a pivot for several parts can take the point in their group's own space.

### 🔧 Fixes
- **Switching away from the browser on a phone and coming back says nothing.** The 3D view no longer flashes "The 3D view has stopped" when the browser hands its graphics back within a few seconds of the page showing again; it only appears when the view stays stopped.
- The browser's harmless "ResizeObserver loop" warning no longer pops up as "Something went wrong". It is still kept in **Copy diagnostics**.
- Exporting several objects to GLB now keeps their authored movement (it kept none).

## 1.58.0 — Film with your phone, share it as a video 🎬

### 📱 Film with your phone
- **Your phone becomes a scene camera's viewfinder** (More ▸ Film with phone, a camera's menu, or the Inspector's Film button): turn the phone to look around, the stick and ▲▼ move, recentre and horizon lock keep it level. No motion sensor? Drag to look.
- **● records into the Timeline** while it plays, so animations stay in sync. **❚❚** adds the shot as one undo step; carry on as a **Cut** (a new shot) or a **Move** (the camera flies to the new spot). Retake any shot; 3-2-1 countdown; markers.
- **Live lens, each recorded as its own track**: zoom (pinch, the rail, 18–85 mm lens snaps), dutch angle, tap to pull focus with an aperture (new **Depth of field** look effect), smoothing, tripod and follow-a-target rigs, thirds / safe / level guides and 16:9, 9:16 and 2.39:1 masks.
- **Android: Track my movement** — walk to move the camera (walk scale 0.1–20 ×), and a mini-map to jump anywhere.
- **In a session** everyone sees the filming camera move and can **Watch the shot**; only editors record.

### 🎞 Share as video
- **Export a video or GIF**: Tools ▸ Recording… (or **Export video** in Film's shots) renders a Timeline, a turntable or a flythrough frame by frame to **MP4, WebM, a GIF or animated WebP loop, or a PNG sequence** with a transparent background. The frame count is exact, however slow the device.
- It **renders in the background**: a progress bar with the time left and **Cancel**; **Hide** shrinks it to a corner chip while you keep working in the panels.
- On a phone an export is at most 20 s and 1920 px (a hot phone renders smaller), with the reason when it says no.

### ⏱ Timeline
- **Property tracks**: the keys of one value (a recorded camera move, its zoom, focus, roll…) show as a row of keys; **Smooth keys** in the track menu takes the handheld shake out and keeps the key times.
- A track made with a newer version of the app is kept and shared, with a note, instead of being changed into an event track.
- Scenes with property tracks need 1.58: 1.57 and older show one as an empty event track (and lose its keys if saved there).

### 🌱 Start here
- **Templates ▸ Film set**: a small stage that keeps moving, and a camera to film it with.
- A first-use tip in Film mode, and a docs page: **Film with your phone**.

### 🔧 Fixed
- On a phone, connecting to a session no longer shows "Something went wrong: ResizeObserver loop…" (the connection chip measured itself while it changed size).

## 1.57.0 — Shared games start fast 🚀

### ▶ A play view made only for playing
- **Play links, embeds and pasted links now open the play view**: the scene, the game's rules, HUD and touch controls — and none of the editor. About a third less to load than before, so a shared game's first picture comes several seconds sooner on a slow phone.
- The play view has **Open in theprototype.app** and **Remix** (your own copy in the editor) beside the game.
- Playing needs no account. Shared games run on their own address (`play.theprototype.app`), where your sign-in, autosaves and AI keys do not exist.
- A page that embeds a game can follow it: the play view reports when it is ready, shows its first frame and starts playing.

### 👥 Play together from a link
- **Invite ▸ Person** has a **Play link**: whoever opens it joins your session straight into the game, no editor. A published game's play link can carry an invite too.

### 📱 Phones
- On a narrow phone the game's HUD (timer, score, stage title) moves out from under the Play buttons (✕, Playing, Menu).
- The connection chip says **Connect** before you connect, as on a computer, and other live rooms are listed under their own **Public rooms** heading.

### 🌱 Start here
- **Templates ▸ Topple tower**: a tiny game set up for sharing. Change it, **Publish**, send the play link.
- A first-use hint on the Publish sheet's play link, and a docs page: **Share a Game**.

### 🔧 Fixes
- A host now answers a joiner who asks for the session's roles.

## 1.56.0 — Agents build the whole shape and the whole look 🤖

- **Claude and other agents can shape things**: lathe a vase, run a tube or handrail along a path, extrude a star-shaped sign, edit a mesh, set an object's geometry.
- **…and dress them**: library materials, ambientCG CC0 materials by name, a picture from an https link, node shaders, UVs and post effects (a whole-scene look asks the host first).
- **"Undo that"** works by voice or text; agents can also set an object's pivot and place images.
- The Claude connector gains five tools as families: create_shape, edit_shape, set_look, assets, undo_last.
- 🔒 A texture from a link follows the same rules as an image: https only, no private addresses, a time limit, re-encoded on your device.
- **Templates ▸ Agent workshop**, and a hint on the Connect Claude row.

## 1.55.0 — Give the AI pictures and shaders 🖼️

### 🧊 A 3D model from a picture
- **Generate 3D model from a picture**: a photo, an Explorer image or the viewport, with Meshy or a ComfyUI workflow that has `{{IMAGE}}` in a LoadImage node. In the Explorer, a picture's menu has **Make a 3D model…**.
- **Location data is removed on your device** before a picture is sent anywhere.
- **You are asked before a picture leaves your device for someone else's server**: for Meshy with the cost (about 20 credits in Preview, 30 in Refine) and a link to Meshy's privacy policy; for a hosted preset or a ComfyUI that is not on your computer or local network, with where it goes. Cancel sends nothing.
- Mesh-provider errors name the provider and say what to do (key rejected, out of credits, timed out, unreachable), and *No mesh provider set up yet* links to Settings.

### 💬 Pictures in the AI assistant
- **Attach a picture and ask about it**, or ask for a 3D model of it. The **+** menu shows the limits (up to 4 pictures a message, 1568 px, location data removed).
- A model that cannot see pictures greys the **+** with the reason and names one that can.

### ✨ Your own shaders
- **Shader editor `</>` view**: the GLSL a graph compiles to, the graph as editable JSON, and **Your GLSL**: your own vertex + fragment pair for a material, with compile errors shown inline by stage and line.
- Your GLSL is shared with everyone in the session. Each device tests it first and switches it off for itself if it fails, is too slow or the graphics context is lost, with **Try again**. Shader code from someone else runs only after your device's test has passed.
- On Quest, custom shaders are off until **Settings ▸ VR ▸ Display ▸ Turn on custom shaders**. An exported game switches off shader code its author did not write.
- The GLSL expression node takes one expression of names, numbers and operators. A saved graph that used more shows an error and keeps its last good material.
- 🔒 **Shader graphs and shader code from other people are checked before they reach your graphics card.**

### 🌱 Start here
- **Templates ▸ Shader garden**: three objects wearing Your GLSL.
- A first-use tip on Generate 3D model, and a docs page: **Give the AI pictures and shaders**.

## 1.54.3 — Stability: sessions that keep up, friendlier failures, small wins 🛠️

### 🤝 Sessions
- **A new object's logic shows up for everyone within seconds**, instead of after about half a minute.
- **A button that toggles a shared variable flips it exactly once** for everybody, even with several players connected.
- **Cancelling a library download stops it**, even once it has started, and the file no longer appears afterwards.
- Accepting a proposed scene load on a busy machine is given the time it needs.

### 🛟 When something goes wrong
- **A browser that can't run 3D now says what to try** (hardware acceleration, an update, another browser) instead of showing a blank page.
- **A tab left open across an update** retries a missing piece once, then offers **A new version is ready – Reload** instead of doing nothing.
- Leaving VR on Quest no longer throws an error after the session ends.
- Error reports say what kind of value an unexplained failure was, so those reports can be fixed.

### 🎮 Play
- **Possess: Space or gamepad A jumps** (Jump height on the Possess Object node).
- **Pausing the game pauses behaviour timers** (`this.after`), so a countdown no longer runs out during a pause.
- **Wander keeps objects on the ground** (new Ground toggle).
- Dungeon Realms: players no longer start inside the entrance arch.

### 📁 Explorer and windows
- **Add files…** in the Explorer's right-click menus and on empty folders: a file picker for phones and the Quest browser.
  **New file ▸ Script / Note / JSON / Text** creates one from a template.
- No window opens under the bell and profile buttons on tablet-wide screens, and folded phones keep the AI assistant title whole.
- The Connect Claude welcome fits on a folded or unfolded phone without scrolling.
- Shortcuts work right after adding a node, and the "ResizeObserver loop" error toast is gone.
- A quick finger tap selects or deselects on large phones and foldables, even while the page is busy.
- VR Measure shows one "Pick up a controller" note at your hand, without a toast as well.
- Exported games no longer carry the app's build settings in their code.

### 🥽 VR sleeve (experimental)
- A shape you pull out **grows from a ghost to true size** as you draw your hand away, latches with a click, and reels or
  scales with the grip sticks; bring it back to your wrist to cancel. Grip or pinch at a slot takes too, and miniature
  worlds get true-size objects.

<!-- maintainer: CI/tests in 1.54.3 — perf-budget runs as three parallel parts; script-guard slow-node check fixed for the
     sandboxed scripts; net-handshake third-peer check polls (out of quarantine); sessions accepted-load window 60 s (X2,
     test-only); select-41 G13/G14 out of quarantine; kit-instancing "same picture" quarantined (row u, not fixed);
     possess back in the battery; node-ux-keys off desk.software. Not in 1.54.3: X1 deployed heal (parked). -->

## 1.54.2 — session fixes 🔒

- **Peers can only change their own name and avatar**, and what each one says and shows in a session is always shown as theirs.

## 1.54.1 — session fixes 🔒

- **Only the host can change who may join.** Someone a guest lets in is still checked by the host's own settings, and a guest's copied invite link names the host.
- **Travelling to a project scene by name works again** for every peer.

## 1.54.0 — First win and community: one question to start, a game made in three steps, search the community 🌱

Your first visit asks one thing — what do you want to do? — and walks you to a game you made yourself. The Community
tab can now find any scene by a word or a maker.

### 🌱 A first visit that gets you somewhere

- The welcome card asks **one question**: Play a game, Remix a game, Start from a template, or Describe it (or start
  from an empty scene). Play opens a game straight in Play; the others start a three-step **first-win quest**:
  change something, play it, invite a friend.
- Until your first Play, a new visitor's advanced buttons — the node editor, Animation, Pivot and the click mode —
  wait in the bottom bar's **»** menu, and Modules and Layouts behind **More** in the logo menu. Settings ▸ Interface ▸
  **Show everything** brings them all back at any time. If you have used the app before, nothing changes.
- The interface tour no longer starts by itself: it is in the logo menu as **Tour the interface**, and the quest can
  be started again from Settings ▸ Interface ▸ **First-game quest**.

### 🔎 Find scenes in the community

- The Templates window has a **search field** on every tab. On the Community tab it searches the whole community —
  titles, descriptions, tags and makers' @handles — and opens on the **Featured** scenes, with **All** and **Top** beside them.

### 📊 Anonymous first-visit counts

- To learn whether a first visit works, the hosted site counts a few steps of a first visit (the welcome card, a first
  change, a first Play, a first share), with no ID, account or IP address and **nothing stored in your browser**.
  After your first Play a small card asks whether to also remember which steps were counted and whether you come
  back: Agree keeps that note in your browser, No thanks stops the counting and remembers only that answer. Nothing
  is counted when your browser asks not to be tracked, or after Settings ▸ Privacy ▸ **Count my visits anonymously**
  is off. Builds of the open-source engine that are not ours count nothing.

### 🔑 One place to sign in

- **Signing in and creating an account are one screen,** GitHub or Google, with an **I agree to the Terms** box the first
  time. An optional box asks about feature-update emails; older accounts get a small bar to accept the Terms once.
- **The AI window's Sign in to connect** opens your profile menu at the top right, and the window says so. Signed out with a local
  model or your own key, the assistant keeps working and the button stays in the window's header.

### 🤖 Claude connector and agents

- **Add to Claude.** theprototype is in Claude's connector directory: the AI window's first step is one button, with the by-hand address and a copy button under it.
- **Scripts get `elapsed`:** seconds of the game round, shared inside a round, and from your own Play press outside one. `time` is
  unchanged. The warning about a `+=` script now says why it does not build up and points at `elapsed`.
- **Particle gravity** is documented as what it is: acceleration along world Y, negative falls, positive rises.
- **Screenshots from any angle:** `aspect`, `from`, `camera`, `uuids`, `zoom` and `margin`, with the camera used in the result; top, front,
  iso and focus shots are 4:3 whatever your window's shape, and nobody's view moves. For developers: `tpAgent` 1.5.0 adds `lastShot()`, and
  `window.tpAgent.screenshot()` with no options is now 4:3 too (it used to take the canvas shape).

## 1.53.2 — session checks 🔒

- **Shared assets follow the current sharing setting.**
- **Role checks wait for the session's roles.**

## 1.53.1 — Claude connector fixes 🔧

- **"What can you do?" works** through the Claude connector, and so does *save_scene*. Saves keep older versions, and an AI save cannot write over another scene.
- **Joining a session tells the truth.** *join_session* only reports success once you pressed Join and the connection is really up; *status* no longer contradicts itself.
- **A reconnect doesn't lose Claude's work.** If the link to your tab drops for a moment, the call carries on and answers when it is back, instead of claiming you connected another tab.
- **A session that never answers ends the join** instead of leaving the tab waiting. *status* also names tools that can't run right now, such as code that failed to load after a new version went live.
- **Physics inside a group:** starting the simulation now says which objects are inside a group and how to fix it, instead of claiming nothing has physics.
- **Fixed joints hold** on bodies moved by flow nodes. Pausing or resuming a stopped simulation now says why nothing happened.
- **Particles on a rotated parent** can aim in world axes, and gravity always points world down.
- **Script nodes** warn when a pose grows every frame, or when a script reaches for something that isn't there; errors show in *status*.
- **A Spin node's angle wraps at a full turn** instead of growing forever, and *list_scene* and *update_objects* work on the pose you authored, not the one the animation is showing right now.

## 1.53.0 — your tools, connected 🔌

- **Replace a model from a file and keep the object.** *Replace model…*, or drop a file on the selected object: its place, parent, flows, physics, colliders, changed materials and clips stay. One undo puts the old model back, for everyone.
- **Clips survive a re-rig.** Clips the new file lacks are kept when their bones still exist, `.tpanim` clips too; dropped ones are listed.
- **Edit in Blender.** Downloads the model as `.glb` with a card of export settings, for Blender or any glTF tool. Drop the exported file anywhere and it asks *Update "<name>"?*. Chrome and Edge can watch the file and reload on each save.
- **Exports that look wrong get a one-click fix:** about 100× too big or small, lying on its side, or unapplied transforms.
- **Settings ▸ AI is now Settings ▸ Tools & connections:** chat and mesh providers, voice typing, agents and desktop tools in one page, each with its status, a Test, Enable / Disable and the features it turns on. Mesh providers get a Test that costs no credits. Your saved providers and keys are unchanged.
- **Missing tools explain themselves.** *Generate 3D model*, the quick prompt bar, the mic and *Edit in Blender* stay visible, say what is missing and open the right row.
- **Skies download when you pick one** and stay in your browser, so the app download is about 6 MB smaller. Offline, a sky shows its flat colours. Exported games still carry their sky.
- **Physics on animated imports** now reach late joiners and saves.
- **Fixed:** an imported model removed within half a second (undo, replace, clear) no longer throws an error in the background; scene-lint counts the triangles of optimized imports.

## 1.52.0 — sessions in your Explorer 🗂️

- **The host's files in your Explorer.** Joining a session shows them as *"<Host>'s session"*, read-only, above your Library: open images, videos and text, copy any file into your Library, and **Save on host** if you can edit. Nothing downloads until you open or copy, and more than about 50 MB asks first.
- **Hosts choose what guests see.** Connect ▸ Info ▸ Guests see: Current scene's files (default), every scene on this device and shared files, Whole library or None.
- **Save project with several libraries open** asks which to save, with the active one ticked. Settings ▸ Save options ▸ *When several libraries are open* remembers your answer, and Ctrl+S follows it.
- **Save project with unsaved changes** names the scene and offers *Save scene and project*, so edits are never dropped without a word.
- **Opening a project** takes you back to the scene you had open.
- **Android keeps the extension.** `.tp` and `.tpscene` downloads no longer arrive as `.tp.zip`.
- **Review versions** always lands now, even from a minimized dock, and offers to fetch a scene this device has no copy of.
- **The AI button always opens the window.** With no provider set up it offers Connect Claude, with the two steps for the claude.ai side and a Copy link button, or your own provider.
- **Claude on claude.ai can do more in your tab:** use physics and run the simulation at full speed, whether you host or joined; animate a model's named parts; know who it acts as and see where everyone stands and looks, so "put a tree in front of me" lands in front of you, in VR too; and join a session from a link once you press Join on a card in the tab.
- **Join from a running Claude Code.** `@theprototype/agent serve --port <n>` is MCP over HTTP on this machine, with the full tool list from the start.

## 1.51.0 — characters and motion 🕺

- **Clips are their own files.** A `.tpanim` is a small clip file in the Explorer (VRM Animation inside, so it opens in
  VRM tools too). Import `.vrma`, `.bvh`, animation `.glb` or `.fbx`, then drop a clip on a character: it plays on every
  peer, the bytes travel once and the model never changes.
- **Any clip on any humanoid.** VRM, Mixamo, Meshy, UniRig, KayKit and Quaternius rigs map onto the VRM 1.0 humanoid by
  themselves (fix the map by hand if you like). *Apply clip…* fits a clip to each character's skeleton.
- **Free CC0 packs.** Characters (10 avatars) and Motion (87 clips: locomotion, jumps, sitting, swimming, combat…),
  in the Asset Browser's new Motion tab, plus an Avatars tab reading the Open Source Avatars registry.
- **VRM characters** with spring bones, expressions (a Set Expression node too) and their licence in the Inspector.
- **Game-ready clips.** In place or moving, *Loop it*, trim, split, join with a crossfade, *Extract clips* from a model;
  a Crossfade on Play Animation and a new **Blend by Speed** node, so characters stop snapping between poses.
- **Animation states.** A window per character with states and transitions. The one-click **Locomotion preset** makes
  even a fresh VRM walk, run and jump under the Player controller, filling missing clips from the Motion pack. New
  nodes: Set Animation Parameter, On Animation State.
- **Skeleton fix-ups.** Rename, move, add, delete and mirror bones; automatic weights, smoothing and a weight brush.
- **Download a character with its clips.** One GLB for Blender, Unity, Unreal and Godot (default), model + clip files,
  or the model alone; one clip as `.tpanim`, `.glb`, `.vrma` or `.bvh`.
- **Animate a model's named parts** and attach things to its sockets (Attach to Socket node); agents get the
  `animate_parts` tool.
- **Licence warnings.** Everything records where it came from. Licences that ask for credit or restrict sharing warn you
  in Download, Export and Publish, and never block.

## 1.50.0 — talk to your agent 💬

- **Chat with the AI agents in your session.** The AI assistant window lists them next to your own assistant: pick
  one and chat. Everyone in the session sees the conversation, the replies stream in, and every step the agent takes
  shows between the messages. Claude Code listens after one sentence in its terminal (*"listen to my theprototype
  session"*), what you type there shows "via terminal", and a `repl` agent answers with no terminal at all.
- **Stop, mute, roles.** Stop cancels what the agent is doing; the host can mute an agent from its peer menu. Viewers
  can ask, and the agent will not change the scene for them.
- **Pictures in AI chats.** The **+** button, paste, drop or a drag from the Explorer — shrunk and **stripped of
  location data on your device** before they are sent. *Keep in Explorer* saves one with the scene.
- **Agents bring things in.** `import_model` imports a GLB (≤ 25 MB, self-contained) as one undo step with its named
  parts and where it came from; `import_file` brings PNG / WebP / JSON / `.tpanim` files into Explorer ▸ Generated and
  places an image as a card — crisp for pixel art, one frame of a sprite sheet. New recipes: better models with
  img2threejs, pixel art with Pixling.
- **Chats are files.** Every conversation is a `.tpchat` in Explorer ▸ Scene ▸ chats, saved with the scene, private
  unless you switch on *Include when publishing*. The history icon lists them; New chat starts one; double-click a chat
  to reopen it, and the agent gets its history.
- **In VR** the AI panel talks to the same agent — type, or hold the talk button and speak.
- For developers: `tpAgent` contract 1.3.0 (`nextMessage`, `reply`, `ask`, `thread`, …); `@theprototype/agent` 1.50.0
  adds `wait_for_message`, `reply`, `ask`, `get_thread`, `import_model` and `import_file` with local paths.

## 1.49.0 — talk to Claude from claude.ai and voice 🎙️

- **The Claude connector.** Add theprototype as a connector in claude.ai (web, desktop, phone), press **Connect
  Claude** in the AI assistant of your open tab, and Claude builds there by chat or voice — with your own access.
  Every step shows in Agent activity as *Claude (connector)* with its own Undo; a viewer's Claude can look but not
  build, and locked objects stay locked. Keep the tab open and in front; **Disconnect** stops it at once, and
  Settings ▸ Connected apps lists and revokes the apps you allowed. Signed-in theprototype.app only.
- **Agents know the nodes before they wire them.** `describe_node_types` tells an agent each flow node's inputs,
  outputs and params, and `what_can_you_do` answers "what can you do here?" in a sentence you can hear; the
  connector speaks voice-first (short answers, no ids or JSON).
- For developers: `npm run catalog:agent` generates the static agent tool catalog (`tools/agent/catalog.json`) from
  the app itself, and CI fails when it is stale.

## 1.48.1 — fixes for AI agents and game logic 🔧

- **A deleted object's logic stops.** Its flow graph used to keep running on every peer until a reload (and a
  late joiner received it too). It now sleeps, and undoing the delete brings it back to life.
- **Game rounds keep their referee.** Whoever is running a kit game round stays in charge when someone new
  joins, instead of the round moving to the newcomer.
- **Agents read the scene the way you see it.** Inside a group, the positions an agent gives are local to the
  group (as list_scene reports them); list_scene shows a shape's sizes (a wall's thickness, a box's depth) and can
  be narrowed — names only, by a name pattern, by type, or near a point.
- **A locked object says who has it.** When an agent cannot change something because someone is editing it, it
  is told which object and who holds it.
- **Camera Rig:** two rigs complaining at once show one notice, naming the object.
- **Fixes from the agent test:** every light type survives an autosave restore; Body Wave and Jiggle stack on one
  object; HUD Text and Bar show wired strings; a behaviour's `on.load` sees the scene a joiner lands in and releases
  what its last run registered; deleted lights and avatar photo cards free their textures; a phone in the background
  keeps its link for a minute; a rejoin is told only live peers, and a join pulls the node graphs once; a shared Set
  Variable changes once per event in multiplayer.
- **A guest's reload goes back to the session**: reloading the tab while joined comes back on the same id and the host
  lets it straight back in, with no new approval card.

## 1.48.0 — AI agents in your session, invite links, and a people menu 🤖

Send Claude (or any AI agent) your session link and build together: the agent joins as a peer, uses the app's own
tools and shows you every step. Invite links let a friend or an agent in without an approval card, and a new menu on
every person in the Connected panel lets the host remove someone.

### 🤖 AI agents in your session

- **Join from a link**: `claude mcp add theprototype -- npx -y @theprototype/agent mcp '<link>'` adds theprototype to
  Claude Code (or any MCP client). The agent drives the real app in a headless browser — objects, flow nodes,
  physics, and 3D generation on your own provider — with the in-app assistant's own tools, read live from your app.
- **It sees what it built** through clean screenshots (no gizmos or toasts) that never move anyone's view, and it
  leaves cleanly when you close it.
- **No body, clear marks**: an agent shows as a robot with an "AI" label in Users — no character, no voice, no
  cursor — and a small camera marker shows where it last looked (Settings can hide it).
- **See where it is working**: a small bot icon with the agent's name stands over the object it is editing (or the
  spot its last screenshot looked at), on desktop and in VR. It fades while the agent is idle, hides in Play, and
  leaves with the agent; Settings ▸ Connection ▸ **Show where AI agents look** switches it off.
- **Every step in the AI assistant window**, on every peer: "Claude · created 12 objects (Campfire)". Click a line
  to select those objects; editors can Undo it.
- A view-only agent is told so instead of building things nobody else sees. llms.txt now says how an agent joins.
- **It goes where you go**: save as another name or open another scene and the agent follows; while it travels (or
  while you work in a private scene) it holds its edits, so nothing lands in a scene you left. An agent never
  becomes the host, never decides a game's rules for the people playing, and never hands you its old world when you
  open a new or another scene. Its page no longer redraws a view nobody watches, so it follows you in seconds.
- **When the host leaves**, the agent carries on with the person who takes over. If everyone has left it pauses —
  reading only, building nothing — and waits for its host (10 minutes by default), then asks to come back in.
- **The physics runs on your machine**: when an agent starts the simulation it runs on the host's page, so balls
  fall at their real speed (an agent's page used to step the world slowly for everyone).
- **Better building tools**: lights take their colour, intensity, range, cone and aim when created or updated;
  `group_objects` keeps the name you give it; sizes must be positive numbers; a field that does not apply to an
  object says so instead of reporting success; big flow graphs are read page by page (`list_scene {flow, page}`);
  `create_behaviour` returns the node's id and its inputs and outputs; a wire to a socket the node does not have
  is refused with the node's real socket names (it used to be accepted and do nothing).
- **Code behaviours explain themselves**: `create_behaviour` carries its own format and a working example (some
  clients drop the app's instructions), and the checker refuses what would silently do nothing — a `this.` member
  that does not exist (a behaviour drives effect nodes through its outputs; it does not move objects itself) or a
  per-frame hook such as `onTick` (there is none: repeat with `this.after`).
- Material parameters are validated (each key and value checked, on every peer).
- **It knows when a scene is still arriving** and **when a behaviour fails**: status reports a scene that is still
  loading (from the moment it joins), a tool called meanwhile waits for the scene first, and a code behaviour that
  throws says so with its error, so the agent can fix it instead of guessing.
- **Game-kit nodes work for AI**: the agent and the in-app assistant can now create every `kit-*` node (they were
  all "unknown"), a half-valid node batch says it was only partly applied, and hinges take an exact pivot point.

### 🔗 Invite links (Connect ▸ Request AI)

- One sheet with two tabs, **Person** and **AI agent**: pick **View** or **Edit** (cloud builds; View is the default
  for people, Edit for agents), how long it lasts (10 min / 30 min / 24 h) and how many may use it. Copy it as a
  link, a ready MCP command or one sentence for any chat.
- An invite joins with no approval card. Users lists your active invites, who used each one, and Revoke.
- AI agents never ride "Allow guests to join automatically" unless you also tick **Let AI agents join as guests**.
- The invite key lives in the link's `#` part, which browsers never send to servers, and only your app checks it.

### 👥 People menu

- Right-click (or long-press, or Shift+F10) anyone in the Connected panel: **View profile**, **Copy peer id**,
  **Go to**, **Watch**, **Show what they're editing**, **View character**, **Copy their look**, **Mute voice** and
  **Hide** (for you only). Also in VR under Tools ▸ People.
- The host (or an admin on theprototype.app) can **Remove from session** or **Remove and block** — every peer drops
  them and a re-dial is refused with "You were removed from this session"; **Allow back** in Users undoes the block.
  A removal sent by anyone else is ignored.

## 1.47.0 — Game logic in the headset, and a phone in a shared room 🥽

- 🔀 **Edit game logic in VR**: radial ▸ **Tools ▸ Logic** opens the scene's node graph as a panel in the headset, and
  **Selected ▸ Edit logic** opens the selected object's own flow. Trigger-drag a card to move it; drag from a socket to
  wire it with the laser (green while the types fit, red when they don't); drag from a wired input to pick that wire up
  and move it, or drop it on the empty graph to remove it. Click a card and its values open on a **wrist pad**: − / +
  for numbers, the VR keyboard for text, ‹ › for choices and colours, plus Rename, Unwire and Delete. **+ Node**
  adds nodes from the same groups as the desktop palette. Undo / redo, Fit, zoom (the stick) and pan work too, a grip
  carries the panel, and peers on the desktop see every edit live. Viewers get the panel read-only. Groups are
  read-only in VR, and custom, object-flow and sound nodes are still added on the desktop.
- 📱 **A phone joins a headset's room**: on an Android phone, **More ▸ Join room (AR)** (or the Play menu ▸
  **Join the room (AR)**). Tap the floor at the point the headsets calibrated on, then a point along the agreed edge
  (at least 30 cm away), and the phone sees the scene where the headsets do — same room key, same anchored objects.
  **Recalibrate** redoes the two taps. An unfolded phone's Play menu now offers **Play on a table (AR)** and **Join the room (AR)** too.

## 1.46.0 — Every panel in its own window, and files from the Code tab 🪟

Spread the editor over two monitors: pop out any panel, or a whole dock, into its own window and move tabs between
windows. And the Code tab now makes, renames, moves and deletes files and folders itself.

### 🪟 Any panel in its own window

- **Pop out any panel**: right-click a dock tab, a sidebar tab or a floating window's header ▸ **Pop out into a new
  window** — the Explorer, Properties / Configure Scene, the Node editor, Timeline, Animation, UV, Shader and HUD
  editors, the Profiler, the Debugger, Chat, the AI assistant and Code. Drag the window to any monitor; everything
  stays live. Or drag a tab out of the browser window and let go.
- **A whole dock at once**: **Pop out the whole dock** / **Pop out this sidebar** opens one window with every tab.
- **Tabs between windows**: a window with one panel shows just its name — that name is the tab: drag it, or
  right-click for **Dock back** / **Move to…**. Drop a second panel on it (or use its **+**) and a tab strip appears;
  back to one panel, the strip goes. A popped-out dock always shows its tabs (Settings ▸ Interface ▸ **Always show
  tab strip in windows** shows them everywhere).
- **One panel, one place**: adding a panel that is open somewhere else moves it there. Drag a tab onto any window's
  header, or back into the app (left sidebar, right sidebar, bottom dock — or anywhere else to put it back where it
  was).
- **Your windows come back**: reload and the windows reopen where they were (per monitor setup). If the browser blocks
  pop-ups, a bar offers **Open 2 windows** — one click per window. **Bring all windows back** (command palette, or any
  tab menu) puts everything back in the app. Closing the app's tab closes its windows.
- Desktop only — phones, touch screens and VR keep one window.

### 📁 Files from the Code tab

- Create, rename, move and delete files and folders from the Code tab (**Project ▸ Files**): **New file** (Script,
  Note or JSON), **New folder**, rename (F2), move (drag, **Move to**, or Ctrl+X then Ctrl+V), delete (Del, to
  Deleted). New scripts start from a behaviour template and open in a tab. Undo with Ctrl+Z in the file tree or the
  toast. Files made here are Explorer files and follow its sharing rules; viewers can only read. Works in the pop-out
  window too.

### 🔧 Fixes

- Renaming a shared file (or renaming / moving a shared folder) now reaches everyone in the session.
- Saving a shared file no longer leaves an extra copy of its old version in the Library.
- The dock's tab strip passes the accessibility check, and Delete closes the focused dock tab.

## 1.45.1 — Fixes: path waypoints, AI connections, object flows, HDRI drops, local objects 🔧

- 🛤️ **Path patrol**: placing waypoints no longer traps the viewport. A **Placing waypoints** box shows while it is on
  (with the count, **Undo last point** and **Done**); Esc, Done, deselecting the object, clicking the object itself,
  clicking the node editor, pressing Play or muting the node all end it. The object holds still while you place
  points.
- 🤖 **AI connections** (Settings ▸ AI): a base URL typed without `https://` or pasted with `/chat/completions` on the
  end now works, and **Will call …** under the field shows the exact address. Test connection answers within about
  10 s and says which problem it is — the server cannot be reached, it does not allow this site (CORS, with the flag
  for vLLM / Ollama / LM Studio), a rejected key, a model the server does not know, or a vLLM started without tool
  calling. The same reasons show in the assistant.
- 🔀 **Add flow to Scene graph** on an object with no flow now creates the flow (with a Flow Input and a Flow Output)
  and adds it — one Undo, everyone sees it. It is greyed out with **Locked by …** while someone else holds the object.
- 🌅 Dropping an **HDRI** from the Explorer onto the viewport now says where it goes, with **Open Environment**.
- 📦 **Local objects** stay yours: a downloaded scene, a whole-scene export, a published or submitted scene and a game
  export leave them out and say so ("1 local object was not included"). Share them from the object list to include
  them.
- 🧊 Compressed **(KTX2) textures** load again. Since 1.43.1 the site's security policy stopped the texture decoder, so
  imported models kept full-size textures in GPU memory and "For Quest / web" exports could not be opened back in the
  app. The decoder is rebuilt to run under that policy.
- Collaboration messages are checked against the sending peer.

## 1.45.0 — Build in the headset: measure, arrange, paint, scatter, browse assets and shrink the world 🥽

Everything you need to build a scene now works with the headset on: measure and line things up, paint terrain and
scatter, pull models off your wrist and drop them in, and scale the whole world down to a miniature to work from above.

### 📏 Measure and arrange

- **Tools ▸ Measure**: tap points with the laser — they snap to corners, edges and faces (and to the grid when grid
  snapping is on). Chains of points, labels that turn to face you and stay readable, a double tap (or **Keep**) makes it
  a measurement item like on the desktop; **Selected ▸ Edit measurement** moves its points.
- **Selected ▸ Arrange** for two or more objects: pick the axis, then Align min / centre / max, Even centres / gaps,
  Drop to ground or Align to — the same as the desktop, one Undo, everyone sees it.

### 🌍 Shrink the world

- In Edit, **both grips always grab the world**, wherever you point: pull your hands together to shrink it down to a
  **1:50 miniature**, apart to grow it, twist to turn it. It clicks (with a buzz) at 1:50 · 1:10 · 1:5 · 1:2 · 1:1 · 2× · 5×
  · 10×, a readout shows the scale, and **Back to 1:1** sits on the quick menu while the world is off life size. The
  comfort vignette closes in while it scales or turns. Only you see it.
- To scale or turn an **object** with two hands, grab it and move it a little first, then add the second grip. Grips
  never pick up the terrain, locked objects, things bigger than about 2 m or a room you are standing in.
- Settings ▸ VR ▸ **Both grips scale the world**: Always (new) or Only in empty air (the old way).

### 🖌️ Brushes on the controller

- Quick menu ▸ Sculpt ▸ **Paint** (terrain layers 1-4) and **Scatter** (paint, erase, rotate, scale, relax, choose a
  source). The trigger paints; the stick sets radius and strength (or density); a ring shows the brush on the ground
  and a buzz starts each stroke. Works in a miniature too.

### 📦 Asset Browser on your wrist

- **Add ▸ Assets** opens a browser on your wrist: packs, free CC0 models and your library, searchable with the VR
  keyboard. Trigger-drag a card into the scene, or click it and place copies with the laser (it snaps, the stick turns
  it, grip stops). Grip the panel off your wrist to pin it in the air; grip it back to return it.
- **Hand tracking**: no controllers needed to browse and place — a pinch is the trigger, pinch-drag drops a model. Tools
  that need precision ask you to pick up a controller.

### 🔧 Fixes

- Someone who joined your room no longer comes back from a network or signaling blip as View-only — their edits kept
  staying on their own screen while you still saw them as an Editor (hosted site; seen on 1.43.2 and 1.44.0).
- **On Impact** now fires when an object hits something from any side — a ball thrown at a wall or a target — not only
  when it lands (new **From** option: any side / landing only; On Impact nodes in existing scenes keep landing only).
- Rotate and Motor nodes spin up from rest when they switch on, and an auto-starting HUD Timer counts down from its full
  time (both used to start as if they had been running since midnight).
- Set Game State, Set Variable, HUD Rows, HUD Set Input, Device Param and Note Trigger show the sockets they read, so
  you can wire them by hand; a HUD Timer's **start** socket starts it.
- The Sequence card shows its wait times at the normal card width; thirteen node descriptions say what the node really
  does.
- The profile button opens with Enter or Space instead of on focus, so Tab moves past it, and Esc returns to it. At
  large UI scales on a narrow phone, window headers stay on one row with the close button beside the title.

## 1.44.0 — Quick wins: play from where you stand, trace over a picture, share files in, embed anywhere ⚡

Small things you feel in every session: try the corner you are building without walking there, trace a plan, send a
file from your phone into the app, paste a scene link into Notion — and movement that stays smooth on bad Wi-Fi.

### ▶️ Play here

- **Play here** starts Play where your camera is — standing on whatever is under it, facing your view — and Stop puts
  the camera and your selection back. <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Enter</kbd>, right-click Play, the
  viewport menu's Tools, an optional toolbar button (Customize toolbar), on a phone Play's long press or More, and in VR
  Tools ▸ Play here.

### 🖼️ Reference images

- Drop an image on the viewport ▸ **Use as reference**: a see-through, unclickable picture on the ground or facing
  your view to trace over. Opacity, size and height in Tools ▸ Reference images. Hidden in Play, never in exports or
  published scenes; yours only unless you tick **Share with session**.

### 📲 Share into the app

- Install the app and it appears in your phone's **share sheet**: share a picture and it lands in your Library (or
  becomes a reference image); share a .glb/.gltf and it is placed in your scene; share a .tpscene and it opens.
- **Open files from your desktop**: with the app installed, double-click a .tpscene to open it, or a .glb/.gltf to add
  it to the scene you have open — a second file goes to the same window.

### 🔗 Embed anywhere

- Paste a public scene link (/s/…) into **Notion, WordPress, Discourse** and other oEmbed / Iframely sites and the
  game plays in place.

### 📶 Smoother together

- Movement — avatars, VR hands, dragged, held and thrown objects, physics — rides a new fast channel between players,
  so a lossy connection no longer freezes and jumps it (5 % loss: 95 % of gaps 74 ms, was 249 ms). Edits stay reliable
  and in order; older peers fall back by themselves.
- 👻 People whose app crashed or lost its connection leave the Users list on their own, and leaving never shows
  "Connection error". A short Wi-Fi drop heals the session instead of ending it.
- 🚪 When a guest joins your public room automatically you get a notice with **Turn off** and **Remove**, and the
  Connect bar says **Public · guests join**.
- 🚩 Report a public room or a person from the room list and the Users list.

### 💾 Kept on your device

- Packs, skies, converted textures and CC0 downloads are kept on the device (stored once per content), so scenes
  load again without the network. Settings ▸ Storage shows the use, sets a size limit and clears it; the app asks once
  to keep the storage, and says why.

### 🤖 AI assistant

- As a viewer, the assistant tells you it can't change the scene instead of "creating" things nobody sees.
- Things it builds stay where they are when you press Play, unless you ask for physics.

### 🔧 Fixes

- Right-clicking the viewport opens its menu on every platform again.
- Two-peer sync: anything the host does while a just-approved joiner is still connecting now reaches that joiner as
  soon as its connection opens, instead of only after the joiner's full scene download (seconds later on slow machines).
- After a network drop that only one side noticed, edits flow both ways again: the side still holding the dead link
  switches to the fresh one and catches up on what it missed.
- Offers (like being made admin) keep their Accept / Decline buttons in Notifications.
- A late joiner sees a shader graph on an object that arrives after it; physics actions fire even at very low frame
  rates; viewers' Explorer fills in (project, shared files and big material presets reach viewers).
- Deleting a file you never shared no longer tells the session its name.
- The README, the welcome window and the docs now say plainly how it works: sessions are peer-to-peer, and our
  servers handle signaling and relay, accounts and cloud saves, assets, community pages, anonymous error reports and
  counters.

## 1.43.2 — A dependency fix 🔧

- 🔧 Updated **body-parser** (a security advisory, GHSA-27r3-jxmh-p828) in the development tools and the agent bridge.
  The app you open in the browser does not use it and is unchanged; the downloadable release builds are published
  again from this version.

## 1.43.1 — Security: scene code runs in a sandbox 🔒

A security fix ([GHSA-r74q-9hg7-wrgr](https://github.com/theprototype-app/core/security/advisories/GHSA-r74q-9hg7-wrgr)).
Until now, code carried inside a scene — Script nodes, Behaviour files, the Player code of a Character Controller and
**Custom (code)** HUD elements — ran as part of the app page itself, so a scene someone opened (a shared play link, an
embed, a session peer's scene) could read what the page keeps: AI provider keys and, on theprototype.app, your sign-in.
Please update; self-hosters, rebuild from this release.

- 🔒 **Scene code runs in a sandbox**: a separate JavaScript engine (QuickJS, WebAssembly) that has only the scene API
  it is given — no page, storage, cookies, network or DOM. Your scripts and the bundled games work as before; a
  scene with code loads the engine while the scene is opening.
- 🧩 **Custom (code) HUD elements** draw through a small document whose markup is cleaned before it is shown
  (text, boxes, styles, SVG, a 2D canvas). Event listeners, timers and images by URL are not available inside one.
- 🛡️ **Built apps ship a Content-Security-Policy**, so injected scripts do not run. Self-hosting? The policy is in
  every page; `build/_headers` holds the one line (`frame-ancestors`) a server has to send itself.
- 🔑 A diagnostics bundle never contains your API keys.
- 📡 An invite link that names a different signaling server asks before switching to it.
- ▶️ Optional for hosted setups: `VITE_PLAY_ORIGIN` serves play links and embeds from a second origin. On
  theprototype.app, play links and embeds now open from play.theprototype.app.
- 🧱 Installed modules are trusted code and are unchanged — install only modules you trust (see SECURITY.md).
- ☁️ On theprototype.app: your sign-in renews itself while you use the app and is no longer kept where page code
  can read it; **Sign out everywhere** ends every session at once; and roles in a room are verified — only the host
  or an admin can change who may edit, and when the host leaves an admin or editor takes over.

## 1.43.0 — Scatter everywhere: any model, on any object, edited by hand, the same on every device 🌿

Scatter grew up: pack items, prefabs and mixes of models, on any object (not just terrains), filled to a count with
masks and spacing, then edited one instance at a time — and still only a few hundred bytes to send.

### 🪨 What you can scatter

- **Pack items** (a Nature Kit rock), **prefabs** and **Use as scatter source** on any object, as well as primitives
  and Library models. A prefab scatters as its look; **To objects** brings the real prefab back, logic and all.
- 🎲 **Mix models by weight** (three rocks at 50/30/20), with **Tint** (a little colour variation) and **Sink** (push
  them into the ground).
- A scatter is its settings + a seed + your hand edits: everyone in the session, and every reload, gets exactly the
  same instances. **Re-roll** gives a new layout and keeps every instance you edited.

### 🌍 Scatter on any object

- Properties ▸ Scatter ▸ **Add scatter** on any mesh or placed model — moss on a rock, barnacles on a ship. The
  instances move, turn and scale with it.
- **Fill** by count or density, keep a **minimum spacing**, and limit it by **slope**, **height** or a **painted
  terrain layer**.

### ✋ Edit instances

- The Scatter brush has tools now: **Paint, Erase, Rotate, Scale, Relax** and **Select** — click or box-select
  instances, move/turn/size them with the gizmo, re-roll or delete them. **Affects** limits a tool to one model.
- 🔁 **Convert both ways**: instances **To objects**, or several copies of one object ▸ **Make scatter**.
- Terrain paint ▸ **Detail** sets each terrain's paint resolution (64–512).

### 📱 Fast on every device

- Far scatter fades out to stay inside each device's budget (Quest, phone, desktop); nearby instances and every
  collider stay the same everywhere, so a ball bounces off the same rock on a phone and a PC. Settings ▸ Scene ▸
  Performance ▸ **Distant scatter**.

### 🔧 Under the hood

- Updated: svelte 5.57.2, vite 8.3.5, vitest 5.0.5, @threlte/extras 9.22.3, three-mesh-bvh 0.9.16, @lucide/svelte
  1.61.0, iwer 2.7.0, axe-core 4.14.0, prettier 3.9.10, Playwright 1.64.1 (three stays 0.186.1).
- Dependency updates now arrive automatically, tested by the full e2e battery before they reach a release.

## 1.42.0 — Together and anywhere: type code together, pop the editor out to a second screen, play on a real table 🤝

Two people can now write the same script at once, the code editor can live on its own monitor, and an Android phone can
put your scene on the table in front of you.

### ✍️ Write code together

- **Shared typing in the Code tab**: open the same Script or Behaviour node (or script file) as someone in your session
  and you both type into one text — two people in one line both keep what they typed, nothing is overwritten.
- 👀 **See each other**: everyone's cursor and selection show in their colour, and an **Editing with you** strip names
  who is there and where ("Ana is on line 4") — a screen reader reads it too.
- Someone who joins late sees the current text, unsaved edits included. Viewers can read along but not type.
  **Ctrl+S** saves exactly as before, and **Ctrl+Z** undoes only your own typing.
- 📄 **Text documents from the Explorer** (.txt, .md …) open in the Code tab from the preview's **Edit**, and are shared
  the same way.

### 🖥️ The code editor on a second monitor

- **Pop out** in the Code tab's header opens the editor in its own browser window — drag it to any screen. Saving,
  errors and shared typing stay live; **Dock back** (or closing the window) returns it to the app. Desktop only.
- 🖼️ Checkpoint and saved-scene thumbnails show just the scene — no gizmo, grid or helpers.
- 🐘 Very large scenes skip automatic checkpoints (with a one-time notice);
  Settings ▸ Scene ▸ **Auto checkpoints on large scenes** turns them back on.

### 📱 Play on a real table (Android)

- **AR table**: on an Android phone with Chrome, More ▸ **AR table** shows the camera, finds a table, and a tap
  places your scene on it. Pinch to resize, twist to turn, **Move** to put it somewhere else, then **Play** — tap
  things to click them, and a game's HUD shows on screen. Everyone else in the room keeps playing the same game.
- iPhone and desktop show "AR needs Android Chrome" instead.

## 1.41.0 — Accessibility: bigger UI, high contrast, the whole editor by keyboard, screen readers, and games everyone can play ♿

A pass over the editor and over the games you make, for people who see, hear, move or hold a controller differently.
Everything here is saved on this device and never sent to other people in your session.

### 🔎 See it

- 🔠 **UI scale**: Settings ▸ **Accessibility** (a new page) ▸ **UI scale**, 90–150 %. Every panel, sheet, dock,
  toolbar, menu, toast and the phone layout grows with it; the 3D view keeps its full resolution.
- 🌗 **High contrast** is a real theme now: white text on black at **7:1**, every button, border and switch at 3:1,
  a thick yellow selection outline and bigger, brighter move/rotate/scale handles. Pick it in Interface ▸ Theme or
  with the **High contrast** switch on the Accessibility page.
- 🎨 **Colour-blind safe status colours in every theme** — the budget chip, connection quality, badges, draw-call
  counts and node sockets use a set people with red-green or blue-yellow colour blindness can tell apart, and every
  status also has a **shape** (disc, triangle, cross). Node sockets have a shape per type.
- 🌀 **Motion**: *Follow system* / *Reduce* / *Full*. Reduce makes sheet swipes, dock slides, toasts, the camera
  fly-to and pulsing indicators instant.

### ⌨️ Use it without a mouse

- **Tab** walks every control in reading order with a visible focus ring; **arrow keys** move inside toolbars;
  **F6** jumps between regions; a **skip link** goes to the 3D view and **Esc** gives the keyboard back.
- Menus, dialogs, docks and sheets open, walk and close from the keyboard, and focus goes back where it was.
  **Shift+F10** (or the Menu key) opens the selection's menu. The object list is a tree you walk with the arrows.

### 🔊 Hear it

- 🗣️ **Screen readers**: toasts are read aloud (errors interrupt), selecting an object says its name and kind, the
  object list is a proper tree, and every icon button, menu and window has a name.
- 💬 **Captions**: Timeline audio clips, Sound and Game Sound nodes take a caption line; Settings ▸ Accessibility ▸
  **Show captions** turns them on everywhere, the editor included.

### 🎮 Games everyone can play

- **Pause menu ▸ Accessibility** in every game (and on the start card of play links, embeds and exports): captions
  and their size, a **colour-blind filter**, **HUD text size** and **remappable controls**. Kept per player per game.
- 🥽 **VR comfort**: the comfort vignette is *Off* / *Low* / *High*, **Recenter** for seated play, and **One-handed**
  mode (one controller walks, turns, teleports and opens the menus).

### 🛠️ Under the hood

- A new accessibility check in CI blocks serious and critical axe-core violations on the main surfaces.

## 1.40.0 — Physics and water: bodies that never miss a wall, tanks that pour into pools, fluid on the graphics card 🌊

Fast things hit what they should, the body that is hit hears about it, and a fluid tank's water finally reaches the pool
it pours into.

### 🧲 Physics

- 🎯 **Continuous collision, per object**: select a dynamic body ▸ Properties ▸ Physics ▸ **Continuous collision** —
  *Scene default*, *On* or *Off*. Turn it on for a bullet or a thrown ball so it never passes through a thin wall;
  the scene-wide switch stays the default. Saved, shared, and it applies to a running simulation at once.
- 💥 **On Impact fires on the object that was hit**: a falling body landing on a **static** or **kinematic** object (a
  pressure plate, a target, a moving platform) fires that object's On Impact too, with **other** = the body that
  landed. Two dynamic bodies still fire once.
- 🦆 **Pool party** toys float like foam — the beach ball, swim rings, lilo and duck ride high on the water.

### 🌊 Water and fluid

- 💧 **Fluid tanks pour into pools**: a pour that lands on a water surface crossing the tank joins the pool, ripples
  it where it lands and splashes a couple of droplets back up — the same for every player, nothing extra on the
  network. A tank standing in a pool keeps the water it holds.
- ⚡ **GPU fluid**: Settings ▸ Scene ▸ Performance ▸ **GPU fluid** (*Auto* / *Off*). Auto measures this device once
  and runs fluid tanks on the graphics card (WebGPU) only where that is clearly faster — here an 8000-particle tank
  steps in ~3 ms instead of ~36 ms. The processor stays the fallback (no WebGPU, a slower GPU, a lost device).
  Pours onto pools work on either.

### 🛠️ Fixes and polish

- 👀 A person who joins **View only** now sees the room's HUD, HUD values, shader graphs, animation and room anchor
  straight away.
- ✏️ Joining with **Editor access** makes you an editor on your own screen too (you were treated as view-only until you
  reloaded).
- 💾 **Save scene & connect** keeps your scene as a real version in your own project on every build.
- 🔤 3D labels and VR panel text no longer fetch fonts from a third-party CDN — they work offline, behind a blocker and
  in exported games.
- 🧹 Error reports also remove server names and IP addresses; preview builds file reports under their own label.
- 🪟 A window closed and reopened in quick succession (Modules, Settings…) no longer closes itself.
- 🔒 The build tool is updated for a security advisory.

## 1.39.0 — Logic you can see: a node graph debugger, a Timeline for cutscenes, and fixes that stay fixed 🔎

Pause your game logic and watch it run, put camera shots, clips, sounds and events on a timeline, and keep the
measurements you take.

### 🔎 Node graph debugger

- 🐞 **Breakpoints** on nodes (**F9**, or the node menu): in Play, an event reaching one **pauses** your view of the
  logic. **Step** (F10) runs one event at a time, **wires show their live values**, and a **watch list** follows
  variables. It is **local to you** — other players keep playing.
- 🔗 Several HUD Buttons can now drive **one** module node input (no more Delay bridges or duplicate buttons); the
  Football and Dungeon Realms templates are simpler for it. Edit Mesh toolbox tooltips show **rebound** keys.

### 🎬 Timeline

- 🎞️ A new **Timeline** editor (**Alt+T**, the dock's "+", the phone More sheet): tracks for **camera shots** (with a
  glide between two cameras), **animation clips**, **audio** and **events**. Drag and resize items with snapping, scrub
  the ruler, one undo per gesture. A sequence is scene data — saved, shared live and undoable.
- ▶️ Play it with the new **Play Sequence** node or **Autoplay** when Play starts — also in exported games. **On
  Sequence Event** fires your graph from a sequence (and `end` when it finishes).

### 🧱 Building

- 🪨 **Scattered models can be solid**: each scatter model gets a **Collider** (Box, Sphere or Mesh hull) in
  Properties ▸ Scatter, so a thrown ball stops on a rock for every player.
- 📏 **Measurements are kept in the scene** like strokes: listed in the object list, shared with everyone, saved, and
  editable — select one and press **Tab** to pick a point up and put it down (it snaps). Labels no longer pile up on
  short segments. (This replaces 1.38's pinned measurements that only you could see.)

### 🛠️ Fixes and polish

- 💠 The **budget chip** can be moved in **Edit positions** (Reset position puts it back beside the toolbar) and hidden
  (its "−" there, or Customize toolbar… ▸ Budget chip); opening its ▾ menu no longer makes it vanish.
- 🎨 Large free (CC0) **materials reach every connected person** (they arrive in the background, once), and saving a
  material preset is quicker when your library holds large ones.
- 📜 **Settings ▸ About ▸ Third-party licences** lists every open-source library in the app with its licence.
- ⚡ Small models (under the import thresholds) are placed **without loading the optimizer**.
- 🪟 Statistics can be grouped with other windows; a floating window dropped onto a split dock pane shows in that pane;
  the pinned Connect bar keeps a rounded corner over the logo row; a ✓ pressed right after an Edit-positions drag is
  no longer ignored.

### 🛡️ Reliability

- 🩺 **Anonymous error and crash reports** help fix what breaks — on by default, **Settings ▸ Privacy** turns them off.
  No account, no IP address, no scene content.
- 📶 A public **status page** at [status.theprototype.app](https://status.theprototype.app).
- 🥽 Under the hood: the VR checks now run on an emulated Quest 3 (Meta's IWER), and the test suites are green against
  deployed builds.

## 1.38.0 — Build precisely: snapping measurements, align and distribute, free CC0 assets and terrain paint 📐

Line things up exactly, bring in free assets without leaving the app, and paint and dress a terrain with a brush.

### 📐 Measure, align and distribute

- 📏 **Measure snaps** to corners, edges and faces, **chains segments** with a running total and the angle between
  them, and **pins** dimension labels in the viewport that only you see (**Clear measurements** removes them). On touch,
  tap the points; the toolbox has Pin and Undo point.
- 🧲 **Align** (min / centre / max on X, Y or Z — to the selection or to the active object), **Distribute** (even
  centres or even gaps, three or more objects) and **Drop to ground** for a selection: in the Properties **Arrange**
  section and the object menu's **Transform ▸**. One undo each, live for everyone. (The object menu's "Align to ground"
  is now **Drop to ground** and moves the whole selection.)

### 🌍 Free assets (CC0)

- 🛍️ **Asset Browser** (main menu or the Add menu): **Poly Haven** models, skies (HDRIs) and textures and **ambientCG**
  materials — search, categories, thumbnails, 1k / 2k / 4k (1k on a headset or phone, 2k on a desktop). The lists are
  saved on this device, so the browser still opens offline.
- 📥 A model lands in your Library (a "Poly Haven" folder) through the same path as a file drop — so a big one is
  **optimized on import** like any other; a sky lights the scene for everyone; a material becomes a **material preset**
  with its maps. Every asset keeps its **CC0 credit** (site, authors, licence, link) in the Explorer's Properties and
  the Inspector — the optimized copy and the placed object included.

### 🏔️ Terrain paint and scatter

- 🎨 **Paint four texture layers** onto a Terrain with the **Paint** brush in the Sculpt toolbox; each layer's colour,
  texture and tiling are in the Inspector. One stroke = one undo, live for everyone, saved with the scene (older apps
  open a painted terrain unpainted).
- 🌲 **Scatter** trees, rocks or any Library model or primitive with a brush: density, scale range, random rotation,
  align to the slope, paint and erase. Drawn as instances, counted by the **budget chip**, and dense models switch to
  lighter **levels of detail** with distance.

## 1.37.0 — Fast on every device: big models slim down on import, a budget meter, HEIC photos and Race shadows in VR 🚀

Heavy models and photos now come in ready for a Quest or a phone, and you can see at a glance whether a scene fits.

### 📦 Importing and exporting

- 🪶 **Big models are optimized as they come in**: over 50k triangles or with a texture over 2048 px, an import gets a
  level-of-detail chain and its textures are resized and GPU-compressed (KTX2/Basis — about an eighth of the texture
  memory on a Quest). The original stays in the Library; the toast offers **Keep original only**.
- ⚙️ **Settings ▸ Import** holds the defaults (thresholds, LOD levels, max texture size, compression). A file's
  **Properties** in the Explorer has its own **Import settings** and **Reimport**.
- 🔭 **Configure Scene ▸ Level of detail**: one LOD distance for the whole scene, shared with everyone in it.
- 📤 **Export presets**: *Optimize for* **Full quality** or **For Quest / web** — a GLTF becomes a compact `.glb`
  (KTX2 + meshopt + LOD), a Scene keeps its format with compressed texture copies and LOD chains. The last choice is
  remembered.
- 🖼️ **HEIC / HEIF photos** (iPhone pictures) import as images and textures: decoded once to JPEG, so everyone in the
  room sees them. The decoder downloads only the first time you need it.

### 📊 Will it fit?

- 🚦 **Scene budget chip** beside the toolbar: green / amber / red for a **Quest**, a **phone** or a **desktop**, judged
  with the perf gate's own numbers. Click it for **Statistics ▸ Budget** — draw calls, triangles, texture memory, lights
  and shadows against that device, and the heaviest objects (click one to select it, with what optimizing on import
  would save). On a folded phone it is **More ▸ Tools & View ▸ Budget**.

### 🏎️ Games

- 🌲 **Race keeps its shadows in VR**: one sun, fitted around the player — 89 draw calls / 153k triangles with shadows
  (was 142 / 306k). Adaptive quality still drops shadows if the headset cannot hold its frame rate.

### 🐞 Fixed

- 🧊 KTX2 files load with their textures compressed on the GPU, and stay that way through the wire and autosave.

### 🔧 For module authors

- 🧩 `api.quality.keepShadowsInVR({radius})` — a game that budgets its shadow keeps it in the headset.

## 1.36.0 — Your 1.35 review: clusters you can reach, windows you can park anywhere, and a cleaner dock 🧲

Everything from your review of the 1.35 preview, plus a tooling clean-up.

### 🧩 The top of the screen

- 🖱️ **Right-click the Connect bar** (long press on touch) for Move, Pin to top row / Float, Reset position and Reset all
  — in Edit positions or outside it. A moved Connect bar now stays where you put it.
- 👀 **The buttons beside the logo** (hidden by default on desktop) come back from Edit positions: their menu's **Show
  cluster** turns them on, and their grip really moves them, like every other cluster.
- ⚡ **No more sliding**: the logo, the buttons beside it, the corner buttons, the profile and the Connect bar jump to
  their new place at once when a sidebar is pinned, unpinned or closed.
- 👤 **The profile menu opens under the profile button** wherever it is — beside a pinned right sidebar or moved in Edit
  positions.

### 🪟 Windows and the dock

- 🧲 **Hold Ctrl (Cmd on a Mac) while dragging a floating window** to place it anywhere — over a sidebar or the dock —
  without docking. Docking stays the default; the lit target says "Hold Ctrl to place without docking", and you can press
  or release the key mid-drag. On touch, drop a window clear of the targets, or take a docked one out with its tab's
  **Undock into a floating window**.

### 🐞 Fixed

- 📸 Switching dock tabs no longer flashes a docked Statistics, Objects, Chat or AI assistant window full screen for a
  frame (after the docked Image editor or Node editor).
- 🧹 The empty dock's tab strip no longer shows a sliver of a tab bar left of its "+".

### 🔧 Tooling

- 🛡️ The open Dependabot alerts are cleared (none critical, high or medium left); an unused dev dependency (gh-pages) is
  gone.
- 📌 Node 24.19.0 and npm 11.17.0 are pinned in `.nvmrc` / `.mise.toml`, and CI reads the same file.
- 🧾 Every release now ships an SPDX **SBOM**, and CI fails on a critical or high vulnerability (grype).

## 1.35.0 — Your 1.34 review: windows that move and dock anywhere, a dock that splits, and a toolbar you place 🪟

Everything from your review of the 1.34 preview, plus four bugs the test clean-up found.

### 🪟 Floating windows

- ✋ **A floating window moves by any empty part of it**, not only its header — a click on a row or a button still does
  what it did.
- 🧲 **Every floating window docks by drag** — onto the dock's tab strip, the bottom edge or either sidebar, grouped or
  not, with the mouse and on an unfolded phone by touch.
- 📋 **A window menu** on a header or group tab (right-click, or a long press): Dock to bottom, Move to the left/right
  sidebar, Float, Group with…, Bring to front, Reset size, Close.

### 🗂️ The dock and the sidebars

- ➕ **T opens an empty dock** with only its "+" when nothing is docked, and the empty dock takes a drop.
- 🎯 **Every "+" lists every window**: one that is already open is ticked, says where it is and comes to the front there
  — no second copy (the dock's "+" no longer docks or removes a window: Undock and Close stay on the tab and its menu).
  **Ctrl/Cmd- or Shift-click** picks several without closing the menu.
- 🗃️ **Sidebars get a "+" too**, stay open when you empty them, and **Ctrl+B / Ctrl+Alt+B** show and hide the left and
  right sidebar (their tabs stay open).
- ↔️ **The dock splits side by side**: a Split button (and Split right / Split with / Swap sides / Unsplit in the tab
  menu) puts two windows in one "A / B" tab with a draggable divider; drag a tab onto a pane to swap it in. Splits are
  remembered.
- 📐 Docked Statistics, Chat, Shader editor, Objects, Live profiler and AI windows stop at a **Full-height sidebar** like
  the editors do.

### 🧰 The toolbar and the Connect bar

- 👆 **Move toolbar works by touch**: drag the bar with a finger and lift to place it.
- 🧩 **Edit positions arranges every button cluster** — the toolbar, both corner stacks, the buttons beside the logo, the
  top-right group and the Connect bar: drag one anywhere, it snaps to edges, sidebars and other clusters and never
  overlaps; **Rotate to vertical / horizontal**, Reset position, Reset all, Hide. Positions survive fold/unfold,
  resizing and sidebars, and Layouts carry them.
- 📌 **Connect: Pinned or Float**, from its drawer; a floating Connect bar with no room on the top row turns compact, and
  a pinned one squares its corner beside an open sidebar. The buttons beside the logo follow a pinned left sidebar.

### 🎯 Focus mode and Settings

- 🖼️ **A Viewport button beside Exit focus** shows or hides the 3D preview without leaving focus mode — and focus mode
  remembers your choice (shown by default).
- ⚙️ **Opening Settings no longer closes** an open sidebar or docked windows.

### 🐞 Fixed

- 📊 Profiler: a selection counts exactly the frames you picked (a click is one frame, Shift+→ adds one).
- 🔌 An invite link pinned to a server that cannot be reached brings you back online on your previous server within a
  second — it could stay offline until a reload.
- ⚡ Opening a big scene no longer stalls the window past 200 ms on a phone (the object list's icons are much cheaper).
- 🔁 "ResizeObserver loop completed with undelivered notifications" no longer appears when the toolbar changes size
  beside a pinned sidebar, or when a crowded top row turns the Connect bar compact.
- 🧾 Typing with the Node editor open no longer floods the diagnostics log; a repeated identical line is counted (×N).
- 🍔 Under a pinned Connect bar an open left sidebar starts below the logo, so the menu stays in reach (the unfolded
  phone pins the bar by default now); in focus mode the Exit focus pill sits clear of the dock's new Split button.

## 1.34.0 — Your 1.33 review: copy and paste any value, a toolbar that fits, and a real full-screen focus 📋

Everything from your review of the 1.33 preview.

### 📋 Copy, paste and reset values

- 📋 **Right-click any value** in Properties or Configure Scene (long-press on a touch screen) for **Copy**, **Paste**
  and **Reset to default** — one number, a whole vector (Position / Rotation / Scale, or just X, Y or Z), a colour, a
  choice, a switch, or a **whole section** from its header (also *Copy as JSON*).
- ⌨️ **Ctrl+C / Ctrl+V over a field** copies and pastes without a menu. With several objects selected, a section can be
  **pasted to all of them** at once. Every paste is one undo.
- 📝 It is plain text: paste into a notepad or a code editor, change it, paste it back — `1, 2, 3`, `Vector3(1, 2, 3)`,
  `#ff8800`, JSON and `name: value` lines all work. The wrong kind of value is refused with the reason.

### 🖥️ Sidebars

- 🗂️ **Sidebar tabs get an ×, a right-click menu** (long press on touch: Close, Close others, Undock, Move to the other
  side, Move to the bottom dock) and **scroll** like the dock's tabs.
- 🎯 **Drag a tab anywhere**: into the 3D view to float it, onto the dock to dock it, onto the other side — every drop is
  highlighted first ("Float here", "Move to dock", "Add as tab"), never a silent drop.
- 🪟 **Any window can live in a sidebar** — Node editor, Code, Explorer, Shader, Statistics … — with **no extra window
  header**: the sidebar tab is its header.
- 🔒 On the desktop the panel-header **lock sits beside Full height** in the sidebar's tab row.
- ↔️ **Resizing a sidebar** moves the logo and profile button with the edge, without lag, and a narrow sidebar never
  scrolls sideways on a touch screen.
- 📱 On a phone, **Statistics is a dock tab** like Objects and Properties.

### 🧰 The toolbar

- ⏩ **Buttons that do not fit fold into a » menu** — from the right end, Play never — and come back by themselves as
  room returns. Nothing is switched off.
- 🖱️ **A right-click anywhere on the toolbar** — gaps included — opens its menu, never the browser's.
- ➖ **The "…" button and the Connect bar can be hidden** like any other button; hidden buttons stay hidden (the
  phone too).
- 🧱 **The toolbar keeps clear of pinned sidebars**: Move toolbar stops at their edge, Edit positions lays its bar beside
  any open sidebar, and *Lift corner buttons* moves the corner buttons beside a pinned sidebar.
- ↩️ **With a mouse, Edit positions arranges the row beside the logo** too; Undo, Redo and Multi-select can go onto the
  bottom toolbar or into a corner. An emptied group left of your profile picture leaves no empty box.
- 🔝 **The Connect bar takes its own row** only when the top row is full, and goes back to the middle when room returns.
- 💡 The phone's **More tip** goes away once you have arranged the bar (*Settings ▸ Interface ▸ Reset tips* brings it back).

### 🎯 Focus mode 2.0

- ⛶ **A maximized docked window fills the whole window** (Ctrl+Space or Maximize in its tab menu) — the sidebars step
  aside and come back exactly as they were.
- 🖼️ **The 3D view stays with you as a picture-in-picture** in the corner: live, resizable, movable, closable — and
  interactive: orbit, pan, zoom, click to select, W / E / R and the gizmo, F to frame, Delete.
- 📷 **The camera preview is resizable** too.

## 1.33.0 — Your 1.32 review: sidebars your way, a phone bar you arrange, and focus mode 🎯

Everything from your review of the 1.32 preview.

### 🖥️ Sidebars on the desktop

- 🗂️ **One sidebar per side, panels as tabs**: Configure Scene / Properties, Objects and any window docked to an edge
  share their side's sidebar as tabs — opening one brings its tab forward instead of a second column. **Drag a tab to
  the other side** to dock it there (the side lights up), or drop a floating window on a sidebar to add it as a tab.
- ↕️ **Full height**: the button in a sidebar's header runs it from the top edge to the bottom edge — that corner's
  buttons slide inward and the bottom dock gets narrower beside it. The main menu always opens above sidebars.
- 🔒 **Panel headers can scroll away**: a lock in the Properties and Configure Scene headers keeps the name and
  *Filter properties* on top (the default) or lets them scroll with the properties — per panel, on desktop and phone
  (**Settings ▸ Interface ▸ Sticky panel headers**).
- 🛠️ A pinned Properties panel no longer slides when you select after deselecting.

### 📱 The phone bar, arranged from More

- 👆 **Press and hold any item in More and drag it onto the bar** — or along it, or off it. Play too: off the bar it
  waits in More ▸ Windows. *Edit bar…* is gone; a 1.32 bar carries over.
- ➕ **Up to seven items** (icons only past five on a narrow phone). More gains **Inspect, Move, Rotate, Scale,
  Statistics, Tools & View and Focus mode**, all placeable on the bar.
- 🎚️ **Show switches** at the bottom of More: *Selection toolbar*, *Dock tab row* and *Grab handle* (the edge still
  resizes without it).
- 🛠️ The burger menu's **Save options** open full screen, with no gap on the right.

### 🪟 Windows, the dock and focus mode

- 📥 **Every floating window docks by dropping it on the dock's tab row** — exactly where the marker shows, the window
  see-through while you aim. Objects, Statistics, the Live profiler, Chat and the AI assistant dock too.
- ↔️ **Floating windows overlap the dock** and resize past its top edge.
- 🎯 **Focus mode — Ctrl+Space**: the 3D view alone, or the docked window under the mouse filling the screen. Esc or
  Ctrl+Space brings everything back; also **View ▸ Focus mode**, a dock tab's menu, or **More ▸ Focus mode** on a phone.

### 🧰 The toolbar

- ✋ **Edit positions reaches the top-right icons** (notes, notifications, peers) **and the touch tools** (undo, redo,
  multi-select); each corner holds up to **four** buttons, with one **+** for the next place.
- ⬆️ **Lift corner buttons above docked panels** (off by default), next to *Always on top* in the toolbar's menus.
- 💾 **Workspace layouts keep the toolbar** — its buttons, corners and position — with the desktop and the phone bar
  kept separately in one layout.
- 🏷️ The menus say **Pivot** and **Microphone**.

### 🌊 Quality and notices

- 🎛️ **Configure Scene starts with a Quality preset** (Auto / High / Medium / Low, this device) plus the automatic
  quality, shadow and model switches.
- 🔔 **One** auto-quality notice instead of stacked ones, and the unsaved-scene notice no longer flickers while a peer
  edits.

## 1.32.0 — Your 1.31 review, fixed: sheets that swipe away, tidy docks and a reef that swims 🐠

Everything you flagged in 1.31 and in the 1.32 preview, fixed — plus an Image editor and a real reef in the Aquarium.

### 📱 On a phone

- 👆 **Every sheet has one grab bar**: menus, the Inspector, Configure Scene, Add, the Explorer and every docked window,
  the profile menu, notes and Customize character. Drag the bar to resize (each sheet remembers its height), swipe it
  down to the bottom to close. The bar never scrolls away, and no sheet covers **Play** or the selection toolbar.
- 👤 **Customize character and Profile settings open again** from the profile menu.
- 🗂️ **Explorer: press and hold a file or folder** for its action sheet — no more browser image callout; hold and move
  to pick it up. The rename field's selected text is readable, and the toolbar scrolls sideways so the project name
  is always reachable.
- ➕ **The dock's "+" lists every window** with a show/hide switch.
- 🛠️ Fixed a "Something went wrong: ResizeObserver loop" message with the Explorer docked.

### 🪟 Docked and floating windows

- ✖️ **Close a docked window from its tab** — the window itself has no ✕ any more. **Undock** moves to the dock strip,
  left of *Minimize the dock*, and undocks the window you are looking at (**Settings ▸ Interface ▸ Windows & chrome ▸
  Undock button** → *All as one tabbed group* takes them all out together).
- 📥 **A floating tab group has a "Dock all tabs" button**, and **dropping a docked tab onto a floating window adds it as
  a tab** instead of opening another window. Tab groups no longer lose their header after switching tabs.
- 🏷️ **Long object and file names stay on one line** with "…" (hover or press and hold for the full name) and never
  push a window's controls out of place.
- 🧭 The dock's tab strip stays painted behind every tab and **keeps its scroll** when you pick a tab.
- 🗔 **Workspace layouts** is a proper dialog on desktop and phone.

### 🖼️ Images

- 📷 **A big photo becomes a texture** instead of being refused — it is scaled to 1024 px.
- ✂️ **New Image editor** (Explorer ▸ Edit image…, the preview's pencil, or Edit beside a texture): crop, rotate, flip,
  resize, brightness / contrast / saturation, **Save** or **Save as copy**, and a version history with **Restore
  original**. Saving updates every texture made from the image, for everyone in the session.

### 🌊 Smoother, and honest about it

- 💧 **Water refraction (and every other automatic quality setting) no longer switches off and on by itself** on phones:
  a setting that had to be lowered again right after coming back stays lowered for that scene.
- 🔔 **One notice when quality is lowered for you** — *"Lowered water quality to keep it smooth · Keep full quality"* —
  replacing the "Simplified water" strip and the object list's quality toast.

### 🐠 The Aquarium is a reef

- 🐟 **Templates ▸ Examples ▸ Aquarium**: clownfish, regal blue tangs and emperor angelfish swim around a reef arch,
  staghorn coral, eelgrass and Amazon swords from the new **Aquarium Kit** pack. Simple stand-ins show at once and turn
  into the real fish as they download.
- 🧭 **Four new motion nodes for anything** (node editor ▸ Animation): **Follow Path** (speed, loop / ping-pong,
  banking), **Wander**, **Orient to Velocity** and **Body Wave** — a wave travelling along a fish, snake, flag or tail.
- ✨ **Fish scales material preset**: an iridescent thin film over a scale relief, drawn lighter on phones and headsets.
- 🛠️ Fixed: LOD groups stuck on their first level in scenes with water.

### 🔁 …and your review of the 1.32 preview

- 🎛️ **Toolbar ▸ Edit positions** (right-click or press and hold any toolbar button): drag the toolbar and corner
  buttons into place, remove one with the red **−**, add one with the green **+** (up to three in each corner, Play
  always stays), then the green **✓** applies. A custom button order no longer shows the wrong icons after a reload.
- ✋ **Selection toolbar**: **Inspect** is an icon that opens *and closes* the properties, and only looks pressed when
  they are open; **Select multiple** and **Interact** sit after Scale. Interact clears the selection and gives it back
  when you leave it. On touch, **tap a selected object to deselect it**. Adding an object no longer opens the
  properties (an open panel follows the new object).
- 🫳 **Carrying things in Interact** follows your finger or cursor from the point you grabbed — no more objects
  flung at the camera — and lets go with a gentle throw.
- 📱 **Phone drawers behave like a phone's sheets**: lists scroll, and at the top of the list a pull down (or a
  flick) closes the drawer, with resistance and snap points. The main menu closes when you press outside it, the
  selection toolbar no longer floats over menus or drawers, and an open note steps through **all** notes (‹ ›) and
  returns to where you opened it.
- 🪟 **Tabbed floating windows drag smoothly by touch** (tab names too); press and hold a tab for **Ungroup / Dock /
  Close**. On desktop, **drop a window or tab onto the dock's tab bar** to dock it exactly where the marker shows. The
  dock's **+** lists every window — **Node editor** and **Image editor** included — and the Image editor can be a
  dock tab.
- 🧑‍🎨 **Customize character opens a studio** around your character (**Show in scene** previews it in the world),
  keeps it fully framed when you fold or unfold the phone, and **Surprise me** deals a new look on every press;
  presets show their defaults and your edits become a **Custom** entry.
- 🪜 **Dialogs cover the whole screen** (the logo included) and What's new sits above every button. Questions about
  deleting, restoring or replacing things are **dialogs** instead of toasts (*Delete flow*, *Restore previous
  session?*, …). **Settings rows fit their window**: a switch, a short
  list, a colour, a button or a small set of choices stays beside its label, and only what cannot fit (wide choices,
  text fields) moves underneath — on a phone, an unfolded phone and a narrow desktop window alike.
- 🟢 **The connection pill shows a coloured dot** (grey, pulsing yellow, green, red) and says **Connecting… /
  Connected / Offline** beside it whenever there is room; when the top bar is crowded it shrinks to the dot alone —
  and **reconnecting after switching tabs no longer toasts**. Only a connection that gives up leaves one notification.
- 👥 **The connected-people panel is wider**: one row per person (name, then where they are underneath, actions on the
  right), nothing wraps or breaks; on a phone it is a drawer like the notifications.
- 🧩 **Node editor**: a one-line breadcrumb bar — tap a crumb to jump to its siblings, hold for the full name.
- 📈 **Profiler**: hideable sidebars, a **Details** + **Settings** sidebar on the right and a resizable split between
  the graph and the list.
- 🗂️ On a phone the Explorer's press-and-hold menu stays open, and docked windows open with their sidebars hidden
  until you show them.
- 📱 **On a phone, Properties, Objects, Notes, Layouts and Configure Scene are tabs of the bottom dock** (beside the
  Explorer and the Node editor) instead of drawers behind it: **Inspect** brings Properties to the front, nothing
  covers the Play button, and when you unfold the phone or switch to a desktop each panel goes back to its sidebar or
  window — and returns when you fold it again. Menus, notifications, your profile and Add stay drawers. Tapping the
  bottom-bar button of the view on screen minimizes it (with undocking on, it shows and hides that floating window),
  and the main menu closes as Configure Scene opens on a phone (on a desktop it stays open).
- 🎮 **Phone bottom bar**: **More** can be taken off the bar (a one-time note tells you to press and hold any bar item
  to get it back), the press-and-hold menu's header reads **More ▸ Edit bar…** and opens More, and **Play can move**
  along the bar. Play starts as plain **Play**, like on a desktop; pick VR or AR from its press-and-hold menu and its
  icon follows. The selection toolbar now follows a drawer as you resize it, without lagging behind, and the profile
  drawer no longer repeats your picture.
- 📂 **Main menu ▸ Project** has a compact two-column layout — **New from template…**, **Load** | **Save ▾**,
  **Import** | **Export…** — where **▾** opens one **Save options** dialog with every save setting. A phone keeps the
  list; **Settings ▸ Interface ▸ Project actions** switches between Auto, Compact and List.
- 🧩 **Modules on a phone**: Enable/Download/Remove sit to the right of each module, a long description expands when
  you tap it (tap again to fold it), and the dev-URL row fits the screen. In Browse, **Install** several modules at
  once: each card keeps **Installing…** until it is done, none cancels another, and a failed one says why with
  **Retry**. Core no longer opens on a long empty scrollbar after a long Browse list.

## 1.31.0 — Drag to place: see the size and the spot before you let go 📦

Drag any object from the Explorer onto the scene and see exactly where it will land and how big it is — the way a
content browser works in a desktop 3D tool.

- 🖱️ **Drag from Explorer ▸ Packs or ▸ Library onto the viewport** (pack items, your Library models, prefabs). A
  ghost sits on whatever is under the pointer — the floor, a table, the side of a wall — and follows the grid when
  snapping is on (hold **Shift** to move it freely). Let go and it is placed right there, as **one undo step**, and
  everyone in the session sees it. A click (no drag) still places in front of the camera.
- 🔄 **R** (or the mouse wheel) turns it 15° while you drag, **Shift+R** turns it back; hold **Alt** as you let go to
  drop it at the camera's focus point; drag several selected cards to drop them side by side in a row.
- 📏 **Its size beside the pointer: width × depth × height in metres**, plus triangles and download size. An item
  that is already loaded previews as a see-through copy of the real model; a heavy or not-yet-downloaded one as its
  box (hovering the viewport starts the download, so the drop is quick). A placed pack item shows your loading
  Placeholder Style until its file arrives.
- 🛑 **Changed your mind?** Esc, dropping back on the Explorer or letting go anywhere else places nothing and leaves
  no undo entry. The ghost turns **amber** when it would sit mostly inside another object (you can still place it)
  and **red** where there is nothing to stand on.
- 📱 **On a phone or tablet**: press and hold a card until it lifts, then drag — the Explorer tucks itself away so
  you can see where you are dropping.
- ⚙️ **Settings ▸ Scene ▸ Performance ▸ Placement preview**: Full model / Within budget (default) / Box only, a
  triangle budget (50,000 on a computer, 15,000 on a phone or headset) and Show dimensions.
- ✅ **See what is downloaded**: Explorer ▸ Packs marks downloaded items with a ✓ (size in the tooltip) and the filter
  has **Downloaded**. A pack item's **Delete is now "Delete cache (size)"** — it frees the download and the item stays
  in the pack; a pack's menu has **Delete downloads**, and **Storage** lists Pack downloads with **Clear all pack
  downloads**.
- 🧩 For pack authors: every pack item now carries its size, bounds, triangle count and download size in the
  manifest (`kit-build dims`, checked by the packs CI) — see PACKS.md "Item dimensions".

In VR the radial Add menu still places in front of you; drag-to-place in VR comes later.

## 1.30.0 — A calm new look: one interface on a desk and in a pocket ✨

Every window, menu, modal, the main HUD and the phone layout move onto one small kit of parts. Everything you
can do — every shortcut, setting, scrub field and panel — works exactly as before.

### 🧭 The main HUD

- 🧰 **One glass toolbar** at the bottom: the accent marks the armed tool, and **Play is the only orange control**.
  The logo, the corner buttons and the top-right group (notes · notifications · peers) share the same glass look
  and reach 44 px on touch.
- 🔗 **The Connect bar collapses to a compact chip once you are connected** (status, who is here, avatars, mic) and
  expands on click; while reconnecting it says for how long ("Reconnecting · 2 min") — the attempt count is in
  Connect ▸ Info. A speaker's avatar gets a soft green ring.
- 🍞 **Calmer toasts**: three at a time, the rest behind "+N more".
- ⌨️ **New: Ctrl+K command palette** — search tools, windows, menus and every setting from one box.
- ▶️ **New: a small "Playing · Press Esc to stop" banner** while you play; a scene can hide it or show its own text.
  The play options have their own section now: **Configure Scene ▸ Play** (pointer, reach, flying, the banner, the
  spawn point). Games keep their Menu · Esc button.
- 👤 The profile menu and Profile settings use the new rows.

### 🪟 Windows, tabs and menus

- 🪟 **One window header everywhere** — Explorer, Objects, Chat, AI, Notes, the Notification centre and every docked
  or floating tool window: icon, title, actions, pin and close in the same places.
- 🗂️ **One tab strip** for docked and floating windows: pill tabs with the view's icon and their own **✕**; more tabs
  than fit scroll sideways while **+** stays put, and a docked view no longer repeats its name under its tab.
- 📋 **One menu style** for the right-click, Add and viewport menus (32 px rows, icons, right-aligned shortcuts).
  The **object right-click menu is shorter**: Properties, Rename, Duplicate and Delete first, then Focus / Ping /
  Note and the editing modes, with Transform, Mesh, Physics & effects, Prefab and Save as… one level down. Nothing
  was removed.
- 🔔 **Repeated notifications are grouped** — one entry with ×N and the latest time.
- 🫥 **No native scrollbars anywhere** — lists show a thin scrollbar only while you scroll or hover.

### 🎛️ Inspector

- 🗂️ **Collapsible sections**, aligned property rows for position, rotation, scale and every slider (scrubbing,
  typing and undo work exactly as before), the object's name in the header, Shared / This device badges instead of
  explanations, switches instead of checkboxes (a middle position when the selected objects disagree), environment
  presets as chips, and one **+ Light ▾** menu.

### 🪪 Dialogs

- 🧩 **Modules, Sessions, Checkpoints, Templates, Storage, Publish / Export, Import and every confirm dialog** share one
  modal header and window style, with one emphasised action per view, kit tabs, toggles and buttons, and a filter in
  Modules.
- 🧍 **Customize character is a drawer** you can resize by its edge; your character stands centred in the space beside
  it, and Apply and Cancel return the camera exactly where it was.

### 📱 Phone

- 📱 **A decluttered phone layout**: the logo top-left, a Connect chip (tap it for your invite link, the join field,
  Info and Toasts) and a bottom bar (**Add · Objects · Play · Explorer · More**) you can rearrange from More ▸ Edit bar
  or a long press. A selection toolbar (Move, Rotate, Scale, Inspect, Undo, Redo) appears only while something is
  selected; with nothing selected, More ▸ Edit has Undo, Redo, Select multiple and Interact.
- 📜 **Windows open as bottom sheets above the bar** — Play stays in reach — that you drag between peek, half and
  full; each remembers its height on this device, and the selection toolbar rides on top of the open sheet. Settings
  and dialogs open full-screen. Every control from the old phone layout is still reachable.

- 🎞️ **Editors on a phone**: the Animation window shows one pane at a time (Channels, Timeline, Key, Clip) with finger
  dragging, two-finger pan and pinch; the Shader editor gives the canvas the whole screen with the palette and the
  properties as sheets; toolbars that do not fit (UV editor, Profiler, Animation, Shader) scroll sideways with a fade
  where more is hidden.

### 🎨 Look and themes

- 🔵 **One accent colour**: blue marks what you can act on or have selected; orange is kept for Play, recording and
  live states. The light theme and custom `.theme.json` themes now restyle every surface.
- 🔤 IBM Plex type, one icon set at two sizes (16 / 20) with the first in-house glyphs (Interact, VR, physics, joints,
  fluids); menu icons that showed blank squares now show their icons.
- 🧱 **/kit** — every part of the new UI in every state, for module authors building their own panels (new:
  `ScrollStrip` for rows that can run out of width).

### 🔒 Under the hood

- Behaviour-lock suites pin every setting, shortcut, scrub field, panel and the object list, so the redesign changes the
  look and nothing else; CI rejects raw colours outside the tokens, native scrollbars and Flowbite.

## 1.29.0 — Groundwork for cloud saves and rooms that stay ☁️

- ☁️ **Groundwork for cloud saves and kept rooms** on theprototype.app: the app can now tell the cloud plugin when the
  scene changes, fingerprint what is in it, and hand over or open a whole project. Saving scenes and projects to your
  account with versions, and rooms that stay when everyone leaves, switch on on theprototype.app separately — the
  open-source app is unchanged.
- 🧩 **For plugin authors**: `cloudApi.sceneRevision()`, `onSceneChange(fn)`, `sceneSignature()`,
  `buildProjectBundle()` and `openRemoteProject({url})`; `buildSceneBundle({signature: true})` adds `meta.signature`
  (opt-in). All additive, nothing listens until a plugin asks (OPEN-CORE.md § 5).

## 1.28.0 — Sculpt and snap the world from the headset, cut with a polyline knife 🔪

### 🥽 VR

- ⛰️ **Sculpt terrain in VR**: radial menu ▸ **Add ▸ Terrain** puts a terrain in front of you and starts sculpting (or
  select one and pick **Selected ▸ Sculpt terrain**). Hold the trigger to Raise, Lower, Smooth or Flatten; the pointing
  hand's thumbstick sets brush size and strength. Every stroke is one undo step and everyone sees it.
- 🧲 **The two-grip world grab snaps**: the world turns in 15° steps and sticks at 1×, 2×, 5× and 10× (and ½, ⅕, ⅒)
  with a light tick and a readout between your hands. Turn it off in Settings ▸ VR ▸ Controls ▸ World grab snapping.
- 🏠 **Dollhouse teleport**: **Scene ▸ Dollhouse** shows the whole scene as a model on a table — point into it and pull
  the trigger to stand there.
- 🧱 **Add ▸ Architecture ▸** in the radial menu: the same walls, doors, windows and stairs as the desktop Add menu.

### ✂️ Mesh editing

- 🔪 **The knife cuts polylines**: Shift+click adds corners, Enter ends, Backspace takes one back (Back / Cut buttons on
  touch); the corners become real vertices. A two-click cut that ends inside the mesh now ends where you clicked.
- 🪞 **Live symmetry** (Edit Mesh toolbox ▸ Symmetry): every edit and vertex drag is mirrored across the axis, from the
  side you edited — one undo step for both halves.
- 🗺️ **New module: Smart unwrap (xatlas)** adds **Unwrap ▸ Smart (xatlas)** to the UV editor: automatic seams and an
  overlap-free packed atlas, one undo step (Modules ▸ Browse).

<!-- 1.28 fixes on the way: Backspace now reaches a pending knife cut (the viewport Backspace row stood down too late).
     New third-party code inside the smart-unwrap module zip only: xatlas-wasm 0.1.3 (MIT). -->

## 1.27.0 — Sky images, walls and stairs, smarter nodes and sparks that fly 🏛️

### 🌅 World

- 🌄 **Sky images (HDRI)**: a 360° photo can be the scene's sky AND its light — objects take on its colours, shiny
  things and water reflect it, and the sun light moves to where the photo's sun is. Five built-in skies (Clear sky,
  Meadow, Sunrise, Starlight, Photo studio) or **Upload HDRI…** your own `.hdr`/`.exr`; rotation, image light, sky
  blur and tone mapping (ACES / AgX / Neutral) in Configure Scene ▸ Environment. Exposure now works on the desktop
  picture too. **Settings ▸ Scene ▸ Sky image quality** picks Full or the lighter headset tier on this device.
- 🧱 **Architecture in the Add menu**: parametric walls with door and window openings, doors (single/double, hinge,
  in/out, glass panes, open on click or when you walk up) and windows (fixed or casement) that open for everyone, and
  straight, L, U and spiral stairs the walker can climb — every dimension editable in the Inspector, pieces land on
  the 1 m grid.

### 🧠 Nodes

- ➕ **Math and Gate take up to eight inputs** (+ input / −): add, multiply, min, max, AND, OR and XOR work across all
  of them.
- 🔀 **The Switcher is a multi-way switch**: each item has its own input and **value** passes on the selected one —
  picked by hand or by a wired index.
- 🎥 **Camera Rig node**: a camera object follows and/or looks at a target with damping and an offset — and never
  moves anyone's editor view.

### ✨ Effects and physics

- 🎆 **Particles drawn four ways**: sprites, stretched sparks, per-particle trails and a ribbon along the emitter's
  path, plus **Inherit velocity** (sparks fly off a moving object). New presets: Ribbon trail and Magic wisps.
- 🔗 **Joints break live**: detaching during a simulation pulls the objects apart with sparks, for everyone;
  duplicating both ends of a joint copies the joint.
- 🚗 **Drivable Car 1.3.0** steers with its front wheels; new **Blocks** module drops 100 physics blocks in one draw
  call (Modules ▸ Browse).
- ☁️ On theprototype.app, What's New starts with a section about the hosted service.

### 🔢 Number fields and undo

- ↩️ **One drag or one typed edit is one undo step** in every scrub field (Inspector, shader nodes, Animation window);
  **Escape** after typing puts back the value you started with; the Inspector's transform rows show restored values
  the moment you press Ctrl+Z; the Animation window's Speed is undoable; selecting a node in the Shader editor is no
  longer an edit sent to everyone.

<!-- Module SDK (1.27): api.physics.setJointMotorPosition, createJoint limits / contacts / sparks options,
     api.physics.rapier(); cloudApi.setWhatsNewSection({title, markdown}). Module gallery now reads modules@format-1
     (retagged per modules release; RELEASING.md). -->

## 1.26.0 — Edit many at once: prefabs that update, material presets and a new Settings 🧰

### 🎯 Selections

- 🧮 **The Inspector edits a whole selection.** Rows that differ show a dash (checkboxes go indeterminate, lists show
  —); one edit is ONE undo step and reaches everyone as one change. Visibility, shadow, render-order and culling flags
  and every Light row are now undoable, and Light rows edit all selected lights at once.
- 📍 **Pivot point: Median, Active or Individual** — in the Inspector, the object menu, a new **Pivot** button on the
  toolbar (after Scale) and VR Settings ▸ Editing. In VR, grip any member of a selection to move the whole set; twist
  or push the stick to rotate and scale it about the pivot.
- 🗂️ **Drag a selection onto a group or any object** in the object list to put it inside; drop it on the list to
  bring it back to the top.

### 🧱 Prefabs and materials

- 🔁 **Prefabs update their copies.** Editing a prefab (Update from selection, or an instance's Prefab ▸ Apply
  changes) offers **Update N instances** — each copy keeps its own changes unless you pick Reset overrides; one undo,
  and everyone in the room sees it. Right-click a placed copy for **Prefab ▸ Update / Reset / Unlink / Select all**.
  Prefabs carry their objects' node graphs.
- 📁 **Folders and tags in the Library's Prefabs tab**: New folder, Move to folder, drag onto a folder card, a
  breadcrumb, tags in Properties and a tag filter + tag search.
- 🎨 **Material presets**: save, rename and share named looks. A starter set (wood, metal, plastic, glass, stone,
  rubber, neon) is one click away at the top of Inspector ▸ Material; your presets stay on your device and everyone
  in the session can use them.
- 🩹 Texture maps no longer vanish when a multi-slot material change is undone or reaches a peer.

### 🪟 Workspace, chat and notes

- 🧭 **Settings, redesigned**: a grouped menu (General · Workspace · Devices & services, About & what's new pinned),
  cards with one control per row, toggles, segmented controls and sliders with readouts, "This device" badges,
  sub-pages with a breadcrumb (push navigation on a phone), search results that show their path and jump to the row,
  a per-category **Reset … to defaults** that asks first, and **Interface ▸ Density** (Comfortable / Compact).
  Clear saved session and Reset all settings moved to About ▸ Danger zone. No stored setting changed.
- 🗔 **Workspace layouts**: save the windows you have open (panels, docked or floating, sizes, docks, tab groups)
  under a name and switch in one click — menu ▸ Layouts, or Settings ▸ Interface ▸ Windows & chrome.
- 💬 **Chat v2**: @mentions in each person's colour, emoji shortcodes (`:tada:`), an unread badge, and the chat so far
  for people who join late or reopen a saved session.
- 🧵 **Reply to a note** in a thread; adding, editing and resolving notes is undoable.
- ↩️ **Undo after destructive actions**: Clear scene, Delete selection, Remove module and Reset all settings show a
  toast with **Undo** for about 8 seconds — for everyone in the session for scene changes, on this device for modules
  and settings.
- 🐞 **Report a problem** (menu, and in VR): a screenshot, boxes around what is wrong and a note, sent to the team
  with your consent when you are signed in — or kept on your device.
- 🔧 Small fixes: **Z** cycles your view mode (Shaded → Shaded + AO → Wireframe), the edit-mode wireframe re-tints
  the moment a colour changes, VR note pins stay on their objects while you grab the world, and dropdowns open
  correctly inside a full-screen dialog.

### 🧍 Characters

- 🦶 **Characters stand on the floor** in Play and keep their feet planted.
- 💫 **Knocked off, not spinning**: an idle character now sees stars — orbiting stars, a woozy sway, star eyes —
  instead of spinning its head (Settings ▸ Interface ▸ Avatars ▸ Knocked-off idle: Off / 10 / 20 / 60 s).
- 🕊️ **Flying in Play is opt-in per game**: off unless a game wants it, and a scene can remove it (Configure Scene ▸
  Physics ▸ Play mode ▸ Flying). Football, Marble maze, Target toss and Stars Room now walk on desktop.

### 🏎️ Race and modules

- 📱 **Race on phones and in VR**: on a phone the stick steers and Gas/Brake sit under your right thumb; in a headset
  you sit in the car and the left stick drives (a VR player could not drive before).
- 🏔️ The Race mountains get grass, rock and snow by slope and height.
- 🧩 Module SDK: `api.registerPointerHandler`, `api.onClickMiss`, `api.camera()`, `api.onPlayMode` / `api.inGame()`,
  `api.vrSeat` / `api.vrUnseat`, `api.input().touch` and the `drive` touch preset; Untangle aims with `api.camera()`.

## 1.25.0 — Your feedback, fixed: panels that keep their keys, water that behaves 🌊

### ⌨️ Panels and windows

- ⌨️ **Keys follow the panel you are in.** W/A/S/D no longer fly the camera from the Explorer, Inspector, node Graph
  view, HUD editor or any tool window, and the panel that has the keys shows an outline. The Object list keeps
  Delete / F / Ctrl+D, T/N/O work from anywhere, and C opens chat only from the 3D view.
- 🎚️ **Sliders and number fields in nodes never drag the graph**, and the behaviour view stops flickering.
- 🖱️ No browser menu on a right-click while you drag a window; the undocked Code window's tabs are clickable;
  Ctrl+Z works with a checkbox or slider focused and inside the Profiler timeline.

### 🧑‍💻 Code workspace

- ✏️ **The Player node's code opens and saves** like any other code node (with the engine source beside it, read-only).
- 🗂️ **Sidebars**: Open editors and a searchable Project tree on the left (module sources open read-only with
  **Make editable copy**); Outline, Problems, Bound nodes and Find in files on the right (**Ctrl+B**, **Ctrl+Alt+B**,
  **Ctrl+Shift+F**).
- 📑 The tab strip scrolls and tabs drag to reorder; **Ctrl+P** quick open, **Ctrl+Shift+O** go to symbol, a guard
  before closing unsaved code, full keyboard navigation and a light-theme editor.

### 🧩 Node graphs

- 🔍 **The node editor opens with the whole graph in view** — or where you left it, saved with the scene
  (Settings ▸ Input ▸ Node editor opens).
- 🧹 **Tidy graph** (button, right-click menu, **L**; **Shift+L** only fixes overlaps and crossings) — one undo, and
  everyone in the room sees it.
- 🗺️ **Every game's Main graph is tidied**: nothing overlaps and no wire crosses a card; Waves, Stars Room, Towers,
  Jam Room and Untangle read as group cards with notes.

### 🎯 Selecting and loading

- 🐟 **Click things inside or behind water.** **Alt+click** cycles everything under the cursor (hold Alt to preview,
  "2 of 4"), and Configure Scene ▸ Advanced ▸ **Selection passes through** chooses what clicks go through. Game rays
  and the VR laser skip water and triggers. **Ping is now Ctrl+Alt+click.**
- 🧭 **Opening a scene while another is loading always gives you the newest one.** The load bar shows progress from
  the click, scenes draw their shapes first and the water a moment later.

### 🌊 Water and simulations

- 🛟 **Things under water rise or sink by their density**; Island Ocean's boat rides the swell; the Jelly Room
  renders again.
- 🎛️ **Every water setting works on every preset** (Opacity, Visibility, Foam…), and a selected object under water
  sits exactly under its outline.
- ▶️ **Start simulation on load** (Configure Scene) and one **Reset / Pause** for the whole simulation — tanks,
  bodies, drops and fluid alike; play links start the simulation too.
- 🫧 Bubble emitters you can see, **Add ▸ Water ▸ Pour** emitters, and fluid tanks that spill when tipped.
- 📱 **Phones**: water and fluid follow the quality level live, the quality climbs back up once a scene has loaded,
  and the simplified water still bends the light (a one-time notice says how to get the full look).

### 💧 Fluids (new)

- 💧 **Add ▸ Water ▸ Fluid** — real particle water poured into the scene, with hard caps so it can never run away; it
  pools, splashes, lands on meshes and joins water it is poured into. **Physics ▸ Fluid** on any mesh chooses how it
  meets the water.
- 🌀 **Add ▸ Water ▸ Flow path** — a river, chute or pipe that carries water and floating things; a looping river
  recycles its water.
- ⚙️ New nodes **Rotate / Motor** and **Float Along Flow**; one scene-wide **Fluid budget** (Configure Scene ▸
  Physics) that the quality governor lowers when frames drop.
- 🏭 **New example: Water works** — a closed-loop water diorama.

### 🔧 Fixes

- An old game scene with two modules no longer opens with its two Code link cards on top of each other.
- Particle fluid no longer tunnels through thin walls under pressure.

## 1.24.0 — Characters that walk, a race, and your games' stats 🏁

### 🧍 Characters

- 🧍 **Everyone is a rigged character now** — nine CC0 KayKit adventurers and skeletons that walk, run, strafe and jump
  with their camera, and reach for their VR controllers with their arms. Without a pick you get one chosen from your id;
  the classic floating head is one click away.
- 🎨 **Customize Character is a side panel** (profile menu) with a live preview on your own character: body, the
  character's own head or a stylised one (or your photo card), hats, outfit colour, and your ping colour and sound.
  **Settings ▸ Interface ▸ Avatars** can show everyone else as classic heads.

### 🏎️ Race

- 🏎️ **New game: Race** — up to four players: click a car, press Start, three laps round a valley. A lap counts only
  when you have driven all of it. Laps, speed and grip live on the **Race rules** node in the Main graph; move the
  road's points and the race follows.

### 🔷 Edit Mesh

- ✂️ **Slide edges, fill holes (F), connect (J) and dissolve vertices, solidify, and separate faces into a new
  object.** Edge bevels miter their corners where four or more faces meet; vertex bevels get segments (rounded corners).
- ➕ **Boolean union / subtract / intersect** for two meshes, from the object menu (also "Subtract, keep the cutter").

### 🕰️ Checkpoints and Settings

- 🕰️ **Checkpoints** — save a named version of your scene (**Ctrl+Shift+S**) and let autosave add automatic ones; a
  timeline restores, compares, renames, notes and pins them. They stay on this device.
- ⚙️ **Settings is a window** with a section sidebar (chips on phones); search still spans every section.

### 🎬 Share

- 🎬 **Tools ▸ Recording…** — record a turntable or a flythrough of the viewport as a webm; it lands in the Explorer's
  Recordings folder.
- 🖼️ **Publish / Export ▸ Community gallery** — build a submission for the community gallery and send it to GitHub in
  two clicks.

### ❤️ Community

- 🆔 **Every game keeps one permanent id**: re-exports and the play link count as the same game, by build and by
  source. A copy or a remix becomes a new game.
- 📊 **Your games & stats** in the profile menu and the Publish dialog; a **Mine** filter in the community browser
  (in the app and on /community).
- ❤️ **Hearts in the app** — on community cards, a play link's start card and the pause menu.
- 🛡️ Staff Insights and moderation (report queue, hide / feature / remove / suspend, an audit log, review requests);
  auto-hide now counts only reports from accounts older than three days.

### 🥽 VR

- 🥽 **A game's HUD floats in front of you in the headset**, laid out as on the desktop: it follows your head with a
  little lag, stays fixed in the world, or lives on your wrist (**Settings ▸ VR ▸ Display ▸ Game HUD**). Button hints
  say what to press. Replaces the old top strip.
- 🤖 **Tools ▸ AI in VR** opens an AI chat panel that shares the desktop assistant's conversation; hold the mic or the
  talk button to speak to it.
- 🎙️ **Voice typing for the AI assistant** (Settings ▸ AI): OpenAI, Groq or a self-hosted Whisper server; a mic in the
  AI window.
- ⌨️ The VR keyboard gains punctuation and Clear; the VR Settings panel has a **Search** tab.

### 🧑‍💻 For module authors

- `api.hud.vrHud()`; HUD element kinds may give `vrText(element, runtime)`. VR game cards draw in one pass (was two).
- Untangle 2.4.1 takes its VR readout from core's HUD on 1.24.

## 1.23.0 — Game rules you can read and change 🧩

### 🧩 Every game's rules on its Main graph

- 🧩 **Each rebuilt game's rules are one readable node on its Main graph** — Mini Golf, Football, Dungeon Realms, The
  Alchemist's Escape, Sky Run, Target Toss and Marble Maze — wired to the game's buttons, HUD, sounds and kit nodes.
  Tune a number in the node's **ⓘ properties** or change its code with **Ctrl+S**: it changes on every player's screen
  and is saved with the scene. The engine (the ball, putting, the VR putter) stays in the module, read-only behind a
  **Code** link.
- 🗺️ **The scene's graph is the Main graph**, pinned first in the Flow list. Opening an older scene adds links to its
  object graphs and to the code that runs it, so nothing is hidden.
- ⚙️ **Every node's properties in the side panel** (ⓘ) — Script inputs, Behaviour params, module nodes; a wired input
  says "wired".
- 🔗 **Double-click a node to open its code.** Module code opens read-only, with **Make editable copy**.
- 📜 Script nodes grow the inputs and outputs their code uses; scripts get `api.object`, `raycast`, `keys` and `spawn`.
- ➗ Math gains sin, cos, pow, abs, round, floor, clamp and negate. Value wires are worked out once per frame, so big
  graphs stay fast and a loop cannot hang.

### 💻 The code workspace

- 💻 **Code workspace** (bottom dock ▸ Code, or floating): scripts, behaviours, script files, module sources and the
  graph as JSON, in tabs. **Ctrl+S** checks the code and hot-reloads every node that runs it, on every peer — broken
  code never applies, and the tab and the node say where it broke.
- 📁 **Scripts are Explorer files**: Save as file, Use file, Unbind — one file can drive many nodes.
- 🧾 **Graph JSON**: edit a whole graph as text and apply it back.

### 🕸️ A node editor that knows its keys

- ⌨️ **Keys follow the panel you are in** — C opens chat only from the 3D view. Press **?** for the shortcut sheet.
- 📦 **Groups** with their own sockets (Ctrl+G; Tab or double-click to go in), **notes and frames** with markdown,
  right-click menus for the canvas, a node or a selection, mute / collapse / align / nudge, and undo for every node edit.
- 🧰 **Settings ▸ Node types** hides the types you never use; groups save and load as **.tpnode** files; the Edit Mesh
  keys are rebindable.

### 🔧 Fixes

- 🔢 HUD Button, On Game State and HUD Timer wired into a number input now give a number.
- 🕰️ A Mini Golf, Escape, Sky Run, Target Toss or Marble Maze saved before 1.23 says so when it opens and offers the
  Games tab, where the game opens with its readable rules.

### 🧑‍💻 For module authors

- `api.kit.provide(spec, impl)` lends a game's rules an **engine piece** (`kit.<piece>.<call>`, its events, its values);
  behaviours gain `inputs`, `outputs` and `this.emit`; `api.flow.seedGraph` seeds a wired example graph once.
- Football 1.4.0 and Dungeon Realms 2.4.0 keep their match and floor rules on the Main graph.

## 1.22.0 — Water, a VR welcome, and every VR setting in the headset 🌊

### 🌊 Water

- 🌊 **Add ▸ Water** — a tank, a pool, an ocean, a round pool, or **Properties ▸ Water ▸ Make it water…** on any
  object: waves, see-through refraction, caustics on the floor, foam, a sky or mirror reflection, underwater fog when
  you dive in, and bubbles that rise and pop. Everyone sees the same water, waves in step.
- 🎨 **Nine presets** — pool, aquarium, ocean, lake, river (it flows), lava, swamp, toxic, ice — and **Save as preset…**
  for your own. **Settings ▸ Water quality** (Auto / High / Medium / Low); headsets get a light Quest tier.
- 🛟 **Things float**: dynamic objects in water float, sink or drift with the current; **Inspector ▸ Physics ▸ Floats**
  picks foam, wood, stone… or a density, and a splash ripples the surface.
- 🧪 **Create ▸ Simulation ▸ Fluid tank** — particle fluid you can pour, drain and slosh; toys float in it. A smooth
  surface on desktop, drops on a Quest.
- 🍮 **Jiggle node** (Effects) — springy secondary motion and jelly wobble on any object, swinging bone chains on rigged
  models.
- 🌧️ **Rain and Snow** particle presets (Add ▸ Effects). Modules get `api.water`. Water is editable in VR.
- 🏝️ **Five new examples**: Aquarium, Pool party, Island ocean, Jelly room, Fluid tank toy.

### 🧱 Colliders that match the shape

- 🏛️ **Exact mesh colliders** for static scenery — pools, tunnels and arches collide as they look (Inspector ▸ Physics ▸
  Collider ▸ Exact mesh). Static Arch and Corner use it automatically.
- 🧩 **Decompose** splits a concave object into convex pieces in the background, so a dynamic arch or cup keeps its
  openings.
- 👻 **Collision groups** (Group + Collides with): ghost walls the player walks through, projectile-only barriers; water
  is a pass-through trigger.
- 🎯 **On Impact / On Enter / On Exit** get "only with" an object and an "other" output naming what was touched.
- 🥽 **Edit collider** in the VR radial menu — shape a custom collider in the headset.

### 🥽 VR

- 👋 **Welcome to ThePrototype VR** plays on your first VR entry: Quest 2 / 3 / 3S controller drawings that follow your
  button layout, each step waits for you to do it, Skip any time. Restart it from Settings ▸ Tours or radial ▸
  Settings ▸ Welcome tour.
- ⚙️ **Every VR setting in the headset**: a Settings ring per page (Comfort · Body · Controls · Display · Editing ·
  Microphone) plus a panel you can drive with the stick. **Smooth turning, the comfort vignette, seated mode and height**
  now work everywhere, not only in games.
- 🎮 **Remap every VR button** (Settings ▸ VR ▸ Controls, or in the headset), with a left-handed layout and a swap when
  two actions collide.
- 🧭 **The radial menu** shows the desktop's icons and names (Objects · Add · Scene · Tools · Redo · Undo · Chat ·
  Settings), Delete is last, and letting go over a ▸ opens that ring.
- 📲 A headset browser **offers Enter VR by itself** — once, follows passthrough, remembers a decline.

### 🧭 Getting started

- 🗺️ **A 6-step editor tour** after the first-visit Welcome card (a touch version on phones); restart it from Settings ▸
  Tours or the logo menu ▸ Tours.
- 🎥 **Opening a scene puts the camera on its saved view at once**, and moving while it loads is never undone
  ("Back to start view", Home). New scene option **Hold camera until loaded** (Configure Scene ▸ Camera).
- 🧊 **Modern loading placeholders are the default** (an explicit Colored boxes choice is kept).
- 👥 **Community** in the profile menu, right under Support — the published scenes and contests.

### 🔧 Fixes

- 📦 Exports drop the host's analytics script quietly (listed under Details); other external scripts still warn.
- 🔗 A peer that joins while an object is animating gets its true resting pose, and peers notice and heal a flow graph
  that drifted apart.

## 1.21.0 — Publish anywhere, touch buttons, readable themes 📦

### 📦 Publish / Export

- 📦 **Publish / Export** (the menu item that was "Publish") opens one window with three tabs: Publish, Export and
  Settings.
- ▶️ **A play link that starts the game**: publishing gives a `/p/<id>` link (and a QR code) that opens straight into
  Play — no editor, a start card, fullscreen and Enter VR when the device can.
- 🗜️ **Export a game as a zip** that runs anywhere static files are served: presets for **itch.io** (upload the zip as
  is, Kind = HTML), **a static host**, or **an embed snippet** for your own page. Everything is inside the zip, with
  relative paths — no calls back to us.
- 🏷️ A small **"Made with ThePrototype"** badge sits in the bottom-right corner of play links, embeds and exports —
  a see-through T with solid dark-grey accents, so a game's colours never tint the logo.

### 👆 Touch screens

- 🕹️ **On-screen action buttons** (Jump, Throw, Grab…) next to the move stick, taken from the game's own controls.
  Move, resize, fade and re-skin them (pressed/released pictures) in **Settings ▸ Touch controls** or from the pause
  menu; Auto / Always / Never. Sky Run, Target Toss, Mini Golf, Marble Maze, Towers and the Escape room come with
  layouts. Modules declare theirs with `api.input.actions`.
- 🤏 Safari trackpad pinch now zooms the editor viewport.
- 📱 **The menu fits short and folding phone screens** and scrolls by touch (OPPO Find N6 folded and unfolded); folding
  or unfolding no longer leaves the page zoomed out.
- 🔋 **Phone quality no longer steps down on a steady menu**: it is judged against the phone's own refresh rate and left
  alone while the scene is trivially light.

### ⏳ Loading you can see

- 🧊 **Modern loading placeholders** (Settings ▸ Scene ▸ Loading; coloured boxes stay the default): a translucent
  hologram with a grid that fills as the file downloads.
- ✋ **Move, select and edit pieces while they load** — the model lands where you put it, for everyone.
- 🔁 **Stuck or failed pieces tell you**: amber after 10 s without data, retried three times, then red with Retry,
  Replace model… and Delete (right-click or double-click), plus a "Retry all" toast.

### 🎨 Easier to read and use

- 🎨 **The Profiler is readable in every theme** — and the same fix across number fields, the Explorer, the shader
  editor and the light-theme drawers.
- 🔎 **Settings search** also finds keywords ("dark" finds Theme), highlights what matched, and Esc clears it.
- 🖱️ **No accidental text selection** in menus and panels; **Settings ▸ Interface ▸ Allow text selection everywhere**
  turns it back on.
- 📊 **Live profiler** moved into the Profiler tab (the **Live** button in its header).
- 🌫️ Fog near/far you set by hand stay set.
- 🐑 Ctrl+D with nothing selected never duplicates a stale object.

### 📚 Docs

- 📚 New pages for Publish & Export, Touch controls, Loading placeholders, Colliders, the HUD editor and Themes, plus
  a backfill of everything from 1.0 to 1.20 that the docs had missed.

## 1.20.0 — Five new games, a profiler, and a kit to build games from 🎮

### 🎮 Five new games in the Games tab (no download needed)

- 🧪 **The Alchemist's Escape** — an escape room in three rooms: open the drawer, find the key, unlock the chest, set the
  dials, pull the levers in the right order and twist the crank to raise the gate, then place three gems to open the
  vault. Hints after a minute in a room, three stages to practise, best time saved on this device. Desktop and VR.
- 🔮 **Marble Maze** — tilt the board (WASD/arrows or drag; in VR grip the handles and twist) and roll the marble through
  five mazes to the gold ring; holes send you back, three coins and a par time per maze for 1-3 stars.
- ⛳ **Mini Golf** — six holes (a ramp, a windmill, a bank shot, sand and a hump); putt by dragging back from the ball or
  swing a putter in VR; par, a scorecard, your best round saved. Any hole from the Levels page.
- ☁️ **Sky Run** — a floating obstacle course: jumps, moving platforms, vanishing tiles, spinning arms; flags save your
  spot, coins and par times earn stars; best time per stage saved. Comfort vignette on by default in VR.
- 🎯 **Target Toss** — tin-can pyramids, swinging targets, pop-ups and a moving cart; five stages against the clock,
  combos, 1-3 stars. VR grab-and-throw; desktop hold-to-charge.
- 🛗 Moving platforms now carry a walking player.

### 📈 See how it runs on YOUR device

- 📈 **The Profiler tab** (dock ＋ menu): record *Light* (frame time, draw calls, triangles, quality — costs
  nothing) or *Detailed* (which objects, materials and shadow casters the draws went to, CPU time per phase).
  Read it on a timeline against the Quest budget (72 fps, 150 calls, 300k triangles), drag a range or click a
  frame for a tree (scene → module → object → mesh) and a ranked *Who draws most*; click a row to select the
  object. Compare two recordings; export/import `.tpprof` files.
- 🥽 **Profile the headset from the desktop**: in VR, System ▸ Profile ▸ Record / Record detailed / Stop /
  Report moment (a small "● REC" pill while recording). On the desktop, menu ▸ Live profiler watches a
  headset in your room live (~2 KB/s); Detailed asks it for a 10-s detailed recording.
- 🧾 **Always-on light recorder**: the last ~30 s of frame data with markers for scene loads, teleports, grabs,
  menus, quality changes, XR entry/exit and every stall over 100 ms (with what was happening).
- 📮 **Send performance reports** (Settings ▸ Interface, off by default; a preview build offers it once,
  production never asks): anonymous 10-s windows of frame times, draw calls and module versions — no account,
  no scene content — with a dot on the FPS counter while it is on.
- 📸 **Report this moment** (menu, and VR System ▸ Profile): the last 30 s + what your eye saw + a note,
  saved as a recording and sent when you agree.
- ⚠️ **Stale-module warning**: an installed module older than the one this release shipped with gets a toast
  and an Update row in Modules.

### 🧰 Build games from a kit

- 🧰 **The game kit** — `api.kit.*` for modules and a **Kit:** node group per piece, both from one spec:
  *rules* (grab reach, a grab veto, play bounds, jump height that every grab path obeys), *round* (intro
  countdown, time limit, pause, win/lose, results — Restart works while playing), *levels* (unlocks, stars,
  progress per device, feeds the pause-menu level picker), *score* (counted once, per-player rows, device best,
  leaderboard), *pickups* (taken once, respawn, grants, walk-into-it).
- 👾 **Entities**: *spawner* copies of a template with their own health, tags and data; *health* (damage once on
  the authority, area damage, heal, revive, regen, armour); *mover* (chase / patrol / arrive with avoidance, STUCK
  detection and recovery round walls, crowds queue at the goal, knock-back). A host leaving mid-wave hands
  everything over.
- 🗼 **Towers runs on the kit** (no behaviour change; saved stars kept). One authority decides every kit change,
  so a press seen by every peer counts once.

### ✍️ Game logic as code, seen as nodes

- ✍️ **Behaviours**: write game logic as one small JavaScript file in a Behaviour node (params, replicated state,
  event handlers, kit calls). It runs on the session's authority and its state reaches everyone; timers survive
  the host leaving; random numbers are seeded. A lint refuses code that would make peers disagree and names the line.
- 🔭 **The live node view**: *Open view* draws a behaviour as read-only nodes with live values, a glow on whatever
  just fired, timer countdowns and errors; param knobs rewrite the number in the code (one undo step) for everyone.
- 🧮 **Script node v2**: typed inputs and outputs (`return { … }`), live output values, a determinism lint.
- 📝 **Flow Code view as compact text** (2.1–2.4× shorter than JSON, lossless) with a JSON toggle.
- 🤖 **AI assistant** reads graphs as compact text (Stars Room: 4.5× less per turn), adds nodes from text, and
  creates/edits behaviours (linted before they apply).

### 🧩 Modules

- 🧹 **Modules unload completely and live**: every handler, node, menu, input claim, music, timer, listener, game
  level/setting and owned object a module registers is taken down when it is switched off, removed, updated or
  reloaded; core modules disable without a reload. New for authors: `api.onUnload`, `api.timers`, `api.listen`,
  `api.own`.
- 📦 **`api.loadModel`**: the app's own glTF loader for modules (Draco, Meshopt, KTX2 on demand), cached per file,
  automatic LODs, released with the module. Waves 2.3.0 (24 % smaller) and Dungeon Kit 2.4.0 (65 % smaller) use it.

### 🛠️ For contributors

- 🚦 **Perf budgets are a CI gate**: every game and level is held to the Quest budget (≤150 draw calls, ≤300k
  triangles, ≤2 lights, texture MB) in a headset-analogue profile — counts only; known offenders sit on a dated,
  owned allow-list (`perf/budgets.json`). `scripts/scene-lint.cjs` checks saved scenes in the author scripts and
  CI; VR-eye screenshots (`scripts/eye-shots.cjs`) render both headset eyes off-screen.
- 🗂️ The four files every change collided in are split: the module SDK (`src/lib/sdk/`, one table), the test
  debug hooks (`src/lib/debugHooks.js`), one file per template (`scripts/templates/`) and the VR controls
  (`src/lib/vr/`). No behaviour change.
- 🧪 A headless logic sim (`tests/unit/sim`) proves game rules with fake peers in milliseconds.

## 1.19.1 — New levels show up straight away 🔄

- 🔄 **The General tab, the packs list and the module gallery show what was just released.** They used to
  keep the list your browser had fetched up to a week earlier, so a device that had opened Templates
  before 1.19.0 did not see the Wizard's Tower or Market Town Square. Every list is now checked with the
  server each time (an unchanged one costs almost nothing), and noticing a new version of the app
  refreshes them even in a tab you never reloaded.
- 🧩 **Installing a module from Browse gets the version Browse shows**, not an older copy the browser kept.

## 1.19.0 — Doors that open, scenes that load, games that switch 🚪

### 🧱 New packs and levels

- 📦 **Four new packs**: **Interiors** (furniture, kitchen, bar, lights and wall trims that snap to the
  architecture walls), **Town & Market** (seamless street tiles, a fountain, stalls, a clock tower, an
  opening garden gate), **Interactive** (doors WITH their frames, gates, a portcullis, a trapdoor,
  shutters, chests, drawers, a lever, a pressure plate, an ambient banner, torch and fan) and
  **Arcane Study** (a wizard's hero props).
- 🏰 **Two new example levels** in Templates ▸ General — the **Wizard's Tower** (alchemy lab, study,
  bedchamber, a roof telescope) and **Market Town Square** (fountain, stalls, a bakery you walk into) —
  and the **Tavern Interior** rebuilt: its doors open, it is furnished from the Interiors kit and it
  stands on a street. The **Architecture shell** template is built from the kits too, with a door
  that opens.
- 🧊 **No more flicker** on kit pieces while you move around (the modular block and twelve others).

### 🚪 Things that move, only when asked

- 🚪 **Doors, lids and levers work** in Interact and Play: click (or point the VR laser, poke, or knock)
  and a door swings open with a sound, and you can walk through; click again and it shuts. Everyone in
  the session sees the same door. A sliding door can open as you walk up to it.
- 🛑 **Nothing animates by itself any more.** Placing or loading an animated model no longer starts it
  looping; only ambient pieces (a banner, a fan, a torch) move, and only in Interact/Play. The
  Animation panel can preview a clip in Edit without changing the scene. Animated pack items carry a
  small ▶ badge in the Explorer.

### 🔭 Levels of detail, like a pro tool

- 🔭 **Every pack object has LODs**, and far-away pieces draw with far fewer triangles.
- 🎚️ **Properties ▸ LOD**: a level bar whose edges you drag, Force LOD, select a level to preview and
  move it, replace a level with another object, generate levels, a "Show LOD level" overlay — and a
  LOD row in the VR properties panel.
- 🧮 **Kit levels draw far fewer calls**: every copy of a pack piece is drawn in one go (Settings ▸
  Performance ▸ Draw repeated kit pieces together) — the Tavern went from 394 to ~135 draw calls in a
  headset.

### ⏳ Scenes that load without freezing

- ⏳ **Opening and restoring big scenes no longer freezes the app**: a progress bar with Cancel, pieces
  stream in, and the autosave of a kit level is ~50× smaller (Castle Courtyard's restore on a phone
  went from a 90-second freeze to a responsive load).
- 🔁 **Opening another scene asks whether to keep the modules** the last one brought (Settings ▸ Scene:
  Ask, Keep or Unload). **Clear scene** asks too: clear the objects, or everything including the game
  setup and its modules. One game no longer leaks its music, gun, menu or spawn into the next.

### 🎮 The games

- 🙌 **Towers: two hands, two blocks** — hold a block in each hand; letting go of one never freezes
  the other.
- 📱 **Stars Room on phones**: phones start at a lighter quality (half the draw calls and render
  passes), so it no longer lags.
- 🪢 **Untangle 2.4.0**: in VR push the stick up/down to send the board or the held globe away or bring
  it closer (as with an object in Edit); the level picker and the Globe / 2D tabs show over the menu
  board.
- 🔤 **Crisper VR menus** (the game board and the wrist card render at full headset resolution) and
  the menu's **Menu / Top strip** buttons fit inside the board in every game.

### 🛠️ Editor

- 🧰 **Toolbar order**: Move, Rotate, Scale, **Interact**, **Play**, Object list, Node editor,
  Explorer, Animation. The Interact button no longer shows a red border on click or leaves two
  un-highlighted corners beside Play.
- ✋ **Edit inside a game**: every object can be moved while a game runs — a dropped body stays where
  you put it until you leave Edit. In VR, select a wall or floor first to grip it.
- 📈 **FPS and draw calls** as a setting (Settings ▸ Interface ▸ Viewport, and in VR): fps, frame
  time, draw calls (amber above 120, red above 150 — the Quest budget) and triangles.
- 🕹️ **VR stick push/pull**: holding the world with one grip, the stick sends it away or brings it
  closer, as with an object in Edit.

### 🩹 Fixes

- 🚶 In Play the walker no longer bumps into pass-through objects (grass, flowers, rugs); an open
  garden gate lets you through.
- 🚪 A door or chest from a pack saves as a reference to its pack file (a few hundred bytes instead of
  up to 1.4 MB).

### 🧩 For module makers

- `api.behavior` (list / state / trigger functional items) · `api.lod` handles gain `force(n)` and
  `levels()` · `api.claimInput('sticks')` · `addSetting({..., onLevels: true})` · `api.inScene()`
  (false while your module is left behind by a scene switch).

## 1.18.0 — Menus, levels and smooth frames in a headset 🥽

### ⏸️ Every game has a real menu

- ⏸️ **Pause any game.** Escape (or the Menu button in the corner) opens the same menu in every
  game: **Resume · Restart · Levels · Settings · How to play · Main menu**, plus Back to editor
  on a desktop. In a headset it is on the game board, and the left **X** button opens it.
- ⚙️ **Settings per game**, remembered on this device: music on/off and volume, sound effects
  on/off and volume, controller vibration, turning (snap, smooth or off, and the snap angle), a
  comfort vignette, Quality (Auto, Low, Medium, High) and **Show FPS** — a small frame counter
  on the screen, or on your wrist and top strip in VR. Games add their own rows (Stars Room:
  "Point to move stars", "Make stars with a clap"; Untangle: Globe or 2D board).
- 🗺️ **Levels in the menu.** A game that has levels shows them in the menu, on a desktop and in
  the headset (Towers' 12, Untangle's 30).

### 🥽 Pointing and moving in VR

- 🎯 **See where you point.** The controller laser is easier to see, ends in a solid dot, and the
  button under it lights up — on every game board and module menu.
- 🕹️ **The radial menu follows the thumbstick**: the sector you push towards lights up, and the
  trigger or a stick click picks it.
- 🪟 **Menus are never hidden** behind floors, pedestals or walls.
- 🌍 **Games can let you move the world.** Untangle and the Jam Room let your grips move, turn and
  scale the whole scene during the game, as in Edit (a grip on something you can hold still holds it).
- 🚀 **Teleport that stays inside.** Dungeon Realms, the Stars Room and the Jam Room let you
  teleport — onto floors only, inside the play area, never through a wall. The arc turns red where
  you cannot land. The Jam Room also lets you fly.

### 🎮 The games

- 🏗️ **Towers is a real game now**: twelve levels with planks, wedges, barrels, arches, balls and a
  heavy base, 1-3 stars a level and unlocks saved on your device. You can only grab what is close
  to you, so build steps and jump (Space, or **A** in VR); wind, a wobbling plate, an outline to
  fill and a star to deliver on top.
- 🌌 **Stars Room**: clap your hands in VR to make a new star (with a sparkle and a sound) — it
  flies and counts like the others; a setting to move stars only by touching them.
- 🪢 **Untangle**: in VR you start in front of the board, not inside it; Globe or 2D board and the
  level picker are in the headset menu; switching board keeps the level you have open, and one
  progress counts across both; the level bar sits at your waist, drawn over the scene.
- 🔫 **Waves**: the robots no longer stop and walk back to their portals when one of them is
  killed; lighter robots (a far version of each, smaller textures).
- 🏰 **Dungeon Realms** draws only the torches near you, with fewer lights in a headset.
- ⚽ **Football** drops the glass's costly see-through pass, four of its lights and both shadow
  maps; a goal's confetti follows the quality setting.

### 🩹 Found on the preview

- 🔤 **Crisp text in VR menus again.** After a heavy moment the headset could start the next VR
  session at a lower resolution, which blurred every menu's text. A headset now always renders at
  full resolution; the speed-ups below are what keep it smooth.
- ⬆️ **Games update the modules they need.** Opening a game that was made for a newer version of
  one of its modules than the one installed on your device now offers to update it (Waves on a
  headset could still be the 1.17 version, whose robots all walked back to their portals when you
  hit one).

### ⚡ Smoother frames

- ⚡ **Fixed the hitches**: the object list's module section re-read every module object every
  frame — that one cost Waves almost all of its frame time and gave Dungeon Realms a hitch every
  second. Four smaller per-frame costs are gone too.
- 🔭 **Automatic level of detail**: big models get simpler versions for the distance, built once
  and cached (Settings: "Simplify distant models").
- 🥽 **Auto quality in the headset**: a VR session starts with shadows off and steps quality down
  (and back up) by the headset's own frame rate; a game's Quality setting overrides it.

### 🧰 For authors

- `play.locomotion` gains `worldGrab`, and `teleport` is bounded by `play.bounds` (else the scene's
  content); `play.reach` limits grab distance. Configure Scene ▸ Physics ▸ Play mode.
- New nodes: **On Clap**, **Point Grab**, **Game Setting**; Spawn takes a place; a spawned copy
  answers to its template's events.
- Module SDK: `api.game.levels`, `addSetting`/`setting`, `setHelp`, `onRestart`, `api.quality`,
  `api.lod`, `api.vrPanel`, `api.locomotion`. `node scripts/perf-games.cjs` measures the seven games.
- 📦 Dependencies: three 0.186, Vite 8.3, Svelte 5.57.1, Playwright 1.63 and ten more minor updates.

## 1.17.0 — Games that look finished 🎨

### 🖐️ Dragging, clicking and selecting that do what you meant

- 🖐️ **Dragging in games no longer throws on Quest.** Every press in play logged a
  `setPointerCapture` InvalidStateError (about a hundred in one Untangle session) and leaving play
  could end in "Something went wrong": the editor's orbit controls stayed mounted in play and
  captured the pointer under a pointer lock. They stand down while you play now, and the capture
  is guarded.
- 🔀 **Edit and Interact.** A new cell at the end of the bottom bar (or the **I** key) switches
  the editor between Edit — every click selects, so every object can be moved — and Interact,
  where clicks and drags work the way they do in play (piano keys play, crates carry) without
  starting the game. Module click handlers say which modes they run in; by default a game piece
  answers in Interact and Play and an Edit click selects it.
- 👻 **Click through glass.** A see-through wall or a shell marked "Click-through in the viewport"
  (Inspector ▸ Object) no longer steals the click from what is behind it, and clicking the same
  spot again (after the double-click window) cycles down through everything under the cursor.
- 🧩 **Every module's content is in the object list.** A new "Module content" section lists the
  pieces a module builds outside the scene (the Untangle board, a piano, a dungeon) by name;
  click a row to frame it, hide it locally, or open the module's toolbox.

### 🎮 Games start when you press Start

- ▶️ **Test play.** A game no longer paints its menu over the editor with live buttons. A small
  "Game · menu" chip says the scene is a game, and ▶ Test play resets it to its menu, enters
  Play and puts the Start screen in front of you (also on the play button's right-click menu).
  The HUD editor's eye still previews the screens, inert.
- 🔁 **The round resets when the last player leaves.** Alone, leaving Play returns the game to its
  menu at once; with others, when the last player has been out for ten seconds.
- 🖱️ **Free-cursor games.** A scene can play with the real mouse cursor and no pointer lock
  (Untangle and the Jam Room do): the cursor aims, clicks fire On Click, press-drag carries. The
  editor grid no longer shows in Play.
- 💾 **Games remember things.** `api.storage` for modules and the new **Store Value** / **Stored
  Value** nodes keep a best score or your unlocked levels on this device (never shared, never
  saved into the scene). The HUD action "Save best score" wires one up.
- 🔇 **A quieter console.** The PCFSoftShadowMap deprecation, the router pushState warning and
  rapier's init warning are gone.

### 🎨 Seven games that look finished

- 🏗️ **Towers remembers your best height** — and looks finished: a sky, a tiled floor, wooden
  crates, glowing height rings, turning stars; Round over shows this round and your best.
- 🌌 **Stars Room is a space room** — a starfield behind glass, crystal stars, a start screen
  with Start round or Free play, a two-minute round, your best round saved.
- 🎸 **Jam Room is a game** — a small studio; press Start, then ▶ on the Transport, and keep the
  band going for eight bars. Played with the mouse, your best tempo saved.
- 🏟️ **Football** is a floodlit glass stadium with a live scoreboard.
- 🏰 **Dungeon Realms** is torch-lit stone under a vault, with glowing gems, animated portals and
  a Start menu you can click.
- 🌅 **Waves** is a sunset arena with a crystal tower that dims with your health, portals,
  readable enemies and hit flashes.
- 🪢 **Untangle, finished:** a real drag (press-drag-release, or click then click), a redrawn
  board, 30 levels per mode that unlock as you solve them (your progress stays on this device,
  with a Reset), and a new 3D mode — untangle the graph around a globe.
- Every game has a Start screen, Pause on **P**, and a restart.

### 🥽 Games in a headset

- 🎮 **Play in VR puts you in Interact.** A game opens in Interact in a headset: your grips grab
  and knock things instead of the world, the stick WALKS you (walls stop you, gravity holds you,
  small steps climb), and there is no flying or teleporting unless the scene allows it. The left
  **Y** button switches to Edit and back (a tick in your hand and a small wrist label say which),
  and the game can put you on its start spot. In Edit, grips move and scale the world again —
  in game scenes too.
- 👁️ **No more light helper in one eye.** Editor helpers drew into the left eye only in a
  headset. Now they are in both eyes in Edit and gone in Interact and Play — together with the
  grid, collider wireframes and selection outlines.
- 📋 **The game menu in VR.** A game's menu, pause and results screens float in front of you and
  answer your laser and trigger (or a poke); the score and timer sit on your left wrist and,
  if you like, in a strip at the top of your view.
- 🎹 **Hold the trigger and sweep.** Hold the trigger and brush across piano keys, drum steps,
  pads or buttons — each one you pass fires once.
- 🌍 **Module content follows the world.** Grab and turn the world and the Untangle board (and
  every module's content) turns with it.

### 🔊 Games that sound and feel like games

- 🔔 20 built-in game sounds, 7 music loops (quiet under the sound effects, only while you
  play), a big centred banner for moments like "GOAL!" or "Floor 3", sparkle / confetti / smoke /
  spark bursts, and controller vibration patterns (in Interact and Play only). Settings ▸ Sound
  has a "Game sounds" and a "Music" volume.
- 🧩 New Game nodes: **Announce**, **Game Sound**, **Effect Burst**, **Controller Buzz**,
  **Game Music** and the **On Grab** trigger.
- 🏗️ **Towers** tells you when your tower reaches each ring (a banner, sparkles at the ring,
  a chime), and the gold ring at the top is a fanfare with confetti. **Stars Room** sparkles where
  you hit a star and pays a coin when it lights. **The Jam Room is a VR cockpit**: stand in the
  middle and every instrument is in reach; a sweep also stomps the pedals and flips the mixer
  mutes (Music FX 0.2.0).
- ⚽ **Football plays like football**: your first touch kicks a match off, 3-2-1, GOAL! with
  confetti and a crowd, the conceding team kicks off, first to 5 or 3:00 with a golden goal;
  swing a controller through the ball to kick it; the consoles stand outside the court.
- 🏰 **Dungeon Realms is lit everywhere**, with real wall torches, footsteps, gem chimes, a
  "Floor N" banner and dungeon music; you can no longer walk through pillars, crates or chests.
- 🔫 **Waves is a VR shooter**: a gun in your hand (Blaster, Scatter, Beam), an ability on your
  grip (Shield, Slow-mo, Pulse), five levels of rigged grunts, runners and tanks walking at the
  crystal, a menu with How to play / Loadout / Options, and a Start board you shoot in a headset.
- 🪢 **Untangle** drags with a controller's trigger (laser or tip), lets you hold and turn the
  globe in one hand, and lost its drone: one sound per event and a quiet puzzle loop.

### 🧱 Kits and levels

- 🧱 Four new packs in Explorer ▸ Packs — **Modular Architecture**, **Nature & Terrain**,
  **Props & Interiors** and **Sci-fi & Modern** — over 120 pieces that snap to the 1 m grid (CC0,
  made with Meshy.ai).
- 🗺️ Three walkable example levels in Templates ▸ General: **Castle Courtyard**, **Forest
  Clearing** and **Tavern Interior**. Kit pieces are saved as references to their pack, so a
  level of 150 pieces is about 25 KB. Configure Scene ▸ Physics ▸ Play mode ▸ Spawn point.
- ↩️ Placing a kit piece is undoable (it was "too large for undo history").
- 🛠️ **Fixed:** moves made with the gizmo, Align to ground or an Explorer drop were refused by
  peers (a rotation sent with its order letters); loading a scene while the simulation runs no
  longer leaves the old physics world behind.

### 🧰 For authors

- 🧱 **Game and template defs can say more:** rounded boxes, capsules, rings, planes,
  ico/dodecahedra; spot, directional (shadows fitted to the scene) and hemisphere lights; glass,
  clearcoat, sheen and toon materials; animation and particle presets by name; click-through
  shells; custom skies with a gradient, fog and a solid ground. Games-tab cards are rendered with
  each game's own lighting.
- 🔤 **Centred HUD text is centred.** A single-line HUD text sat flush left inside its box
  whatever its alignment said.
- 🧩 SDK: `registerClickHandler(fn, {modes})`, `api.registerListedGroup(name, {label})`,
  `api.storage`, `api.editorMode()`, and `api.pointerRay()` is the crosshair ray under a pointer lock and the
  cursor's ray in a free-cursor game.

## 1.16.0 — Waves, and one world to keep 🌊

### 🎮 A new game, and a Games tab that can move again

- 🌊 **Waves — a new game on the Games tab.** Hold the goal against three waves of enemies
  walking in from the spawn pads; knock them down, the round ends when the last one falls. Two
  players plus a late joiner see the same wave, and every kill is credited to the hand that made
  it. (Needs the `health` and `waves` modules; the card offers to install them.)
- 🎮 **Seven games, not three.** The scenes and packs feeds are pinned to `format-2` / `format-1`
  refs instead of `v2` / `v1`. jsDelivr treated those as immutable version numbers, so the Games
  tab could never see a scene released after the first resolve (#230).

### 🥊 Physics that holds up with two players

- ⚖️ **Two players pressing Play at the same moment no longer start two physics simulations.**
  The lower peer id keeps the world and the other hands it over cleanly — a toast names the
  handover, and a third player watching agrees with them.
- 🥊 **Knocking a moving target works on the host too.** A body another writer was moving (a
  module walking it, a peer's stream) read as "carried" to the knock on the peer running the
  simulation, so the host's hand passed through it. The hit is now logged and shared; the shove
  alone is skipped.

### 🧹 Housekeeping

- 🧪 `open-core-m1`'s drawer-mount check had been asserting the pre-tabbed connect drawer since
  2026-07-25 and was carried as a known red ever since; it now drives the Rooms shortcut the app
  actually offers, and the suite is green. No product change.

## 1.15.1 — Knock, and a key you never typed 🔑

### 🚪 Gated cloud rooms work end to end

- 🚪 **A room with a code, or a knock with your name.** Joining a cloud room now carries what
  the room asks for: the right code lets you straight in, a wrong one is declined at once, and
  a knock shows the host *"Ada wants to join Amber Mesa"* on the approval card. (The plugin
  shipped this with 1.15.0 and fell back to the plain card until the engine could carry it.)

### ⚡ Hosted AI, zero configuration

- ⚡ **Signed in? The assistant can be set up for you.** The cloud plugin can now add a hosted
  provider to Settings ▸ AI — no key, URL or model to type. A provider you configured yourself
  always stays the selected one; the hosted row sits beside it to switch to. (Experimental —
  it appears only while our hardware is reachable.)
- ⏳ **"You are #3 in queue for the hosted AI."** The mesh-job card shows your place in the
  hosted queue while a text-to-3D job waits.

### 🧩 For plugin authors

- 🧩 **cloudApi v3.1**, all additive (no hooks-version bump): `connectToPeer(peerId, cloudMeta)`
  rides plain JSON on the join dial, `authProvider.decide(peerId, cloudMeta)` answers
  admit / deny / `{label}`, `cloudApi.dialMeta` is the probe; `api.aiPresets.{userHas, seed}`
  own one plugin-managed provider preset per domain, `api.setMeshJobStatus(fn)` is the line
  under the mesh-job card.

## 1.15.0 — Where everyone is 👥

### 👥 One session, and you can see who is in which scene (roadmap #22, the last three rounds)

- 👥 **See who is in each scene, right on the scene card.** Every scene in the Explorer shows
  who is standing in it (you included), and its menu offers **Join <name>** to travel there —
  even for a scene you have not downloaded yet. One session, scenes as tags: the invite link is
  unchanged.
- ✏️ **Rename a scene; its files follow.** Double-click the scene name in the Explorer header
  (or right-click it, or a scene card's **Rename scene…**). Every version file takes the new
  name, on every peer, and Travel nodes keep working — by name and by version. The header now
  reads `Scene [file.tpscene]`.
- 📋 **Paste a scene, get a scene.** Ctrl+C / Ctrl+V on a scene makes "Arena copy" — its own
  file, its own version history — instead of a second card for the same file.

### 🎮 Two more games on the Games tab, and Football gets its proof

- 🏰 **Dungeon Realms** — a seeded five-floor co-op crawl built from two modules: the Dungeon
  Kit generates, Realms plays. Gems, portals that unseal, a dragon's hoard at the top.
- 🧩 **Untangle** — a planar-graph puzzle on a lit board; drag the dots until nothing crosses
  and the next level appears, the same board on every peer.
- ⚽ **Football's whole match is now a test the app runs against itself** (two peers and a late
  joiner, the real scene and the real module) — a known race is recorded below.
- 🧱 Templates are read from each module's own definition, so a card and its module cannot drift.

### 🖼️ Embeds

- 🖼️ **A scene can live inside another page.** Open the app with `?embed=1` and the editor
  chrome stays hidden for the page's life, play keeps working, and a small corner link opens the
  full app. The community site's `/e/<id>` pages frame scenes with it.

### 🧰 Module SDK

- 🧰 **A module can ask where a graph fits, and listen instead of polling.** `api.flow.nodes()`
  returns node positions, `api.flow.freeRegion()` finds room for a built block, and
  `api.flow / game / peerVars.onChange()` fire once per frame when something changed.
- ↩️ **A module's node edits are undoable.** `api.flow.setNodeData` is one undo step, and
  `api.flow.setNodesData([...])` makes a whole group edit one step — the collectible manager's
  group settings use it.

### 🐞 Known

- Two players pressing Play inside the physics start-up window can both start a simulator
  (the `simulate` message has not landed yet when the second guard runs). Football's suite
  enters Play in order; a deterministic yield rule is the next ticket.

## 1.14.0 — Room for one more 🗜️

### 🗜️ Heavy models stop being a cliff (roadmap #26, the last held phase)

- 📥 **An import is weighed before it lands.** A model's real cost — triangles, draw calls and
  texture bytes — is measured against what the scene already holds, and anything heavy enough
  to hurt asks first instead of arriving and wedging the tab.
- 🗜️ **One dialog, three honest answers: Reduce, Load anyway, or Cancel.** Reduce simplifies
  the mesh on a background worker, so the window keeps drawing while it works, and a progress
  card tells you how far along it is. You are told afterwards what was reduced and by how much.
- ↩️ **A reduction you can take back.** The original file is kept for the session, so
  **Restore original model** on the object menu puts the full-detail version back — and it
  says why when it cannot, rather than being mysteriously greyed out.
- 🤖 Models an AI generates go through the same gate, because a generated mesh is as heavy as
  any other.

### ⚽ Football has a Games tab template

- ⚽ **Football is a starter you can open**, not only a toolbox recipe: the Games tab now lists
  it beside Towers and the Stars Room, built from the module's own definition so the two can
  never drift apart.

## 1.13.0 — Knock it about 🪐

### ✨ Knock things about (roadmap #24)

- 🌠 **Hit a floating object with your hand and it flies off.** In VR your hands, and on
  desktop the camera you walk with, now knock a physics object at the speed you hit it —
  the first thing a zero-g room needs and the thing grab-and-throw never covered. Configure
  Scene ▸ Physics ▸ **Knock** turns it on for a scene and sets the strength, the reach and
  the spin; it is off in every scene that does not ask for it.
- 💥 **An On Hit node** fires when something is knocked, with how hard (`speed`) and whether
  it was you (`byMe`), so a graph can burst particles in proportion or count only your own
  touches. **Who** can be narrowed to anyone / me / others.
- 🌟 **The Stars Room** — a new template in Games. Twenty-four stars and two planets float in
  a room with no gravity; knock them, watch them chime and drift, add more from the HUD, or
  press Start for a round that ends when every star is lit. Nothing to install.
- 🔄 **Someone joining a running simulation now knows it is running**, so their knocks and
  their grab work from the first second instead of after the next restart.
- 🩹 Fixed on the way: a Player Variable now reaches the node it is wired to, and a colour,
  shader-uniform or device effect keeps working on an object the physics simulation owns.

### 🎨 One scene look, and materials you can share

- 👀 **Watching someone shows you their look.** Watch a peer and you see the camera they are
  looking through, its grade, their view mode and their scene-look switches — the banner says
  when something cannot be adopted. It ends when you stop watching.
- 🌓 **Shader graphs have a Post domain**: build a post-processing effect as a node graph and
  drop it into the scene look. Ships with Posterise, Ordered dither, Edge detect (ink) and a
  graph-built Ambient occlusion.
- 🗂️ **Configure Scene ▸ Scene look** is now one section for the whole look — the post stack,
  the scene's default material and per-object shaders — with a line saying what it costs.
- 🙈 **Scene shaders can be switched off on your own screen** (Configure Scene ▸ View ▸
  Overrides), the way post already could. Nobody else's view changes.
- 🔗 **Duplicate can share a material instead of copying it** (Settings ▸ Scene ▸ Duplicate).
  A shared material carries its link through save, undo, a peer's copy and a late joiner, and
  the Material section has **Unlink** when you want your own again.

### 🧱 Modelling, windows and the node editor

- 🫱 **Proportional editing reaches your peers.** Drag a vertex with a falloff radius and the
  whole neighbourhood now arrives on every other screen (in one step, when you let go) —
  before, only the vertices you had selected moved for anybody else.
- 🔃 **Proportional rotate and scale**, not just move: the falloff blends the turn and the
  scale toward identity across the radius, so a rotation twists the surrounding surface
  instead of leaving it behind.
- 💬 Vertex slide now says why it stands down while a custom pivot is placed, instead of
  quietly doing nothing.
- 🪟 **Two windows on one screen edge.** Drop a second window onto a docked one and the edge
  splits into two stacked panels with a divider you can drag; the share is remembered per side.
- 🖱️ **Settings ▸ Input ▸ Node editor ▸ Mouse bindings** — keep Classic (left-drag pans, as
  always) or switch to Select-first, where a left drag draws a selection rectangle, dragging
  any selected node moves the whole set, and the right button pans.

### ⚽ VR Football (a module)

- 🥅 **Football** is a new game: two floating gates, one ball, red against blue, played with
  your hands. Open **Templates ▸ Games ▸ Football** for a ready-made pitch — loading it offers
  to install the Football module — or install the module from Browse and let its toolbox's
  **Build pitch** lay out the pitch, the gates and the rules in a scene of your own. Goals go
  to whoever touched the ball last, own goals land on the right sheet, and the mode decides
  when the match ends (first to N, a clock, or either). Scores, touches and own goals are per
  player, the gate lamps read from across the room, and a saved scene keeps the match log.
  Two people in one room can play it colocated.

### 🛠️ For people building on it

- 🥊 **`api.onHit(cb)` and `api.hitLog()`** — a module can react to a knock (uuid, who, how
  hard, where) or read the recent ones, which is what the football module's last-touch rule
  stands on.
- 🧩 The template author script gained one graph builder and a remap that resolves every
  object named in node data, so a game def can name objects instead of carrying uuids.

## 1.12.0 — Hold together 🛡️

### 🛡️ Connections that recover, and sessions with a size (roadmap #27 + #25)

- ⏱️ **A connection request now ends.** The pill counts down while you wait and the
  host's card shows how long someone has been waiting. After 90 seconds the request
  cancels itself and offers **Try again**, instead of sitting on *Requesting* for
  ever. Dialling someone who is not online ends the request too, rather than leaving
  it up beside a toast saying they are unreachable.
- 👥 **A session has a size.** Settings ▸ Connection ▸ **Session size** says how many
  people you expect. Past it an approval still works but warns you, and at 16 the
  approve buttons say the session is full — everyone connects to everyone, so one
  more person costs every other person bandwidth. Waiting requests are capped, and
  expired cards are dropped before live ones.
- 🔌 **The signaling link stops giving up.** Reconnection retries with a jittered
  backoff and no attempt limit, a closed peer is rebuilt rather than abandoned, and
  coming back online or returning to the tab retries immediately. The Connect pill
  shows a chip while it is retrying, so a dead link no longer looks like a dead app.
- 🧱 **One bad message can no longer kill a connection.** Everything arriving from a
  peer is shape-checked before it reaches the code that applies it, and anything
  malformed is counted and dropped instead of throwing. A peer sending repeated
  rubbish is reported once, not once per message.
- 🔁 **The editor survives a bad frame.** A throw inside the flow runtime or the
  physics step no longer ends the session: the frame is skipped, the failure is rate
  limited so one broken node cannot flood you, and the runtime can be resumed.
- 🩺 **Diagnostics you can copy.** Settings ▸ About ▸ **Copy diagnostics** puts a
  bundle on the clipboard — recent log entries, the last uncaught error and session
  details — so a problem can be reported with something in it.
- 🔁 **A runaway script no longer takes the room with it.** Script nodes run on every
  peer, every frame, so a `while (true)` in one node used to freeze everybody's tab,
  not just its author's. Every loop a script contains is now counted, and one that
  runs away stops with a *Script loop limit* badge on the node while the scene keeps
  running. A node that is merely slow — rather than infinite — is paused after it has
  spent too long in too many frames in a row, and editing its code starts it again.
- 🧯 **Safe mode.** Adding `#safe` to the app's address opens a scene with the flow
  runtime paused, so a scene whose scripts misbehave on load can still be opened,
  repaired and resumed. A restore that never completed a frame is also remembered: the
  next start offers the prompt with a warning instead of silently loading it again.
- 🧹 **Deleting gives the memory back.** Removing an object used to drop it from the
  scene and leave its geometry, materials and textures sitting on the graphics card
  until the page was closed, so a session that imported and deleted the same model ten
  times paid for ten copies. Deleting, clearing a scene and replacing an object now free
  what only that object was using — and never what something else still draws with,
  which matters because duplicates, clones and a material shared across a selection all
  point at the same resources.
- 🖥️ **A lost graphics context now says so.** When the browser takes the 3D context
  away — a driver update, a graphics reset, a phone under memory pressure — the viewport
  used to freeze silently while the rest of the app carried on answering, which reads as
  the whole thing having crashed. You get a panel explaining what happened, a button to
  save the scene (which is still intact, because it lives in the page rather than on the
  graphics card), and the view restores itself when the browser hands the context back.

### 💾 Storage that keeps your work (roadmap #27, wave 2)

- 💾 **Saving can no longer hang forever.** A database operation that is aborted or
  stops answering now fails and says so, instead of leaving the app waiting on it.
- 🪶 **Autosave stopped stuttering on big scenes.** It measures what saving actually
  costs and spaces itself out accordingly, it can no longer start a second save on top
  of the one already running, and when it cannot save at all it tells you rather than
  going quiet.
- 🕶️ **Settings keep working in Safari private mode and on a full disk.** Every
  preference now goes through one place that falls back to memory for the keys it
  cannot write, so a browser that refuses storage costs you the setting, not the app.
- 🎙️ **The microphone is given back.** Turning voice off, leaving voice mode or leaving
  a session now releases the device, so your operating system stops showing the
  recording indicator. Push-to-talk holds the device for a few seconds between presses
  on purpose — reacquiring it costs a renegotiation with every peer.

### 🚦 A scene that will not freeze you out (roadmap #26)

- 🚦 **A big scene stays responsive while it arrives.** Objects are created in slices
  rather than all at once, the viewport is refreshed once a frame instead of once per
  object, and an object list of thousands of rows draws only the rows you can see.
- 📊 **A Statistics panel, and a budget you can see.** The burger menu ▸ **Statistics**
  opens frame timings, draw calls, triangles, memory and per-message network counters.
  The object count in the status line carries a coloured dot that names whatever is over
  budget, and the numbers ride along in a diagnostics bundle.
- 🛑 **An oversized scene asks before it arrives.** A scene big enough to hurt is held at
  the door with **Open anyway / Cancel** instead of arriving and
  wedging the tab, and opening an oversized file warns you first.
- ⏸️ **A window that cannot keep up pauses instead of freezing.** A simulation that
  falls too far behind stops once, with a Resume button, and a viewport that has stopped
  drawing offers **Save now**, **Reduce** and **Resume** rather than appearing to have
  crashed.

### ⏱️ One clock, and a joiner that is told (roadmap #25 + #26, wave 3)

- ⏱️ **Everyone in a session now shares one clock.** Peers used to stamp events with
  their own machine's time, so anything comparing ages or ordering across peers was
  wrong by the difference between two computers. The session now runs on the host's
  clock, and a machine whose clock is minutes out is corrected on its first exchange.
- 🚪 **A refused join is told it was refused.** Being declined, and arriving at a session
  that is already full, now say so plainly instead of leaving you watching a request
  that never resolves.
- 🎚️ **A heavy scene gives up shadows before it gives up frames.** When a scene is too
  much for the machine, quality is reduced automatically and reversibly — starting with
  the passes that cost the most and show the least — so the room keeps moving. The
  budgets it steers by are measured on real scenes rather than estimated.

## 1.11.0 — Muscle memory ⌨️

### ⌨️ Input parity (roadmap #24, batch A)

- 🌍 **Hotkeys on every keyboard layout.** `G`, `F`, `Ctrl+Z`, WASD and every other
  letter shortcut now work on Russian, Greek, Hebrew, Arabic and CJK layouts (they
  resolve by the key's physical position), while AZERTY, Dvorak and QWERTZ keep the
  labels printed on their keys. Settings ▸ Shortcuts shows your layout's own label
  beside each letter where the browser can tell us.
- 🖱️ **A wheel that zooms on Linux.** Scrolling over the viewport is classified by
  what the device is, not how big one tick was — high-resolution wheels (Steam Deck,
  hi-res mice) dolly again, two-finger swipes still pan. Viewport menu ▸ View ▸
  **Mouse wheel** picks Zoom / Pan / Auto in one click, and Settings ▸ Controls has a
  **Wheel diagnostics** readout of the last eight wheel events for the odd machine.

### 🎯 Selection and windows (roadmap #24, batch B)

- 🔁 **1 / 2 / 3 bring the selection back.** Pressing the active mode key hides the
  gizmo and the selection, as before — and pressing any mode key again brings the same
  selection back in that mode, including a multi-select with the origin you placed
  and a face, edge or vertex pick inside Edit Mesh (the toolbox's gizmo button does
  the same).
- ⌨️ **Keyboard in the object list.** With the list focused, ↑/↓ walk the visible
  tree and select, Shift extends, → expands, ← collapses or goes to the parent,
  Home/End jump, Enter opens Properties, F2 renames, typing a name jumps to it, and
  ↓ from the search box drops you into the list.
- 🪟 **Windows keep their header.** A floating window or module toolbox can no longer
  be dragged so that its header hides under the Controls pill, the bottom band on
  touch and narrow screens, the dock, or a browser overlay — and a tall toolbox near
  the bottom scrolls its body instead.

### 🔗 Invite links (roadmap #24, batch D)

- 📋 **Paste an invite link into the open tab.** `https://…#75F41` pasted over a running
  app now dials that session without a reload. If you are already in a session it asks
  whether to leave first; your own id and the host you are with are refused with a
  message; a link that names another signaling server asks "Join … on that server?"
  and switches on the spot.
- 🔀 **Settings ▸ Connection ▸ Apply** switches the peer server without reloading and
  keeps your session id.

### 💡 Lights, helpers and origins (roadmap #24, batch E)

- 🔦 **Lights aim by rotation.** A directional or spot light shines where it points:
  turn it with the rotate gizmo and the shadow follows. "Aim at" points it once at a
  point you type or pick in the viewport. Old scenes with an aimed spot load aimed the
  same way.
- 🌅 **Lights have an origin.** Give a sun an origin and Rotate swings it around that
  point.
- 🙈 **Helpers hide in Play.** Light helpers, camera frustums and camera markers stay
  out of the game, camera previews and captures; "Show helpers in Play (debug)" brings
  them back with a DEBUG chip.
- 🎯 **Rotate about the origin you set.** Typing a rotation on a group with an origin
  turns it about that origin, a group's origin is one right-click away (Centre of
  children / World zero), and a selection has a pivot point: Median, Active object,
  Parent origin or Individual origins.

### 🖊️ UV painting (roadmap #24, batch F)

- ✍️ **Pen pressure in the UV editor.** Painting with a pen varies the stroke width
  (or, if you prefer, its opacity) with pressure; a mouse stroke is unchanged, and
  peers see the same widths live. Fast pen strokes are smoother too.
- 🩹 Fixed on the way: a pointer stroke in the UV editor painted only its first dab
  and never committed, and a peer watching a live stroke on an untextured material saw
  only its last segment.

### 📋 Explorer: Duplicate, Copy, Cut, Paste (roadmap #24, batch C)

- 📑 **Duplicate, Copy, Cut and Paste in the Explorer.** Right-click a file or a folder
  for Duplicate / Copy / Cut, right-click a folder or the background for Paste — or use
  Ctrl+D / Ctrl+C / Ctrl+X / Ctrl+V with the grid focused, on one card or a whole
  selection. A duplicate lands beside its source as "Tower copy.glb"; a cut row dims until
  you paste it. Prefabs duplicate too; packs stay read-only.
- 🪶 **A copy of a shared file costs your peers no download.** A shared file now travels as
  a row with its own identity beside its content hash, so peers who already hold the
  bytes make the copy from their own disk — ten copies, zero transfers. Deleting a copy
  removes only that copy, and editing one sends its new bytes once.
- 🗺️ **Duplicate a scene or a whole folder.** Duplicate on a scene asks for the copy's
  name (the name lives inside the file) and makes a scene of its own, with its own
  version history. Duplicate on a folder copies everything in it under a new folder —
  share the copy and peers who already hold the files get it for free. The Templates
  window's cards gained a small "save to Library" button that files a starter as a new
  scene without loading it.

## 1.10.0 — Publish, play, remix ☁️

The engine learned the moves a community needs — publish the open scene, open a
published one from a link, play it, remix it — and left every one of them switched off
until a cloud plugin asks. Without a plugin nothing changes.

### 🛠️ For people building on it

- ☁️ **The engine grew the seams a community tier plugs into** (cloudApi v3): build the
  open scene as a publishable `.tpscene` with the facts a card needs, load a published
  scene straight into the editor, read and set the camera (and recall a saved view for a
  hero shot), enter and leave play mode, mount a row under **Save** in the logo menu, and
  swap the Templates ▸ Community source. All inert without a plugin — the app behaves
  exactly as before. See `OPEN-CORE.md`.
- 🔗 **Scene links (`/?s=<id>`) are treated like invites:** the first-run welcome stands
  down so the scene you were sent is the first thing you see.
- 🏆 **Contest starters** for the first two community contests (Make a mirror, Follow the
  beat) are authored with `author-templates.cjs` like every other template.

## 1.9.0 — Plug it in 🔌

Sound stops being something a scene plays at you and becomes something you wire up.
Instruments and effects are objects you place, cables you can see are how they are
connected, and everyone in the room hears the same thing on the same beat. Plus the
first game template that ships as pure data.

### 🎛️ A music playground

- 🔌 **Cables you can see.** A device has inputs and outputs — click one, click
  another, and a wire hangs between them in the scene. Pull it out of an input to
  move it, click that input again to unplug, Escape to put it back. In VR you grab
  the cable and pull it across.
- 🎚️ **Instruments and effects are ordinary scene objects.** Place them, move them,
  group them, save them, duplicate them — a duplicated rig brings its cabling with
  it, and a saved scene carries the whole patch.
- ⏱️ **One clock the room shares.** Tempo, bars and beats are agreed across peers, so
  a pattern started on one machine lands on the beat on every other.
- 🎛️ **A Music toolbox** for device settings, presets and a mixer strip, and a
  Device section in the inspector that fans a knob across everything selected.
- 🎙️ **Record.** Capture the mic, turn a take into a sample, and bounce a looper's
  output into a file the scene carries.
- 🧩 **Four new flow nodes** — Device Param, Device Level, Transport and Note
  Trigger — so a graph can play, tune and read your rack.

> 🎵 **The instruments themselves ship as modules** (a beat lab, a pedal board, DJ
> decks, a voice rack) and are still being polished — this release is the engine,
> the cables and the toolbox they plug into. The **Jam Room** template is ready and
> will offer to install what it needs.

### 🏰 Towers

- 🎮 **The first game template that is pure data** — nothing to install, built out of
  the nodes and the HUD the editor already has.

### 🐛 Fixes

- 🖱️ **Scroll sets your fly speed in play mode again.** The editor's camera was
  quietly swallowing the wheel, so the speed never moved.
- 🔊 **Positional audio no longer hangs off a voice-chat setting.** Switching spatial
  voice off used to freeze the listener and silently break every positioned sound in
  the scene.
- 🎵 The four music nodes no longer claim to come from a module you have not
  installed.

### 🛠️ For people building on it

- 🧰 **`api.registerAudioDevice` and `api.audio`** — a module can add instruments,
  effects and their knobs, and they join the patch like anything else.
- 📦 **Explorer drops onto a module's mesh** (`registerDropHandler`), live parameter
  previews while a knob is turning, and a device kind now tells a scene which module
  it needs.
- 🌐 The templates, modules and packs feeds take a build-time override, so content
  can be tested before it is published.

## 1.8.0 — One library, many rooms 🗂️

The Explorer became shared: what you share, everyone in the session has, in the same
folders, with a recycle bin that works across peers. And the session became a set of
rooms that actually hold — a private scene stays private, an unnamed world is a place of
its own, and nothing crosses between rooms until somebody chooses to go.

### 🗂️ A library the whole session shares

- 📤 **Share a file or a folder** and every peer gets it, in the same place. Sharing a
  folder shares what you drop into it later; a per-file "not this one" is honoured.
- ⬇️ **Downloads happen by themselves** (switch it off for a metered connection), with a
  transfer log that shows per-file and overall progress.
- 🗑️ **Delete for everyone, with a recycle bin.** Deleting a shared file or folder moves
  every peer's copy to Deleted instead of destroying it. Deleted keeps the folder
  structure, so a folder comes back as a folder — into the place it came from, on every
  peer — and you can drag a file out of Deleted onto a Library folder to restore it there.
- 🧹 **"Clear the log" clears only the record** of files whose bytes are already gone;
  "Empty Deleted" remains the one that frees the disk.
- ❓ **Ask before sharing.** Add a file mid-session and a strip below the Library asks
  whether to share it, with a one-box rule for everything you add from now on.

### 📋 The Explorer as a file browser

- 📑 **A list view** with sortable, resizable, reorderable columns, remembered per view.
- 🖼️ **A real preview window**: images, sounds with a player, 3D models with a turntable
  and an animation transport, folders you can page through — several windows at once
  if you like, and a window you can fade and click through to model against.
- 💾 **Save as…** a prefab in its own format, and prefabs that are files.
- 🗄️ **Mount a saved project** beside your Library and browse it, edit it, save it back.
  A storage panel shows what is using the disk and lets you reclaim it.
- 📦 Sessions download as `.tpscene`, projects as `.tp`, and both import back.

### 🚪 Rooms that hold

- 🔒 **Edit a scene privately.** Opening a file the session has never seen asks: share
  it, or keep it on this machine. A private scene's name never leaves, peers see only
  "in a private scene", and they can ask you for it.
- 🧭 **The unnamed world is a room too.** Sharing a private scene no longer spills edits
  into a host who never saved anything, and a Join button takes you back to the
  session's world.
- 📛 **Saving names the room** — everyone standing in an untitled world takes the name.
- 🤝 **Joining is a decision, not a merge.** Connect with unsaved work and you choose:
  save it and join, dismiss it, or don't connect.
- 🔀 Diverged scene versions are merged by history and the winner is named.

### 🎛️ Controls, docks and phones

- 🧰 **The bottom dock was rebuilt** — a dock that rides above the viewport, one toggle per
  panel, the Explorer as a tab, a play-mode menu, a roster pill, and shortcuts you can
  rebind.
- 📱 **Colocation and room-scale AR**: several headsets share one physical room.
- ✨ A round of review fixes: dock tab order, mounted scenes opening into the viewport,
  toast outlines, menu icons, the Library that could not be squeezed out of the tree.

## 1.7.0 — Make a game, keep a project 🎮

The biggest release so far. You can build and play an actual game now — a HUD you
draw, logic nodes, a gamepad, a character controller — and the files behind it
finally behave like a project: named scenes you travel between, version history you
can go back through, and a session where everyone can see what exists and who is
where.

### 🎮 Games you can actually play

- 🖼️ **A HUD editor.** Draw menus, scores, bars, timers and lists on a 2D artboard
  and they render over your scene. Text, buttons, sliders, toggles, dropdowns and
  text fields; screens that show themselves at the right moment; and a HUD can belong
  to a camera, so looking through it brings its overlay.
- 🔌 **Bind a button to something in two clicks.** The Actions panel builds the nodes
  and the wiring for you — start the game, play an animation, fire an impulse, set a
  variable.
- 🧠 **The logic nodes game loops are made of** — latch, delay, sequence, once,
  counter with reset, a four-way select. Plus a real **pause** that pauses: physics
  stops, spins hold still and resume without a jump, menus keep working.
- 🎯 **A game shell**: state, rounds, outcomes and variables that every peer agrees
  on, with per-player variables for scores that are yours alone.
- 🎮 **Gamepad support**, and a **character controller as nodes** — walk, jump,
  camera follow, move speed, all authorable.
- 🏆 Collectibles, leaderboards, respawn, and a walkthrough on the docs site.

### 🗺️ Scenes, and travelling between them

- 🎬 **A scene is a file you can open, save and travel to.** Save the scene you are
  in, make another, and move between them — by hand, or with a Travel node that
  takes everybody together.
- 🕘 **Version history.** Every save keeps the one before it. Browse them, name them,
  pin them, restore one — nothing is destroyed by going back — and download the lot
  as a .zip. One card per scene instead of a shelf of look-alikes.
- 📦 **A whole project as one `.tp` file** — scenes, versions, library and all — to
  hand over or keep as a backup. Import one alongside yours, or open it to switch.

### 🗂️ The Explorer grows up

- 🧊 **Prefabs live here now**, with previews, export and the same menu everything
  else has.
- 🖱️ **Select more than one thing** — marquee, batch download, batch delete, drag
  several at once — and rename in place instead of through a browser prompt.
- 🏷️ **A Project ▸ Scene chip** beside the search says which project and scene you
  are in, and clicking the scene name takes you to its file.

### 👥 Everyone in one session

- 🌍 **Project scenes show up for every peer**, even before they hold the file —
  open one and it downloads from whoever has it. A scene somebody else creates no
  longer just fails to appear.
- 📍 **See who is in which scene**, right in the peer list. A peer in another scene
  is not drawn in your viewport and cannot be watched — with the reason on the
  button, not a dead control.
- 🚪 Rooms are simply who is where: one session, one project, several scenes.

### 📁 Files that behave

- 🧾 **A file you dragged in is yours, not the project's.** Opening one and editing
  it no longer quietly invents a project scene under a name you never chose; the
  first edit offers to save it in.
- 👯 **Importing something you already have says so** instead of silently doing
  nothing — skip it, or take a real copy. Settings ▸ Files has the rule.
- 💾 **Opening a scene over unsaved work always asks**, from the menu as well as a
  double-click, and it asks about brand-new scenes too.

### 🌄 Worlds

- ⛰️ **Procedural terrain** from a seed, and **splines** you can draw, edit forever
  and edit in VR.
- 🛣️ **Flatten** works both ways: carve a bed into the terrain along a spline, or
  drape the spline onto the ground. Pick the partner with a click.

### 🧲 Physics you can play with

- ✋ **Play mode is interact mode** — a reticle, grab, carry and throw, with the
  throw a peer sees smoothed rather than stepped.
- 🌍 Scene ground, out-of-bounds rules and the physics defaults worth having.
- 💥 **Physics nodes**: impulse, set velocity, on rest, measure, joint — and a
  **spawner** that can create bodies mid-simulation.

### 🎥 Looks

- 🎨 **A camera can carry its own look**, so switching cameras switches the grade,
  and a Set Look node can turn one on from a graph.

## 1.6.0 — Measure twice 📐

Numbers you can drag and type in your own units, copies that bring their behaviour
with them, a workspace that comes back when you ask for it, and a proper way to
select more than one thing — including on a phone.

### 📐 Units

- 📏 **Work in cm, mm, inches or feet.** Settings ▸ Scene ▸ Units picks how
  distances and angles are shown — positions, snapping steps, bevel widths,
  rotations. The scene itself is unchanged underneath; this is how you read it.
- ⌨️ **Or just type the unit.** `12cm`, `4in`, `1.5ft`, `2'`, `6"`, `90deg`,
  `1.57rad` — any numeric field takes a suffix and converts it, whichever unit is
  currently on display.

### 🖱️ One numeric field, everywhere

- 🎚️ **Drag to scrub, type to set** in node editor cards, shader nodes and the
  animation window — the same control the properties panel already had, with
  <kbd>Ctrl</kbd>/<kbd>Shift</kbd> for bigger and smaller steps and <kbd>Esc</kbd>
  to put it back.
- ↩️ **Scrubbing an animation key or a shader value is ONE undo step**, not one per
  pixel.

### 📋 Duplicate brings its behaviour

- 🧬 **A copy gets its own animation clips, object flow and shader graph.** Duplicate
  an animated, flow-driven, shader-driven object and the copy plays, runs and renders
  on its own — a copy of a shader-driven object used to come out frozen. Each carrier
  can be switched off in Settings ▸ Scene ▸ Duplicate.

### 👆 Selecting more than one thing

- 🔲 **Box-select mesh vertices, edges and faces.** Hold <kbd>Shift</kbd> or
  <kbd>Ctrl</kbd> and drag inside Edit Mesh — the same gesture that boxes objects in
  the viewport now boxes elements, in all three modes.
- 📱 **Touch tools.** Round Undo, Redo and Multi-select buttons beside the logo, on
  by default on phones. With Multi-select on, a tap ADDS to the selection and a drag
  on empty space boxes — for objects and for mesh elements, no keyboard needed.

### 🗂️ Your workspace, when you ask for it

- 🪟 **Restore brings your windows back.** Restoring a session — or loading a scene
  file — reopens the panels you had open and reselects what you had selected, and
  resumes an open Edit Mesh or Sculpt session with the elements you had picked. A
  plain page reload still starts clean.
- 🌳 **A Graphs list in the node and shader editors.** The objects that actually have
  a flow or a shader, with Scene at the root — click one to jump to its graph. Drag
  the bar under it to give the list more room.

### 🛠️ Also

- 🎨 Modules can add their own post-processing effects and shader compilers.
- 🧹 Settings descriptions read as sentences again instead of one word per line.

## 1.5.0 — Move it, properly 🎬

Animation you can trust: movements play from where the object actually is, pause
stops where you pressed it, edits show up the moment you make them, and the
channels that quietly did nothing now work.

### 🎬 Animation

- 📍 **Movements play from where the object is.** Move something after animating
  it and the clip runs from its new home instead of snapping back to where you
  first keyed it. *This changes clips you have already saved* — a door authored at
  the origin now opens wherever it stands.
- ⏸️ **Pause stops where you pressed it.** Pausing after the first loop used to
  jump to the last frame (or the first, playing backwards) and the timeline lost
  its place. Playing backwards pauses on a second press, too.
- 👀 **Edits show immediately.** Adding a channel, typing a key value, retiming or
  moving a marker re-poses the object there and then — no clicking the timeline to
  find out what changed.
- 🎨 **Recording catches colour and material edits as you make them.** With REC on,
  changing a colour or roughness in the properties panel keys it straight away
  instead of waiting until you clicked the object again.
- 🔴 **REC with no clips does the sensible thing** — the first change you make
  creates the clip, and says so.
- 🌑 **Fade, roughness and colour channels actually move.** A new track's second
  key was out of range for anything measured 0 to 1, so adding an Opacity channel
  did nothing at all.
- ✨ **Emission works, and it is yours to colour.** The glow channel had no colour
  to light up; now it takes the object's own, and the properties panel has a single
  **Emission** block — Strength and Colour — in place of the two overlapping ones.
- 🧅 **Onion skin reads as onion skin.** Ghosts sitting exactly on the object used
  to look like a second solid copy, and near-coplanar ones flickered against it.

### 🖱️ Selection

- ⌨️ **Ctrl+A** selects everything (and leaves mesh editing alone, where it still
  means "select all elements").
- 👆 **Double-click does what you choose** — open properties (the default), edit
  the mesh, select everything of the same kind, or focus and isolate.
- 🔍 **Tiny things stay clickable.** An object animated down to nothing gets a dot
  to aim at, so it can be picked in the viewport instead of only from the object
  list.

### 🧊 Bigger meshes

- 📈 **The mesh limits were measured, not guessed** — editing, unwrapping, UV
  dragging and sculpting now work on models roughly thirty times denser than
  before. Big edits still replicate; only the live preview of a gesture is kept
  local so the session stays smooth for everyone else.
- 🔧 **Edit Mesh opens on more models out of the box** (the limit moved from 1000
  to 2500 triangles, and it is still yours to raise in Settings).

### 🩹 Fixes

- 🖼️ **The edit wireframe no longer leaks into prefabs, sleeve slots, shared
  objects or imported files** — the last four paths it could be saved through.

## 1.4.0 — Move it 🎞️

An animation release. Objects can be keyframed now — real clips with a timeline,
curves and markers — the mesh tools apply and then let you tune the result, and
everything snaps to the geometry that is already there.

### 🎞️ Animation (new)

- 🎬 **Clips** — give an object named animations and keyframe its position,
  rotation, scale, visibility, colour, opacity, glow and light intensity.
- 📊 **A real timeline** — a dope sheet and a curve editor in one window: zoom,
  pan, box- or lasso-select keys, drag them, and set an A/B window to loop just
  the part you are working on.
- ✏️ **Easing you can grab** — pull the curve handles straight on the graph, or
  type the numbers.
- 🔴 **Auto-key** — switch it on and posing an object records the key for you.
- 🧅 **Onion skin** — faint ghosts of the keys either side of the playhead.
- 📌 **Markers** — name a moment in a clip and have a flow node fire when the
  playhead crosses it.
- 🎛️ **Presets** — door, drawer, elevator, turntable, pulse and blink, ready to
  drop on any object.
- 📤 **Export** — clips bake into the glTF you save.
- 🔗 **Flow nodes** — play a clip on click, react when one finishes, read its
  progress, or trigger on a marker. Everyone in the session sees the same thing
  at the same time.

### 🧰 Mesh tools that adjust

- 🎯 **Apply, then tune** — clicking bevel, loop cut or bridge does the thing
  immediately and turns the panel into a live adjust panel: change width, cuts
  or twist and watch it re-run. ✕ puts it back.
- 🎚️ **Real parameters** — bevel width in world units with an in/out shape,
  extrude each face on its own, inset depth, where a loop cut sits and which way
  it runs, bridge twist, cuts and flip, subdivide levels.
- 🎈 **Proportional editing everywhere** — vertices, edges and faces, with a ring
  on the model showing the falloff. The wheel resizes it mid-drag.
- ➕ **More operations** — extrude and subdivide edges, delete edges or vertices,
  duplicate faces, smooth a selection, triangulate, and turn triangles back into
  quads.
- 🎯 **Your own pivot** — transform a multi-selection about its centre, or drag
  the gizmo to park the pivot exactly where you want it.
- ↩️ **Undo and redo in the toolbox**, next to the tools.

### 🧲 Snapping

- 📍 **Snap to what is there** — vertices, edges, faces, surfaces or whole
  objects, with the target highlighted as you drag.
- 📐 **Align to a surface** — drop an object onto a face and let it take that
  face's angle.
- ⚓ **Pick your snap point** — click any point to snap FROM there instead of the
  object's centre.

### 🗺️ UV editor

- 🔀 **Move, rotate and scale** the map on 1 / 2 / 3, by drag, by a grab that
  follows the pointer, or with the arrow keys in exact texture pixels.
- ⌖ **A pivot you place** — drop the transform origin where you want it and drag
  it around.
- ⌨️ **Keyboard picking** — walk the points with the arrows and take them as you
  go.

### 🪟 Windows, toolbox & settings

- 🧰 **The mesh toolbox, redesigned** — element modes as tabs, the options for
  the tool you picked right under it, collapsible sections for whole-mesh work,
  and a new icon set. On a phone it becomes a bottom sheet.
- 📏 **Windows stay reachable** — no window can be sized past the screen any
  more, and double-clicking its corner resets it.
- 💾 **Pick up where you left off** — an option to restore your last scene
  automatically when the app opens.
- 🎨 **Your colours** — set the wireframe, selection outline and edit overlay
  colours.

### 🩹 Fixes

- 🖼️ **The edit wireframe is no longer saved into your scenes** — it used to be
  written into the file as a real object and come back as a permanent wireframe
  that stacked up on every save.
- ⌨️ **Tab switches element modes** while editing a mesh, so 1 / 2 / 3 stay move,
  rotate and scale like everywhere else.
- ❌ **Cancel is not a second undo** — it ends the session and restores the mesh,
  and now looks different from the undo button beside it.
- 🎙️ **Ctrl+V no longer opens the mic** — push-to-talk is a bare V hold.

## 1.3.0 — Shape it ✂️

A modelling release. The mesh tools grew up — bevel, knife, mirror, loops and
proportional editing — the app finally *remembers* your mesh's faces instead of
guessing them from triangles, and there is a whole new UV editor for laying out
and painting textures.

### ✂️ Mesh editing

- 🔷 **Edges are a real mode** — select them, walk a loop or a ring, dissolve
  them, and drag them with the gizmo like anything else. Press 1 / 2 / 3 to
  switch between vertices, edges and faces.
- 🪒 **Bevel** — round off a face, an edge or a corner, with width, segments and
  a shape control.
- 🔪 **Knife** — draw a line across the model and it cuts every face it crosses,
  with a rubber band showing where the cut will land.
- 🪞 **Symmetrize** — model one half, mirror it onto the other.
- 🎈 **Proportional editing** — move one vertex and its neighbours follow, fading
  off with distance.
- ➰ **Loops** — loop select, loop cut, grow and shrink a selection, select all,
  invert, or grab everything connected.
- 🎚️ **Vertex slide** — slide a vertex along its own edge instead of freehand.
- 🧮 **Clean-up** — recalculate normals, merge vertices by distance, and switch a
  mesh between smooth and flat shading.
- 🧩 **Quad picking** — clicking a face picks the quad you see, not one of the two
  triangles behind it.
- 🧰 **Real toolbars** — mesh edit and sculpt are proper tool palettes now: drag
  them, resize them, and read the shortcut cheat sheet next to them.
- ↩️ **Undo that fits the job** — selections undo too, a whole edit session
  collapses into one step when you finish, and Cancel puts the mesh back exactly
  as you found it.
- 👓 **Display options** — the selection outline steps out of the way while you
  edit, and the wireframe shows your quads rather than the raw triangles (the
  triangles are one toggle away).
- 🔗 **Convert to mesh** — turn a group or a whole selection into a single
  editable mesh, materials intact, in one undo step.

### 🧠 Your mesh remembers its faces

The app used to work out what a face was every time, by looking for triangles
lying flat against each other. That guess broke the moment you rotated an
extruded band, and the loop tools would quietly refuse to work. The face
structure is stored with the mesh now: the tools keep working after any edit,
and faces with more than four corners are finally a real thing.

### 🗺️ UV editor (new)

- 🧭 **A UV tab** — see how a texture wraps your model, and drag, box-select or
  lasso the points to fix it.
- 📐 **Unwrap** — box, planar, cylindrical and spherical projections, packed into
  the square for you, and it can unwrap just the faces you have selected.
- 🏝️ **Island tools** — rotate, flip, scale and fit a chunk of the map; select
  everything connected to what you picked.
- 🖌️ **Paint on the texture** — paint straight onto the model or the UV map, live
  for everyone in the session, one undo per stroke.
- 🎨 **Material slots** — a mesh can carry several materials, and you can assign
  faces to a slot and give each slot its own texture.
- 🔍 **Texture panel** — see a texture's size and cost, resize it, and switch on a
  test grid to spot stretching.

### 📦 Modules

- 🛍️ **Browse gallery** — a Browse tab in the modules manager lists everything
  published in the module gallery, one click to install.
- 🚚 **More in the gallery** — the piano, avatar, car, essentials and dungeon
  generator moved out of the app and into it, so the app starts leaner and they
  can improve on their own schedule.
- 🔁 **Live reload for authors** — point the manager at a local dev URL and your
  module reloads as you save it, disposing the old version cleanly.
- 📊 **Clearer installs** — progress, what actually landed and why something
  failed, right under the field.
- 🧱 **A world-building API** — modules can create objects, move them, set up
  physics and joints, follow a camera and read VR hands, without reaching into
  the app's internals.

### 🪄 Editing & scene

- 🎯 **The properties panel edits your whole selection** — change a colour,
  material or physics setting once and it applies to everything picked, as a
  single undo step. Values that differ show a dash.
- 📍 **Every object has its own origin** — set it to the bottom, the centre, the
  world, or place it by hand, and everything rotates and hinges around it.
- 🎞️ **FBX animations** — imported `.fbx` clips play, and an `.obj` picks up its
  `.mtl` materials.
- ⚡ **Faster picking** — clicking around a heavy scene is noticeably quicker.
- 🗂️ **Templates** — start from a ready-made scene: general starters, worked
  examples, and a community tab.
- ⚙️ **Settings, reorganised** — the overgrown Scene section split into Interface,
  Controls and Scene, and the search box has a clear button.

### 🌐 Sessions

- 👥 **Bigger sessions hold together** — everyone now really connects to everyone
  in a busy room (past five or so peers, some links used to be dropped while they
  were still forming).
- 🩹 **Blips heal** — a peer who drops for a moment reconnects instead of being
  torn out of the session, and a disconnect no longer frees other people's locks.

### 🧹 Fixes & housekeeping

- 💾 Saving a scene no longer kills its animations — imported clips and animations
  you authored both come back.
- 🖼️ Editing a textured model keeps its texture mapping, and painting an imported
  model no longer mirrors or untiles its texture.
- ↪️ Redo puts a created object back where you placed it, not at the world centre.
- 🧰 Under the hood: Vite 8 and a dependency refresh.

## 1.2.0 — Make it real 🔨

The biggest release since 1.0: physics you can shape, cameras you can frame,
notes you can actually read, and an assistant that builds behaviour instead of
just objects.

### 🧱 Physics & colliders

- 🧊 **Colliders v2** — pick a collision shape per object (or let it infer one
  from the geometry), see it as a wireframe, and change it **while the simulation
  runs** — joints and momentum survive the swap.
- 🚪 **Sensors** — mark a collider as a trigger volume: things pass through it and
  your flow gets Enter/Exit events.
- 🧪 **Materials & gravity** — ice, rubber, wood and metal presets, per-axis
  freeze, and a scene-wide gravity setting.
- 🔗 **Custom colliders** — hand-build a collision hull with the real mesh tools,
  in several separate pieces if the object needs it.
- 🎛️ **Physics nodes** — mass, bounciness, friction, angular velocity, motors,
  collider overrides, velocity readouts and impact/enter/exit events.

### ✂️ Modelling

- 🔺 **Edit Mesh Pro** — pick by face, triangle, connected shell **or the whole
  object**, then subdivide, flip, weld or bridge. Bridging two faces builds a
  watertight connector.
- 🖌️ **Sculpt any mesh** — the terrain brush now works on everything: raise,
  lower, smooth and flatten along the surface.
- 🧰 **Floating toolbars** — mesh edit and sculpt became draggable windows with
  keyboard shortcuts, and both show a contrast wireframe while you work.

### 🎥 Cameras

- 📸 **Camera objects** — place a camera in the scene, look through it, and frame
  a shot with letterbox guides.
- 🖼️ **Picture-in-picture** — watch a camera's view in a small window while you
  keep editing from your own viewpoint.

### 📝 Scene notes

- 🏷️ **Notes have substance** — a name, a description, a colour, a label and a pin
  shape, grouped by label in the notes drawer with arrows to walk through them.
- 📍 **Markers that behave** — a marker is never sliced in half by geometry again:
  it sits beside its exact spot on a thin leader line, dims when it is genuinely
  behind something, and crowded pins collapse into one badge that spreads out when
  you click it.
- 🎬 **Save a viewpoint** — store the camera framing with a note, and optionally
  let the camera **ride the note** as its object moves (Esc lets go).

### 🤖 Assistant

- 🧠 **It builds behaviour now** — the assistant can wire flow nodes, and with the
  physics tools switched on it can set up bodies, joints and simulations.

### 🧭 Interface

- 🗂️ **Context menus, redesigned** — grouped sections, icons, shortcut hints, and
  type-to-filter on the long ones.
- 🔢 **One number field everywhere** — drag to scrub, type with live updates, arrow
  keys step (hold Ctrl or Shift for bigger jumps).
- 🔔 **Calmer notifications** — one toast stack with an informational style, and
  the first-run and restore prompts now live in it like everything else.
- 📱 **Install it** — theprototype.app can be added to your home screen and
  launches standalone.
- ⭐ **Stars** — the welcome card shows the project's GitHub star count.
- ⌨️ **Menus by keyboard** — arrow through them, search them, and jump straight
  into a settings section from a link.

### 🥽 VR

- 🎒 **Sleeve palette** — a strip of ghost primitives on your forearm: drag one
  off, size it with the stick, drop it in the scene. Your own prefabs can live
  there too. (Off by default, in Settings ▸ VR.)

### 🧹 Fixes & housekeeping

- 🖱️ Shift-click multi-select, the gizmo after an inset or extrude, and dragging a
  whole shell all behave again.
- 🎨 The colour pickers apply colours again, with hex/RGB/HSV entry.
- 💾 Notes survive a reload, and a restored scene keeps its notes and flows.
- 📵 Ambient occlusion no longer starts on phones, where some drivers freeze the
  viewport with it — and the "old browser" notice now reads your real version.
- 👁️ Object-list rows show their eye / properties / delete buttons on hover again,
  and on a touch screen they stay visible — with a long press for the row menu.
- 📱 Dragging a window off the edge no longer drags the Connect bar, profile button
  and corner buttons along with it.
- ⌨️ On a phone the "+" menu and Settings search no longer pop the on-screen
  keyboard — a real (Bluetooth) keyboard still types straight into the filter, and
  Settings search filters again.
- 🎨 Opening Configure Scene no longer repaints a freshly added object.
- 🧰 Under the hood: three.js 0.185, Threlte stable, a rewritten flow editor
  (xyflow 1.x), Tailwind 4 with native dialogs, Vite 7 and Node 24.

## 1.1.0 — A sharper coat of paint 🎨

- ✒️ **New icon system** — crisp SVG icons (Lucide) everywhere, with meaningful
  colors: amber folders, tinted file types, red for anything destructive. Every
  theme (including 8-bit and your custom ones) controls the palette.
- 🖐️ **Trackpad navigation** — two-finger swipes pan the camera, pinch zooms,
  and the page itself never zooms by accident. Direction, pan and pinch are all
  configurable in Settings.
- ⏳ **Loading feedback** — dropping a pack model shows a loading toast, pack
  lists show a spinner on first open (no more stale flashes), and attribution
  opens instantly.
- ▶️ **Play button polish** — cleaner look, whole-button hover, and its
  neighbors no longer lose clicks to it.

## 1.0.1 — Going public 🌍

The engine is now open source (MIT): [github.com/theprototype-app/core](https://github.com/theprototype-app/core).
Star it, fork it, break it — bug reports and modules welcome.

- 📜 **Community files** — a contributing guide, code of conduct and security
  policy now ship with the repo.
- 🤖 **Agent-ready docs** — llms.txt links the public repository, README and
  module guide, so your coding agent can find its way around.
- 🏷️ Package metadata cleanup (name, license, repository).

## 1.0.0 — First release 🎉

The first tagged release. Everything below is in the box.

### 🧊 Build in 3D, together

- **Peer-to-peer sessions** — share a peer ID, approve the request, and everything
  you do shows up for everyone. No server holds your scene.
- **Objects & materials** — primitives, imports (`.glb/.gltf/.obj/.stl/.fbx`),
  groups, duplicate, snapping, measuring, per-object locks and multi-select.
- **Mesh & face editing** — push vertices, extrude/inset/move faces, and sculpt
  terrain with brush tools. Topology edits replicate as full geometry snapshots.
- **Voice chat & pings** — spatial voice, chat, cursors, ping markers and
  annotations so you can point at things while you talk.

### 🕹️ Make it move

- **Flow editor** — a node graph that drives the scene: events, effects, physics,
  sound, scripts. Every object can carry **its own graph**, and object flows can be
  embedded in the scene graph as nodes.
- **Physics** — rapier bodies, joints (weld/hinge with motors), drag & throw, and a
  simulation HUD. Flow-animated objects become kinematic bodies automatically.
- **Modules** — loadable play content with a documented SDK. Ships with a dungeon
  generator, piano, pong, a drivable car, avatars and clickable essentials.

### 🥽 VR

Full WebXR editing: hands **and** controllers, teleport/fly locomotion, grip-grab
world panning, a radial menu, follower panels you can grab and pose, a laser
keyboard, and in-headset mesh editing.

### 🤖 AI (bring your own key)

- **Scene assistant** — an OpenAI-compatible chat that can actually build: create,
  move, style and wire up objects, with one-click undo for a whole batch.
- **Text to 3D** — generate meshes through ComfyUI/TRELLIS or Meshy and drop them
  straight into the scene.

Both are opt-in and configured in **Settings ▸ AI** — nothing is sent anywhere
until you add an endpoint.

### 📦 Assets & files

- **Explorer** — a local asset library (IndexedDB) with folders, thumbnails,
  content-hash dedupe, 3D previews and drag-out placement.
- **Packs** — built-in asset packs, plus any pack from a `.zip` or a URL.
- **`.tpscene`** — the scene format: objects, flow graphs, annotations, joints and
  the assets they use, in one file. Autosave keeps a local snapshot too.

### 🎨 The app itself

Themes, camera bookmarks, view modes (shaded / AO / wireframe), a notification
centre, floating dockable windows, keyboard shortcuts you can look up, and a
responsive layout that works down to a phone.
