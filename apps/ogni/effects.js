'use strict';
/**
 * effects.js - the light shows, as pure functions from the lamps this car offers to a loop of frames.
 *
 *   const fx = EFFECTS.find((e) => e.id === 'wigwag');
 *   fx.needs(rig)                    -> null (it can run on this car) | why not
 *   fx.frames(rig, { speed, rnd })   -> [{ on: [lampId, ...], ms }], played round and round
 *
 * rig: the lamps a show may use (catalog.lampsFor, filtered by the tests: usable()), keyed by id.
 * A frame lists the lamps lit during it; a lamp not listed is dark. Requests cost 100 to 500 ms each on the head
 * unit's transport (about 200 ms most of the time), one at a time, so a frame lights one lamp where it can and no
 * frame is shorter than MIN_MS: a body controller function lights for exactly its frame (the unit times it), a
 * headlamp LED channel from its request to the next frame's stop request. Shorter frames ran late and uneven.
 */

const { TRACK_LAMPS } = require('./catalog');

const SPEED = { slow: 1.5, normal: 1, fast: 0.65 };
const MIN_MS = 200;

/** A lamp may be used by a show: found, showable, and not marked as doing nothing. LED channels and rear lights
 * (support from BMW data only) need a test seen lit; the body controller's functions only must not be marked dark. */
function usable(lamp, result) {
    if (!lamp || !lamp.showable) return false;
    if (result === 'none' || result === 'noise') return false;
    return lamp.kind === 'fn' ? true : result === 'seen';
}

/** The lamps a show may use; track: only catalog.TRACK_LAMPS (the runner cuts a track show down to them again). */
function rigOf(lamps, results, track) {
    const rig = {};
    (lamps || []).forEach((l) => {
        if (track && TRACK_LAMPS.indexOf(l.id) < 0) return;
        if (usable(l, results && results[l.id])) rig[l.id] = l;
    });
    return rig;
}

const has = (rig, id) => !!rig[id];
const first = (rig, ids) => ids.find((id) => has(rig, id)) || null;
/** The first pair of a left and a right lamp the rig has both of. */
function pair(rig, pairs) {
    const p = pairs.find((x) => has(rig, x[0]) && has(rig, x[1]));
    return p ? { L: p[0], R: p[1] } : null;
}
const HEAD_PAIRS = [['flm.L.0', 'flm.R.0'], ['fn.cornerLeft', 'fn.cornerRight'], ['fn.parkLeft', 'fn.parkRight'], ['fn.indLeft', 'fn.indRight']];
const SIDE_PAIRS = [['fn.indLeft', 'fn.indRight'], ['fn.cornerLeft', 'fn.cornerRight'], ['fn.parkLeft', 'fn.parkRight'], ['flm.L.0', 'flm.R.0']];
/* Left and right, one at a time: the whole headlamps (every LED, the high beam's too) once seen lit, else the
 * cornering lights (the only pair track mode has). The high beam itself is one function for both sides. */
const SIDE_FLASH = [['flm.L.0', 'flm.R.0'], ['fn.cornerLeft', 'fn.cornerRight']];
const FLASH = ['fn.high', 'fn.fog', 'fn.low'];
const FRONT = ['fn.high', 'fn.low', 'fn.drl', 'fn.fog', 'fn.position'];
const REAR = ['fn.brake', 'rfn.1L.brake', 'fn.reverse', 'fn.rearFog'];
const BEAT = ['fn.brake', 'fn.high', 'fn.fog'];

/** The headlamps' LED channels the rig has, side by side, outer to inner on the left and inner to outer on the right. */
function channels(rig, side) {
    return Object.keys(rig).filter((id) => rig[id].kind === 'flm' && rig[id].side === side && rig[id].item > 0)
        .sort((a, b) => rig[a].item - rig[b].item);
}

function scaled(frames, speed) {
    const k = SPEED[speed] || 1;
    return frames.map((f) => ({ on: f.on.filter(Boolean), ms: Math.max(MIN_MS, Math.round(f.ms * k)) }));
}
const dark = (ms) => ({ on: [], ms: ms });

