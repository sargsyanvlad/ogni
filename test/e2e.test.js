'use strict';
// The whole built app in the kit's stub head unit, with a fake TASU behind the kit's real Diag: scan, test two lamps,
// play a show and stop it, Police a side at a time by the headlamps' own LED and by the body controller's outputs, read
// the welcome light, export it over the phone API. Every request that reaches the fake
// car is checked against Ogni's own list, and the car's lamps must be given back at the end.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const cp = require('child_process');
const { test, run } = require('./harness');
const F = require('./fakes');

const IDS = new Map([[0x40, [0x0F, 0x26, 0x80]], [0x43, [0x0F, 0x26, 0xC8]], [0x44, [0x0F, 0x26, 0xD8]], [0x12, [0x0F, 0x26, 0xE8]]]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms, what) { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error('timed out: ' + what); await sleep(40); } }
function get(port, p) {
    return new Promise((resolve, reject) => {
        http.get({ host: '127.0.0.1', port, path: p }, (res) => { let b = ''; res.on('data', (c) => { b += c; }); res.on('end', () => resolve({ code: res.statusCode, body: b })); }).on('error', reject);
    });
}

test('scan, test, show, stop, welcome read and export, end to end through the app', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ogni-e2e-'));
    cp.execFileSync('sh', [path.join(F.ROOT, 'tools/bench_build.sh'), tmp], { encoding: 'utf8' });
    const stage = path.join(tmp, 'dist', 'ogni');
    const C = require(path.join(stage, 'source/javascript/catalog.js'));
    const W = require(path.join(stage, 'source/javascript/welcome.js'));
    const welcome = W.serialize([{ id: 1, pairs: [[25, 100], [50, 100], [25, 0]] }, { id: 4, pairs: [[40, 60]] }]);
    const { headUnit } = require(path.join(tmp, 'kit/tools/hu-stub.js'));
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ogni-e2e-data-'));
    const hu = headUnit(stage, { live: true, dataDir, log: F.log(), sets: { allowed: true, track: true }, image: () => Promise.resolve() });

    // the fake car behind TASU: every request is logged and must be one of Ogni's
    const car = [], sessions = new Set(), bad = [];
    let onFrame = null;
    // the headlamps' LEDs (22 D6DB, 15 channels of 5 bytes): channel 4 lights while the body controller's high beam does
    let highUntil = 0;
    const leds = () => { const r = []; for (let ch = 1; ch <= 15; ch++) r.push(ch === 4 && Date.now() < highUntil ? 90 : 0, 3, 0xE8, 9, 1); return r; };
    // the body controller's two high beam outputs (22 E3B9: a spare byte, then one per output; 2F E3B5)
    const out = { 7: 0, 8: 0 };
    const frame = (ecu, uds) => [0, 0, 0, 0, 0, 0, ecu, 0, 0].concat(uds);
    const answer = (target, sid, d) => {
        if (sid === 0x22 && d[0] === 0xF1 && d[1] === 0x50) return IDS.has(target) ? [0x62, 0xF1, 0x50].concat(IDS.get(target)) : null;
        if (sid === 0x22 && d[0] === 0x30) return [0x62, 0x30, d[1]].concat(d[1] === 0x09 ? welcome.slice(0, 252) : welcome.slice(252));
        if (sid === 0x22 && d[0] === 0xD6 && d[1] === 0xDB) return [0x62, 0xD6, 0xDB].concat(leds());
        if (sid === 0x22 && d[0] === 0xE3 && target === 0x40) return [0x62, 0xE3, 0xB9, 0].concat(Array.from({ length: 64 }, (v, i) => out[i + 1] || 0));
        if (sid === 0x22) return [0x62, d[0], d[1], 0, 0];
        if (sid === 0x2F && target === 0x40) {
            if (!sessions.has(target)) return [0x7F, 0x2F, 0x7F];
            out[d[3]] = d[2] === 0x03 ? d[4] : 0;
            return [0x6F, 0xE3, 0xB5, d[2], d[3]];
        }
        if (sid === 0x2E && d[3] === 0x05 && sessions.has(target)) highUntil = Date.now() + ((d[4] << 8) | d[5]) * 10;
        if (sid === 0x10) { if (d[0] === 0x03) sessions.add(target); else { sessions.delete(target); if (target === 0x40) out[7] = out[8] = 0; } return [0x50, d[0], 0, 0x32, 1, 0xF4]; }
        if (sid === 0x3E) return [0x7E, 0];
        if (sid === 0x2E) return sessions.has(target) ? [0x6E, d[0], d[1]] : [0x7F, 0x2E, 0x7F];
        if (sid === 0x31) return sessions.has(target) ? [0x71].concat(d.slice(0, 3)) : [0x7F, 0x31, 0x7F];
        return [0x7F, sid, 0x11];
    };
    Object.assign(hu.ctx.signals, {
        proxy: async (iface) => ({ iface }),
        on: async (p, ev, fn) => { if (ev === 'sendTasuResponse') onFrame = fn; },
        onAvailable: async (p, fn) => { fn(true); },
        call: async (p, method, a) => {
            const d = Array.from(a.udsData);
            car.push([a.targetAddress, a.serviceID].concat(d));
            if (a.targetAddress !== 0xDF && !C.permitted(a.targetAddress, a.serviceID, d)) bad.push(C.hex2(a.targetAddress) + ' ' + C.hex2(a.serviceID) + ' ' + d.map(C.hex2).join(' '));
            setTimeout(() => {
                if (a.targetAddress === 0xDF) IDS.forEach((b, ecu) => { const u = answer(ecu, a.serviceID, d); if (u) onFrame({ udsResponse: Buffer.from(frame(ecu, u)), errorCode: 'NO_ERROR' }); });
                else { const u = answer(a.targetAddress, a.serviceID, d); if (u) onFrame({ udsResponse: Buffer.from(frame(a.targetAddress, u)), errorCode: 'NO_ERROR' }); }
            }, 15);
            return 'NO_ERROR';
        },
    });
    hu.start();
    await until(() => hu.ctx.ogni, 5000, 'the app');
    const app = hu.ctx.ogni;
    // parked in P, standing still: the car sends its speed again and again
    const car0 = { kmh: 0, stage: 'P' };
    const feed = () => {
        hu.feed('de.bmw.infotainment.vehicle.Vehicle2', 'statusCarSpeed2', { speedVehicleCentreOfGravity: Math.round(car0.kmh * 64) });
        hu.feed('de.bmw.infrastructure.VehicleInformation', 'statusGearboxDrive', { statusActualStageDrive: car0.stage });
    };
    const feeder = setInterval(feed, 200);
    try {
        assert.strictEqual(app.state().track.on, false, 'track mode is off at every start, though saved on');
        await until(() => app.link.available && app.state().why === null, 4000, 'unlocked: ' + JSON.stringify(app.state().why));
        assert.strictEqual((await app.act('start', {})).ok, false, 'no show before a scan');
        await app.act('scan', {});
        assert.deepStrictEqual(app.state().scan.units.map((u) => u.name), ['BDC_G05', 'FLM02X_L', 'FLM02X_R']);
        for (const id of ['flm.L.0', 'flm.R.0']) {
            assert.strictEqual((await app.act('test', { id })).ok, true, id);
            await until(() => app.state().ask && app.state().ask.id === id, 5000, 'the question after testing ' + id);
            await app.act('mark', { id, r: 'seen' });
            await until(() => app.state().why === null, 15000, 'the rest after the test');
        }
        // the headlamps' LED channels in a show (Sweep runs across them; FLM02X here: no side holds)
        assert.strictEqual(app.state().scan.hold, null);
        assert.strictEqual(app.state().effects.find((e) => e.id === 'sweep').why, null);
        assert.strictEqual((await app.act('start', { effect: 'sweep', seconds: 15, speed: 'fast' })).ok, true);
        await until(() => app.state().running === 'show', 2000, 'the show');
        await until(() => car.filter((q) => q[1] === 0x31 && q[2] === 0x01).length >= 4, 6000, 'four lamp requests');
        await app.act('stop', {});
        await until(() => app.state().running === null, 5000, 'stopped');
        assert.strictEqual(sessions.size, 0, 'every unit left the session: ' + Array.from(sessions).map(C.hex2).join(' '));
        assert.ok(!fs.existsSync(path.join(dataDir, 'run.json')), 'no run marker left');
        // Police on these FLM02X headlamps: the first strobe finds the high beam's LED and keeps it, then two flashes
        // left, two right with the low beam on under them
        assert.deepStrictEqual(app.state().scan.sides, { ok: true, text: 'Headlamps FLM02X: a side at a time (LED not found yet)' });
        assert.ok(/^Two flashes left, two right: high beam/.test(app.state().effects.find((e) => e.id === 'police').blurb));
        app.runner.restUntil = 0; car.splice(0);
        const flashes = () => car.filter((q) => q[1] === 0x31 && q[2] === 0x01);
        assert.strictEqual((await app.act('start', { effect: 'police', seconds: 15 })).ok, true);
        await until(() => flashes().length >= 5, 9000, 'five flashes');
        await app.act('stop', {});
        await until(() => app.state().running === null, 5000, 'Police stopped');
        assert.deepStrictEqual(flashes().slice(0, 5).map((q) => q.map(C.hex2).join(' ')), ['43', '43', '44', '44', '43'].map((a) => a + ' 31 01 A5 4B 04 5A 01'));
        assert.ok(car.some((q) => q[0] === 0x40 && q[1] === 0x2E && q[5] === 0x03 && q[7] === 0xC8), 'the low beam on');
        assert.strictEqual(app.state().scan.sides.text, 'Headlamps FLM02X: a side at a time, LED 4 / 4');
        assert.strictEqual(sessions.size, 0, 'every unit left the session after Police');
        // the body controller's own outputs, one for each side's high beam: seen lit, Police takes them before the LEDs
        assert.ok(!car.some((q) => q[1] === 0x2F), 'not touched while the LEDs do it');
        for (const id of ['out.L', 'out.R']) {
            app.runner.restUntil = 0;
            assert.strictEqual((await app.act('test', { id })).ok, true, id);
            await until(() => app.state().ask && app.state().ask.id === id, 5000, 'the question after testing ' + id);
            assert.deepStrictEqual(out, { 7: 0, 8: 0 }, 'given back after the test');
            await app.act('mark', { id, r: 'seen' });
        }
        assert.strictEqual(app.state().scan.sides.text, 'High beam a side at a time: body controller, seen lit');
        car.splice(0);
        const fired = () => car.filter((q) => q[1] === 0x2F && q[4] === 0x03).map((q) => (q[5] === 7 ? 'L' : 'R')).join('');
        assert.strictEqual((await app.act('start', { effect: 'police', seconds: 15 })).ok, true);
        await until(() => fired().length >= 5, 9000, 'five flashes on the outputs');
        await app.act('stop', {});
        await until(() => app.state().running === null, 5000, 'Police on the outputs stopped');
        assert.strictEqual(fired().slice(0, 5), 'LLRRL');
        assert.ok(!car.some((q) => q[0] !== 0x40), 'the headlamps left alone');
        assert.deepStrictEqual(out, { 7: 0, 8: 0 }); assert.strictEqual(sessions.size, 0, 'the session left');
        // one of them marked as doing nothing: back to the LEDs
        await app.act('mark', { id: 'out.R', r: 'none' });
        assert.strictEqual(app.state().scan.sides.text, 'Headlamps FLM02X: a side at a time, LED 4 / 4');
        // welcome light: reads only, a backup kept, the export over the phone API
        assert.strictEqual((await app.act('welcomeread', {})).ok, true);
        assert.strictEqual(app.state().welcome.L.seqs, 2);
        assert.strictEqual(fs.readdirSync(path.join(dataDir, 'welcome')).length, 2, 'both sides kept');
        await app.act('welcomeexport', {});
        const ex = await get(18930, '/api/export?side=L&t=' + app.remote.token);
        assert.strictEqual(ex.code, 200);
        assert.ok(ex.body.indexOf(W.hex(W.split(welcome).r3009)) >= 0, 'the export holds the record as read (1x, 100 %)');
        assert.ok(fs.existsSync(path.join(dataDir, 'ogni-welcome-left.txt')));
        const st = JSON.parse((await get(18930, '/api/state?t=' + app.remote.token)).body);
        assert.strictEqual(st.running, null);
        // track mode: nothing before the disclaimer is accepted; then a show while driving, on track lamps only
        await until(() => app.state().why === null, 15000, 'the rest after the show');
        hu.ctx.settings.set('track', true, 'user');
        assert.deepStrictEqual([app.state().track.on, app.state().track.accepted], [true, false]);
        const refused = await app.act('start', { effect: 'strobe', seconds: 15 });
        assert.ok(!refused.ok && /disclaimer/.test(refused.error), JSON.stringify(refused));
        car0.kmh = 60; car0.stage = 'D';
        await sleep(300);
        assert.strictEqual((await app.act('trackaccept', { from: 'phone' })).ok, true);
        await until(() => app.state().why === null, 3000, 'track mode open while driving: ' + app.state().why);
        assert.ok(app.state().testWhy, 'lamp tests stay parked-only');
        const before = car.length;
        assert.strictEqual((await app.act('start', { effect: 'strobe', seconds: 15 })).ok, true);
        await until(() => app.state().running === 'show', 2000, 'the track show');
        await until(() => car.slice(before).filter((q) => q[1] === 0x2E).length >= 3, 6000, 'track flashes');
        hu.ctx.settings.set('track', false, 'user');
        await until(() => app.state().running === null, 5000, 'switching track mode off ends the show');
        const trackReqs = car.slice(before).filter((q) => q[1] === 0x2E || q[1] === 0x31);
        trackReqs.forEach((q) => assert.ok(q[0] === 0x40 && [0x05, 0x08, 0x09, 0x0A].indexOf(q[5]) >= 0, 'track lamp only: ' + q.map(C.hex2).join(' ')));
        assert.strictEqual(sessions.size, 0, 'sessions left after the track show');
        assert.deepStrictEqual(bad, [], 'requests outside Ogni\'s list');
        assert.ok(!car.some((q) => q[1] === 0x2E && q[2] === 0x30), 'no coding write ever');
    } finally {
        clearInterval(feeder);
    }
});

module.exports = () => run('e2e');
if (require.main === module) module.exports().then((f) => process.exit(f ? 1 : 0));
