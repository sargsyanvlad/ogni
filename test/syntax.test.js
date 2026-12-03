'use strict';
// The head unit runs Node 8.16.2: nothing newer than ES2017 in what ships (the app and the tool).
// 1. No library call Node 8 lacks (a regex over the sources: these would only fail at run time on the car).
// 2. eslint at ecmaVersion 2017 (rejects ?., ??, object spread, catch without a binding at parse time), when an eslint
//    is at hand: OGNI_ESLINT=<path to eslint 8>, or node_modules/.bin/eslint. Without one this part is skipped and says so.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { test, run } = require('./harness');
const F = require('./fakes');

const SHIPPED = [].concat(
    fs.readdirSync(F.APP).filter((f) => /\.js$/.test(f)).map((f) => path.join(F.APP, f)),
    fs.readdirSync(path.join(F.ROOT, 'native/ogni-net')).filter((f) => /\.js$/.test(f)).map((f) => path.join(F.ROOT, 'native/ogni-net', f)));

const NEWER = [
    [/\.flat(Map)?\(/, 'Array flat / flatMap (Node 11)'], [/Object\.fromEntries/, 'Object.fromEntries (Node 12)'], [/\.finally\(/, 'Promise finally (Node 10)'],
    [/\.matchAll\(/, 'matchAll (Node 12)'], [/\.trim(Start|End)\(/, 'trimStart / trimEnd (Node 10)'], [/globalThis/, 'globalThis (Node 12)'],
    [/\.replaceAll\(/, 'replaceAll (Node 15)'], [/Promise\.allSettled/, 'Promise.allSettled (Node 12)'], [/\bfs\.rmSync\b/, 'fs.rmSync (Node 14)'],
    [/recursive:\s*true/, 'mkdir / rm recursive (Node 10 / 12)'], [/\?\.[\w([]/, 'optional chaining'], [/\?\?/, 'nullish coalescing'],
    [/new URL\(/, 'the URL global (Node 10): use require(\'url\').URL'], [/\bqueueMicrotask\b/, 'queueMicrotask (Node 11)'],
];

test('no library call or syntax newer than Node 8 in the app and the tool', () => {
    SHIPPED.forEach((f) => {
        const src = fs.readFileSync(f, 'utf8').replace(/`[\s\S]*?`/g, '``');      // the phone page's HTML runs in the phone's browser
        NEWER.forEach((n) => assert.ok(!n[0].test(src), path.basename(f) + ': ' + n[1]));
    });
});

test('eslint at ecmaVersion 2017 over the app and the tool', () => {
    const bin = process.env.OGNI_ESLINT || path.join(F.ROOT, 'node_modules/.bin/eslint');
    if (!fs.existsSync(bin)) { console.log('       (skipped: no eslint; set OGNI_ESLINT to an eslint 8)'); return; }
    cp.execFileSync(bin, ['--no-eslintrc', '-c', path.join(F.ROOT, 'tools/eslint.config.json')].concat(SHIPPED), { encoding: 'utf8' });
});

module.exports = () => run('syntax');
if (require.main === module) module.exports().then((f) => process.exit(f ? 1 : 0));
