'use strict';
// The pure parts and the runner against a fake car: what is sent, in which order, and that the lamps always go back.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, run } = require('./harness');
const F = require('./fakes');
const C = require(path.join(F.APP, 'catalog'));
const FX = require(path.join(F.APP, 'effects'));
const W = require(path.join(F.APP, 'welcome'));
const { Link } = require(path.join(F.APP, 'uds'));
const { Guard, selectionOf } = require(path.join(F.APP, 'guard'));
const RunnerMod = require(path.join(F.APP, 'runner'));
const { Runner } = RunnerMod;
const { Store } = require(path.join(F.APP, 'store'));
const { scan } = require(path.join(F.APP, 'scan'));

const G05 = [C.unitFor(0x40, '0F2680'), C.unitFor(0x43, '0F26C8'), C.unitFor(0x44, '0F26D8'), C.unitFor(0x17, '0F2C10'), C.unitFor(0x1A, '0F2C20')];
const allSeen = (lamps) => { const r = {}; lamps.forEach((l) => { r[l.id] = 'seen'; }); return r; };
const hex = (a) => a.map(C.hex2).join(' ');
/* A show on the headlamps' LED channels (FLM02 family): each side's every LED in turn (as Wig-wag was up to 0.3.0). */
const LED_FX = { id: 'led', name: 'LED test', needs: () => null, frames: () => [{ on: ['flm.L.0'], ms: 400 }, { on: ['flm.R.0'], ms: 400 }] };
const LED_SHORT = { id: 'led2', name: 'LED flashes', needs: () => null,
    frames: () => [{ on: ['flm.L.0'], ms: 200 }, { on: [], ms: 200 }, { on: ['flm.L.0'], ms: 200 }, { on: [], ms: 500 }, { on: ['flm.R.0'], ms: 200 }, { on: [], ms: 500 }] };
/* An FLM01 car: the body controller, both headlamps FLM01 (held a side at a time), 12 channels each as read. */
const FLM01_IDS = new Map([[0x40, [0x0F, 0x26, 0x80]], [0x43, [0x0F, 0x22, 0x00]], [0x44, [0x0F, 0x22, 0x10]]]);
const LOW = [[0, 0], [0, 0], [50, 80], [0, 0], [30, 20], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0], [12, 100], [0, 0]];
const HELD = { did: 0x67, 0x43: LOW, 0x44: LOW };
/* FLM02X headlamps that read their LEDs: the low beam on 2 and 7, the high beam on 4 and 9 (and 2, lit already). */
const LEDS = { 0x43: { low: [2, 7], high: { 2: 80, 4: 100, 9: 60 } }, 0x44: { low: [2, 7], high: { 2: 80, 4: 100, 9: 60 } } };
const POLICE = FX.EFFECTS.find((e) => e.id === 'police');
/* A show's flashes as the car sees them, in order: 'L' / 'R' a headlamp's LED, 'B' the body controller's (both sides). */
const flashes = (sent) => sent.map((q) => (q[1] === 0x31 && q[2] === 0x01 && q[3] === 0xA5 ? (q[0] === 0x43 ? 'L' : 'R')
    : q[0] === 0x40 && q[1] === 0x2E && q[5] === 0x05 && (q[6] || q[7]) ? 'B' : '')).join('');

test('catalog: every lamp request the builders make is one Ogni permits, on and off', () => {
    const lamps = C.lampsFor(G05);
    assert.ok(lamps.length > 50);
    lamps.forEach((l) => {
        [C.onRequest(l, 150, 60), C.onRequest(l, 2000, 100), C.onRequest(l, 9000, 20), C.offRequest(l)].forEach((q) => {
            assert.ok(C.permitted(q.addr, q.sid, q.data), l.id + ': ' + C.hex2(q.addr) + ' ' + C.hex2(q.sid) + ' ' + hex(q.data));
        });
    });
});

test('catalog: nothing else is permitted: no coding writes, sessions other than 01/03, resets, security access, other units', () => {
    const no = [
        [0x43, 0x2E, [0x30, 0x09, 1, 2, 3]], [0x43, 0x10, [0x41]], [0x43, 0x10, [0x02]], [0x43, 0x11, [0x01]], [0x43, 0x27, [0x01]],
        [0x43, 0x31, [0x01, 0x0F, 0x01]], [0x43, 0x28, [0x02, 0x01]], [0x40, 0x2F, [0xE3, 0xB5, 0x03, 0x07, 0x01]], [0x40, 0x14, [0xFF, 0xFF, 0xFF]],
        [0x12, 0x10, [0x03]], [0x12, 0x22, [0xF1, 0x90]], [0x40, 0x2E, [0xD5, 0x42, 0x00, 0x05, 0x00, 0xC9]], [0x40, 0x2E, [0xD5, 0x42, 0x00, 0x7A, 0x00, 0x10]],
        [0x43, 0x31, [0x01, 0xA5, 0x4B, 0x01, 0x64, 0xFF]], [0x43, 0x31, [0x01, 0xA5, 0x4B, 0x01, 0x65, 0x01]], [0x17, 0x2E, [0xA8, 0x3B, 0x02, 0xFF]],
        [0x40, 0x22, [0x37, 0xFE]], [0x43, 0x2E, [0x37, 0xFE, 0, 0]], [0xDF, 0x14, [0xFF, 0xFF, 0xFF]],
    ];
    no.forEach((r) => assert.ok(!C.permitted(r[0], r[1], r[2]), C.hex2(r[0]) + ' ' + C.hex2(r[1]) + ' ' + hex(r[2]) + ' must not be permitted'));
    // reads that are
    assert.ok(C.permitted(0xDF, 0x22, [0xF1, 0x50]));
    assert.ok(C.permitted(0x43, 0x22, [0x30, 0x09]) && C.permitted(0x44, 0x22, [0x30, 0x0A]));
});

