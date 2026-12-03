'use strict';
// A tiny test runner: test(name, fn) collects, run() runs them in order and reports.
const tests = [];
function test(name, fn) { tests.push({ name, fn }); }
async function run(label) {
    let failed = 0;
    for (const t of tests) {
        try { await t.fn(); console.log('  ok   ' + t.name); } catch (e) { failed++; console.log('  FAIL ' + t.name + '\n       ' + String(e && e.stack || e).split('\n').slice(0, 6).join('\n       ')); }
    }
    console.log((label || 'tests') + ': ' + (tests.length - failed) + '/' + tests.length + ' passed');
    tests.length = 0;
    return failed;
}
module.exports = { test, run };
