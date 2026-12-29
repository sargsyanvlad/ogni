'use strict';
/**
 * runner.js - plays a show (effects.js frames) or tests one lamp on the car, and always gives the lamps back.
 *
 *   const r = new Runner({ link, guard, log, store });
 *   r.play(effect, rig, { speed, seconds, pwm, hold })   r.test(lamp, { pwm })   r.stop()   r.recover()
 *   r.running -> null | 'show' | 'test'    r.lit -> Set of lamp ids lit now    r.note, r.noteKind ('ok' | 'warn' | 'dim')
 *   r.on('change', fn)    r.on('tested', fn(lampId))    r.on('leds', fn({ key, L, R } | { key, failed }))
 *
 * The lamps are lent, never kept:
 *  - every request has a time limit in the unit itself (functions <= 2 s, LED channels and rear lights <= 5 s), so a
 *    lamp goes dark by itself when the app stops sending; the units also leave the extended session a few seconds
 *    after the last request and the car's own lights come back;
 *  - a show or a test ends by switching off what it lit and leaving the session (10 01), whatever ended it;
 *  - before the first request a marker is written (store.marker); the next start of the app ends a run the app did
 *    not end itself (recover());
 *  - the guard is asked before every frame: P, speed 0, allowed, link, no Stop all;
 *  - one run at a time; at most SHOW_MAX_MS a press, then a rest, and at most BUDGET_MS of shows in BUDGET_WINDOW_MS.
 *
 * A side of its own for the high beam (frame.side, o.hold: catalog HOLD or ledSides), two ways by the headlamps:
 * FLM01 / FLE: the other headlamp is read once
 * at the start and held exactly as read (its low beam and all) while the body controller's high beam flashes, so the
 * flash shows on one side; a pause frame with a side gets the next side ready. A hold ends with 31 02 3000, and anyway
 * when the headlamp leaves the session (at the end, or by itself seconds after the app stops sending).
 * FLM2 family: that side's own high beam LED is flashed (31 01 A54B <channel> <PWM> 1 s, then 31 02 A54B: two requests a
 * flash). Which LED it is, the car shows once (_findHighLeds): both headlamps' LED readings before and while the body
 * controller lights the high beam; the 'leds' event hands it to the app to keep. Never brighter than it was then.
 * Parked shows only, both of them. When neither can be had, both sides flash together and the note says so.
 *
 * effect.low: the low beam (a body controller function, 2 s at most) is kept on under the show, renewed in the pauses.
 */
const EventEmitter = require('events');
const C = require('./catalog');
const { litOf: FX_litOf, low: FX_low } = require('./effects');

const SHOW_MAX_MS = 60000;
const TEST_MS = 2000;
const KEEP_MS = 2000;                  // 3E 00 to a unit in the session after this long without a request
const REST_MIN_MS = 10000;             // after a show: at least this long, or half the show
const BUDGET_MS = 180000;
const BUDGET_WINDOW_MS = 600000;
const MAX_FAILS = 2;                   // refused or unanswered lamp requests in a row that end a show
const HOLD_MIN_MS = 150;               // a frame that lit something lasts at least this long after its last answer
const LED_MIN_MS = 80;                 // a flashed LED channel: from its answer to its stop request, at least
const LOW_PAUSE_MS = 1200;             // the low beam under a show: renewed in a pause with less than this left,
const LOW_LEFT_MS = 600;               // and before any frame with less than this left
const SETTLE_MS = 600;                 // a lamp just switched on: this long until the headlamps are read

class Runner extends EventEmitter {
    constructor(o) {
        super();
        this.link = o.link; this.guard = o.guard; this.log = o.log; this.store = o.store || null;
        this.now = o.now || Date.now;
        this.sleep = o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
        this.running = null; this.effect = null; this.beat = 0;
        this.lit = new Set();
        this.note = 'Ready'; this.noteKind = 'dim';
        this.restUntil = 0; this.history = [];          // [{ at, ms }] of past shows, for the budget
        this._stop = false;
    }

    _say(note, kind) { this.note = note; this.noteKind = kind || 'dim'; this.emit('change'); }