test('catalog: a BDC function request is timed in 10 ms steps and never longer than 2 s; LED channels 1..5 s', () => {
    const lamps = C.lampsFor(G05), high = lamps.find((l) => l.id === 'fn.high'), ch = lamps.find((l) => l.id === 'flm.L.3');
    assert.deepStrictEqual(C.onRequest(high, 120, 60).data, [0xD5, 0x42, 0x00, 0x05, 0x00, 12]);
    assert.deepStrictEqual(C.onRequest(high, 60000, 60).data, [0xD5, 0x42, 0x00, 0x05, 0x00, 200]);
    assert.deepStrictEqual(C.offRequest(high).data, [0xD5, 0x42, 0x00, 0x05, 0x00, 0x00]);
    assert.deepStrictEqual(C.onRequest(ch, 260, 40).data, [0x01, 0xA5, 0x4B, 3, 40, 1]);
    assert.deepStrictEqual(C.onRequest(ch, 60000, 40).data, [0x01, 0xA5, 0x4B, 3, 40, 5]);
    assert.deepStrictEqual(C.offRequest(ch).data, [0x02, 0xA5, 0x4B]);
});

test('effects: on a G05 with everything seen, every effect builds frames of known lamps, each at least MIN_MS', () => {
    const lamps = C.lampsFor(G05), rig = FX.rigOf(lamps, allSeen(lamps));
    FX.EFFECTS.forEach((e) => {
        assert.strictEqual(e.needs(rig), null, e.id);
        ['slow', 'normal', 'fast'].forEach((speed) => {
            const f = e.frames(rig, { speed, rnd: FX.seeded(1) });
            assert.ok(f.length > 0, e.id);
            f.forEach((fr) => { assert.ok(fr.ms >= FX.MIN_MS, e.id + ' ' + fr.ms); fr.on.forEach((id) => assert.ok(rig[id], e.id + ': ' + id)); });
        });
    });
});

test('effects: untested LED channels and rear lights stay out; a function marked "nothing" too; empty rig: every effect says why', () => {
    const lamps = C.lampsFor(G05);
    const rig = FX.rigOf(lamps, { 'fn.high': 'none' });
    assert.ok(!rig['flm.L.0'] && !rig['rfn.1L.brake'] && !rig['fn.high'] && rig['fn.fog'] && !rig['fn.welcome']);
    FX.EFFECTS.forEach((e) => assert.ok(typeof e.needs({}) === 'string', e.id));
});

test('effects: Police (two left, two right) and Triple flash: high beam bursts a side at a time, the pause readies the next side; fog without the high beam', () => {
    const lamps = C.lampsFor(G05), rig = FX.rigOf(lamps, {});
    const lit = (f) => f.map((x) => x.on.join('+') || '-'), sides = (f) => f.map((x) => x.side || '');
    const police = FX.EFFECTS.find((e) => e.id === 'police').frames(rig, { speed: 'normal', hold: true });
    assert.deepStrictEqual(lit(police), ['fn.high', 'fn.high', '-', 'fn.high', 'fn.high', '-']);
    assert.deepStrictEqual(sides(police), ['L', 'L', 'R', 'R', 'R', 'L']);
    police.filter((f) => f.on.length).forEach((f) => assert.strictEqual(f.flash, FX.FLASH_MS));
    const triple = FX.EFFECTS.find((e) => e.id === 'triple').frames(rig, { speed: 'normal', hold: true });
    assert.deepStrictEqual(lit(triple), ['fn.high', 'fn.high', 'fn.high', '-', 'fn.high', 'fn.high', 'fn.high', '-']);
    assert.deepStrictEqual(sides(triple), ['L', 'L', 'L', 'R', 'R', 'R', 'R', 'L']);
    // the low beam is kept on under them, unless it is what flashes or was marked as doing nothing
    assert.strictEqual(FX.low(POLICE, rig, police).id, 'fn.low');
    assert.strictEqual(FX.low(POLICE, FX.rigOf(lamps, { 'fn.low': 'none' }), police), null);
    assert.strictEqual(FX.low(FX.EFFECTS.find((e) => e.id === 'strobe'), rig, police), null);
    const lowRig = FX.rigOf(lamps, { 'fn.high': 'none', 'fn.fog': 'none' });
    assert.strictEqual(FX.low(POLICE, lowRig, POLICE.frames(lowRig, {})), null);
    // the high beam marked "nothing": the fog lights, both sides (a held headlamp has nothing to do with them)
    const fog = FX.EFFECTS.find((e) => e.id === 'police').frames(FX.rigOf(lamps, { 'fn.high': 'none' }), { speed: 'normal', hold: true });
    assert.ok(fog.every((f) => !f.side) && fog.some((f) => f.on[0] === 'fn.fog'));
    // what the car picture shows: one side where the headlamps hold, both where they cannot
    assert.deepStrictEqual(Array.from(FX.litAt(police, 10, true)), ['fn.high@L']);
    assert.deepStrictEqual(Array.from(FX.litAt(police, 10, false)), ['fn.high']);
    assert.deepStrictEqual(Array.from(FX.litAt(police, FX.FLASH_MS + 10, true)), [], 'dark after the flash');
    // the line under the name says which
    assert.ok(/low beam stays on/.test(FX.EFFECTS.find((e) => e.id === 'police').blurbFor(rig, true)));
    assert.ok(/both sides at once/.test(FX.EFFECTS.find((e) => e.id === 'police').blurbFor(rig, false)));
    // Wig-wag: a side at a time where it can; else the high beam and the fog lights in turn
    const ww = FX.EFFECTS.find((e) => e.id === 'wigwag');
    assert.deepStrictEqual(sides(ww.frames(rig, { hold: true })), ['L', 'R']);
    assert.deepStrictEqual(lit(ww.frames(rig, { hold: false })), ['fn.high', 'fn.fog']);
    // track mode: track lamps only, never a side (the headlamps are never held while driving)
    const track = FX.EFFECTS.find((e) => e.id === 'triple').frames(FX.rigOf(lamps, allSeen(lamps), true), { speed: 'fast' });
    assert.ok(track.every((x) => x.on.every((id) => C.TRACK_LAMPS.indexOf(id) >= 0)) && track.every((x) => x.ms >= FX.MIN_MS));
    assert.deepStrictEqual(FX.EFFECTS.map((e) => e.id), ['police', 'strobe', 'rapid', 'triple', 'wigwag', 'updown', 'escort', 'heartbeat', 'dance', 'wave', 'sweep', 'sparkle']);
});

