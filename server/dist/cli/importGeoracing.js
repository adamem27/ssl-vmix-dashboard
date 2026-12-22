import { config } from '../config.js';
import { openDb } from '../db/db.js';
import { groupRaces, readExport } from '../services/racing/importers/georacingExport.js';
import { importGeoracing } from '../services/racing/importGeoracing.js';
/**
 * Imports a Georacing export (zip or folder; zips inside zips are fine) into the active event:
 *   npm run import:georacing -- "~/Downloads/SSL Gold Cup Rio 2026.zip" [--dry]
 * Races go into their stage and group (created when missing), boats are the event's teams.
 */
const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
if (!file) {
    console.error('Usage: npm run import:georacing -- <zip or folder> [--dry]');
    process.exit(1);
}
const t0 = Date.now();
const parsed = groupRaces(await readExport(file));
console.log(`${parsed.length} races found in ${file}`);
if (args.includes('--dry')) {
    for (const r of parsed)
        console.log(`  ${r.stage ?? '-'} · ${r.name}: ${r.boats.size} boats, ${r.elements.size} elements`);
    process.exit(0);
}
const db = openDb(config.dbPath);
const res = importGeoracing(db, parsed, { log: (s) => console.log('  ' + s) });
if (res.teamsCreated.length)
    console.log(`Teams added: ${res.teamsCreated.join(', ')}`);
if (res.groupsCreated.length)
    console.log(`Stages / groups added: ${res.groupsCreated.join(', ')}`);
console.log(`Done: ${res.races.length} races, ${res.races.reduce((s, r) => s + r.positions, 0)} positions in ${Math.round((Date.now() - t0) / 1000)} s`);
db.close();