    /** Why a show may not start now in this mode ('park' | 'track'; null: it may). */
    whyNot(mode) {
        if (this.running) return 'A ' + this.running + ' is running';
        const g = this.guard.why(mode || 'park');
        if (g) return g;
        const now = this.now();
        if (now < this.restUntil) return 'Resting the lamps: ' + Math.ceil((this.restUntil - now) / 1000) + ' s';
        const used = this.history.filter((h) => now - h.at < BUDGET_WINDOW_MS).reduce((a, h) => a + h.ms, 0);
        if (used >= BUDGET_MS) return 'Enough shows for ten minutes: let the lamps cool';
        return null;
    }

    stop() { if (this.running) { this._stop = true; this._say('Stopping...', 'dim'); } }

    async _marker(m) {
        if (!this.store) return;
        try { await this.store.marker(m); } catch (e) { this.log.warn('marker: ' + (e && e.message || e)); }
    }

    async _sessions(addrs, sub) {
        const bad = [];
        for (const a of addrs) {
            const r = await this.link.ask(a, 0x10, [sub]);
            if (!r.ok || r.uds[0] !== 0x50) bad.push(C.hex2(a) + ' ' + (r.why || 'refused'));
        }
        return bad;
    }

    async _keep(addrs) {
        const now = this.now();
        for (const a of addrs) if (now - (this.link.last[a] || 0) >= KEEP_MS) await this.link.ask(a, 0x3E, [0x00]);
    }

    /** Waits until `until`, keeping the sessions open; false when told to stop. */
    async _waitUntil(until, addrs) {
        while (!this._stop) {
            const left = until - this.now();
            if (left <= 0) return true;
            await this._keep(addrs);
            const now = this.now();
            if (until - now <= 0) return true;
            await this.sleep(Math.min(until - now, 250));
        }
        return false;
    }

    /** Everything a run lit switched off, the sessions left, the marker gone. */
    async _giveBack(lamps, addrs, release) {
        for (const a of release || []) {
            const q = C.releaseRequest(a);
            await this.link.ask(q.addr, q.sid, q.data);
        }
        for (const l of lamps) {
            const q = C.offRequest(l);
            await this.link.ask(q.addr, q.sid, q.data);
        }
        const bad = await this._sessions(addrs, 0x01);
        if (bad.length) this.log.warn('leaving the session: ' + bad.join(', ') + ' (the units leave it by themselves within seconds)');
        this.lit.clear();
        await this._marker(null);
    }

    /** The units a list of lamps needs, light units only. */
    static addrsOf(lamps) {
        const out = [];
        lamps.forEach((l) => { if (out.indexOf(l.addr) < 0) out.push(l.addr); });
        return out;
    }

    /** Both headlamps' LED readings (22 D6DB): { L, R } (catalog.ledReading), or a string: why not. */
    async _readLeds() {
        const out = {};
        for (const s of ['L', 'R']) {
            const r = await this.link.ask(C.FLM[s], 0x22, C.LED_READ);
            out[s] = r.ok ? C.ledReading(r.uds) : null;
            if (!out[s]) return (s === 'L' ? 'left' : 'right') + ' headlamp\'s LEDs did not read (' + (r.ok ? r.uds.length + ' bytes' : r.why) + ')';
        }
        return out;
    }

    /**
     * Which LED channels the car's high beam uses: the headlamps read, the body controller's high beam lit for as long
     * as the second reading takes (2 s at most), the difference. high: the high beam's lamp.
     * { L: [{ ch, pwm, ma, rise }], R: [...] } (catalog.highLeds) or { failed: why }.
     */
    async _findHighLeds(high) {
        const before = await this._readLeds();
        if (typeof before === 'string') return { failed: before };
        if (this._stop || this.guard.why('park')) return { failed: 'stopped' };
        const on = C.onRequest(high, C.MAX_FN_MS), r = await this.link.ask(on.addr, on.sid, on.data);
        if (!r.ok) return { failed: 'high beam: ' + r.why };
        await this.sleep(SETTLE_MS / 2);
        const after = await this._readLeds();
        const off = C.offRequest(high);
        await this.link.ask(off.addr, off.sid, off.data);
        if (typeof after === 'string') return { failed: after };
        const L = C.highLeds(before.L, after.L), R = C.highLeds(before.R, after.R);
        const pwms = (x) => x.map((c) => c.pwm).join(' '), say = (x) => x.map((c) => c.ch + ' (' + c.pwm + ' %, ' + c.ma + ' mA)').join(', ') || 'none';
        this.log.info('high beam LEDs: left ' + say(L) + '; right ' + say(R));
        this.log.info('LED readings, PWM % by channel: left ' + pwms(before.L) + ' -> ' + pwms(after.L) + '; right ' + pwms(before.R) + ' -> ' + pwms(after.R));
        return L.length && R.length ? { L: L, R: R } : { failed: 'no LED got brighter with the high beam (was it on already?)' };
    }