test('catalog: a headlamp held at its own lights: FLM01 / FLE reads and 31 01 3000 within the described currents only', () => {
    const pairs = (n, cur, pwm) => { const a = []; for (let i = 0; i < n; i++) a.push(cur, pwm); return a; };
    [0x43, 0x44].forEach((a) => {
        assert.ok(C.permitted(a, 0x22, [0xD6, 0x67]) && C.permitted(a, 0x22, [0xD6, 0x31]));
        assert.ok(C.permitted(a, 0x31, [0x01, 0x30, 0x00].concat(pairs(12, 150, 100))), '12 channels at the limit');
        assert.ok(C.permitted(a, 0x31, [0x01, 0x30, 0x00].concat(pairs(7, 50, 80))), 'FLE: 7 channels');
        assert.ok(C.permitted(a, 0x31, [0x02, 0x30, 0x00]));
        assert.ok(!C.permitted(a, 0x31, [0x01, 0x30, 0x00].concat(pairs(11, 50, 80))), 'not 11 channels');
        assert.ok(!C.permitted(a, 0x31, [0x01, 0x30, 0x00].concat(pairs(12, 151, 80))), 'no more current than described');
        assert.ok(!C.permitted(a, 0x31, [0x01, 0x30, 0x00].concat(pairs(12, 50, 101))), 'no more than 100 %');
        assert.ok(!C.permitted(a, 0x31, [0x01, 0x30, 0x01].concat(pairs(12, 50, 80))), 'no other routine');
    });
    assert.ok(!C.permitted(0x40, 0x22, [0xD6, 0x67]) && !C.permitted(0x40, 0x31, [0x02, 0x30, 0x00]), 'the headlamps only');
    // the hold writes back exactly what was read
    const read = [0x62, 0xD6, 0x67].concat(pairs(12, 40, 60));
    const ch = C.holdChannels('flm01', read), q = C.holdRequest(0x43, ch);
    assert.deepStrictEqual(q.data, [0x01, 0x30, 0x00].concat(pairs(12, 40, 60)));
    assert.strictEqual(C.holdChannels('flm01', read.slice(0, 20)), null, 'a short reply is not a reading');
    assert.strictEqual(C.holdChannels('fle', read), null, 'another reading');
});

test('scan: FLM01 headlamps that read their channels are held a side at a time; FLM02X ones are not', async () => {
    const c = F.clock(), d = F.diag({ clock: c, ids: FLM01_IDS, channels: HELD }), link = new Link({ diag: d, log: F.log(), now: c.now });
    const s = await scan(link, F.log());
    assert.deepStrictEqual(s.hold, { kind: 'flm01', name: 'FLM01', n: 12 });
    assert.deepStrictEqual(s.others.map((u) => u.name), ['FLM01_L', 'FLM01_R']);
    d.sent.forEach((q) => assert.ok(q[1] === 0x22, 'reads only: ' + hex(q)));
    const e = F.diag({ clock: c }), s2 = await scan(new Link({ diag: e, log: F.log(), now: c.now }), F.log());
    assert.strictEqual(s2.hold, null);
});

test('runner: Police with held headlamps: the low beam on, the other side held as read, two flashes, the next side readied in the pause', async () => {
    const x = rigAndRunner({ ids: FLM01_IDS, channels: HELD }), frames = [];
    const rig = FX.rigOf(C.lampsFor([C.unitFor(0x40, '0F2680')]), {});
    x.r.on('frame', (ids) => frames.push(ids.join('+')));
    await x.r.play(FX.EFFECTS.find((e) => e.id === 'police'), rig, { seconds: 6, hold: { kind: 'flm01', n: 12 } });
    const s = x.d.sent.map(hex), asRead = LOW.map((c) => C.hex2(c[0]) + ' ' + C.hex2(c[1])).join(' ');
    const LOW_ON = '40 2E D5 42 00 03 00 C8';
    assert.deepStrictEqual(s.slice(0, 6), ['40 10 03', '43 10 03', '44 10 03', LOW_ON, '43 22 D6 67', '44 22 D6 67']);
    // left first: the right headlamp held as read, then two 100 ms flashes; the pause lets it go and holds the left
    const t = s.filter((q) => q !== LOW_ON);
    assert.deepStrictEqual(t.slice(5, 8), ['44 31 01 30 00 ' + asRead, '40 2E D5 42 00 05 00 0A', '40 2E D5 42 00 05 00 0A']);
    assert.deepStrictEqual(t.slice(8, 11), ['44 31 02 30 00', '43 31 01 30 00 ' + asRead, '40 2E D5 42 00 05 00 0A']);
    assert.ok(frames.indexOf('fn.high@L') >= 0 && frames.indexOf('fn.high@R') >= 0, frames.join(' '));
    // the end: the held one let go, the high beam off, every session left; all of it Ogni's own
    assert.deepStrictEqual(s.slice(-4).slice(1), ['40 10 01', '43 10 01', '44 10 01']);
    assert.ok(s.slice(-7).some((q) => /^4[34] 31 02 30 00$/.test(q)), s.slice(-7).join(' | '));
    x.d.sent.forEach((q) => assert.ok(C.permitted(q[0], q[1], q.slice(2)), hex(q)));
    assert.ok(x.log.lines.some((l) => /show police: .*sides held \(flm01\).*fn\.high \d+ ok/.test(l)), x.log.lines.join('\n'));
    // no hold from the scan: the same Police on the body controller alone, both sides together
    const y = rigAndRunner();
    await y.r.play(FX.EFFECTS.find((e) => e.id === 'police'), rig, { seconds: 4 });
    assert.ok(y.d.sent.every((q) => q[0] === 0x40), y.d.sent.map(hex).join(' | '));
    // a headlamp refusing the hold: the show goes on, both sides together, and the log says why
    const z = rigAndRunner({ ids: FLM01_IDS, channels: HELD, refuse: (a, sid, d) => (sid === 0x31 && d[0] === 0x01 && d[1] === 0x30 ? 0x22 : null) });
    await z.r.play(FX.EFFECTS.find((e) => e.id === 'police'), rig, { seconds: 4, hold: { kind: 'flm01', n: 12 } });
    assert.ok(z.d.sent.filter((q) => q[1] === 0x31 && q[2] === 0x01).length === 1, 'asked once');
    assert.ok(z.d.sent.filter((q) => q[0] === 0x40 && q[1] === 0x2E).length >= 6, 'flashes went on');
    assert.ok(z.log.lines.some((l) => /both sides flash together/.test(l)));
    // track mode: a hold handed in is never used (the headlamps stay the car's while driving)
    const w = rigAndRunner({ ids: FLM01_IDS, channels: HELD });
    await w.r.play(FX.EFFECTS.find((e) => e.id === 'police'), FX.rigOf(C.lampsFor([C.unitFor(0x40, '0F2680')]), {}, true), { mode: 'track', seconds: 4, hold: { kind: 'flm01', n: 12 } });
    assert.ok(w.d.sent.every((q) => q[0] === 0x40), 'track: the body controller only');
});

