'use strict';
// The phone remote over real HTTP on loopback, and ogni-net's firewall rule against a fake nft.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const cp = require('child_process');
const { test, run } = require('./harness');
const F = require('./fakes');
const { Remote, hotspotAddress, privateAddress } = require(path.join(F.APP, 'remote'));

function req(port, method, p, body, headers) {
    return new Promise((resolve, reject) => {
        const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: Object.assign({ 'Content-Type': 'application/json' }, headers || {}) }, (res) => {
            let b = ''; res.on('data', (c) => { b += c; }); res.on('end', () => resolve({ code: res.statusCode, body: b, headers: res.headers }));
        });
        r.on('error', reject);
        if (body) r.write(typeof body === 'string' ? body : JSON.stringify(body));
        r.end();
    });
}

test('remote: the token is needed for everything but the head unit\'s own health probe; actions reach act()', async () => {
    const acts = [];
    const api = { state: () => ({ running: null, n: 1 }), act: (name, b) => { acts.push([name, b]); return { ok: true }; }, exportText: (s) => (s === 'L' ? 'EXPORT L' : null) };
    const port = 18000 + Math.floor(Math.random() * 1000);
    const r = new Remote({ log: F.log(), api, port, helperPort: port + 1 });
    assert.strictEqual(await r.start(), true);
    try {
        assert.strictEqual((await req(port, 'GET', '/api/state')).code, 403);
        assert.strictEqual((await req(port, 'GET', '/api/state?t=nope')).code, 403);
        const h = await req(port, 'GET', '/.ogni-health');
        assert.strictEqual(h.code, 200); assert.strictEqual(h.headers['x-ogni'], '1');
        const t = r.token;
        const s = await req(port, 'GET', '/api/state?t=' + t);
        assert.strictEqual(s.code, 200); assert.deepStrictEqual(JSON.parse(s.body), { running: null, n: 1 });
        const pg = await req(port, 'GET', '/?t=' + t);
        assert.ok(/<title>Ogni<\/title>/.test(pg.body) && /default-src 'none'/.test(pg.headers['content-security-policy']));
        assert.strictEqual(JSON.parse((await req(port, 'POST', '/api/start', { effect: 'wigwag' }, { 'X-Ogni-Token': t })).body).ok, true);
        assert.deepStrictEqual(acts, [['start', { effect: 'wigwag' }]]);
        assert.strictEqual((await req(port, 'POST', '/api/start', 'not json', { 'X-Ogni-Token': t })).code, 400);
        assert.strictEqual((await req(port, 'GET', '/api/export?side=L&t=' + t)).body, 'EXPORT L');
        assert.strictEqual((await req(port, 'GET', '/api/export?side=R&t=' + t)).code, 404);
        // ten wrong tokens in a minute: then even the right one waits
        for (let i = 0; i < 11; i++) await req(port, 'GET', '/api/state?t=wrong' + i);
        assert.strictEqual((await req(port, 'GET', '/api/state?t=' + t)).code, 429);
        assert.ok(/^http:\/\/[\d.]+:\d+\/\?t=[0-9a-f]{16}$/.test(r.url()), r.url());
        assert.ok(/ogni-net/.test(r.helper.error || ''), 'no helper on the bench: ' + JSON.stringify(r.helper));
    } finally { r.stop(); }
});

