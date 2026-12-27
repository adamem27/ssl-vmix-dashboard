import path from 'node:path';
import { config } from './config.js';
import { LowerThirds } from './services/lowerthirds.js';
import { Show } from './services/show.js';
import { TrackingEngine } from './services/tracking/engine.js';
import { Racing } from './services/racing/service.js';
import { openDb } from './db/db.js';
import { buildApp } from './app.js';
import { SyncService } from './services/sync.js';
import { WorkbookWriter } from './services/workbook.js';
import { tidyAssetsFolder } from './services/assets.js';
import { applyFinalsSquadsOnStart, applyGoldCupOnStart } from './services/presets.js';
import { GeneratorExporter, seedGenerator } from './services/generator/generator.js';
import { applyFlagFixesOnStart, applyTeamGraphicsOnStart } from './services/teamGraphics.js';
import { roundStoredFlagsOnStart } from './services/flags.js';
import { rankingOnStart } from './services/ranking.js';
import { MatchboardExporter, seedHighlightTemplate } from './services/matchboard/matchboard.js';
import { createTemplate } from './services/generator/generator.js';
import { trackingOn } from './services/modules.js';
import { dropRetiredInputsOnStart } from './services/fieldOverrides.js';

const db = openDb(config.dbPath);
const sync = new SyncService(db);
const workbook = new WorkbookWriter({ db, assetsDir: config.assetsDir }, config.workbookFile, (m) => app.log.warn(m));
const generator = new GeneratorExporter({ db, assetsDir: config.assetsDir }, (m) => app.log.warn(m));
const matchboard = new MatchboardExporter({ db, assetsDir: config.assetsDir }, (m) => app.log.warn(m));
const lowerThirds = new LowerThirds({ db, assetsDir: config.assetsDir }, undefined, (m) => console.warn(m));
const show = new Show({ db, assetsDir: config.assetsDir }, lowerThirds, undefined, (m) => console.warn(m));
const tracking = new TrackingEngine({ db, assetsDir: config.assetsDir }, show, { dataDir: config.dataDir });
// race tracking: trackers send to TRACK_PORT (TCP + UDP, default 5004; 0 = no receiver)
const trackPort = Number(process.env.TRACK_PORT ?? 5004);
const racing = new Racing(db, { trackPort: trackPort || null, trackHost: process.env.TRACK_HOST ?? '0.0.0.0', upstream: process.env.TRACK_UPSTREAM || undefined, studioCopy: process.env.STUDIO_COPY === '1', assetsDir: config.assetsDir, log: (m) => console.log(m) });
const app = await buildApp({ racing, tracking, siteDir: path.join(config.dataDir, 'commentator-site'), db, generator, matchboard, lowerThirds, show, assetsDir: config.assetsDir, sync, workbook, webDist: config.webDist, dbPath: config.dbPath, maxUploadBytes: config.maxUploadBytes, password: config.password });

const preset = applyGoldCupOnStart({ db, assetsDir: config.assetsDir });
if (preset) app.log.info(`SSL Gold Cup data applied: ${JSON.stringify(preset)}`);
dropRetiredInputsOnStart(db);
const squads = applyFinalsSquadsOnStart({ db, assetsDir: config.assetsDir });
if (squads) app.log.info(`1/32 Finals squads applied: ${JSON.stringify(squads)}`);
seedGenerator(db);
seedHighlightTemplate(db, (t) => createTemplate(db, t));
const graphics = applyTeamGraphicsOnStart({ db, assetsDir: config.assetsDir });
if (graphics) app.log.info(`Team flags and emblems applied: ${JSON.stringify(graphics)}`);
const flagFixes = applyFlagFixesOnStart({ db, assetsDir: config.assetsDir });
if (flagFixes.length) app.log.info(`Corrected flags applied: ${flagFixes.join(', ')}`);
const rounded = roundStoredFlagsOnStart({ db, assetsDir: config.assetsDir });
if (rounded) app.log.info(`Flags rounded: ${rounded}`);
sync.start();
const stopRanking = rankingOnStart(db, (m) => app.log.info(m));
tidyAssetsFolder({ db, assetsDir: config.assetsDir });
workbook.start();
generator.start();
lowerThirds.start();
show.start();
if (trackingOn(db)) {
  racing.start();
  tracking.start(); // polls GeoRacing only once switched on (TRACKING GFX tab)
}
// a new Matchboard PNG goes straight into the vMix titles showing it (vMix may be off: nothing then)
matchboard.onWrite = () => { void show.reloadMatchboard().catch(() => {}); };
matchboard.schedule(2000);
(app as unknown as { staticSite: { start(): void } }).staticSite.start(); // static commentator page: publishes only when switched on
await app.listen({ host: config.host, port: config.port });
app.log.info(`Database: ${config.dbPath}`);
app.log.info(`Assets folder: ${config.assetsDir}`);
app.log.info(`Workbook for vMix: ${config.workbookFile}`);
app.log.info(`Generated PNGs: ${generator.dir}`);
app.log.info(`Dashboard: http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}`);

const shutdown = async () => {
  sync.stop();
  tracking.stop();
  racing.stop();
  stopRanking();
  workbook.stop();
  generator.stop();
  matchboard.stop();
  await app.close();
  db.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