const EFFECTS = [
    {
        id: 'wigwag', name: 'Wig-wag', blurb: 'Left and right in turn',
        needs: (rig) => (pair(rig, HEAD_PAIRS) ? null : 'needs a left and a right front lamp'),
        frames: (rig, o) => {
            const p = pair(rig, HEAD_PAIRS);
            return scaled([{ on: [p.L], ms: 400 }, { on: [p.R], ms: 400 }], o.speed);
        },
    },
    {
        id: 'strobe', name: 'Strobe', blurb: 'Fast white flashes up front, four and a pause',
        needs: (rig) => (first(rig, FLASH) ? null : 'needs the high beam, fog or low beam'),
        frames: (rig, o) => {
            const f = first(rig, FLASH), out = [];
            for (let i = 0; i < 4; i++) out.push({ on: [f], ms: 200 }, dark(200));
            out.push(dark(700));
            return scaled(out, o.speed);
        },
    },
    {
        id: 'police', name: 'Police', blurb: 'Three flashes left, three right',
        needs: (rig) => (pair(rig, HEAD_PAIRS) ? null : 'needs a left and a right front lamp'),
        frames: (rig, o) => {
            const p = pair(rig, HEAD_PAIRS), out = [];
            ['L', 'R'].forEach((s) => {
                for (let i = 0; i < 3; i++) out.push({ on: [p[s]], ms: 200 }, dark(200));
                out.push(dark(300));
            });
            return scaled(out, o.speed);
        },
    },
    {
        id: 'double', name: 'Double flash', blurb: 'Two short flashes left, then two right',
        needs: (rig) => (pair(rig, SIDE_FLASH) ? null : 'needs both headlamps seen lit (Lights) or the cornering lights'),
        frames: (rig, o) => {
            const p = pair(rig, SIDE_FLASH), out = [];
            ['L', 'R'].forEach((s) => out.push({ on: [p[s]], ms: 200 }, dark(200), { on: [p[s]], ms: 200 }, dark(500)));
            return scaled(out, o.speed);
        },
    },
    {
        id: 'wave', name: 'Front to rear', blurb: 'A wave from the headlights to the tail',
        needs: (rig) => (first(rig, FRONT) && first(rig, REAR) ? null : 'needs a front and a rear lamp'),
        frames: (rig, o) => {
            const side = pair(rig, SIDE_PAIRS);
            const mid = has(rig, 'fn.hazard') ? ['fn.hazard'] : side ? [side.L, side.R] : [];
            const out = [{ on: [first(rig, FRONT)], ms: 380 }];
            if (mid.length) out.push({ on: mid, ms: 380 });
            out.push({ on: [first(rig, REAR)], ms: 380 });
            if (has(rig, 'fn.reverse') && first(rig, REAR) !== 'fn.reverse') out.push({ on: ['fn.reverse'], ms: 380 });
            out.push(dark(500));
            return scaled(out, o.speed);
        },
    },
    {
        id: 'heartbeat', name: 'Heartbeat', blurb: 'Lub-dub, on the brake lights or up front',
        needs: (rig) => (first(rig, BEAT) ? null : 'needs the brake lights or a front lamp'),
        frames: (rig, o) => {
            const b = first(rig, BEAT);
            return scaled([{ on: [b], ms: 200 }, dark(200), { on: [b], ms: 300 }, dark(900)], o.speed);
        },
    },
    {
        id: 'sweep', name: 'Sweep', blurb: 'A light running across the front and back',
        needs: (rig) => (sweepOrder(rig).length >= 3 ? null : 'needs three front lamps or headlamp LED channels'),
        frames: (rig, o) => {
            const order = sweepOrder(rig), back = order.slice(1, -1).reverse();
            return scaled(order.concat(back).map((id) => ({ on: [id], ms: 260 })), o.speed);
        },
    },
    {
        id: 'sparkle', name: 'Sparkle', blurb: 'One lamp at a time, at random',
        needs: (rig) => (Object.keys(rig).length >= 3 ? null : 'needs three lamps'),
        frames: (rig, o) => {
            const ids = Object.keys(rig), rnd = o.rnd || Math.random, out = [];
            let last = null;
            for (let i = 0; i < 24; i++) {
                let id = ids[Math.floor(rnd() * ids.length) % ids.length];
                if (id === last && ids.length > 1) id = ids[(ids.indexOf(id) + 1) % ids.length];
                out.push({ on: [id], ms: 250 }, dark(200));
                last = id;
            }
            return scaled(out, o.speed);
        },
    },
    {
        id: 'countup', name: 'Count up', blurb: 'Lights come on one after another, then all go dark',
        needs: (rig) => (countOrder(rig).length >= 3 ? null : 'needs three lamps'),
        frames: (rig, o) => {
            const order = countOrder(rig), out = [];
            for (let i = 1; i <= order.length; i++) out.push({ on: order.slice(0, i), ms: 520 });
            out.push(dark(900));
            return scaled(out, o.speed);
        },
    },
    {
        id: 'dance', name: 'Indicator dance', blurb: 'Indicators left, right, both',
        needs: (rig) => (pair(rig, [['fn.indLeft', 'fn.indRight']]) ? null : 'needs both indicators'),
        frames: (rig, o) => {
            const both = has(rig, 'fn.hazard') ? ['fn.hazard'] : ['fn.indLeft', 'fn.indRight'];
            return scaled([{ on: ['fn.indLeft'], ms: 300 }, dark(200), { on: ['fn.indRight'], ms: 300 }, dark(200),
                { on: both, ms: 300 }, dark(200), { on: both, ms: 300 }, dark(500)], o.speed);
        },
    },
];

/** Left to right across the front: the left headlamp's channels or its whole, the middle lamps, then the right. */
function sweepOrder(rig) {
    const left = channels(rig, 'L'), right = channels(rig, 'R');
    const l = left.length ? left : [first(rig, ['fn.cornerLeft']), first(rig, ['flm.L.0', 'fn.indLeft'])].filter(Boolean);
    const m = [first(rig, ['fn.fog', 'fn.high'])].filter(Boolean);
    const r = right.length ? right : [first(rig, ['flm.R.0', 'fn.indRight']), first(rig, ['fn.cornerRight'])].filter(Boolean);
    return l.concat(m, r);
}
function countOrder(rig) {
    return ['fn.position', 'fn.drl', 'fn.low', 'fn.high', 'fn.fog', 'fn.hazard', 'fn.brake', 'fn.reverse'].filter((id) => has(rig, id)).slice(0, 6);
}

/** A seeded random source (tests and the preview): the same show for the same seed. */
function seeded(seed) {
    let s = (seed >>> 0) || 1;
    return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

/** The total length of one round of frames, ms. */
const roundMs = (frames) => frames.reduce((a, f) => a + f.ms, 0);

module.exports = { EFFECTS, SPEED, MIN_MS, SIDE_FLASH, usable, rigOf, pair, first, channels, sweepOrder, countOrder, seeded, roundMs };
