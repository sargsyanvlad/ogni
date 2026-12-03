'use strict';
/**
 * server.js - ogni-net: opens Ogni's phone port on the car's Wi-Fi only while Ogni answers.
 *
 * Every PROBE_MS it asks Ogni's health URL on the head unit itself (http://127.0.0.1:18930/.ogni-health, which
 * answers 200 with "X-Ogni: 1" only to the head unit). While it answers, the firewall rule is kept (checked again
 * every KEEP_MS: a firewall reload drops it); while it does not, the rule is removed (checked every CLOSED_MS).
 * Its state for the app: http://127.0.0.1:18931/status -> { ready, listening, interface, port, error }.
 * It removes the rule when it starts (a stale one) and when it stops. Runs as root (systemd unit ogni-net.service).
 */
const http = require('http');
const fw = require('./firewall');

const PROBE_MS = 2500, KEEP_MS = 20000, CLOSED_MS = 30000;
const STATUS_PORT = 18931;

const state = { ready: false, listening: false, interface: fw.IFACE, port: fw.PORT, error: null };
let lastCheck = 0, busy = false, stopping = false, timer = null, statusServer = null;

function log(msg) { console.log('[ogni-net] ' + msg); }

function probe() {
    return new Promise((resolve) => {
        const req = http.get({ host: '127.0.0.1', port: fw.PORT, path: '/.ogni-health', timeout: 1500 }, (res) => {
            res.resume();
            resolve(res.statusCode === 200 && res.headers['x-ogni'] === '1');
        });
        req.on('timeout', () => { req.abort(); });
        req.on('error', () => resolve(false));
    });
}

async function tick() {
    if (busy || stopping) return;
    busy = true;
    try {
        const up = await probe(), now = Date.now();
        const changed = up !== state.listening;
        state.listening = up;
        if (up && (changed || !state.ready || now - lastCheck >= KEEP_MS)) {
            const r = await fw.open();
            lastCheck = now;
            if (r.changed || r.ok !== state.ready) log(r.ok ? 'port ' + fw.PORT + ' open on ' + fw.IFACE : 'could not open the port: ' + r.error);
            state.ready = r.ok; state.error = r.error;
        } else if (!up && (changed || now - lastCheck >= CLOSED_MS)) {
            const r = await fw.close();
            lastCheck = now;
            if (r.changed) log('port closed (Ogni is not answering)');
            state.ready = false; state.error = r.ok ? 'Ogni is not running' : r.error;
        }
    } catch (e) {
        state.ready = false; state.error = String(e && e.message || e);
    }
    busy = false;
}

function startStatus() {
    statusServer = http.createServer((req, res) => {
        if (req.url !== '/status') { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(state));
    });
    statusServer.on('error', (e) => log('status server: ' + e.message));
    statusServer.listen(STATUS_PORT, '127.0.0.1');
}

async function start() {
    const r = await fw.close();
    if (r.changed) log('removed a stale rule');
    startStatus();
    timer = setInterval(tick, PROBE_MS);
    tick();
    log('watching Ogni on port ' + fw.PORT);
}

async function stop() {
    if (stopping) return;
    stopping = true;
    clearInterval(timer);
    if (statusServer) statusServer.close();
    while (busy) await new Promise((r) => setTimeout(r, 50));
    const r = await fw.close();
    log(r.ok ? 'stopped, port closed' : 'stopped, closing the port failed: ' + r.error);
}

module.exports = { start, stop, tick, state };

if (require.main === module) {
    const quit = () => {
        const fallback = setTimeout(() => process.exit(1), 15000);
        stop().then(() => { clearTimeout(fallback); process.exit(0); }, () => process.exit(1));
    };
    process.on('SIGTERM', quit);
    process.on('SIGINT', quit);
    start().catch((e) => { log('fatal: ' + (e && e.stack || e)); quit(); });
}
