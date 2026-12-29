'use strict';
// Stand-ins for the car: a fake kit Diag that answers like the light units do, a fake clock, a quiet log.
const path = require('path');
const ROOT = path.join(__dirname, '..');
const APP = path.join(ROOT, 'apps', 'ogni');

function log() {
    const lines = [];
    const f = (lvl) => (...a) => lines.push(lvl + ' ' + a.join(' '));
    return { lines, info: f('I'), warn: f('W'), error: f('E'), debug: f('D') };
}

/** A clock that only moves when the code sleeps, plus a per-request cost like the head unit's transport. */
function clock(start) {
    const c = { t: start || 1000000, now: () => c.t, sleep: (ms) => { c.t += Math.max(0, ms); return Promise.resolve(); } };
    return c;
}

/**
 * A fake Diag: physical(target, sid, data) answers from the light units' identities and behaviour.
 * o.ids: Map addr -> [3 identity bytes]; o.refuse(addr, sid, data) -> NRC or null; o.cost: ms a request takes.
 * o.leds: { addr: { low: [ch...], high: { ch: pwm } } }: headlamps of the FLM2 family that read their LEDs (22 D6DB, 15
 * channels), the low beam's and the high beam's channels lit while the body controller lights that function.
 * o.outs: the body controller has its high beam outputs (22 E3B9, 2F E3B5); { deaf: true }: it takes the request and does
 * nothing. d.out: { 7, 8 } what they do now, d.outLog: [{ el, on, t }]; leaving the session gives them back.
 */
function diag(o) {
    const opt = o || {}, c = opt.clock;
    const ids = opt.ids || new Map([[0x40, [0x0F, 0x26, 0x80]], [0x43, [0x0F, 0x26, 0xC8]], [0x44, [0x0F, 0x26, 0xD8]]]);
    const until = {}, clk = () => (c ? c.t : Date.now());       // body controller function -> lit until
    const d = {
        p: {}, available: true, sent: [], until: until, out: { 7: 0, 8: 0 }, outLog: [],
        on() {}, removeListener() {},
        async functional(sid, data) {
            const m = new Map();
            ids.forEach((b, a) => m.set(a, [0x62, 0xF1, 0x50].concat(b)));
            m.set(0x12, [0x62, 0xF1, 0x50, 0x0F, 0x26, 0xE8]);       // a DME, not a light unit
            return m;
        },
        async physical(target, sid, data, timeoutMs, accept) {
            d.sent.push([target, sid].concat(data));
            if (c) c.t += opt.cost === undefined ? 200 : opt.cost;
            if (opt.silent && opt.silent(target, sid, data)) return null;
            const nrc = opt.refuse ? opt.refuse(target, sid, data) : null;
            if (!nrc && target === 0x40 && sid === 0x2E) until[data[3]] = clk() + ((data[4] << 8) | data[5]) * 10;
            let r;
            if (nrc) r = [0x7F, sid, nrc];
            else if (sid === 0x22 && data[0] === 0xF1 && data[1] === 0x50) r = ids.has(target) ? [0x62, 0xF1, 0x50].concat(ids.get(target)) : null;
            else if (sid === 0x22 && data[0] === 0x30 && (data[1] === 0x09 || data[1] === 0x0A)) {
                const all = opt.welcome && opt.welcome[target];
                if (!all) r = [0x7F, 0x22, 0x31];
                else r = [0x62, data[0], data[1]].concat(data[1] === 0x09 ? all.slice(0, 252) : all.slice(252, 420));
            } else if (sid === 0x22 && opt.channels && opt.channels[target] && data[0] === 0xD6 && data[1] === opt.channels.did) {
                // a headlamp that can be held (FLM01 22 D667): current (10 mA), PWM % per channel
                r = [0x62, data[0], data[1]];
                opt.channels[target].forEach((c) => r.push(c[0], c[1]));
            } else if (sid === 0x22 && opt.leds && opt.leds[target] && data[0] === 0xD6 && data[1] === 0xDB) {
                // an FLM02 headlamp's LEDs: PWM %, mA (2 bytes), voltage, phase per channel
                const l = opt.leds[target], on = (f) => (until[f] || 0) > clk();
                r = [0x62, 0xD6, 0xDB];
                for (let ch = 1; ch <= 15; ch++) {
                    const pwm = Math.max(on(0x03) && l.low.indexOf(ch) >= 0 ? 80 : 0, on(0x05) && l.high[ch] ? l.high[ch] : 0);
                    r.push(pwm, pwm ? 0x03 : 0, pwm ? 0xE8 : 0, pwm ? 9 : 0, 1);
                }
            } else if (sid === 0x22 && opt.outs && target === 0x40 && data[0] === 0xE3 && data[1] === 0xB9) {
                r = [0x62, 0xE3, 0xB9, 0]; for (let el = 1; el <= 64; el++) r.push(d.out[el] || 0);
            } else if (sid === 0x22) r = [0x62, data[0], data[1], 0, 0, 0];
            else if (sid === 0x2F && opt.outs && target === 0x40) {
                const on = data[2] === 0x03 && data[4] === 1 && !opt.outs.deaf ? 1 : 0;
                d.out[data[3]] = on; d.outLog.push({ el: data[3], on: on, t: clk() });
                r = [0x6F, 0xE3, 0xB5, data[2], data[3]];
            } else if (sid === 0x10) { r = [0x50, data[0], 0x00, 0x32, 0x01, 0xF4]; if (target === 0x40 && data[0] === 0x01) d.out = { 7: 0, 8: 0 }; }
            else if (sid === 0x3E) r = [0x7E, 0x00];
            else if (sid === 0x2E) r = [0x6E, data[0], data[1]];
            else if (sid === 0x31) r = [0x71].concat(data.slice(0, 3));
            else r = [0x7F, sid, 0x11];
            if (r && accept && !accept(r)) return null;
            return r;
        },
    };
    return d;
}

/** A guard that says yes unless told otherwise. */
function guard() { const g = { no: null, why: () => g.no, checks: () => [], snapshot: () => ({}) }; return g; }

module.exports = { ROOT, APP, log, clock, diag, guard };