test('catalog: the FLM2 family\'s LED reading, and the high beam\'s channels out of two of them', () => {
    const reading = (o) => { const r = [0x62, 0xD6, 0xDB]; for (let ch = 1; ch <= 15; ch++) { const p = o[ch] || 0; r.push(p, p ? 3 : 0, p ? 0x8E : 0, 9, 1); } return r; };
    const before = C.ledReading(reading({ 2: 80, 7: 100 })), after = C.ledReading(reading({ 2: 85, 4: 60, 7: 100, 9: 100 }));
    assert.strictEqual(before.length, 15);
    assert.deepStrictEqual(before[1], { pwm: 80, ma: 910 });
    // the low beam's channels are not the high beam's; the one that got brightest comes first
    assert.deepStrictEqual(C.highLeds(before, after).map((c) => c.ch), [9, 4]);
    assert.deepStrictEqual(C.highLeds(after, after), []);
    // a short, odd or refused reply is no reading
    [[0x62, 0xD6, 0xDB, 0, 0, 0], reading({}).slice(0, -1), [0x7F, 0x22, 0x31], null].forEach((r) => assert.strictEqual(C.ledReading(r), null));
    const c = (ch, rise) => ({ ch, pwm: rise, ma: 1000, rise });
    // the channel both sides have; each side's own when they share none; the next one when one was marked as doing nothing
    assert.deepStrictEqual(C.pickHigh([c(9, 100), c(4, 60)], [c(4, 90), c(11, 80)]), { L: { ch: 4, pwm: 60 }, R: { ch: 4, pwm: 90 } });
    assert.deepStrictEqual(C.pickHigh([c(9, 100)], [c(4, 90)]), { L: { ch: 9, pwm: 100 }, R: { ch: 4, pwm: 90 } });
    assert.deepStrictEqual(C.pickHigh([c(9, 100), c(4, 60)], [c(9, 100), c(4, 60)], ['flm.L.9']), { L: { ch: 4, pwm: 60 }, R: { ch: 4, pwm: 60 } });
    assert.strictEqual(C.pickHigh([c(9, 100)], []), null);
    // both headlamps of the family, or no sides this way
    assert.deepStrictEqual(C.ledSides(G05), { kind: 'flm2', name: 'FLM02X', key: '0F26C8/0F26D8' });
    assert.strictEqual(C.ledSides(G05.slice(0, 2)), null);
    ['L', 'R'].forEach((s) => assert.ok(C.permitted(C.FLM[s], 0x22, C.LED_READ)));
});

test('runner: Police on FLM02 headlamps: finds the high beam\'s LED, then low beam on, two flashes left, two right, one side at a time', async () => {
    const x = rigAndRunner({ leds: LEDS }), rig = FX.rigOf(x.lamps, {}), frames = [], found = [];
    assert.ok(!rig['flm.L.4'], 'no LED channel was tested by hand');
    x.r.on('frame', (ids) => frames.push(ids.join('+'))); x.r.on('leds', (l) => found.push(l));
    const sides = C.ledSides(G05), at = [], physical = x.d.physical;
    x.d.physical = function (target, sid, data) { at.push({ t: x.c.t, target, sid, data }); return physical.apply(this, arguments); };
    await x.r.play(POLICE, rig, { seconds: 10, hold: sides });
    const s = x.d.sent.map(hex);
    // both headlamps read, the high beam lit for the second reading only, then never again: the LEDs flash
    assert.deepStrictEqual(s.filter((q) => /^4[34] 22 /.test(q)), ['43 22 D6 DB', '44 22 D6 DB', '43 22 D6 DB', '44 22 D6 DB']);
    assert.strictEqual(found.length, 1);
    assert.strictEqual(found[0].key, '0F26C8/0F26D8');
    assert.deepStrictEqual(found[0].L.map((c) => c.ch), [4, 9], 'the strongest first, the low beam\'s own not among them');
    assert.strictEqual(s.filter((q) => q === '40 2E D5 42 00 05 00 C8').length, 1);
    assert.ok(!s.some((q) => q === '40 2E D5 42 00 05 00 0A'), 'no flash on both sides');
    const f = flashes(x.d.sent).replace('B', '');
    assert.ok(f.length >= 10 && 'LLRR'.repeat(10).indexOf(f) === 0, f);
    // each flash: that one channel, as bright as the high beam had it, 1 s at most in the headlamp, and its stop next
    s.forEach((q, i) => { if (/ 31 01 A5 4B/.test(q)) { assert.ok(/^4[34] 31 01 A5 4B 04 64 01$/.test(q), q); assert.strictEqual(s.slice(i + 1).find((z) => z.slice(0, 2) === q.slice(0, 2)), q.slice(0, 2) + ' 31 02 A5 4B'); } });
    // the low beam never runs out from the first flash to the end
    const low = at.filter((q) => q.target === 0x40 && q.sid === 0x2E && q.data[3] === 0x03);
    assert.ok(low.length >= 4 && low.slice(1, -1).every((q, i) => q.t - low[i].t < 2000), low.map((q) => q.t - low[0].t).join(' '));
    assert.strictEqual(low[low.length - 1].data[5], 0, 'off at the end');
    // a flash is short: from its request to its stop
    const on = at.filter((q) => q.sid === 0x31), lens = on.filter((q) => q.data[0] === 0x01).map((q) => on[on.indexOf(q) + 1].t - q.t);
    assert.ok(lens.every((n) => n >= 200 && n <= 350), lens.join(' '));
    assert.ok(frames.indexOf('fn.high@L') >= 0 && frames.indexOf('fn.high@R') >= 0 && frames.indexOf('fn.high') < 0);
    assert.deepStrictEqual(s.slice(-3), ['40 10 01', '43 10 01', '44 10 01']);
    x.d.sent.forEach((q) => assert.ok(C.permitted(q[0], q[1], q.slice(2)), hex(q)));
    assert.ok(x.log.lines.some((l) => /show police: .*sides by LED \(FLM02X, left 4, right 4\)/.test(l)), x.log.lines.join('\n'));
    // known already: no search, straight to the flashes
    const y = rigAndRunner({ leds: LEDS });
    await y.r.play(POLICE, rig, { seconds: 4, hold: Object.assign({ leds: C.pickHigh(found[0].L, found[0].R, ['flm.L.4']) }, sides) });
    assert.ok(!y.d.sent.some((q) => q[1] === 0x22) && /^LLRR/.test(flashes(y.d.sent)), flashes(y.d.sent));
    assert.ok(y.d.sent.map(hex).indexOf('43 31 01 A5 4B 09 3C 01') >= 0, 'the next one, 60 % as read');
    // a slow transport: the order and the low beam hold there too
    const z = rigAndRunner({ leds: LEDS, cost: 400 });
    await z.r.play(POLICE, rig, { seconds: 12, hold: Object.assign({ leds: { L: { ch: 4, pwm: 100 }, R: { ch: 4, pwm: 100 } } }, sides) });
    assert.ok('LLRR'.repeat(10).indexOf(flashes(z.d.sent)) === 0, flashes(z.d.sent));
});

