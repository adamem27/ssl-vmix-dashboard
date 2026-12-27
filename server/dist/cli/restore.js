import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { config } from '../config.js';
/** npm run restore -- <katalog kopii>. Run only with the server stopped. */
const src = process.argv[2];
if (!src) {
    console.error('Usage: npm run restore -- <backup folder>');
    process.exit(1);
}
const dir = path.resolve(src);
const dbFile = path.join(dir, 'ssl-vmix.sqlite');
if (!fs.existsSync(dbFile)) {
    console.error(`No ssl-vmix.sqlite file in ${dir}.`);
    process.exit(1);
}
// a cut or wrong file is found out before the data in use is touched
try {
    const db = new Database(dbFile, { readonly: true });
    const ok = db.pragma('quick_check', { simple: true });
    const has = db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('events', 'teams', 'settings')").get();
    db.close();
    if (ok !== 'ok')
        throw new Error(String(ok).slice(0, 120));
    if (has.n < 3)
        throw new Error('it is not a dashboard database');
}
catch (e) {
    console.error(`The backup in ${dir} cannot be used: ${e.message}. Nothing was changed.`);
    process.exit(1);
}
const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
// Keep the current state aside instead of deleting it.
if (fs.existsSync(config.dbPath))
    fs.renameSync(config.dbPath, `${config.dbPath}.before-restore-${stamp}`);
// with its last writes, which may still be in the -wal file (the server was stopped hard)
for (const ext of ['-wal', '-shm'])
    if (fs.existsSync(config.dbPath + ext))
        fs.renameSync(config.dbPath + ext, `${config.dbPath}.before-restore-${stamp}${ext}`);
if (fs.existsSync(config.assetsDir))
    fs.renameSync(config.assetsDir, `${config.assetsDir}.before-restore-${stamp}`);
fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });
fs.copyFileSync(dbFile, config.dbPath);
if (fs.existsSync(path.join(dir, 'assets')))
    fs.cpSync(path.join(dir, 'assets'), config.assetsDir, { recursive: true });
console.log(`Restored from ${dir}. Previous data kept with suffix .before-restore-${stamp}.`);
