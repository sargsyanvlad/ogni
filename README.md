# Ogni

Light shows on your BMW's own exterior lights, from the iDrive screen or your phone, for a BMW with iDrive 7 (MGU)
and the [mgu Store](https://github.com/robertnisipeanu/mgu-store). In the spirit of BimmerLight, but running on the
head unit itself: no OBD adapter, no subscription. Plus the headlamps' welcome light: read, kept as a backup, shown,
changed and exported for your coding tool. Ogni never writes coding.

**Parked in P, standing still, on private ground, with nobody in front of the car. Don't look into the headlights.**
Unofficial hobby project, not affiliated with BMW AG.

> Status: built and tested on the bench (see [STATUS.md](STATUS.md)). It has **not run on a car yet**.

![Show page](docs/screens/show.png)

## Install

1. In the mgu Store, add this repository as a source, then install **Ogni**. The Store installs **Ogni phone port**
   (`ogni-net`) with it: the small root tool that opens the phone port on the car's Wi-Fi hotspot while Ogni runs.
2. Optional: the GPU renderer (`idrive7-renderd`, from the `cauliflowermossgrape/idrive7-apps` source) gives 60 fps and
   touch on the page. Without it Ogni draws in software and you use the bar buttons or the phone.
3. In Ogni's Settings, switch on **Allow light shows**.

## Pages

| Page | What it does |
|---|---|
| **Show** | Pick one of nine effects (wig-wag, strobe, police, front to rear, heartbeat, sweep, sparkle, count up, indicator dance), speed, length (15/30/60 s) and headlamp LED brightness. START / STOP. The car on the left lights up as the show does (or previews it). |
| **Lights** | Every lamp the car's light units offer. **Test** lights one for 2 seconds; then say what you saw: *Lit*, *Nothing* or *Odd*. Headlamp LED channels and rear lights join the shows only once seen lit. |
| **Welcome** | Reads the headlamps' welcome light (two plain reads per headlamp), keeps every read, draws its curves and plays it. Change its speed and brightness, mirror left to right, then **Export** the two coding records as text for BimmerCode's expert mode or E-Sys. |
| **Phone** | A QR code: the phone joins the car's hotspot and gets every button of the screen, with the same checks. |
| **Car** | The checks (allowed, P, speed 0, diagnostic link, no Stop all), the light units found, the last requests and replies. |

## How it works, and its limits

- Ogni talks to the light units over the head unit's own diagnostic transport (TASU): the body controller's timed light
  functions (BDC `2E D542`), the headlamps' LED channel routine (FLM2 family `31 01 A54B`), the rear light modules (RLM2).
  Every request has a time limit in the unit itself (functions at most 2 s, LED channels and rear lights at most 5 s), so a
  lamp goes dark by itself if Ogni stops; the units also leave the diagnostic session a few seconds after the last request
  and the car's own lights come back.
- One list of telegrams is the only thing that can leave the app (`apps/ogni/catalog.js` `permitted()`): reads, the
  sessions 01 and 03, and the lamp requests within their limits. No coding writes, no resets, no security access, no other
  units.
- The transport takes one request at a time, about 200 ms each: shows are slower and less exact than with an OBD adapter.
- A show lasts at most 60 s a press, then the lamps rest; at most 3 minutes of shows in 10 minutes.
- Welcome light: the record format was decoded on a G20's FLM02 and has not been seen on other headlamps yet; Ogni checks
  what it reads and says when it does not fit. Writing coding from the head unit is not done: how BMW protects coding
  writes on these units is not public, and a failed write could leave a headlamp uncoded.

## For developers

```sh
node test/run_all.js                          # syntax (Node 8), core, phone remote, build, end to end
OGNI_ESLINT=<eslint 8> node test/run_all.js   # with the ES2017 parse check
sh tools/bench_build.sh /tmp/ogni-build       # the kit's build.py with a stub SDK (bench only, never install it)
node tools/preview_states.js /tmp/ogni-build/dist/ogni preview   # the pages in chosen states, as PNGs
```

The head unit runs Node 8.16.2: nothing newer than ES2017 in `apps/` and `native/`. Licences: [NOTICE](NOTICE).