test('runner: FLM02 headlamps without a side: both flash together, and why; the whole headlamps once seen lit; never in track mode', async () => {
    const sides = C.ledSides(G05), both = (d) => /^B+$/.test(flashes(d.sent));
    // the LEDs do not read
    const a = rigAndRunner(), rig = FX.rigOf(a.lamps, {}), said = [];
    a.r.on('leds', (l) => said.push(l)); await a.r.play(POLICE, rig, { seconds: 5, hold: sides });
    assert.ok(both(a.d) && /did not read/.test(said[0].failed), JSON.stringify(said));
    assert.ok(a.log.lines.some((l) => /both sides flash together/.test(l)));
    // no LED gets brighter (the high beam on already)
    const dark = { low: [2], high: {} }, b = rigAndRunner({ leds: { 0x43: dark, 0x44: dark } }), sb = [];
    b.r.on('leds', (l) => sb.push(l)); await b.r.play(POLICE, rig, { seconds: 5, hold: sides });
    assert.ok(both(b.d) && /on already/.test(sb[0].failed));
    // the headlamp refuses its channel: the show goes on, both sides, asked once
    const c = rigAndRunner({ leds: LEDS, refuse: (t, sid, d) => (sid === 0x31 && d[0] === 0x01 ? 0x22 : null) });
    await c.r.play(POLICE, rig, { seconds: 6, hold: sides });
    assert.strictEqual(c.d.sent.filter((q) => q[1] === 0x31 && q[2] === 0x01).length, 1);
    assert.ok(/^BLB{4,}$/.test(flashes(c.d.sent)), flashes(c.d.sent));
    assert.ok(/done/.test(c.r.note), c.r.note);
    // both whole headlamps seen lit: they stand in when no LED was found, and always when asked for (whole)
    const seen = FX.rigOf(a.lamps, { 'flm.L.0': 'seen', 'flm.R.0': 'seen' });
    const e = rigAndRunner({ leds: { 0x43: dark, 0x44: dark } });
    await e.r.play(POLICE, seen, { seconds: 6, pwm: 60, hold: sides });
    assert.ok(/^BLLRR/.test(flashes(e.d.sent)) && e.d.sent.map(hex).indexOf('43 31 01 A5 4B 00 3C 01') >= 0);
    const w = rigAndRunner({ leds: LEDS });
    await w.r.play(POLICE, seen, { seconds: 6, hold: Object.assign({ whole: true }, sides) });
    assert.ok(/^LLRR/.test(flashes(w.d.sent)) && !w.d.sent.some((q) => q[1] === 0x22));
    // the low beam refused: left to the light switch, the flashes go on
    const l = rigAndRunner({ leds: LEDS, refuse: (t, sid, d) => (t === 0x40 && d[3] === 0x03 && d[5] ? 0x22 : null) });
    await l.r.play(POLICE, rig, { seconds: 6, hold: sides });
    assert.ok(/^BLLRR/.test(flashes(l.d.sent)) && l.d.sent.filter((q) => q[1] === 0x2E && q[5] === 0x03 && q[7]).length === 1);
    // Stop while it looks for the LED: nothing flashes, everything given back
    const p = rigAndRunner({ leds: LEDS }), sp = [];
    p.r.on('leds', (x) => sp.push(x));
    const ph = p.d.physical; p.d.physical = function (t, sid) { if (sid === 0x22) p.r.stop(); return ph.apply(this, arguments); };
    await p.r.play(POLICE, rig, { seconds: 6, hold: sides });
    assert.strictEqual(flashes(p.d.sent), ''); assert.strictEqual(sp.length, 0);
    assert.deepStrictEqual(p.d.sent.map(hex).slice(-3), ['40 10 01', '43 10 01', '44 10 01']);
    // track mode: the body controller only, no low beam from Ogni
    const t = rigAndRunner({ leds: LEDS });
    await t.r.play(POLICE, FX.rigOf(a.lamps, {}, true), { mode: 'track', seconds: 5, hold: sides });
    assert.ok(t.d.sent.every((q) => q[0] === 0x40) && both(t.d) && !t.d.sent.some((q) => q[1] === 0x2E && q[5] === 0x03));
});

test('runner: a strobe flash is timed by the body controller: 100 ms lit, the next one a frame later, no extra wait', async () => {
    const x = rigAndRunner({ cost: 150 }), seen = [];
    const physical = x.d.physical;
    x.d.physical = function (target, sid, data) { if (sid === 0x2E && data[5] > 0) seen.push(x.c.t); return physical.apply(this, arguments); };
    await x.r.play(FX.EFFECTS.find((e) => e.id === 'rapid'), x.rig, { seconds: 3 });
    const gaps = seen.slice(1).map((t, i) => t - seen[i]);
    assert.ok(gaps.length >= 8 && gaps.every((g) => g >= 200 && g <= 260), 'a flash every frame: ' + gaps.join(' '));
    assert.ok(x.d.sent.some((q) => hex(q) === '40 2E D5 42 00 05 00 07'), 'Rapid: 70 ms');
});