    /**
     * Plays frames until o.seconds (at most SHOW_MAX_MS), stop(), the guard, or the units refusing.
     * effect: { id, name, frames(rig, o) }; rig: { id: lamp }; o.mode: 'park' (default) or 'track'. A track show only
     * ever lights catalog.TRACK_LAMPS, whatever rig it is given, and the guard is asked in that mode every frame.
     * o.hold: the strobes' sides on this car: the scan's hold, or catalog.ledSides() with leds (pickHigh()'s, once
     * known), skip (lamp ids marked as doing nothing) and whole (flash every LED of a headlamp instead).
     */
    async play(effect, rig0, o) {
        const opts = o || {}, mode = opts.mode === 'track' ? 'track' : 'park';
        const rig = {};
        Object.keys(rig0 || {}).forEach((id) => { if (mode === 'park' || C.TRACK_LAMPS.indexOf(id) >= 0) rig[id] = rig0[id]; });
        const why = this.whyNot(mode) || (effect.needs ? effect.needs(rig) : null);
        if (why) { this._say('Not started: ' + why, 'warn'); return false; }
        this.mode = mode;
        // the headlamps join a show only parked (never in track mode: they stay the car's while driving)
        const cap = opts.hold && mode === 'park' && rig['fn.high'] ? opts.hold : null;
        const holdCap = cap && C.HOLD[cap.kind] ? cap : null, ledCap = cap && cap.kind === 'flm2' ? cap : null;
        const build = (hold) => effect.frames(rig, { speed: opts.speed || 'normal', rnd: opts.rnd, hold: hold });
        let frames = build(!!(holdCap || ledCap));
        // the headlamps join when a frame wants a side and this car's headlamps can show one
        const sides = !!(holdCap || ledCap) && frames.some((f) => f.side);
        const both = sides ? build(false) : frames;            // the frames for both sides together, should the sides fail
        const ids = [];
        frames.concat(both).forEach((f) => f.on.forEach((id) => { if (ids.indexOf(id) < 0 && rig[id]) ids.push(id); }));
        const low = mode === 'park' ? FX_low(effect, rig, frames.concat(both)) : null;
        if (low) ids.unshift(low.id);
        const lamps = ids.map((id) => rig[id]), addrs = Runner.addrsOf(lamps);
        const SIDE = { L: C.FLM.L, R: C.FLM.R };
        if (sides) [C.FLM.L, C.FLM.R].forEach((a) => { if (addrs.indexOf(a) < 0) addrs.push(a); });
        const ledLamp = (s, c, p) => ({ id: 'flm.' + s + '.' + c, kind: 'flm', addr: SIDE[s], item: c, side: s, pwm: p, as: 'fn.high',
            label: (s === 'L' ? 'Left' : 'Right') + (c ? ' high beam LED ' + c : ' headlamp') });
        const pwm = opts.pwm || 60, limit = Math.min(SHOW_MAX_MS, (opts.seconds || 30) * 1000);
        this.running = 'show'; this.effect = effect.id; this._stop = false; this.beat = 0;
        this._say(effect.name + ': starting...', 'dim');
        const t0 = this.now(), hold = {}, used = {}, stats = {};
        let end = null, fails = 0, step = 0, held = null, holdOk = false, leds = null, ledFails = 0, lowOn = !!low, lowUntil = 0;
        const base = {};
        const count = (key, r) => {
            const s = stats[key] || (stats[key] = { ok: 0, bad: 0, why: null });
            if (r.ok) s.ok++; else { s.bad++; s.why = s.why || r.why; }
        };
        // the low beam under the show: on again with less than left ms to go
        const keepLow = async (left) => {
            if (!lowOn || lowUntil - this.now() > left || this._stop || this.guard.why(mode)) return;
            const at = this.now(), q = C.onRequest(low, C.MAX_FN_MS), r = await this.link.ask(q.addr, q.sid, q.data);
            count(low.id, r);
            used[low.id] = low;
            if (r.ok) lowUntil = at + C.MAX_FN_MS;
            else if (r.nrc !== 0x21) { lowOn = false; this.log.warn('show ' + effect.id + ': the low beam under it: ' + r.why + ': left to the light switch'); }
        };
        const under = () => (lowOn && lowUntil > this.now() ? [low.id] : []);
        const together = (why) => {
            leds = null; holdOk = false;
            this.log.warn('show ' + effect.id + ': ' + why + ': both sides flash together');
            this._say(effect.name + ' on (both sides together: ' + why + ')', 'ok');
        };
        // any channel's stop request is the same (31 02 A54B): channel 0 stands for the one flashed
        await this._marker({ kind: 'show', mode: mode, at: t0, addrs: addrs, lamps: sides && ledCap ? ids.concat(['flm.L.0', 'flm.R.0']) : ids, hold: !!(sides && holdCap) });
        try {
            const bad = await this._sessions(addrs, 0x03);
            if (bad.length) { end = ['Not started: a unit refused the diagnostic session (' + bad.join(', ') + ')', 'warn']; return false; }
            if (low) {
                await keepLow(LOW_PAUSE_MS);
                if (lowOn && sides) await this.sleep(SETTLE_MS);           // the headlamps are read with the low beam on
            }
            if (sides && ledCap) {
                const whole = rig['flm.L.0'] && rig['flm.R.0'] ? { L: { ch: 0, pwm: pwm }, R: { ch: 0, pwm: pwm } } : null;
                let pick = ledCap.whole && whole ? whole : ledCap.leds || null, why = null;
                if (!pick) {
                    this._say(effect.name + ': finding the high beam\'s LEDs (the high beam lights for a moment)...', 'dim');
                    used['fn.high'] = rig['fn.high'];
                    await keepLow(C.MAX_FN_MS);                            // fresh, so that it lasts through both readings
                    const found = await this._findHighLeds(rig['fn.high']);
                    why = found.failed || null;
                    if (why !== 'stopped') this.emit('leds', Object.assign({ key: ledCap.key }, found));
                    pick = (found.failed ? null : C.pickHigh(found.L, found.R, ledCap.skip)) || whole;
                }
                if (pick) leds = { L: ledLamp('L', pick.L.ch, pick.L.pwm), R: ledLamp('R', pick.R.ch, pick.R.pwm) };
                else {
                    frames = both;
                    this.log.warn('show ' + effect.id + ': ' + (why || 'the high beam\'s LEDs are marked as doing nothing') + ': both sides flash together');
                }
            }
            if (sides && holdCap) {
                // each headlamp as it is now, to hold it so while the other side flashes
                holdOk = true;
                for (const s of ['L', 'R']) {
                    const r = await this.link.ask(SIDE[s], 0x22, C.HOLD[holdCap.kind].read);
                    count('read ' + C.hex2(SIDE[s]), r);
                    base[s] = r.ok ? C.holdChannels(holdCap.kind, r.uds) : null;
                    if (!base[s]) holdOk = false;
                }
                if (!holdOk) this.log.warn('show ' + effect.id + ': the headlamps\' channels did not read: both sides flash together');
            }
            const sided = holdOk || !!leds;
            this._say(effect.name + ' on' + (mode === 'track' ? ' (track mode)' : '') + (sides && !sided ? ' (both sides together)' : ''), 'ok');
            let prev = [];
            while (!this._stop) {
                const g = this.guard.why(mode);
                if (g) { end = ['Stopped: ' + g, 'warn']; break; }
                if (this.now() - t0 >= limit) { end = [effect.name + ': done', 'dim']; break; }
                const f = frames[step % frames.length], at = this.now(), until = at + f.ms;
                await keepLow(f.on.length ? LOW_LEFT_MS : LOW_PAUSE_MS);
                const want = [], perUnit = {};
                f.on.forEach((id) => {
                    // the high beam on one side: that headlamp's own high beam LED, where it is flashed so
                    const l = leds && f.side && id === 'fn.high' ? leds[f.side] : rig[id];
                    if (!l) return;
                    // one LED routine per headlamp at a time: the first channel a frame names on a unit
                    if (l.kind === 'flm') { if (perUnit[l.addr]) return; perUnit[l.addr] = true; }
                    want.push(l);
                });
                const wantIds = want.map((l) => l.id);
                // the held headlamp: the other side for a side frame; none for a high beam frame without one
                if (holdOk) {
                    const to = f.side ? (f.side === 'L' ? 'R' : 'L') : wantIds.indexOf('fn.high') >= 0 ? null : held;
                    if (to !== held) {
                        if (held) {
                            const q = C.releaseRequest(SIDE[held]), r = await this.link.ask(q.addr, q.sid, q.data);
                            count('hold ' + C.hex2(SIDE[held]), r);
                            held = null;
                        }
                        if (to) {
                            const q = C.holdRequest(SIDE[to], base[to]), r = await this.link.ask(q.addr, q.sid, q.data);
                            count('hold ' + C.hex2(SIDE[to]), r);
                            if (r.ok) held = to;
                            else together('holding the ' + (to === 'L' ? 'left' : 'right') + ' headlamp: ' + r.why);
                        }
                    }
                }
                // first dark what the units hold in whole seconds and this frame does not light
                for (const id of prev) {
                    const l = used[id];
                    if (!l || wantIds.indexOf(id) >= 0 || l.kind === 'fn' || (hold[id] || 0) <= at) continue;
                    const q = C.offRequest(l);
                    await this.link.ask(q.addr, q.sid, q.data);
                    hold[id] = 0;
                }
                const litIds = FX_litOf({ on: want.map((l) => l.as || l.id), side: f.side }, holdOk || !!leds);
                this.lit = new Set(under().concat(litIds)); this.beat = step; this.emit('frame', litIds);
                let lastAck = 0, askMs = 0, flashed = null;
                for (const l of want) {
                    // a function is timed to this frame (or to its flash); a lamp held in seconds is renewed only when
                    // its hold runs out
                    if (l.kind !== 'fn' && (hold[l.id] || 0) >= until + 100) continue;
                    const q = C.onRequest(l, l.kind === 'fn' && f.flash ? f.flash : f.ms, l.pwm || pwm);
                    const r = await this.link.ask(q.addr, q.sid, q.data);
                    count(l.id, r);
                    used[l.id] = l;
                    if (r.ok) {
                        fails = 0; lastAck = this.now(); askMs = r.ms;
                        if (l.as) { ledFails = 0; flashed = l; }
                        if (l.kind !== 'fn') hold[l.id] = lastAck + C.seconds(f.ms) * 1000;
                        continue;
                    }
                    if (r.nrc === 0x21) continue;                       // busy: this flash is lost, the show goes on
                    if (l.as) {                                         // a headlamp that will not: both sides, on the body controller
                        if (r.nrc !== null || ++ledFails >= MAX_FAILS) { together(l.label + ': ' + r.why); frames = both; this.emit('leds', { key: ledCap.key, failed: l.label + ': ' + r.why }); }
                        continue;
                    }
                    if (++fails >= MAX_FAILS || r.nrc !== null) { end = ['Stopped: ' + l.label + ': ' + r.why, 'warn']; break; }
                }
                if (end) break;
                prev = wantIds;
                step++;
                // the transport is slow (100-500 ms a request): when the answers came late, the lamps still get their
                // moment before the next frame's requests (a headlamp channel's stop among them) go out. Functions
                // only: the body controller times them itself.
                const timed = want.every((l) => l.kind === 'fn');
                const next = lastAck && !timed ? Math.max(until, lastAck + Math.min(f.ms, HOLD_MIN_MS)) : until;
                if (f.flash && lastAck && litIds.length) {
                    // the picture shows the flash for as long as the car does. A LED channel is lit from its request to
                    // its stop request, about one answer's time longer than the wait between them
                    const wait = flashed ? Math.max(LED_MIN_MS, f.flash - askMs) : f.flash;
                    if (!(await this._waitUntil(flashed ? lastAck + wait : Math.min(next, lastAck + wait), addrs))) break;
                    if (flashed) {
                        const q = C.offRequest(flashed);
                        await this.link.ask(q.addr, q.sid, q.data);
                        hold[flashed.id] = 0;
                    }
                    this.lit = new Set(under()); this.emit('frame', []);
                }
                if (!(await this._waitUntil(next, addrs))) break;
            }
            if (!end) end = [this._stop ? effect.name + ': stopped' : effect.name + ': done', 'dim'];
            return true;
        } finally {
            const ran = this.now() - t0;
            await this._giveBack(Object.keys(used).map((id) => used[id]), addrs, held ? [SIDE[held]] : []);
            this.history.push({ at: t0, ms: ran });
            this.history = this.history.filter((h) => this.now() - h.at < BUDGET_WINDOW_MS);
            this.restUntil = step > 0 ? this.now() + Math.max(REST_MIN_MS, Math.round(ran / 2)) : 0;
            this.running = null; this.effect = null; this.mode = null; this._stop = false;
            // what each unit answered: the log says which lamps took their requests (Settings > QR log)
            const sum = Object.keys(stats).map((k) => k + ' ' + stats[k].ok + ' ok' + (stats[k].bad ? ', ' + stats[k].bad + ' not (' + stats[k].why + ')' : '')).join('; ');
            this.log.info('show ' + effect.id + ': ' + (end ? end[0] : 'ended') + ' after ' + step + ' frames, ' + Math.round(ran / 100) / 10 + ' s'
                + (sides ? ', sides ' + (leds ? 'by LED (' + ledCap.name + ', left ' + leds.L.item + ', right ' + leds.R.item + ')'
                    : holdOk ? 'held (' + holdCap.kind + ')' : 'not held') : '') + (sum ? ' · ' + sum : ''));
            this._say(end ? end[0] : 'Stopped', end ? end[1] : 'dim');
        }
    }

