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
  coding writes (`2E 3xxx`), session 0x41, `27`, `11`, `14`, `28`, any `2F` but the
  two high beam outputs below, or units other than the light units.
- Ogni never writes coding. The welcome light is exported for BimmerCode / E-Sys.
- Every lamp request has a finite time in the unit (functions <= 2 s, FLM/RLM <= 5 s); the headlamp hold and the two
  outputs below are the only exceptions. A run always ends with the lamps off and `10 01`, and writes / clears the run
  marker (`runner.js`).
- The body controller's outputs for the left and the right high beam (0.6.0, the owner's word of 2026-12-29: "Разрешаю",
  asked whether Ogni may switch the left and the right high beam separately through the body controller): `2F E3B5` on a
  BDC_G05 only, outputs 07 and 08 only, on (`03 <output> 01`) and given back (`00 <output> 00`); no other output, no
  forcing one off. The unit does not time them: each flash is given back at once and asked again until confirmed, no
  confirmation ends the show and the session, the guard is asked right before each one goes on, and the marker names
  them for `recover()`. Parked only (shows and lamp tests), never in track mode, never in an effect's own lamps. A first
  flash nobody has seen lit is checked with `22 E3B9`.
- The headlamp hold (0.4.0, the owner's ask of 2026-12-04: low beam on, three high beam flashes left, three right):
  `31 01 3000` to an FLM01 / FLE headlamp with exactly the channel values just read (`22 D667` / `22 D631`), never
  higher, at most 1500 mA / 100 % per channel in `permitted()`; let go with `31 02 3000` and `10 01`. It has no timer
  of its own: it ends when the headlamp leaves the extended session (by itself, seconds after the last request, if
  the app stops). Parked shows only, never in track mode.
- A side's flash on FLM02-family headlamps (0.5.0, the owner's ask of 2026-12-29: Police as BimmerLight does it, low beam
  on, two high beam flashes left, two right): `31 01 A54B` on the one LED channel the headlamp itself showed rising with
  the high beam (`22 D6DB` read before and with it), never brighter than read then, each flash stopped with `31 02 A54B`
  and at most 1 s in the unit. Never guess a channel: none found, the outputs above
  take over, else both sides flash, and the app says why. Every LED of a side (channel 0) only with both "every LED" lamps marked Lit: by the `wholelamp` setting, or when no channel was found. Parked shows
  only, never in track mode.
- The low beam under a show (`fn.low`, effects with `low: true`): parked shows only, 2 s a request, off at the end.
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

## Releases: versions, branches, merging (2026-12-08, as the owner's other project keeps them)
mgu Store reads this repository's `main`. It offers every new commit on `main` as an update and installs one only under
a new version: after PR #3 (the demo: README and `docs/demo` only, merged with the version left at 0.4.2) the Store
listed Ogni as `0.4.2 -> 416ead6` and could not install it (the owner's photo); 0.4.3 fixed that.
- **Every merge to `main` raises the version**, whatever it changes (the app, the demo, docs, tests): a patch (0.4.x)
  for a fix or a small change, a minor (0.x.0) for new features. The version is in two places that must agree:
  `apps/ogni/app.json` and the `ogni` component in `mgu-repo.json`. A change to `native/ogni-net` also raises the
  `ogni-net` component's version and the `ogni` component's `requires` (both in `mgu-repo.json`). `test/release.test.js` checks this against `origin/main`.
- Each version: an entry at the top of `STATUS.md` (`## <version> (<month year>): <what>`; on the bench only, or
  exactly what the car showed), the title of `docs/TEST_PLAN.ru.md`, and a step there for what the car has not shown.
- Branches: one per version, `ogni-<version>`. Demo work goes in under a version of its own too. Never commit on `main`.
- Commits only when the owner asks: unsigned (`git -c commit.gpgsign=false commit`; 1Password signing fails here), no
  attribution lines, no personal names. Before a commit `node test/run_all.js` passes (with the lint when an eslint is
  at hand).
- GitHub: `GH_TOKEN=$(gh auth token --user sargsyanvlad)` per command; never switch the gh account. Push with
  `git -c credential.helper= -c credential.helper='!f() { echo username=x-access-token; echo "password=$(gh auth token --user sargsyanvlad)"; }; f' push ...`.
  No force push: when a branch's base was squash-merged, merge `main` into the branch (resolve to the branch's own
  tree) and retarget its PR to `main`.
- PRs into `main`, titled `<version>: <what changed>`, with Why / the changes / Not verified on the car / Checks. Each
  is driven to Greptile 5/5 and its approval (the global rule), unless the owner says to merge at once.
- Merging: squash, subject `<PR title> (#N)`. Should GitHub ask for a review first, `--admin` only on the owner's word
  for that PR. Then check that `main` has the new version in both places.

## Commands
```
node test/run_all.js                 # every test, test/release.test.js among them (the version against origin/main)
OGNI_ESLINT=<eslint 8 binary> node test/run_all.js
sh tools/bench_build.sh <dir> && node tools/preview_states.js <dir>/dist/ogni <out>
node tools/make_icon.js
```

## Working with the owner
Russian speaker, reads on a phone: reply in Russian, short, lead with the answer, say plainly what is untested.
Visual quality matters.