test('guard: needs allowed, P (stage and selection agreeing), a fresh speed of 0, the link, no Stop all', () => {
    const c = F.clock(), link = { available: true };
    let allowed = false;
    const g = new Guard({ now: c.now, allowed: () => allowed, link });
    assert.ok(/Allow/.test(g.why()));
    allowed = true;
    assert.ok(/speed/.test(g.why()));
    g.feedSpeed({ speedVehicleCentreOfGravity: 0 });
    assert.ok(/Select P/.test(g.why()));
    g.feedStage({ statusActualStageDrive: 'P' });
    assert.strictEqual(g.why(), null);
    g.feedSelection({ statusGearSelectionDrive: 4 });       // N or P: not P
    assert.ok(/Select P/.test(g.why()));
    g.feedSelection({ statusGearSelectionDrive: 'P' });
    assert.strictEqual(g.why(), null);
    g.feedSpeed({ speedVehicleCentreOfGravity: 64 * 5 });
    assert.ok(/stand still/.test(g.why()));
    g.feedSpeed({ speedVehicleCentreOfGravity: 65535 });
    assert.ok(/speed/.test(g.why()));
    g.feedSpeed({ speedVehicleCentreOfGravity: 0 });
    c.t += 3000;
    assert.ok(/speed/.test(g.why()), 'a stale speed counts as unknown');
    g.feedSpeed({ speedVehicleCentreOfGravity: 0 });
    link.available = false;
    assert.ok(/link/.test(g.why()));
    link.available = true; g.panic = true;
    assert.ok(/Stop all/.test(g.why()));
    assert.strictEqual(selectionOf('_3'), 'D');
});

