# THUMBTOP GP

**THUMBTOP GP** is a slot-car racing game for your table, played inside a Reddit post. Tap, slide and race a tiny car around a real Formula 1 circuit, set fastest laps, and unlock new tracks and cars by racing each day.

The app is built on **Devvit Web** (Reddit's developer platform). The game runs in a web view inside Reddit. The server stores progress and leaderboards in Reddit-hosted Redis.

## What you get

- **Real circuits.** The Classic Figure-8 is always open. There are also 40 real Formula 1 circuits, one for each day in the calendar.
- **A track of the day.** Every player gets the same circuit each UTC day. Reddit posts it automatically.
- **A world record per circuit.** The fastest lap ever set on a circuit is one record shared by every subreddit. It drives the in-race **RECORD** line, the ghost you race against and the **WORLD** tab of the leaderboard; each subreddit also keeps its own **THIS SUB** list.
- **Fastest-lap posts.** When someone sets a new fastest lap on a circuit, the app posts it in the subreddit with the circuit art. Other players can tap **CHALLENGE IT!** to race that circuit.
- **Flairs.** Posts this app creates get a coloured flair — 🏁 Daily Circuit, ⏱️ Lap Record or ⚔️ Challenge — and a player who sets a new #1 earns 👑 Lap Record Holder, or ⚔️ Challenge Winner for beating a challenge. Both can be turned off in the subreddit settings.
- **Unlocks that stay.** Nothing is ever taken away.
- **A garage.** Cars unlock as you race on more days.
- **Phone and desktop controls.** Touch, mouse, keyboard and gamepad all work, plus a light corner vibration on phones that support it.

## How to play

### Start a race

1. Open the post and tap **Play**.
2. On the title screen, pick a circuit with the arrows (or swipe the circuit row, or use the left and right arrow keys on a computer).
3. Pick a play mode:
   - **SOLO**: a time trial. You race alone, and your laps are timed.
   - **VS AI**: race a computer rival. Pick the rival from the three choices below.
4. Pick the race length, which follows the mode you chose:
   - **SOLO** races **QUALI** — a timed run with no lap limit; every new session best is saved to the boards.
   - **VS AI** races **3**, **5** or **10** laps; QUALI is not offered against a rival.
5. Tap **START RACE**. A countdown starts, then go.

Circuits you have not unlocked yet show a padlock. You can browse them and see their layout, but you cannot race them until you unlock them.

### Drive

- **Throttle.** Hold **Space** or **Up Arrow**. On a touch screen or with a mouse, slide your finger or pointer up and down anywhere on the screen. Low on the screen is slow. High is full throttle. On phones, the **GAS** pad on the right is full throttle while held.
- **Grip.** The bar at the edge of the screen shows your throttle. It turns amber and then red when you are close to the speed where your car leaves the slot. Ease off before a bend.
- **Corner vibration.** On a phone whose browser supports the Vibration API (Android and Chrome; iOS Safari does not), the game gives a 20 ms pulse when you open the throttle in a corner, and another while you hold it at the grip limit — at most one every 0.45 seconds. Leaving the slot gives a longer buzz. It is the player's own car only, and never during a replay.
- **Derailing.** If you take a bend too fast, your car leaves the slot. It waits about 1.5 seconds and then goes back onto the slot. A lap with a derail still counts for the leaderboard, but the clean best is shown on the results card.
- **Changing lanes.** Press **X**, or tap the lane button on a phone. A dashed connector shows the lane you are moving into.
- **Next corner.** The arrow at the top of the screen shows the next bend. Tap the arrow button to hide it or show it again.
- **Find your car.** Press **I**, or tap the big arrow button on a phone, to show a yellow arrow above your car.

### Cameras

- **OVERVIEW**: the whole circuit, fitted to the screen.
- **TV**: trackside camera views.
- **FOLLOW**: a chase camera behind your car.
- **FREE**: move the camera yourself. Right-drag or two-finger drag rotates. The mouse wheel or a pinch zooms. Middle-drag or Shift-drag pans.
- Press **C** to cycle the main cameras. On a phone, tap the camera button.

### Finish and results

After the last lap, a results card shows your lap count, your best lap and the total time — and in a GP race, your finishing place and the world record. If you unlock something, a line appears on the card.

### Quick start: challenges

**Taking one — about ten seconds:**

1. Open a fastest-lap or challenge post in the feed and tap **CHALLENGE IT!**.
2. The game opens on that circuit in QUALI, with the start button reading **CHALLENGE**.
3. Tap it. Your run starts beside a ghost car — the lap you have to beat.
4. Beat the lap and a **CHALLENGE BEATEN** banner appears. The QUALI menu then offers **POST WIN**.

**Throwing one:**

1. Pick **SOLO** and **QUALI** on any circuit you have unlocked, then race two laps.
2. The QUALI menu opens with your session best. Tap **POST CHALLENGE** to publish that lap as a challenge anyone can tap.
3. While you wait, your own lap keeps racing as a ghost against whoever accepts.

Both buttons only appear when the subreddit's moderators allow challenge posts; otherwise the menu says so instead.

## Unlocks

- **Circuits.** The first race you finish on a day unlocks that day's circuit for good. Missing days does not lock anything again.
- **Cars.** The first three cars in the garage are open from the start. Each day you race adds one more car, up to all nine. Unlocks are permanent.
- **Challenges.** When a fastest-lap post is opened, tap **CHALLENGE IT!** to unlock that circuit for good and start a QUALI run on it straight away.

## Controls

| Action | Keyboard and mouse | Gamepad |
| --- | --- | --- |
| Throttle | Hold Space or Up Arrow, or drag up and down | RT (analog) or A (full) |
| Lane change | X | |
| Camera | C | |
| Find your car | I | |
| Previous and next track (title screen) | Left and Right arrows, or 1 to 9 keys, or [ and ] | |
| Sound on and off | M | Y |
| Day and night (title screen) | N | |
| Back to the menu | Esc | |
| Start race (title screen) | Enter | Start |
| Reset car | | B |

On phones, the controls are on the screen: the throttle gauge, the GAS pad, the limiter on the gauge, the camera, lane, next-corner arrow and big-arrow buttons, and the sound and leaderboard buttons.

## Circuits and the calendar

The Classic Figure-8 is always open. The 40 real F1 circuits come in calendar order, one per UTC day. Each circuit has its own name and city. The circuit geometry comes from the open [bacinger/f1-circuits](https://github.com/bacinger/f1-circuits) data, as noted in the project.

## Leaderboards and the world record

The leaderboard has two tabs:

- **THIS SUB** — the fastest laps set in this subreddit on the circuit on the table, top 10. Stored per installation, so each community keeps its own list, and a moderator's **Wipe records** clears only this one.
- **WORLD** — the world record for that circuit: a single holder, identical in every subreddit.

The world record lives on one Reddit wiki page of a hub subreddit rather than in Redis, because Devvit Redis is scoped to a single installation. Each installation reads it on demand and caches it for five minutes, and it is what the in-race **RECORD** line, the record ghost and the `ALL TIME RECORD` banner all follow.

What that means in practice:

- A record set in one subreddit appears in every other one within a few minutes.
- Wiping a subreddit's records clears that subreddit's board but leaves the world record alone.
- Until a circuit's first world record exists, everything falls back to the subreddit's own board — identical to how the app behaved before.
- The daily board is still stored per subreddit; it is simply no longer a tab.

## Reddit posts and moderators

- **Daily post.** A scheduled job posts "Circuit unlocks today" each day at 12:00 UTC, with that day's circuit art.
- **Fastest-lap posts.** When a new fastest lap is set, the app posts it with the lap time (for example "12.345 secs") and the player's name.
- **Challenge posts.** A player's best QUALI lap can be posted as a challenge, and a player who beats a challenge can post the win.
- **Flairs.** Posts this app creates carry a coloured flair — 🏁 Daily Circuit, ⏱️ Lap Record or ⚔️ Challenge — created per subreddit on first use. Record holders earn the 👑 Lap Record Holder user flair, and a challenge win earns ⚔️ Challenge Winner. All of it is controlled by the settings below.

### Subreddit settings

Every subreddit that installs the app configures it independently in **Mod Tools -> Installed Apps**. The posting defaults are the app's original behaviour, so an untouched install posts exactly as before.

| Setting | Default | What it does |
| --- | --- | --- |
| Daily Track Notifications | on | Posts the daily circuit to the feed. When off, the scheduled job skips the day cleanly and does not mark it as posted, so turning it back on later the same day still posts. |
| Track Record Posts | on | Creates the fastest-lap post when a player sets a new record. When off, the record, the boards and the challenge ghost are still saved — only the feed post is skipped. |
| User Challenge Posts | on | Lets players publish challenge and challenge-won posts. When off, the QUALI menu hides **POST CHALLENGE** and **POST WIN** and shows "Challenge posts disabled by subreddit moderators.", the API refuses both with 403, and accepting an existing challenge post still works. |
| Auto-Pin Daily Circuit | off | Pins the new daily circuit post (sticky slot 1) and unpins the previous one the app pinned. A pin failure is logged and never fails the post itself. |
| Enable Flairs | on | Adds a coloured flair to the posts this app creates and a flair to players who earn one. When off, no flair is created or awarded at all — the Post Flair Template ID is ignored too. |
| Post Flair Template ID | *(empty)* | Optional flair template ID used for **every** post instead of the automatic flairs. Leave it empty and the app reuses or creates three templates per subreddit: 🏁 Daily Circuit (blue), ⏱️ Lap Record (red), ⚔️ Challenge (orange). |
| Overwrite User Flair | off | By default a player who already has a user flair keeps it. Turn on to replace it with 👑 Lap Record Holder (new all-time #1) or ⚔️ Challenge Winner (challenge win). The crown is never downgraded by a challenge win. |

Flair templates are looked up or created per subreddit and cached in that installation's Redis — no subreddit-specific IDs are hardcoded. If a subreddit has link flairs disabled, or the app lacks the flair permission, the post falls back to plain flair text and score saving is never affected.

Racing, unlocking, ghost laps and challenge acceptance behave the same in every subreddit — only posting and flairs are gated by the settings above.

### Moderator menu

From the subreddit's mod menu, moderators can:

- create a new post for the app,
- **Post Daily Circuit Now** — posts today's circuit immediately, even when Daily Track Notifications is off (it also pins the post when Auto-Pin Daily Circuit is on),
- simulate the circuit two days ahead (for testing),
- wipe all records in the subreddit.

On a post made by the app, the post's menu adds:

- **Post Track of the Day** — opens a form that posts today's circuit to the feed, with an optional **Pin it** toggle (default off). It is manual, so it works even when Daily Track Notifications is off.
- **Reset Track Record (This Post)** — clears the all-time board, the record flag and the ghost of that post's circuit, so a glitched lap stops reading as the record. Boards are stored per circuit, not per post, so every post on that circuit shows the reset record afterwards; player progress and the daily boards are untouched. The **world** record is a separate thing and is not affected — while one exists, the RECORD line keeps showing it.

## Data the app stores

The app stores only what it needs to run the game:
- your Reddit username,
- your progress (the days you have raced, the circuits and cars you have unlocked, and your chosen car),
- your best lap times on each circuit, on the daily and all-time boards,
- the world record for each circuit — holder, time and ghost — on one wiki page of the hub subreddit, so every installation can read the same record.

The app does not store email addresses or other personal details. See the project's privacy policy once it is published.

## Technology

- **Client:** TypeScript and JavaScript, [Three.js](https://threejs.org/) for 3D, and [Vite](https://vite.dev/) for the build. Sounds are made in code with the Web Audio API.
- **Server:** [Hono](https://hono.dev/) routes running on Devvit's serverless runtime, with [Redis](https://developers.reddit.com/docs/capabilities/redis) for storage and Devvit's Reddit API for posting.
- **Shared rules:** `src/shared/` holds the rules that both sides use (circuits, days, unlocks, lap checks).

## Project layout

- `src/client/` is the web view: the game (`game/`), the splash screen shown in the feed (`splash.*`) and the game page (`game.html`).
- `src/server/` is the server: the routes for progress, leaderboards, finishes, challenges, cars and the daily and moderator posts, plus `core/` with the post helper (`core/post.ts`), the per-subreddit settings reader (`core/settings.ts`), the automatic flairs (`core/flairs.ts`) and the world-record store (`core/records.ts`).
- `src/shared/` holds the shared rules, types and circuit names, with unit tests in `game.test.ts`.
- `public/` holds the logo, circuit art (`circuits/` and `circuits-record/`), models and sounds.
- `scripts/` holds `ship.sh` (checks and draft uploads) and `make-circuit-art.py` (renders the post art).
- `devvit.json` is the Devvit configuration: entry points, menu items, the daily scheduler, the per-subreddit settings and the development subreddit.
- `AGENTS.md` holds the project's coding rules for this codebase.

## Getting started

You need Node 22 (see `.nvmrc`), and a Reddit account that is a moderator of a development subreddit.

```bash
npm install
npm run login        # log the Devvit CLI into Reddit
npm run dev          # the playtest: rebuilds and uploads a draft on every save
```

Open the playtest link that `npm run dev` prints, and refresh it to see new versions.

## Commands

- `npm run dev`: starts the playtest. It rebuilds and uploads a draft each time you save a file.
- `npm run build`: builds the client and the server.
- `npm run test:types`: checks the TypeScript types.
- `npm run lint`: runs the linter on the TypeScript code.
- `npm run test:unit`: runs the unit tests in `src/`.
- `npm run deploy`: runs the type check and lint, then uploads a draft version.
- `scripts/ship.sh --check`: types, lint, unit tests and a build, without uploading.
- `scripts/ship.sh`: the same checks, then a draft upload.
- `npm run launch`: publishes the app for review. Do not run this unless you intend to publish.
- `python3 scripts/make-circuit-art.py`: regenerates the post art for every circuit (needs Pillow).

## Credits

- **Car models.** Three of the garage's car models come from the Kenney Car Kit (CC0).
- **Sounds.** The pot-pot horn comes from the author's own CursedGP project. The CursedGP project is owned by the author of THUMBTOP GP.
- **Circuit data.** The F1 circuit shapes come from [bacinger/f1-circuits](https://github.com/bacinger/f1-circuits).

## Licence

See the `LICENSE` file in this repository.
