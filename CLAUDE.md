# Ogni: notes for Claude Code

Read `README.md`, `STATUS.md` and `docs/TEST_PLAN.ru.md` first.

## What this is
An mgu Store app for a BMW with iDrive 7 (MGU): light shows on the car's own exterior lights (body controller light
functions, headlamp LED channels, rear light modules) over the head unit's diagnostic transport (TASU), a phone remote
(app-side HTTP server + the root tool `native/ogni-net`, which opens TCP 18930 on `wlan_bridge` only while the app
answers), and the headlamps' welcome light (read, kept, shown, changed, exported; never written).
Built for the owner's G05 X5 2019 (I-Step 07/2020, rooted). The owner's other project, Neskuchno, is a separate repo
with a read-only rule; Ogni is separate because it writes lamp requests.

## Honest status
Built and tested on the bench only. Never write "works" about the car: "passes on the bench", or exactly what the car showed.

## Hard rules (do not relax without the owner's say-so)
- `catalog.permitted()` is the only gate for what leaves the app; `uds.js` checks it on every request. Never widen it to
  coding writes (`2E 3xxx`), session 0x41, `27`, `11`, `14`, `28`, `2F` or units other than the light units.
- Ogni never writes coding. The welcome light is exported for BimmerCode / E-Sys.
- Every lamp request has a finite time in the unit (functions <= 2 s, FLM/RLM <= 5 s). A run always ends with the
  lamps off and `10 01`, and writes / clears the run marker (`runner.js`).
- The headlamp hold (0.4.0, the owner's ask of 2026-12-04: low beam on, three high beam flashes left, three right):
  `31 01 3000` to an FLM01 / FLE headlamp with exactly the channel values just read (`22 D667` / `22 D631`), never
  higher, at most 1500 mA / 100 % per channel in `permitted()`; let go with `31 02 3000` and `10 01`. It has no timer
  of its own: it ends when the headlamp leaves the extended session (by itself, seconds after the last request, if
  the app stops). Parked shows only, never in track mode.
- Lighting needs the Guard: allowed setting, P, a fresh speed of 0, the link, no Stop all. Reads (scan, welcome) do not.
- Track mode (owner's decision, 2026-12-03: the car is a track car) is the only way a show runs while driving: off at every
  start, disclaimer accepted each time, `catalog.TRACK_LAMPS` only (high beam, fog, cornering lights), re-enforced in
  `runner.play`. Never add headlamp LED channels, low beam, side / daytime lights, brake lights, indicators, hazard, rear
  fog or reversing lights to it, and never drop the disclaimer or the reset at start. A park show must still stop when
  the car moves. Lamp tests stay parked-only.
- Head unit runs Node 8.16.2: ES2017 only (`test/syntax.test.js`).
- The kit in `kit/` is the MIT MGU App Kit, unchanged (kit/UPSTREAM). No GPL code in this repo; facts only from GPL
  projects. Keep personal names out of repo files (LICENSE says "Ogni authors").
- Never ship a bench build (`tools/bench_build.sh` uses a stub SDK). Do not commit or push unless asked.

## Commands
```
node test/run_all.js
OGNI_ESLINT=<eslint 8 binary> node test/run_all.js
sh tools/bench_build.sh <dir> && node tools/preview_states.js <dir>/dist/ogni <out>
node tools/make_icon.js
```

## Working with the owner
Russian speaker, reads on a phone: reply in Russian, short, lead with the answer, say plainly what is untested.
Visual quality matters.