function rigAndRunner(o) {
    const c = F.clock(), log = F.log(), d = F.diag(Object.assign({ clock: c }, o || {}));
    const link = new Link({ diag: d, log, now: c.now });
    const g = F.guard(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ogni-'));
    const store = new Store(dir, log);
    const r = new Runner({ link, guard: g, log, store, now: c.now, sleep: c.sleep });
    const lamps = C.lampsFor(G05), rig = FX.rigOf(lamps, allSeen(lamps));
    return { c, log, d, link, g, store, r, lamps, rig, dir };
}

test('runner: a show opens the sessions, lights frame by frame, then switches off what it lit and leaves the sessions', async () => {
    const x = rigAndRunner(), fx = LED_FX;
    const ok = await x.r.play(fx, x.rig, { speed: 'normal', seconds: 5, pwm: 60 });
    assert.strictEqual(ok, true);
    const s = x.d.sent.map(hex);
    assert.strictEqual(s[0], '43 10 03'); assert.strictEqual(s[1], '44 10 03');
    assert.ok(s.indexOf('43 31 01 A5 4B 00 3C 01') >= 0 && s.indexOf('44 31 01 A5 4B 00 3C 01') >= 0, s.join('\n'));
    const tail = s.slice(-4);
    assert.deepStrictEqual(tail.slice(-2), ['43 10 01', '44 10 01']);
    assert.ok(tail.indexOf('43 31 02 A5 4B') >= 0 && tail.indexOf('44 31 02 A5 4B') >= 0, tail.join(' | '));
    x.d.sent.forEach((q) => assert.ok(C.permitted(q[0], q[1], q.slice(2)), hex(q)));
    assert.strictEqual(x.r.running, null);
    assert.strictEqual(fs.existsSync(path.join(x.dir, 'run.json')), false, 'the marker is gone');
    assert.ok(/Resting|cool/.test(x.r.whyNot()), 'a rest after a show');
    const dur = x.r.history[0].ms;
    assert.ok(dur >= 5000 && dur < 7000, 'about the length asked for: ' + dur);
});

test('runner: on a slow transport a headlamp flash still lasts HOLD_MIN_MS after its answer before its stop goes out', async () => {
    const x = rigAndRunner({ cost: 400 }), fx = LED_SHORT, seen = [];
    const physical = x.d.physical;
    x.d.physical = function (target, sid, data, timeoutMs, accept) {
        const at = x.c.t;
        return physical.call(this, target, sid, data, timeoutMs, accept).then((r) => { seen.push({ target, sid, sub: data[0], at, done: x.c.t }); return r; });
    };
    await x.r.play(fx, x.rig, { speed: 'fast', seconds: 6, pwm: 100 });
    const left = seen.filter((q) => q.target === 0x43 && q.sid === 0x31);
    let pairs = 0;
    left.forEach((q, i) => {
        const stop = left[i + 1];
        if (q.sub !== 0x01 || !stop || stop.sub !== 0x02) return;
        pairs++;
        assert.ok(stop.at - q.done >= RunnerMod.HOLD_MIN_MS, 'held ' + (stop.at - q.done) + ' ms');
    });
    assert.ok(pairs >= 2, 'flashes on the left headlamp: ' + pairs);
});

test('runner: losing P mid-show stops it and still gives everything back', async () => {
    const x = rigAndRunner(), fx = LED_FX;
    let n = 0;
    x.g.why = () => (++n > 4 ? 'Select P' : null);
    await x.r.play(fx, x.rig, { speed: 'fast', seconds: 30 });
    assert.ok(/Select P/.test(x.r.note), x.r.note);
    const s = x.d.sent.map(hex);
    assert.deepStrictEqual(s.slice(-2), ['43 10 01', '44 10 01']);
    // a held headlamp too: let go, then the session left
    const y = rigAndRunner({ ids: FLM01_IDS, channels: HELD });
    let m = 0;
    y.g.why = () => (++m > 12 ? 'Select P' : null);
    await y.r.play(FX.EFFECTS.find((e) => e.id === 'police'), y.rig, { seconds: 30, hold: { kind: 'flm01', n: 12 } });
    const t = y.d.sent.map(hex);
    assert.ok(/Select P/.test(y.r.note), y.r.note);
    assert.ok(/^4[34] 31 02 30 00$/.test(t[t.length - 6]), t.slice(-6).join(' | '));
    assert.deepStrictEqual(t.slice(-5), ['40 2E D5 42 00 03 00 00', '40 2E D5 42 00 05 00 00', '40 10 01', '43 10 01', '44 10 01']);
});

test('runner: a unit refusing a lamp ends the show; a refused session never lights anything', async () => {
    const x = rigAndRunner({ refuse: (a, sid, d) => (a === 0x40 && sid === 0x2E && d[3] === 0x05 && d[5] > 0 ? 0x22 : null) });
    await x.r.play(FX.EFFECTS.find((e) => e.id === 'strobe'), x.rig, { seconds: 10 });
    assert.ok(/High beam: NRC 22/.test(x.r.note), x.r.note);
    assert.deepStrictEqual(x.d.sent.map(hex).slice(-2), ['40 2E D5 42 00 05 00 00', '40 10 01']);
    const y = rigAndRunner({ refuse: (a, sid) => (sid === 0x10 && a === 0x40 ? 0x22 : null) });
    y.r.restUntil = 0;
    await y.r.play(FX.EFFECTS.find((e) => e.id === 'strobe'), y.rig, { seconds: 10 });
    assert.ok(/refused the diagnostic session/.test(y.r.note), y.r.note);
    assert.ok(!y.d.sent.some((q) => q[1] === 0x2E && q[q.length - 1] > 0), 'nothing lit');
});

test('runner: stop() mid-show, the budget and the rest; a test lights one lamp 2 s and asks', async () => {
    const x = rigAndRunner(), fx = FX.EFFECTS.find((e) => e.id === 'sweep');
    let n = 0;
    x.g.why = () => { if (++n === 5) x.r.stop(); return null; };
    await x.r.play(fx, x.rig, { seconds: 60 });
    assert.ok(/stopped/.test(x.r.note), x.r.note);
    x.r.restUntil = 0;
    let asked = null;
    x.r.on('tested', (id) => { asked = id; });
    const lamp = x.lamps.find((l) => l.id === 'fn.fog');
    await x.r.test(lamp, {});
    assert.strictEqual(asked, 'fn.fog');
    const s = x.d.sent.map(hex).slice(-4);
    assert.deepStrictEqual(s, ['40 10 03', '40 2E D5 42 00 08 00 C8', '40 2E D5 42 00 08 00 00', '40 10 01']);
    x.r.history = [{ at: x.c.now(), ms: 200000 }];
    assert.ok(/ten minutes/.test(x.r.whyNot()));
});

test('runner: recover() ends a run a crash left behind', async () => {
    const x = rigAndRunner();
    await x.store.marker({ kind: 'show', at: 1, addrs: [0x40, 0x43], lamps: ['fn.high', 'flm.L.0'] });
    const byId = {}; x.lamps.forEach((l) => { byId[l.id] = l; });
    assert.strictEqual(await x.r.recover(byId), true);
    assert.deepStrictEqual(x.d.sent.map(hex), ['40 2E D5 42 00 05 00 00', '43 31 02 A5 4B', '40 10 01', '43 10 01']);
    assert.strictEqual(await x.store.marker(), null);
    // a show that held a headlamp: both let go first
    const y = rigAndRunner();
    await y.store.marker({ kind: 'show', at: 1, addrs: [0x40, 0x43, 0x44], lamps: ['fn.high'], hold: true });
    assert.strictEqual(await y.r.recover(byId), true);
    assert.deepStrictEqual(y.d.sent.map(hex), ['43 31 02 30 00', '44 31 02 30 00', '40 2E D5 42 00 05 00 00', '40 10 01', '43 10 01', '44 10 01']);
});

test('link: refuses a request that is not Ogni\'s without sending it; scan finds the G05 units and ignores the rest', async () => {
    const c = F.clock(), d = F.diag({ clock: c }), link = new Link({ diag: d, log: F.log(), now: c.now });
    const r = await link.ask(0x43, 0x2E, [0x30, 0x09, 0]);
    assert.strictEqual(r.ok, false); assert.strictEqual(r.why, 'not permitted');
    assert.strictEqual(d.sent.length, 0);
    const s = await scan(link, F.log());
    assert.deepStrictEqual(s.units.map((u) => u.name), ['BDC_G05', 'FLM02X_L', 'FLM02X_R']);
    assert.deepStrictEqual(s.silent, [0x17, 0x1A, 0x1C, 0x1E]);
});

test('welcome: a stream parses, serializes back byte for byte, and transforms within its limits', () => {
    const seqs = [{ id: 1, pairs: [[25, 100], [50, 100], [25, 0]] }, { id: 4, pairs: [[10, 30], [100, 80]] }, { id: 2, pairs: [] }];
    const bytes = W.serialize(seqs);
    assert.strictEqual(bytes.length, W.TOTAL);
    const p = W.parse(bytes);
    assert.strictEqual(p.error, null);
    assert.deepStrictEqual(p.seqs, seqs);
    assert.deepStrictEqual(W.serialize(p.seqs), bytes);
    assert.strictEqual(W.lengthMs(seqs), 110 * W.TICK_MS);
    assert.strictEqual(Math.round(W.levelAt(seqs[0], 25 * W.TICK_MS / 2)), 50);
    assert.strictEqual(W.levelAt(seqs[0], 10000), 0);
    const t = W.transform(seqs, { speed: 2, peak: 50 });
    assert.deepStrictEqual(t[0].pairs, [[13, 50], [25, 50], [13, 0]]);
    assert.throws(() => W.serialize([{ id: 1, pairs: Array.from({ length: 300 }, () => [1, 1]) }]), /holds 420/);
    assert.throws(() => W.serialize([{ id: 1, pairs: [[1, 101]] }]), /brightness/);
    // across the record boundary
    const long = [{ id: 1, pairs: Array.from({ length: 150 }, (v, i) => [i % 255, i % 101]) }];
    const lb = W.serialize(long), sp = W.split(lb);
    assert.strictEqual(sp.r3009.length, 252); assert.strictEqual(sp.r300A.length, 168);
    assert.deepStrictEqual(W.parse(W.join(sp.r3009, sp.r300A)).seqs, long);
    assert.ok(/runs past the end/.test(W.parse([1, 1, 0].concat(Array(417).fill(0))).error));
});

test('welcome: readSide reads both records (reads only) and the export names both', async () => {
    const seqs = [{ id: 1, pairs: [[25, 100], [25, 0]] }];
    const c = F.clock(), d = F.diag({ clock: c, welcome: { 0x43: W.serialize(seqs) } }), link = new Link({ diag: d, log: F.log(), now: c.now });
    const r = await W.readSide(link, 0x43);
    assert.ok(r.ok, r.why);
    assert.deepStrictEqual(W.parse(r.bytes).seqs, seqs);
    assert.deepStrictEqual(d.sent.map(hex), ['43 22 30 09', '43 22 30 0A']);
    const none = await W.readSide(link, 0x44);
    assert.ok(!none.ok && /3009/.test(none.why));
    const text = W.exportText('L', 'FLM02X_L', r.bytes);
    assert.ok(/Record 3009/.test(text) && /Record 300A/.test(text) && /Not written by Ogni/.test(text));
});

test('store: results, prefs and the marker survive a restart; welcome reads are never overwritten', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ogni-store-')), log = F.log();
    const a = new Store(dir, log);
    a.setResult('fn.high', 'seen'); a.setPrefs({ effect: 'police', pwm: 80 });
    await a.marker({ kind: 'show', addrs: [0x40] });
    const n1 = a.keepWelcome('L', { x: 1 }), n2 = a.keepWelcome('L', { x: 2 });
    assert.ok(n1 && n2 && n1 !== n2);
    const b = new Store(dir, log);
    assert.strictEqual(b.resultMap()['fn.high'], 'seen');
    a.setLeds({ key: 'x/y', L: [{ ch: 4, pwm: 100 }], R: [] });
    const c = new Store(dir, log);
    assert.strictEqual(c.leds('x/y').L[0].ch, 4); assert.strictEqual(c.leds('other'), null, 'other headlamps');
    c.setLeds(null); assert.strictEqual(new Store(dir, log).leds('x/y'), null, 'forgotten');
    c.setPrefs({ effect: 'double' }); assert.strictEqual(new Store(dir, log).prefs().effect, 'police', 'Double flash is Police now');
    assert.strictEqual(b.prefs().effect, 'police'); assert.strictEqual(b.prefs().pwm, 80); assert.strictEqual(b.prefs().speed, 'normal');
    assert.deepStrictEqual((await b.marker()).addrs, [0x40]);
    assert.strictEqual(b.welcomeReads().length, 2);
    assert.strictEqual(b.readWelcome(n1).x, 1);
});

