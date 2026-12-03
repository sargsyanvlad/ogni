'use strict';
/**
 * guard.js - when Ogni may switch a lamp: the setting on, the selector in P, a current speed of 0, the diagnostic
 * link up, and no "Stop all" from any app. Losing any of them ends a show at once.
 *
 *   const g = new Guard({ now, allowed: () => settings.get('allowed') === true, link });
 *   await g.watch(signals, log);        // subscribes to the speed and the selector
 *   g.why()  -> null (may run) | the first reason it may not, in words for the screen
 *   g.checks() -> [[label, ok]]          for the screen's list
 *
 * Speed: Vehicle2.statusCarSpeed2.speedVehicleCentreOfGravity in 1/64 km/h (65535 = invalid), polled every 500 ms
 * because a standing car may not notify an unchanged value; older than STALE_MS counts as unknown.
 * Selector: VehicleInformation.statusGearboxDrive.statusActualStageDrive (names or 1 P, 2 R, 3 N, 4 D) and
 * DataPowerTrain2.statusGearSelectionDrive (N 1, R 2, P 3, N-or-P 4, gears 5..13); where both are known both must say P.
 */
const STALE_MS = 2500;
const STILL_KMH = 0.5;

function stageOf(x) {
    const m = { P: 'P', R: 'R', N: 'N', D: 'D', 1: 'P', 2: 'R', 3: 'N', 4: 'D' };
    return m[x] || null;
}
function selectionOf(x) {
    const n = typeof x === 'number' ? x : ({ N: 1, R: 2, P: 3, NP: 4 })[x] || (/^_\d+$/.test(String(x)) ? 4 + Number(String(x).slice(1)) : 0);
    return n === 3 ? 'P' : n === 2 ? 'R' : n === 1 ? 'N' : n === 4 ? 'NP' : n >= 5 && n <= 13 ? 'D' : null;
}

class Guard {
    constructor(o) {
        this.now = o.now || Date.now;
        this.allowed = o.allowed || (() => false);
        this.link = o.link || null;
        this.onChange = o.onChange || (() => {});
        this.speed = null; this.speedAt = 0;
        this.stage = null; this.selection = null;
        this.panic = false;
        this.subs = [];
    }

    feedSpeed(v) {
        const k = v && v.speedVehicleCentreOfGravity;
        this.speed = typeof k === 'number' && isFinite(k) && k >= 0 && k !== 65535 ? k / 64 : null;
        this.speedAt = this.now();
        this.onChange();
    }
    feedStage(v) { this.stage = stageOf(v && v.statusActualStageDrive); this.onChange(); }
    feedSelection(v) { this.selection = selectionOf(v && v.statusGearSelectionDrive); this.onChange(); }

    async watch(signals, log) {
        const a = await signals.watch('de.bmw.infotainment.vehicle.Vehicle2', '1', { statusCarSpeed2: (v) => this.feedSpeed(v) }, log, { pollMs: 500 });
        const b = await signals.watch('de.bmw.infrastructure.VehicleInformation', '1', {
            statusGearboxDrive: (v) => this.feedStage(v),
            DataPowerTrain2: (v) => this.feedSelection(v),
        }, log);
        this.subs = [a, b];
        const lost = (which) => (up) => {
            if (up) return;
            if (which === 'speed') { this.speed = null; this.speedAt = 0; } else { this.stage = null; this.selection = null; }
            this.onChange();
        };
        if (a && a.proxy && signals.onAvailable) await signals.onAvailable(a.proxy, lost('speed'));
        if (b && b.proxy && signals.onAvailable) await signals.onAvailable(b.proxy, lost('gear'));
        if (a && a.error) log.warn('speed: ' + a.error);
        if (b && b.error) log.warn('selector: ' + b.error);
    }

    speedKnown() { return this.speed !== null && this.now() - this.speedAt <= STALE_MS; }
    inP() {
        const s = this.stage, sel = this.selection;
        if (!s && !sel) return false;
        return (!s || s === 'P') && (!sel || sel === 'P');
    }

    checks() {
        return [
            ['Allowed in Settings (parked, private ground)', this.allowed() === true],
            ['Selector in P', this.inP()],
            ['Standing still (speed 0)', this.speedKnown() && this.speed <= STILL_KMH],
            ['Diagnostic link', !this.link || this.link.available],
            ['No "Stop all"', !this.panic],
        ];
    }

    why() {
        if (this.panic) return 'Stop all is on';
        if (this.allowed() !== true) return 'Allow light shows in Settings first';
        if (this.link && !this.link.available) return 'No diagnostic link to the car';
        if (!this.speedKnown()) return 'Waiting for the car\'s speed';
        if (this.speed > STILL_KMH) return 'The car must stand still';
        if (!this.inP()) return 'Select P';
        return null;
    }

    snapshot() {
        return { speed: this.speedKnown() ? Math.round(this.speed * 10) / 10 : null, stage: this.stage, selection: this.selection, why: this.why() };
    }
}

module.exports = { Guard, stageOf, selectionOf, STALE_MS, STILL_KMH };
