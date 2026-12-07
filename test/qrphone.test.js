'use strict';
// Settings > QR log for phone (apps/ogni/qrphone.js): codes of plain ASCII text a phone's camera reads and copies, each
// fits its code, any page reads alone, and the pasted text of every page (any order, wrapped, words around) gives the
// log back exactly. The kit's own QR log stays as it is (kit/runtime/qrlog.js).
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const { test, run } = require('./harness');
const F = require('./fakes');
const QP = require(path.join(F.APP, 'qrphone'));
const qr = require(path.join(F.ROOT, 'kit/runtime/qr.js'));
const { logText } = require(path.join(F.ROOT, 'kit/runtime/qrlog.js'));

const DICT = QP.dictionary();
/** A log file as the kit writes it (ISO time, level, message), `n` lines over two days, and the kit's short form of it. */
function sampleLog(n) {
    const words = ['scan: 0x40 answered 62 D667', 'show Police: 0x40 31 01 D0AB ok', 'runner: lamps off, 10 01 sent', 'guard: P, speed 0, link up',
        'click BTN_GO', 'state MAIN covered by an HMI popup', 'renderd: on screen', 'WARN text BTN_NEXT: RemoteError INVALID_MODELID'];
    const lines = [];
    let t = Date.UTC(2026, 11, 3, 23, 50, 0);
    for (let i = 0; i < n; i++) {
        t += 1000 * (1 + (i * 7919) % 97);
        const w = words[i % words.length], lvl = /^WARN /.test(w) ? 'WARN' : 'INFO';
        lines.push(new Date(t).toISOString() + ' ' + lvl + ' ' + w.replace(/^WARN /, '') + ' #' + i);
    }
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ogni-qrp-')), 'ogni.log');
    fs.writeFileSync(f, lines.join('\n') + '\n');
    return logText(f);
}

test('the kit\'s dictionary is found, and every code is plain ASCII text (the header, then Base64) that fits its code', () => {
    assert.ok(DICT && DICT.length > 100, 'kit/runtime/qrlog-dict-1.txt');
    const text = sampleLog(400);
    Object.keys(QP.SIZES).forEach((size) => {
        assert.strictEqual(qr.capacity(QP.SIZES[size].version, 'L'), QP.SIZES[size].cap, size + ': the capacity as the kit\'s qr.js says');
        const list = QP.pages(text, size, 'ogni 0.4.1', DICT);
        assert.ok(list.length > 1 && list.length <= QP.MAX_PAGES, size + ': ' + list.length + ' pages');
        list.forEach((p, i) => {
            assert.ok(/^OGNILOG1 d1 ogni 0\.4\.1 \d+\/\d+\n[A-Za-z0-9+/]+=*$/.test(p), size + ' page ' + (i + 1) + ': ' + p.slice(0, 60));
            assert.ok(p.indexOf(' ' + (i + 1) + '/' + list.length + '\n') > 0);
            assert.ok(Buffer.byteLength(p) <= QP.SIZES[size].cap, size + ' page ' + (i + 1) + ': ' + Buffer.byteLength(p) + ' bytes');
            const q = qr.encode(Buffer.from(p), { version: QP.SIZES[size].version, ecl: 'L' });
            assert.strictEqual(q.size, 17 + 4 * QP.SIZES[size].version, 'the same code size on every page');
        });
    });
});

test('every page reads alone: its own day line first, the newest lines on page 1', () => {
    const text = sampleLog(400), list = QP.pages(text, 'medium', 'ogni 0.4.1', DICT);
    const lines = text.split('\n');
    list.forEach((p, i) => {
        const r = QP.decode(p, DICT);
        assert.deepStrictEqual([r.pages, r.bad], [[i + 1], []], 'page ' + (i + 1));
        assert.ok(/^-- 2026-12-0[34] \(UTC\)$/.test(r.text.split('\n')[0]), 'page ' + (i + 1) + ' starts with its day: ' + r.text.split('\n')[0]);
    });
    assert.strictEqual(QP.decode(list[0], DICT).text.split('\n').pop(), lines[lines.length - 1], 'page 1 ends with the newest line');
});