test('track mode: the guard lets a track show run while driving only with track mode active; park rules unchanged', () => {
    const c = F.clock(), link = { available: true };
    let track = false;
    const g = new Guard({ now: c.now, allowed: () => true, track: () => track, link });
    g.feedSpeed({ speedVehicleCentreOfGravity: 64 * 80 }); g.feedStage({ statusActualStageDrive: 'D' });
    assert.ok(/Track mode is off/.test(g.why('track')));
    assert.ok(/stand still/.test(g.why('park')));
    track = true;
    assert.strictEqual(g.why('track'), null, 'driving at 80 km/h in D, track mode on');
    assert.ok(/stand still/.test(g.why('park')), 'a park run never runs while driving, track mode or not');
    assert.ok(/stand still/.test(g.why()), 'no mode is park');
    c.t += 3000;
    assert.ok(/speed/.test(g.why('track')), 'a track show needs a current speed too');
    g.feedSpeed({ speedVehicleCentreOfGravity: 0 }); g.panic = true;
    assert.ok(/Stop all/.test(g.why('track')));
    assert.strictEqual(g.checks('track').length, 5);
});

test('track mode: only the high beam, fog and cornering lights; the runner cuts a full rig down itself', async () => {
    assert.deepStrictEqual(C.TRACK_LAMPS, ['fn.high', 'fn.fog', 'fn.cornerLeft', 'fn.cornerRight']);
    const lamps = C.lampsFor(G05), rig = FX.rigOf(lamps, allSeen(lamps), true);
    assert.deepStrictEqual(Object.keys(rig).sort(), C.TRACK_LAMPS.slice().sort());
    assert.ok(/rear/.test(FX.EFFECTS.find((e) => e.id === 'wave').needs(rig)), 'no rear lamp in track mode');
    ['wigwag', 'strobe', 'police', 'sweep', 'sparkle', 'heartbeat'].forEach((id) => assert.strictEqual(FX.EFFECTS.find((e) => e.id === id).needs(rig), null, id));
    // the full rig handed to a track show: still only track lamps reach the car
    const x = rigAndRunner();
    await x.r.play(FX.EFFECTS.find((e) => e.id === 'sparkle'), x.rig, { mode: 'track', seconds: 10 });
    const lit = x.d.sent.filter((q) => q[1] === 0x2E || q[1] === 0x31);
    assert.ok(lit.length > 5);
    lit.forEach((q) => {
        assert.strictEqual(q[0], 0x40, 'only the body controller: ' + hex(q));
        assert.ok([0x05, 0x08, 0x09, 0x0A].indexOf(q[5]) >= 0, 'a track lamp: ' + hex(q));
    });
    assert.ok(!x.d.sent.some((q) => q[0] === 0x43 || q[0] === 0x44 || q[0] === 0x17), 'never the headlamps or rear lights');
});

test('track mode: a track show keeps running while driving; a park show stops the moment the car moves', async () => {
    const x = rigAndRunner(), c = x.c;
    const g = new Guard({ now: c.now, allowed: () => true, track: () => true, link: x.link });
    x.r.guard = g;
    g.feedStage({ statusActualStageDrive: 'D' });
    // the car's speed comes with every request here (a moving car)
    const feed = x.d.physical;
    x.d.physical = function () { g.feedSpeed({ speedVehicleCentreOfGravity: 64 * 120 }); return feed.apply(this, arguments); };
    g.feedSpeed({ speedVehicleCentreOfGravity: 64 * 120 });
    assert.strictEqual(await x.r.play(FX.EFFECTS.find((e) => e.id === 'strobe'), x.rig, { mode: 'track', seconds: 15 }), true);
    assert.ok(/done/.test(x.r.note), x.r.note);
    assert.ok(x.r.history[0].ms >= 15000, 'ran its full length while driving');
    // a park show (headlamp LEDs) started standing in P, then the car drives off
    x.r.restUntil = 0; x.r.history = [];
    g.feedStage({ statusActualStageDrive: 'P' });
    let moving = false, n = 0;
    x.d.physical = function () { if (++n > 6) { moving = true; g.feedStage({ statusActualStageDrive: 'D' }); } g.feedSpeed({ speedVehicleCentreOfGravity: moving ? 64 * 20 : 0 }); return feed.apply(this, arguments); };
    g.feedSpeed({ speedVehicleCentreOfGravity: 0 });
    await x.r.play(LED_FX, x.rig, { seconds: 30 });
    assert.ok(/Stopped: (The car must stand still|Select P)/.test(x.r.note), x.r.note);
    assert.deepStrictEqual(x.d.sent.map(hex).slice(-2), ['43 10 01', '44 10 01'], 'the headlamps given back');
});

module.exports = () => run('core');
if (require.main === module) module.exports().then((f) => process.exit(f ? 1 : 0));
