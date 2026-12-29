# Status

## 0.6.0 (December 2026): the left and the right high beam through the body controller

The owner, 2026-12-29: the car has Chinese aftermarket headlamps, and BimmerLight's Police flashed them a side at a time.
0.5.0 reaches a side only through a headlamp unit it knows, so headlamps of another make may leave Police on both sides.
Asked whether Ogni may switch the left and the right high beam separately through the body controller: "Разрешаю".

- What 0.5.0's notes had wrong: the body controller's timed high beam function is one for both sides, but the BDC_G05
  also has an output of its own for each side (07 left, 08 right). BimmerLight drives such outputs; whether it did so on
  this car, or went through the headlamps, is not known.
- New way to a side: `2F E3B5 03 <07 | 08> 01` switches that side's output on, `2F E3B5 00 <07 | 08> 00` gives it back to
  the car. Two requests a flash, lit about 280 ms at 200 ms a request, like the LED way.
- When it is used, parked shows only: where the headlamps give no side (units Ogni does not know, or none answering);
  when their own way fails (no LED found, the LED or the hold refused); and before any other way once a person marked both
  sides Lit on Lights. One side marked Nothing or Odd: never. The "whole headlamp" setting still comes first.
- Two new lamps on Lights, under High beam: **High beam left (own output)** and **High beam right (own output)**. They
  are for the strobes' sides; no effect picks them itself.
- These outputs have no timer in the unit, unlike every other lamp request. So each flash is given back at once and asked
  again (four times) until the body controller confirms it; without that the show ends and the session is left. A request
  without an answer is treated as lit and given back. The guard is asked once more right before an output goes on. The
  run marker names both, and the next start gives them back. Should Ogni hang in the middle of a flash, the lamp can stay
  on for a few seconds, until the body controller leaves the session by itself.
- The first flash of each side is checked with the outputs' reading (`22 E3B9`) until a person has seen both lit: an
  output that did not switch on, or a refusal, sends the show to both sides together and is kept until the next scan. The
  reading cannot tell whether a lamp hangs on that output, so the note asks: "dark? Test High beam left on Lights".
- `permitted()` allows four more requests and one more read, all at the body controller (0x40), and nothing else of
  service 2F. The scan reads the outputs once. Testing High beam or one of its sides writes what the outputs did into
  the log: with the car's own high beam on, that tells how these headlamps are wired.
- The Car page's line says which way is in use. The demo has a switch for the headlamps (BMW's LED, another make, no
  side), and compares the Lights page with 0.5.0's.
- Bench: `node test/run_all.js` passes; new tests go through every `2F` request there is, Police on the outputs, the way
  from each headlamp failure to them, every failure of their own (not switched on, refused, no answer, not given back,
  the session gone, Stop, P lost), lamp tests, recovery after a crash, the scan, and end to end through the built app.
- Not known until the car runs it: whether these outputs light these headlamps at all (on a G21 with BMW's own LED
  headlamps they lit nothing); whether the body controller takes `2F E3B5` from the head unit; whether the low beam stays
  on meanwhile; whether a Check Control message appears. Nothing of 0.5.0 has been seen on the car yet either.

## 0.5.0 (December 2026): Police two left, two right, over the low beam, on FLM02 headlamps too

The owner, 2026-12-29: the lights do not do what they should. With BimmerLight on this car they could switch on Police:
the low beam on, the car flashing the left high beam twice, then the right one twice.

