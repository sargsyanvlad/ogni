'use strict';
// Releases (0.4.3). mgu Store offers every new commit on main as an update and installs one only under a new version: after a
// docs-only merge left the version at 0.4.2 it listed Ogni as "0.4.2 -> 416ead6" and could not install it (the owner's photo,
// 2026-12-08). So every merge to main raises the version, the same in apps/ogni/app.json and mgu-repo.json, and STATUS.md and
// the test plan name it (CLAUDE.md, "Releases").
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { test, run } = require('./harness');
const F = require('./fakes');

const read = (f) => fs.readFileSync(path.join(F.ROOT, f), 'utf8');
const APPJSON = JSON.parse(read('apps/ogni/app.json'));
const REPO = JSON.parse(read('mgu-repo.json'));
const comp = (repo, id) => (repo.components || []).filter((c) => c.id === id)[0];
const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;
/** a is a higher x.y.z than b */
function newer(a, b) {
    const x = SEMVER.exec(a), y = SEMVER.exec(b);
    if (!x || !y) return false;
    for (let i = 1; i <= 3; i++) if (+x[i] !== +y[i]) return +x[i] > +y[i];
    return false;
}

test('the version is x.y.z and the same in apps/ogni/app.json and mgu-repo.json; the app asks for the ogni-net the repo has', () => {
    assert.ok(SEMVER.test(APPJSON.version), 'app.json version ' + APPJSON.version);
    const app = comp(REPO, 'ogni'), net = comp(REPO, 'ogni-net');
    assert.ok(app && net, 'mgu-repo.json has the ogni and ogni-net components');
    assert.strictEqual(app.version, APPJSON.version, 'mgu-repo.json\'s ogni version');
    assert.ok(SEMVER.test(net.version), 'ogni-net version ' + net.version);
    assert.strictEqual((app.requires || {})['ogni-net'], net.version, 'ogni requires the ogni-net that is in the repo');
    assert.ok(newer('0.4.3', '0.4.2') && newer('0.10.0', '0.9.9') && !newer('0.4.2', '0.4.2') && !newer('0.4.1', '0.4.2'), 'the comparison');
});

test('STATUS.md starts with this version, and the test plan names it in its title', () => {
    const first = /^## (\S+)/m.exec(read('STATUS.md'));
    assert.ok(first, 'a version heading in STATUS.md');
    assert.strictEqual(first[1], APPJSON.version, 'the newest STATUS.md entry is this version');
    assert.ok(read('docs/TEST_PLAN.ru.md').split('\n')[0].indexOf('Ogni ' + APPJSON.version + ')') >= 0, 'docs/TEST_PLAN.ru.md\'s title');
});

test('a branch that changes anything against origin/main has a higher version than main (ogni-net\'s too when it changes)', () => {
    const git = (args) => cp.execFileSync('git', args, { cwd: F.ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    let base = '';
    try { base = git(['rev-parse', '--verify', '-q', 'origin/main']).trim(); } catch (e) { base = ''; }
    if (!base) { console.log('       (no git or no origin/main here: skipped)'); return; }
    // committed and uncommitted changes of tracked files, against main
    const changed = git(['diff', '--name-only', base, '--']).split('\n').filter(Boolean);
    if (!changed.length) return;                 // this is main as it is
    const was = JSON.parse(git(['show', base + ':apps/ogni/app.json'])).version;
    assert.ok(newer(APPJSON.version, was), changed.length + ' file(s) differ from main (' + changed.slice(0, 3).join(', ') + (changed.length > 3 ? ', ...' : '') +
        ') but the version is ' + APPJSON.version + ', main has ' + was + ': raise it in apps/ogni/app.json and mgu-repo.json (mgu Store cannot install a new commit under the same version)');
    if (changed.some((f) => /^native\/ogni-net\//.test(f))) {
        const net = comp(JSON.parse(git(['show', base + ':mgu-repo.json'])), 'ogni-net');
        assert.ok(newer(comp(REPO, 'ogni-net').version, net && net.version), 'native/ogni-net changed: raise ogni-net\'s version over main\'s ' + (net && net.version));
    }
});

run('release.test.js').then((n) => process.exit(n ? 1 : 0));