    /** Lights one lamp for TEST_MS, then asks the screen what was seen ('tested' event). */
    async test(lamp, o) {
        const why = this.whyNot('park');
        if (why) { this._say('Test not started: ' + why, 'warn'); return false; }
        const pwm = (o && o.pwm) || 60, addrs = [lamp.addr];
        this.running = 'test'; this._stop = false;
        this._say('Testing ' + lamp.label + '...', 'dim');
        let end = null, lit = false;
        await this._marker({ kind: 'test', at: this.now(), addrs: addrs, lamps: [lamp.id] });
        try {
            const bad = await this._sessions(addrs, 0x03);
            if (bad.length) { end = ['Test: the unit refused the diagnostic session (' + bad.join(', ') + ')', 'warn']; return false; }
            const q = C.onRequest(lamp, TEST_MS, pwm), r = await this.link.ask(q.addr, q.sid, q.data);
            if (!r.ok) { end = ['Test: ' + lamp.label + ' refused: ' + r.why, 'warn']; return false; }
            lit = true; this.lit = new Set([lamp.id]); this.emit('frame', [lamp.id]);
            this._say('Look at the car: ' + lamp.label, 'ok');
            const t0 = this.now();
            while (!this._stop && this.now() - t0 < TEST_MS) {
                const g = this.guard.why('park');
                if (g) { end = ['Test stopped: ' + g, 'warn']; break; }
                if (!(await this._waitUntil(Math.min(t0 + TEST_MS, this.now() + 250), addrs))) break;
            }
            return true;
        } finally {
            await this._giveBack(lit ? [lamp] : [], addrs);
            this.running = null; this._stop = false;
            if (end) this._say(end[0], end[1]);
            else { this._say('What did you see? ' + lamp.label, 'ok'); this.emit('tested', lamp.id); }
        }
    }

    /** Ends a run the app did not end itself (a crash or a restart mid-show): the marker's lamps off, sessions left. */
    async recover(lampsById) {
        if (!this.store) return false;
        let m = null;
        try { m = await this.store.marker(); } catch (e) { m = null; }
        if (!m || !Array.isArray(m.addrs)) return false;
        const lamps = (m.lamps || []).map((id) => lampsById[id]).filter(Boolean);
        this.log.info('recovering an unfinished ' + (m.kind || 'run') + ' from ' + new Date(m.at || 0).toISOString());
        await this._giveBack(lamps, m.addrs.filter((a) => C.LIGHT_ADDRESSES.indexOf(a) >= 0), m.hold ? [C.FLM.L, C.FLM.R] : []);
        return true;
    }
}

module.exports = { Runner, SHOW_MAX_MS, TEST_MS, KEEP_MS, REST_MIN_MS, BUDGET_MS, BUDGET_WINDOW_MS, HOLD_MIN_MS, LED_MIN_MS };