- Why Ogni did not (from the code; the car's scan has not been seen): up to 0.4.3 a side of its own existed only where
  the headlamps are FLM01 or FLE units. On the FLM02 family (FLM02, FLM02X, FLM2_1) the strobes went to the body
  controller's high beam, one function for both sides, three flashes and three, and nothing kept the low beam on.
- A side of its own on the FLM02 family: the strobes light that headlamp's own high beam LED with the LED routine
  Ogni already had (`31 01 A54B <channel> <PWM> <seconds>`, then `31 02 A54B`), so the other headlamp is not touched.
  Two requests a flash, lit about 280 ms, a round of Police about 2.4 s at 200 ms a request.
- Which channel is the high beam's differs by headlamp, so the car shows it, once: before the first such strobe Ogni
  reads both headlamps' LEDs (`22 D6DB`, a read), lights the body controller's high beam (2 s at most) and reads them
  again. A channel that rose by 10 % PWM or more is the high beam's; the strongest one both sides have is used, never
  brighter than it was read then. Kept in `leds.json`, found again after a new scan. The log says what was read.
- The low beam is kept on under Police, Triple flash and Police + fog, parked: the body controller's own function
  (`2E D542 00 03`), 2 s a request, renewed in the pauses. If the car refuses it, the show goes on without it.
- Police is two and two now (it was three and three); the old Double flash is that, so its tile is **Triple flash**
  (three and three). Police + fog is two, two and the fog lights twice.
- When no LED is found, a side flashes with its whole headlamp if both "every LED" lamps were marked Lit on Lights. When
  no side can be had at all, the strobes flash both sides as before, and the tile, the note, the Car page's Headlamps
  line and the log say why.
- New setting, off: **Strobes: flash a side with its whole headlamp**, for FLM02 headlamps on which one LED is too weak
  or the wrong one: every LED of that side (`31 01 A54B 00`) at the brightness chosen on Show. It needs both "every
  LED" lamps marked Lit on Lights first.
- `permitted()` is unchanged: no new telegram, no new unit. The LED way is never used in track mode, which keeps its
  three lamps and leaves the low beam to the car.
- The car picture: the high beam reaches further than the low beam, so a flash on one side shows over a low beam that
  stays on. The demo does the same, and compares the Show page with 0.4.x's.
- Bench: `node test/run_all.js` passes; new tests for the LED readings, for Police on FLM02 headlamps (the search, two
  and two, the low beam on under it, Stop, the refused low beam, no side found, the whole headlamp, track mode), and end to end
  through the built app. The fake headlamp's readings are made up after a public G20 readout.
- Not known until the car runs it: which headlamps this car has; whether `22 D6DB` answers there and shows the high beam;
  whether one high beam LED is bright enough; whether the LED routine leaves that headlamp's low beam on; whether the low beam
  function lights this car's low beam and whether the end of it makes the car's own one blink (the light switch on low
  beam stays the advice); how even the pace is.

## 0.4.3 (December 2026): main under a new version again; the release rules

No change to the app or to ogni-net. After the demo's PR (#3: README and `docs/demo` only, merged with the version left
at 0.4.2) mgu Store listed Ogni as `0.4.2 -> 416ead6` and could not install it (the owner's photo, 2026-12-08): the Store
offers every new commit on `main` as an update and installs one only under a new version. 0.4.3 is that commit under a
new version, so the Store installs it in place of 0.4.2.

- The release rules are written down in `CLAUDE.md` ("Releases"), as the owner's other project keeps them, with this
  lesson: every merge to `main` raises the version, docs and demo included.
- New `test/release.test.js`: the version is `x.y.z` and the same in `apps/ogni/app.json` and `mgu-repo.json`, the app
  asks for the ogni-net the repo has, this file and the test plan name the version, and a branch that changes anything
  against `origin/main` has a higher version than `main` (ogni-net's too when `native/ogni-net` changes).

## 0.4.2 (December 2026): the same app under a new version

No change to the app or to ogni-net: 0.4.1's code under a higher version, so that mgu Store takes the build from
`main` as an update and installs it in place of the package it installed before (the owner asked, 2026-12-07).

## 0.4.1 (December 2026): a QR log a phone's camera reads

The owner opened Settings > QR log on the car (0.4.0): its codes did not scan with the phone. They are the kit's: raw
deflate in the code, which a phone's camera does not show at all (only a photo and a decoder read them; a photo of
page 1 read on the bench, 57 lines: the app starts in 3.4 s, safe boot ok, track mode switched on, no crash; two
button labels did not update at start, `INVALID_MODELID`).

- New: Settings > **QR log for phone** (`apps/ogni/qrphone.js`): the same lines, compressed the same way (the kit's
  dictionary), as Base64 text. The camera shows the code's text and can copy it; paste every page into the chat or an
  issue, and `node tools/qrlog_decode.js` gives the log back (any order, wrapped lines, words around them). Base64
  takes about a third more room than the kit's binary: up to 10 pages where the kit shows 8. Header `OGNILOG1 d1
  ogni <version> <page>/<pages>`; each page reads alone; page 1 has the newest lines.
- The kit stays unchanged (its QR log remains, for photos): the owner chose a row of Ogni's own over changing the kit.
- Bench: `node test/run_all.js`, 42 tests pass with the ES2017 lint (7 new: every code ASCII text that fits its code,
  each page alone, the whole log back from a shuffled, wrapped paste, missing and cut pages named, the decoder tool,
  the built app's sheet draws its code and its text reads back). Codes rendered from page 1's log in all three sizes
  read back exactly with a QR reader (OpenCV) on the bench.
- Not known yet: whether the phone's camera takes these codes off the car's screen (the point of it), and how many
  pages the real log needs. The kit's stub head unit has no settings rows, so the row itself is seen only on the car.

## 0.4.0 (December 2026): strobes on the high beam, a side at a time; the QR code

The owner ran 0.3.0 on the car. What they saw: of all the effects only Strobe worked (the high beam flashed); the QR
code did not scan, so nothing reached the phone page; the effects were boring. They asked for strobes: the low beam on
the whole time, three short high beam flashes left, then three right.

- Why only Strobe: it was the one effect on the body controller's high beam (`2E D542 .. 05`), which this car takes.
  The others picked lamps nobody had tested yet (cornering lights first, then parking lights, indicators, the
  headlamps' LED channels only once seen lit), and on this car those showed nothing visible from in front.
- Strobes now: every strobe is the high beam (else the fog lights, else the low beam), each flash timed by the body
  controller itself (100 ms; Rapid 70 ms), one request a flash (~200 ms). New: **Police** (3 left, 3 right, the default),
  **Rapid strobe**, **High and fog**, **Police + fog**; Double flash and Wig-wag moved onto the high beam; Heartbeat
  on the high beam; Count up dropped. Twelve effects.
- A side of its own: the high beam is one function for both sides. Where the headlamps are FLM01 or FLE units, the
  scan reads their channels (22 D667 / 22 D631, reads only) and a show holds the other headlamp exactly as read
  (`31 01 3000` with the values just read, then `31 02 3000`), so the flash shows on one side while the low beam stays
  on. The way is idrive7-apps' police strobe (MIT). New telegrams in `permitted()`: those two reads and the hold, to
  0x43 / 0x44 only, 7 or 12 channels, no current over 1500 mA, no PWM over 100 %. Never in track mode. Where the
  headlamps cannot be held (FLM02 family, or the reads fail), the same effects flash both sides, and the tile says so.
- The light switch: on low beam for the strobes (the car keeps its low beam on, the flashes come on top), at 0 for
  the rest.
- QR code: drawn the way the kit's QR log draws its codes: each module a whole number of screen pixels at the page's
  scale on the car's screen (1.165 in the full layout), one rect per dark run. Before, a module was a whole number of
  page pixels, and the scaling left thin light seams between them. A shorter link (16 hex digits) makes a version 3
  code with bigger modules; the address is printed under it, larger.
- Log: each show ends with a line of what every unit answered (`fn.high 42 ok; hold 44 6 ok ...`) in the app's log,
  for Settings > QR log (photos of the codes).
- Fixed: the Car page showed the units' addresses wrong (`0x28` for `0x40`): the view hands them in as hex already.
- Bench: `node test/run_all.js`, 35 tests pass (with the ES2017 lint): the hold's telegrams and limits, the scan
  finding FLM01 headlamps, Police on a fake FLM01 car (the held side as read, the flashes, the release, the end), a
  refused hold (the show goes on, both sides), track mode never holding, the strobe's timing, the QR on whole screen
  pixels at three scales. The demo has a switch for headlamps that can hold a side.
- Not known yet: which headlamps this G05 has (the Car page says; its photo, please); whether holding one side
  really keeps the other side's flash off it on this car (it is what idrive7-apps does on FLM01; not seen on a G05);
  whether the QR now scans on the car's screen.

## 0.3.0 (December 2026): after the first run on the car

The owner ran 0.2.0 on the car. What they saw: the phone page did not open; some headlamp effects did not look
right; Strobe not seen in the list; they asked for two short flashes left, then two right.

- Phone: ogni-net, a new Store tool, starts only at the next start of the head unit (the Store's deploy tool reads
  recmgr's list at boot); the README and the test plan now say to restart the head unit once after installing. A phone
  whose own hotspot gives the car internet cannot reach apps on the car (mgu-uplink lets in only the Store's own page).
  The Phone page now shows each link from the phone to the app: the server, ogni-net (and its version), the car's
  Wi-Fi address, how many packets the firewall rule let in (ogni-net 0.1.1 counts them), the requests the app saw and
  how the last went, and an uplink on another interface. The QR's address is printed under it to type.
- Effects: no frame shorter than 200 ms (was 120 ms: shorter than one request on the car's transport, 100 to 500 ms),
  and a frame that lit something lasts at least 150 ms after the unit's answer, so a headlamp flash is not stopped the
  moment it starts. Strobe is four flashes and a pause. New: **Double flash**, two short flashes left, two right, on
  the whole headlamps once seen lit, else on the cornering lights (track mode too). Ten effects, four to a row.
- Bench: `node test/run_all.js` 30 tests passed (with the ES2017 lint): Double flash's frames, the hold after a slow
  answer, the Phone page's chain, ogni-net's counting rule against a fake nft. Not run on the car.
- Not known yet (needs the car's "Last requests" photo during a show): what exactly looked wrong; whether Strobe was
  greyed out (it needs the high beam, fog or low beam not marked "Nothing") or not drawn. A likely cause for headlamp
  effects: the headlamp modules keep following the car's own light requests (DRL, low beam) during a show; light
  switch at 0 helps. BimmerLight silences them with CommunicationControl (`28 02 01`), which Ogni does not send (hard
  rule; the owner's decision).

## 0.2.0 (December 2026): track mode, bench only

- Track mode: shows while driving, closed tracks only, behind a disclaimer accepted at every start; high beam, fog and
  cornering lights only (`catalog.TRACK_LAMPS`, enforced again by the runner); a parked show still stops when the car
  moves. Tested on the bench (guard rules, the runner while "driving", end to end with the setting, the disclaimer and
  switching it off). Not run on a car.
- Not verified for track mode: whether a BDC timed function that ends switches the car's own high beam or fogs off for a
  moment while they are on; how the body controller treats these requests at speed.

## 0.1.0 (December 2026): built and tested on the bench, never run on a car

What passes (`node test/run_all.js`, 27 tests with 0.2.0):
- Syntax for Node 8 (eslint at ES2017, and no library call newer than Node 8).
- The telegram list: every request the builders make is permitted; coding writes, sessions other than 01/03, resets,
  security access, CommunicationControl and other units are not.
- The effects on a G05's units; the runner against a fake car: sessions, frames, refusals, losing P mid-show, Stop, the
  rest and the budget, the lamp test, recovery after a crash.
- The welcome light format: parse, serialize, the 252/168 byte split, transforms, export; reads only.
- The phone server (token, private addresses, rate limit, health probe) and ogni-net's firewall rule against a fake nft.
- The kit's own build.py (with a stub SDK in a throwaway copy) and the built app in the kit's stub head unit; end to end
  through the app with a fake TASU: scan, test, show, stop, welcome read, export.

## Not verified (needs the car)

- That this car's firmware (I-Step 07/2020) has the TASU interface; that the installer accepts the app.
- Which light units a 2019 G05 has (BDC_G05 is expected; headlamps FLM02 / FLM02X / FLM2_1 or another generation; rear
  light modules). Only BDC_G05's high beam and FLM02's channels were driven on cars before (by other apps, on a G21 / G20).
- Which lamps each function or LED channel actually lights on this car; channel numbering on adaptive / laser headlamps.
- Whether a headlamp runs one LED routine at a time (Ogni assumes so) or several.
- Timing on the car: 100 to 500 ms a request (other apps' notes); 200 ms is assumed.
- The phone port: that ogni-net installs, that `nft` and the `ip filter input` chain are as expected on this firmware,
  that the hotspot is `wlan_bridge` 172.16.222.97.
- The welcome light: that this car's headlamps hold records 3009 / 300A in the decoded format; that the export is what
  BimmerCode's expert mode wants (names and order of the values).
- The GPU renderer path and touch (drawn and tested only in software on the PC).
- Whether Ogni and Neskuchno can run at once (both are separate apps; not tried).

## Not done on purpose

- Writing coding (the welcome light) from the head unit: see README. A write path would need, first: an ENET capture of
  BimmerCode or E-Sys writing the same data unchanged to this car; whether a backend signature protects it; whether the
  transport passes the coding session; a restore proven from a backup.
- CommunicationControl (making a headlamp ignore the car's own light requests during a show), as BimmerLight does:
  left out, it could leave a headlamp deaf to the car.
