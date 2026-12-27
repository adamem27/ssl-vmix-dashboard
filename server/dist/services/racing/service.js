// The race tracking service of the dashboard: live races (ranking, analysis, tracks), the tracker receiver (Queclink
// @Track over TCP/UDP) and the Georacing-compatible API that TRACKING GFX can read as its source ("Own tracking").
import { numberTaken } from './trackerInfo.js';
import { nowIso } from '../../db/db.js';
import { georacingCompat } from './compat.js';
import { startIngest } from './ingest.js';
import { LiveRaces } from './live.js';
import { ensureTracker, insertFixes, setBoat, setPassing, startedFine } from './manage.js';
import { raceDayTick, resendResults } from './raceday.js';
import { Simulator } from './simulate.js';
import { confirmProfile, dueCommand } from './profile.js';
import { setOwnSource } from '../tracking/source.js';
import { RelayClient } from './relay.js';
const KMH_TO_KN = 1 / 1.852;
const RAW_KEEP = 200_000;
export class Racing {
    db;
    opts;
    live;
    sim;
    dayTimer = null;
    ingest = null;
    /** the trackers received by another dashboard, in the cloud */
    relay;
    /** commands from the dashboard in the studio, for trackers without an open connection: sent as the answer to their next message */
    waiting = new Map();
    pruneTimer = null;
    /** what the receiver has seen (Trackers page) */
    stats = { messages: 0, fixes: 0, lastAt: 0, port: null, error: '', /** the previous server the messages also go to: it can set the trackers too */ upstream: null };
    constructor(db, opts = {}) {
        this.db = db;
        this.opts = opts;
        this.live = new LiveRaces(db);
        this.sim = new Simulator(db);
        this.relay = new RelayClient(db, {
            log: opts.log, assetsDir: opts.assetsDir,
            store: (msg, raw, remote, at) => { this.store(msg, raw, remote, at); return msg?.imei ? dueCommand(db, msg.imei) : null; },
        });
        // TRACKING GFX reads our races without HTTP when its base URL is "own"
        const point = (race, mark) => {
            const ids = db.prepare(`SELECT id, kind FROM trk_course_points WHERE race_id = ? AND kind <> 'extra_mark' ORDER BY seq, id`).all(Number(race));
            return (mark === 'finish' ? ids.findIndex((x) => x.kind === 'finish_line') : ids.findIndex((x) => String(x.id) === mark)) + 1;
        };
        setOwnSource((q) => georacingCompat(db, this.live, q), {
            // a boat over the line at the gun is OCS until it comes back and starts (or the committee says it was fine: startedFine)
            status: (race) => Object.fromEntries((this.live.snapshot(Number(race))?.actors ?? []).filter((a) => a.committeeStatus || a.status === 'ocs').map((a) => [a.id, a.committeeStatus ?? 'OCS'])),
            setStatus: (race, boat, code) => {
                const a = this.live.snapshot(Number(race))?.actors.find((x) => x.id === boat);
                if (!code && !a?.committeeStatus && a?.status === 'ocs')
                    startedFine(db, Number(race), boat);
                else
                    setBoat(db, Number(race), boat, { committee_status: code || null });
                resendResults(db, this.live, Number(race));
            },
            penalty: (race) => resendResults(db, this.live, Number(race)),
            forced: (race, mark) => new Set(db.prepare('SELECT team_id FROM trk_passing_overrides WHERE race_id = ? AND waypoint_no = ?').all(Number(race), point(race, mark)).map((x) => x.team_id)),
            setTime: (race, mark, boat, at) => {
                const no = point(race, mark);
                if (!no)
                    return;
                const late = mark === 'finish' && at != null ? (db.prepare('SELECT penalty_s AS s FROM trk_race_boats WHERE race_id = ? AND team_id = ?').get(Number(race), boat)?.s ?? 0) * 1000 : 0; // the graphics show the finish with the time penalty
                if (boat)
                    setPassing(db, Number(race), boat, no, at != null ? at - late : null);
                else
                    db.prepare('DELETE FROM trk_passing_overrides WHERE race_id = ? AND waypoint_no = ?').run(Number(race), no);
                resendResults(db, this.live, Number(race));
            },
        });
    }
    get isCopy() { return !!this.opts.studioCopy; }
    start() {
        const port = this.opts.trackPort;
        if (port) {
            const up = this.opts.upstream ? /^([^:]+):(\d+)$/.exec(this.opts.upstream) : null;
            try {
                this.ingest = startIngest({
                    port, host: this.opts.trackHost, sendSack: this.opts.sendSack ?? true, log: this.opts.log,
                    upstream: up ? { host: up[1], port: Number(up[2]) } : undefined,
                    onError: (m) => { this.stats.error = m; },
                    onMessage: async (msg, raw, transport, remote) => { this.store(msg, raw, `${transport} ${remote}`); return msg?.imei ? this.commandFor(msg.imei) : null; },
                });
                this.stats.port = port;
                this.stats.upstream = up ? this.opts.upstream : null;
            }
            catch (e) {
                this.stats.error = String(e.message);
            }
        }
        this.relay.start();
        if (!this.isCopy)
            this.dayTimer = setInterval(() => { try {
                raceDayTick(this.db, this.live, Date.now(), this.opts.log);
            }
            catch (e) {
                this.opts.log?.(`race day: ${e.message}`);
            } }, 2000);
        this.dayTimer?.unref();
        this.pruneTimer = setInterval(() => this.prune(), 3600_000);
        this.pruneTimer.unref();
    }
    /** The tracking module is switched off: the port is free, nothing is received and nothing runs by itself. start() goes on. */
    pause() {
        this.ingest?.stop();
        this.ingest = null;
        Object.assign(this.stats, { port: null, error: '', upstream: null });
        this.relay.stop();
        this.sim.stop();
        if (this.dayTimer)
            clearInterval(this.dayTimer);
        if (this.pruneTimer)
            clearInterval(this.pruneTimer);
        this.dayTimer = this.pruneTimer = null;
    }
    stop() {
        this.pause();
        this.live.stop();
    }
    /** Sends waiting profiles at once to the trackers that are connected; the others get theirs with their next message. */
    sendProfiles(ids) {
        let sent = 0;
        for (const id of ids) {
            const r = this.db.prepare('SELECT key FROM trk_trackers WHERE id = ?').get(id), socket = r && this.ingest?.connection(r.key);
            const text = socket ? dueCommand(this.db, r.key) : null;
            if (text) {
                socket.write(text);
                sent++;
            }
        }
        return sent;
    }
    commandFor(imei) {
        const own = dueCommand(this.db, imei), passed = this.waiting.get(imei) ?? null;
        if (own || !passed)
            return own;
        this.waiting.delete(imei);
        return passed;
    }
    /** A command the dashboard in the studio has for a tracker that talks to this one. */
    passCommand(imei, text) {
        const socket = this.ingest?.connection(imei);
        if (socket)
            socket.write(text);
        else
            this.waiting.set(imei, text);
    }
    /** One tracker message: kept raw, and its fixes stored under the tracker (created on first contact). `heard`: when the
     * tracker sent it, for one that was kept in the cloud meanwhile. */
    store(msg, raw, remote = '', heard = Date.now()) {
        const t = Date.now();
        this.db.prepare('INSERT INTO trk_raw (received_at, tracker_key, remote, message) VALUES (?, ?, ?, ?)').run(t, msg?.imei ?? null, remote, raw.slice(0, 2000));
        this.stats.messages++;
        this.stats.lastAt = t;
        if (!msg?.imei)
            return;
        // the name set in the tracker is its number, unless it is only the model or another tracker has it
        const name = msg.deviceName.trim(), label = /^G[LVBM]\d+/i.test(name) || numberTaken(this.db, name) ? '' : name;
        const id = ensureTracker(this.db, msg.imei, { label, kind: 'queclink' });
        const fixes = msg.fixes.map((f) => ({ t: f.time.getTime(), lat: f.lat, lon: f.lon, sogKn: f.speedKmh == null ? null : f.speedKmh * KMH_TO_KN, cog: f.course, battery: msg.batteryPercent }));
        if (fixes.length)
            this.stats.fixes += insertFixes(this.db, id, fixes, t);
        const newest = msg.fixes.reduce((a, f) => (!a || f.time > a.time ? f : a), null);
        this.db.prepare('UPDATE trk_trackers SET last_msg_at = ?, last_msg_type = ?, last_hdop = COALESCE(?, last_hdop), last_csq = COALESCE(?, last_csq), model = COALESCE(?, model), iccid_seen = COALESCE(?, iccid_seen) WHERE id = ?')
            .run(Math.min(t, heard), `${msg.type}${msg.kind === 'BUFF' ? ' (stored)' : ''}`, newest?.hdop ?? null, msg.csq, msg.deviceType, msg.iccid, id);
        confirmProfile(this.db, id, msg);
        if (!fixes.length && msg.batteryPercent != null)
            this.db.prepare('UPDATE trk_trackers SET last_battery = ?, updated_at = ? WHERE id = ?').run(msg.batteryPercent, nowIso(), id);
    }
    prune() {
        const max = this.db.prepare('SELECT MAX(id) AS m FROM trk_raw').get().m;
        if (max && max > RAW_KEEP)
            this.db.prepare('DELETE FROM trk_raw WHERE id <= ?').run(max - RAW_KEEP);
    }
}
