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
    ['app.js', 'catalog.js', 'effects.js', 'guard.js', 'page.js', 'qrphone.js', 'remote.js', 'runner.js', 'scan.js', 'store.js', 'uds.js', 'ui.js', 'welcome.js', 'kit']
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

test('the Phone page\'s QR code: every module whole screen pixels at the car\'s scale, one rect per dark run, black on white', () => {
    const UI = require(path.join(stage, 'source/javascript/ui.js'));
    const qr = require(path.join(stage, 'source/javascript/kit/qr.js'));
    const url = 'http://172.16.222.97:18930/?t=0123456789abcdef';
    const q = qr.encode(Buffer.from(url), { ecl: 'L' });
    assert.strictEqual(q.version, 3, 'a short address: version 3, 29 modules');
    [1, 1.165, 1.228].forEach((sc) => {
        const rects = [], cv = { textScale: sc, fillRect: (x, y, w, h, c) => rects.push([x, y, w, h, c]) };
        const side = UI.drawQr(cv, q, 284, 78, 352);
        const whole = (v) => Math.abs(v * sc - Math.round(v * sc)) < 1e-6;
        rects.forEach((r) => assert.ok(whole(r[0]) && whole(r[1]) && whole(r[0] + r[2]) && whole(r[1] + r[3]), sc + ': ' + r.join(',')));
        assert.strictEqual(rects[0][4], '#ffffff');
        assert.ok(rects.slice(1).every((r) => r[4] === '#000000'));
        const dev = rects[0][2] * sc / (q.size + 8);
        assert.ok(Number.isInteger(Math.round(dev * 1e6) / 1e6) && dev >= 8, sc + ': ' + dev + ' screen px a module');
        assert.ok(side <= 352 && rects.length < q.size * q.size / 2, 'merged runs: ' + rects.length);
    });
});

test('Settings > QR log for phone in the built app: the kit\'s dictionary is there, the sheet draws a code, its text reads back', () => {
    const QP = require(path.join(stage, 'source/javascript/qrphone.js'));
    assert.ok(fs.existsSync(path.join(stage, 'source/javascript/kit/qrlog-dict-1.txt')) && QP.dictionary(), 'the dictionary in the built app');
    const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ogni-qrl-')), 'ogni.log');
    fs.writeFileSync(log, '2026-12-04T18:41:00.000Z INFO starting ogni ' + APPJSON.version + '\n2026-12-04T18:41:03.000Z WARN text BTN_GO: INVALID_MODELID\n');
    const sh = QP.qrPhoneSheet({ file: log, app: 'ogni', version: APPJSON.version });
    const fills = [], texts = [];
    const cv = new Proxy({ textScale: 1.165, extra: 0 }, { get: (o, k) => (k in o ? o[k] : (k === 'fillRect' ? (x, y, w, h, c) => fills.push(c)
        : k === 'text' ? (s) => texts.push(s) : () => cv)) });
    const theme = new Proxy({}, { get: () => '#808080' });
    const targets = sh.draw(cv, theme);
    assert.strictEqual(sh.title, 'QR log for phone');
    assert.ok(fills[0] === '#ffffff' && fills.length > 50 && fills.slice(1).every((c) => c === '#000000'), 'the code, black on white');
    assert.ok(texts.indexOf('Page 1 of 1') >= 0 && texts.indexOf('Size: Medium') >= 0, texts.join(' | '));
    assert.strictEqual(targets.length, 5);
    const pages = sh.contents();
    assert.ok(/^OGNILOG1 d1 ogni \S+ 1\/1\n[A-Za-z0-9+/=]+$/.test(pages[0]), pages[0]);
    assert.strictEqual(QP.decode(pages[0], QP.dictionary()).text, '-- 2026-12-04 (UTC)\n18:41:00 starting ogni ' + APPJSON.version + '\n18:41:03 WARN text BTN_GO: INVALID_MODELID');
    assert.strictEqual(sh.press(), null, 'Next on the only page');
    sh.move(1); assert.strictEqual(sh.press(), null); assert.ok(sh.draw(cv, theme) && texts.indexOf('Size: Small') >= 0, 'the size moves on');
    sh.move(1); sh.move(1); assert.strictEqual(sh.press(), 'close', 'Back');
});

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
