# Status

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
- Timing on the car: about 200 ms a request is assumed.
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
