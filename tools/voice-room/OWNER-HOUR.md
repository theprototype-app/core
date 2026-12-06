# Hands-free room test: your hour

One page. The lab page plays the assistant's voice through the page's own audio, listens like hands-free will
(half-duplex), measures, and lets you tick what felt right. Nothing leaves the device until you press **Download**.

## Before (5 min)

1. On the Mac: `cd tools/voice-room && npm ci && npm run serve`. It prints `https://<mac address>:8443/`.
   (Any static https host works too: the page is the `lab/` folder, nothing else.)
2. Open that address on each device. The certificate is the dev one: choose **Advanced -> Proceed** once per device.
3. Bring: laptop, HONOR phone, an iPhone, the Quest, a Bluetooth speaker, wired and Bluetooth headphones.
   A TV or music you can switch on. Two other people for the last 10 minutes.

## On each device (about 10 min each)

Card numbers match the page.

1. **This device.** Type its name, pick where the sound comes out, pick the language. Press **Open microphone**
   and allow it. Wait 4 seconds before the next card (the page measures the room first).
2. **Quiet room.** Start, say nothing for 30 s.
3. **Echo and tail.** Start, say nothing; three short replies play. Tick how they sounded
   (on the iPhone this is the main question: clear, too quiet, or in the earpiece).
4. **System voice.** Start, say nothing. Tick if you heard it. Once per browser is enough.
5. **Talk.** Start. Say the listed phrases one at a time, as to the assistant; wait for each answer.
   Under each turn tick **felt right / cut me off / too slow / it heard itself**.
   Once: press **Stop speech** (or tap the blue line, or Esc) in the middle of an answer.
   Once: tick "ending in and..." and say the phrase with the pause in it.
   If you miss a beep when it listens again, tick the beep box and do two more turns.
6. **Headphones.** With headphones on: Start, and say "stop" mid-answer about five times; tick each stop.
   Then **Silent minute**: say nothing for 60 s. On speakers (laptop, phone, Quest): only the Silent minute.
7. **Download results.** The file is `hf-room-<device>-<time>.json`.

Change only the output between runs on the same device (e.g. laptop speakers, then Bluetooth speaker, then
headphones): pick it in card 1 and repeat cards 3, 5 and 6. No need to reopen the microphone.

## Suggested order (60 min)

| Min | Device | Outputs |
|---|---|---|
| 0-12 | laptop (Chrome) | speakers, Bluetooth speaker, wired headphones |
| 12-24 | HONOR phone (Chrome) | phone speaker, Bluetooth headphones |
| 24-32 | iPhone (Safari) | phone speaker (card 3 tick matters most) |
| 32-42 | Quest browser | Quest speakers (cards 2, 3, 5, silent minute) |
| 42-50 | laptop, TV on | tick "TV on": cards 2 and 5 again |
| 50-60 | laptop, three people | set People to 3; card 5 while the others talk in the room; tick "it heard itself" if a turn came from them |

When the HONOR phone is done: `~/.local/bin/honor-screen off` (leaves it in Do Not Disturb).

## After

Put the downloaded files in `tools/voice-room/results/` (git-ignored) (AirDrop, Telegram, mail: any way).
Then `node tools/summarize.mjs results/*.json > results/tables.md`; the tables go into `PHASE0-RESULTS.md`.
The page also keeps the results on the device (a reload loses nothing); **Clear all** wipes them.

Numbers you can change (card 1, "Numbers"): leave them unless something feels clearly wrong; the file records
whatever was used.
