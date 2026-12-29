'use strict';
/**
 * scan.js - which light units this car has, by asking each for its identity (reads only, any time).
 *
 *   const s = await scan(link, log)
 *   -> { at, units: [{ addr, index, name, kind, support, channels, extra }], others: [{ addr, index, name }],
 *        silent: [addr], fnRead: null | why the body controller's light functions did not read,
 *        hold: null | { kind, name, n }: both headlamps can be held at their own lights (catalog HOLD),
 *        outRead: null | why the body controller's two high beam outputs cannot be used (catalog OUT) }
 */
const C = require('./catalog');

async function scan(link, log) {
    const ids = await link.identities();
    const units = [], others = [], silent = [];
    C.LIGHT_ADDRESSES.forEach((addr) => {
        if (!ids.has(addr)) { silent.push(addr); return; }
        const index = ids.get(addr), u = C.unitFor(addr, index);
        if (u) units.push(u);
        else others.push({ addr: addr, index: index, name: C.otherName(addr, index) || 'unknown unit' });
    });
    let fnRead = null;
    const bdc = units.find((u) => u.kind === 'bdc');
    if (bdc) {
        const r = await link.ask(C.BDC, 0x22, [0xD5, 0x42], { timeoutMs: 3000 });
        if (!r.ok) fnRead = r.why;
    }
    // the body controller's output for each side's high beam: does it read as this body controller's should? (a read only)
    let outRead = null, outs = 'none';
    if (C.outSides(units)) {
        const r = await link.ask(C.BDC, 0x22, C.OUT_READ, { timeoutMs: 3000 }), s = r.ok ? C.outState(r.uds) : null;
        outs = s ? 'left ' + s.L + ', right ' + s.R : r.ok ? 'an unexpected reading (' + r.uds.length + ' bytes)' : r.why;
        if (!s && (r.ok || r.nrc !== null)) outRead = outs;        // no answer at all says nothing: the first flash is checked anyway
    }
    // the headlamps: can each be held at its own lights while the other side's high beam flashes? (reads only)
    let hold = null;
    if (ids.has(C.FLM.L) && ids.has(C.FLM.R)) {
        for (const kind of C.HOLD_ORDER) {
            let both = true;
            for (const addr of [C.FLM.L, C.FLM.R]) {
                const r = await link.ask(addr, 0x22, C.HOLD[kind].read, { timeoutMs: 2000 });
                if (!r.ok || !C.holdChannels(kind, r.uds)) { both = false; break; }
            }
            if (both) { hold = { kind: kind, name: C.HOLD[kind].name, n: C.HOLD[kind].n }; break; }
        }
    }
    const out = { at: Date.now(), units: units, others: others, silent: silent, fnRead: fnRead, hold: hold, outRead: outRead };
    log.info('scan: ' + (units.map((u) => C.hex2(u.addr) + ' ' + u.name).join(', ') || 'no light unit Ogni drives')
        + (others.length ? '; also ' + others.map((u) => C.hex2(u.addr) + ' ' + u.name + ' ' + u.index).join(', ') : '')
        + (fnRead ? '; body controller light functions: ' + fnRead : '')
        + '; headlamps held a side at a time: ' + (hold ? hold.name + ' (' + hold.n + ' channels)' : 'no')
        + '; high beam outputs: ' + outs);
    return out;
}

module.exports = { scan };