test('remote: the Phone page\'s chain: requests seen and how they went, the car\'s Wi-Fi, an uplink on another interface', async () => {
    const api = { state: () => ({}), act: () => ({ ok: true }), exportText: () => null };
    const port = 19000 + Math.floor(Math.random() * 1000);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ogni-lease-')), lease = path.join(dir, 'lease.json');
    const ifaces = { wlan_bridge: [{ family: 'IPv4', address: '172.16.222.97', internal: false }] };
    const r = new Remote({ log: F.log(), api, port, helperPort: port + 1, ifaces, leaseFile: lease });
    await r.start();
    try {
        let st = r.status();
        assert.strictEqual(st.wifi, '172.16.222.97');
        assert.strictEqual(st.uplink, null);
        assert.ok(/^http:\/\/172\.16\.222\.97:\d+\/\?t=/.test(st.url));
        assert.strictEqual(st.seen.n, 0, 'the head unit\'s own requests are not counted');
        await req(port, 'GET', '/.ogni-health');
        assert.strictEqual(r.status().seen.n, 0);
        // a phone would come from the car's Wi-Fi; here from loopback, which the page counts as the head unit
        r._handle({ socket: { remoteAddress: '::ffff:172.16.222.98' }, url: '/api/state?t=old', headers: {}, method: 'GET' },
            { writeHead() {}, end() {} });
        st = r.status();
        assert.strictEqual(st.seen.n, 1);
        assert.ok(/old link/.test(st.seen.last), st.seen.last);
        r._handle({ socket: { remoteAddress: '::ffff:172.16.222.98' }, url: '/api/state?t=' + r.token, headers: {}, method: 'GET' },
            { writeHead() {}, end() {} });
        assert.strictEqual(r.status().seen.last, 'answered');
        assert.strictEqual(r.status().phones, 1);
        // the car online through a phone's hotspot (mgu-uplink's lease) is named; one on wlan_bridge is not
        fs.writeFileSync(lease, JSON.stringify({ interface: 'wlan1', ip: '172.20.10.2', prefix: 28, router: '172.20.10.1' }));
        assert.deepStrictEqual(r.status().uplink, { iface: 'wlan1', router: '172.20.10.1' });
        fs.writeFileSync(lease, JSON.stringify({ interface: 'wlan_bridge', ip: '172.16.222.97' }));
        assert.strictEqual(r.status().uplink, null);
        // no car Wi-Fi address: said so (the code still carries the usual address)
        r.ifaces = { eth0: [{ family: 'IPv4', address: '169.254.1.2', internal: false }] };
        assert.strictEqual(r.status().wifi, null);
        assert.ok(/no address|not running|ogni-net/.test(r.helper.error || ''), JSON.stringify(r.helper));
    } finally { r.stop(); }
});

test('remote: private addresses only; the hotspot address is wlan_bridge\'s', () => {
    ['127.0.0.1', '::1', '::ffff:172.16.222.98', '10.1.2.3', '192.168.4.2', '172.31.0.1', '169.254.1.1'].forEach((a) => assert.ok(privateAddress(a), a));
    ['8.8.8.8', '172.32.0.1', '::ffff:1.2.3.4', ''].forEach((a) => assert.ok(!privateAddress(a), a));
    assert.strictEqual(hotspotAddress({ wlan_bridge: [{ family: 'IPv4', address: '172.16.222.97', internal: false }], eth0: [{ family: 'IPv4', address: '169.254.199.99' }] }), '172.16.222.97');
    assert.strictEqual(hotspotAddress({ eth0: [{ family: 'IPv4', address: '10.0.0.2' }] }), '172.16.222.97');
});

/* A fake nft: keeps the chain in a file, answers list / insert / delete as nft does (handles, comments). */
function fakeNft(dir, initial) {
    const state = path.join(dir, 'chain.json');
    fs.writeFileSync(state, JSON.stringify({ next: 10, rules: initial }));
    const script = `#!/usr/bin/env node
const fs=require('fs');const f=${JSON.stringify(state)};const s=JSON.parse(fs.readFileSync(f,'utf8'));const a=process.argv.slice(2);
const save=()=>fs.writeFileSync(f,JSON.stringify(s));
fs.appendFileSync(f+'.log',a.join(' ')+'\\n');
if(a[0]==='-a'&&a[1]==='list'){console.log('table ip filter {\\n\\tchain input { # handle 1\\n\\t\\ttype filter hook input priority 0; policy accept;');s.rules.forEach(r=>console.log('\\t\\t'+r.text+' # handle '+r.h));console.log('\\t}\\n}');process.exit(0);}
if(a[0]==='insert'){const text=a.slice(5).join(' ').replace(/\\bcounter\\b/,'counter packets 0 bytes 0');s.rules.unshift({h:s.next++,text});save();process.exit(0);}
if(a[0]==='delete'){const h=Number(a[a.length-1]);s.rules=s.rules.filter(r=>r.h!==h);save();process.exit(0);}
process.exit(1);
`;
    const bin = path.join(dir, 'bin');
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'nft'), script, { mode: 0o755 });
    return { bin, rules: () => JSON.parse(fs.readFileSync(state, 'utf8')).rules, log: () => fs.readFileSync(state + '.log', 'utf8') };
}