test('the pasted text of every page, in any order, wrapped, with words around it, gives the log back exactly', () => {
    const text = sampleLog(250);
    ['large', 'medium', 'small'].forEach((size) => {
        const list = QP.pages(text, size, 'ogni 0.4.1', DICT);
        // how a chat may carry it: pages shuffled, Base64 wrapped at 76, a note between pages, spaces at the ends
        const wrap = (p) => { const nl = p.indexOf('\n'); return p.slice(0, nl + 1) + p.slice(nl + 1).replace(/(.{76})/g, '$1\n') + '  '; };
        const pasted = list.map((p, i) => ({ p: wrap(p), k: (i * 5) % list.length })).sort((a, b) => a.k - b.k)
            .map((x, i) => 'страница ' + i + ':\n' + x.p).join('\n\n');
        const r = QP.decode(pasted, DICT);
        assert.deepStrictEqual([r.bad, r.missing, r.of], [[], [], list.length], size);
        assert.ok(list.length < QP.MAX_PAGES, size + ': all of it in ' + list.length + ' pages');
        assert.strictEqual(r.text, text, size + ': the whole log back');
        assert.strictEqual(r.app, 'ogni 0.4.1');
    });
});

test('a missing page and a page cut short are named; nothing is made up for them', () => {
    const list = QP.pages(sampleLog(300), 'medium', 'ogni 0.4.1', DICT);
    assert.ok(list.length >= 3);
    const cut = list[1].slice(0, Math.floor(list[1].length / 2));
    const r = QP.decode([list[0], cut].concat(list.slice(3)).join('\n'), DICT);
    assert.deepStrictEqual(r.missing, [3]);
    assert.deepStrictEqual(r.bad, [2]);
    assert.ok(r.text.length > 0);
    assert.strictEqual(QP.decode('nothing here', DICT).pages.length, 0);
});

test('an empty log, an over-long line, the relative times', () => {
    assert.strictEqual(QP.decode(QP.pages('', 'medium', 'ogni 0.4.1', DICT)[0], DICT).text, '(the log is empty)');
    let x = 1, noise = '';                       // text deflate cannot shrink much
    for (let i = 0; i < 3000; i++) { x = (x * 48271) % 2147483647; noise += (x % 36).toString(36); }
    const long = '-- 2026-12-04 (UTC)\n10:00:00 ' + noise + '\n10:00:05 after';
    const r = QP.decode(QP.pages(long, 'large', 'ogni 0.4.1', DICT).join('\n'), DICT);
    assert.strictEqual(r.text, '-- 2026-12-04 (UTC)\n10:00:05 after', 'a line too long for a code is left out, not cut');
    const ls = ['-- d', '23:59:58 a', '23:59:59 b', '00:00:03 c', '00:00:03 d'];
    assert.deepStrictEqual(QP.relTimes(ls), ['-- d', '23:59:58 a', '+1 b', '00:00:03 c', '+0 d']);
    assert.deepStrictEqual(QP.absTimes(QP.relTimes(ls)), ls);
});

test('tools/qrlog_decode.js prints the log from a pasted file and names what is missing', () => {
    const text = sampleLog(200), list = QP.pages(text, 'medium', 'ogni 0.4.1', DICT);
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ogni-qrp-')), 'pasted.txt');
    fs.writeFileSync(f, list.slice(1).join('\n'));
    const r = cp.spawnSync(process.execPath, [path.join(F.ROOT, 'tools/qrlog_decode.js'), f], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(r.stdout.indexOf('# ogni 0.4.1: pages ') === 0, r.stdout.slice(0, 80));
    assert.ok(/missing pages: 1\b/.test(r.stderr), r.stderr);
    const lines = r.stdout.split('\n');
    assert.ok(text.indexOf(lines.slice(1, 4).join('\n')) >= 0, 'the lines as they were');
});

run('qrphone.test.js').then((n) => process.exit(n ? 1 : 0));
