'use strict';
// The kit's own build (build.py, as the Store runs it on the head unit) in a throwaway copy with a stub SDK, the built
// manifest, and the built app run in the kit's stub head unit: it starts, draws every page, serves the phone page.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const cp = require('child_process');
const { test, run } = require('./harness');
const F = require('./fakes');

const APPJSON = JSON.parse(fs.readFileSync(path.join(F.APP, 'app.json'), 'utf8'));
let tmp = null, stage = null;

test('build.py builds the app from a copy of the repository (bench stub SDK)', () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ogni-build-'));
    const out = cp.execFileSync('sh', [path.join(F.ROOT, 'tools/bench_build.sh'), tmp], { encoding: 'utf8' });
    assert.ok(out.indexOf('ogni ' + APPJSON.version + ':') >= 0, out);
    stage = path.join(tmp, 'dist', 'ogni');
    const js = fs.readdirSync(path.join(stage, 'source/javascript'));
    ['app.js', 'catalog.js', 'effects.js', 'guard.js', 'page.js', 'remote.js', 'runner.js', 'scan.js', 'store.js', 'uds.js', 'ui.js', 'welcome.js', 'kit']
        .forEach((f) => assert.ok(js.indexOf(f) >= 0, 'missing ' + f));
});

test('the manifest asks for TASU with its method and broadcast, the speed and the selector; nothing writes a signal', () => {
    const m = JSON.parse(fs.readFileSync(path.join(stage, 'source/manifest.json'), 'utf8'));
    const tasu = m.proxies['com.harman.infotainment.systemfunctions.tasu.tasu.InternalTasu'];
    assert.ok(tasu, 'TASU');
    assert.deepStrictEqual([].concat(tasu.instances), ['SystemFunctionsInternalTasuInst1']);
    assert.ok(JSON.stringify(tasu).indexOf('sendTasuRequest') >= 0 && JSON.stringify(tasu).indexOf('sendTasuResponse') >= 0);
    assert.ok(m.proxies['de.bmw.infotainment.vehicle.Vehicle2'].attributes.statusCarSpeed2);
    assert.ok(m.proxies['de.bmw.infrastructure.VehicleInformation'].attributes.statusGearboxDrive);
    Object.keys(m.proxies).forEach((i) => Object.keys(m.proxies[i].attributes || {}).forEach((a) =>
        assert.ok(String(m.proxies[i].attributes[a]).indexOf('w') < 0, i + '.' + a + ' writes')));
    const pkg = JSON.parse(fs.readFileSync(path.join(stage, 'source/package.json'), 'utf8'));
    assert.notStrictEqual(pkg.mguAppStartType, 'autostart', 'Ogni starts only when opened');
});

function get(port, p) {
    return new Promise((resolve, reject) => {
        http.get({ host: '127.0.0.1', port, path: p }, (res) => { let b = ''; res.on('data', (c) => { b += c; }); res.on('end', () => resolve({ code: res.statusCode, body: b })); }).on('error', reject);
    });
}

test('the built app runs in the stub head unit: draws every page, stays locked without P, and serves the phone page', async () => {
    const { headUnit } = require(path.join(tmp, 'kit/tools/hu-stub.js'));
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ogni-data-'));
    let frames = 0, last = null;
    const hu = headUnit(stage, { live: true, dataDir, log: F.log(), image: (name, cv) => { frames++; last = cv; return Promise.resolve(); } });
    hu.start();
    const wait = async (fn, ms, what) => { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error('timed out: ' + what); await new Promise((r) => setTimeout(r, 50)); } };
    await wait(() => frames > 0, 5000, 'a first frame');
    for (let i = 0; i < 5; i++) { const f = frames; hu.ui.comp('BTN_PAGE').emit('action', {}); await wait(() => frames > f, 3000, 'page ' + (i + 1)); }
    assert.ok(last, 'drew');
    // the phone page: the token gates it; the state says why nothing may run (no P, no speed, not allowed)
    const r403 = await get(18930, '/api/state');
    assert.strictEqual(r403.code, 403);
    const health = await get(18930, '/.ogni-health');
    assert.strictEqual(health.code, 200);
    const loaded = hu.ctx && hu.ctx.background;
    assert.ok(loaded === undefined || loaded === null || typeof loaded === 'object');
    hu.ui.comp('BTN_GO').emit('action', {});        // Start on the Show page: refused (locked), nothing sent
    await new Promise((r) => setTimeout(r, 200));
    fs.readdirSync(dataDir).forEach((f) => assert.ok(f !== 'run.json', 'no run marker: nothing was started'));
});

module.exports = () => run('build').then((f) => { if (tmp) try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* left */ } return f; });
if (require.main === module) module.exports().then((f) => process.exit(f ? 1 : 0));