function fw(bin, what) {
    const out = cp.execFileSync(process.execPath, [path.join(F.ROOT, 'native/ogni-net/firewall.js'), what], { env: Object.assign({}, process.env, { PATH: bin + ':' + process.env.PATH }), encoding: 'utf8' });
    return JSON.parse(out);
}

test('ogni-net: opens exactly one tagged rule ahead of the drop, keeps it, replaces a misplaced one, closes only its own', () => {
    if (fs.existsSync('/usr/sbin/nft') || fs.existsSync('/sbin/nft')) { console.log('       (skipped: this machine has a real nft)'); return; }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ogni-nft-'));
    const n = fakeNft(dir, [{ h: 3, text: 'iifname "wlan_bridge" tcp dport { 5000, 7000 } accept' }, { h: 4, text: 'jump logblocked' }, { h: 5, text: 'iifname "wlan_bridge" tcp dport 18880 accept comment "mgu-light-net"' }]);
    assert.deepStrictEqual(fw(n.bin, 'open'), { ok: true, changed: true, error: null, packets: 0 });
    let rules = n.rules();
    assert.strictEqual(rules[0].text, 'iifname "wlan_bridge" tcp dport 18930 counter packets 0 bytes 0 accept comment "ogni-net"');
    assert.deepStrictEqual(fw(n.bin, 'open'), { ok: true, changed: false, error: null, packets: 0 });
    // what the rule let in is reported (the Phone page shows it)
    rules = n.rules(); rules[0].text = rules[0].text.replace('packets 0 bytes 0', 'packets 7 bytes 420');
    fs.writeFileSync(path.join(dir, 'chain.json'), JSON.stringify({ next: 15, rules }));
    assert.strictEqual(fw(n.bin, 'status').packets, 7);
    assert.deepStrictEqual(fw(n.bin, 'open'), { ok: true, changed: false, error: null, packets: 7 });
    // a rule of ours without a counter (ogni-net 0.1.0) is replaced by one with it
    rules = n.rules(); rules[0].text = 'iifname wlan_bridge tcp dport 18930 accept comment "ogni-net"';
    fs.writeFileSync(path.join(dir, 'chain.json'), JSON.stringify({ next: 16, rules }));
    assert.strictEqual(fw(n.bin, 'open').changed, true);
    assert.ok(/counter packets 0/.test(n.rules()[0].text) && n.rules().filter((r) => /ogni-net/.test(r.text)).length === 1);
    // a reload put our rule after the jump: moved back to the top
    rules = n.rules(); const ours = rules.shift(); rules.splice(2, 0, ours);
    fs.writeFileSync(path.join(dir, 'chain.json'), JSON.stringify({ next: 20, rules }));
    assert.strictEqual(fw(n.bin, 'open').changed, true);
    assert.ok(/ogni-net/.test(n.rules()[0].text) && n.rules().filter((r) => /ogni-net/.test(r.text)).length === 1);
    assert.deepStrictEqual(fw(n.bin, 'close'), { ok: true, changed: true, error: null });
    rules = n.rules();
    assert.ok(!rules.some((r) => /ogni-net/.test(r.text)));
    assert.ok(rules.some((r) => /mgu-light-net/.test(r.text)), 'another tool\'s rule is left alone');
    assert.ok(!/stdin|-f -/.test(n.log()), 'nft gets arguments, never a script on stdin');
});

module.exports = () => run('remote');
if (require.main === module) module.exports().then((f) => process.exit(f ? 1 : 0));
