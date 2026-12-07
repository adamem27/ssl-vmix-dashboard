import { describe, expect, it } from 'vitest';
import { setup } from './helpers.js';
import { createTeam } from '../src/services/teams.js';
import { listAssets } from '../src/services/assets.js';
import { applyFlagFixesOnStart, applyTeamGraphicsOnStart } from '../src/services/teamGraphics.js';
import { setSetting } from '../src/db/db.js';

describe('bundled team graphics', () => {
  it('uploads flags and emblems once, reporting teams without files', () => {
    const { db, ctx } = setup();
    const pol = createTeam(db, { name: 'Poland', code: 'POL' });
    createTeam(db, { name: 'Nowhere', code: 'XYZ' });
    const r = applyTeamGraphicsOnStart(ctx)!;
    expect(r.teams).toBe(1);
    expect(r.withoutFlag).toEqual(['XYZ']);
    const a = listAssets(ctx, 'team', pol);
    expect(a.flag_big.width).toBe(900);
    expect(a.flag_small.width).toBe(300);
    expect([a.emblem_dark.width, a.emblem_dark.height]).toEqual([512, 512]);
    expect(a.emblem_light).toBeTruthy();
    expect(applyTeamGraphicsOnStart(ctx)).toBeNull();
  });

  it('uploads the corrected GBR flag once into an install that has the old one', () => {
    const { db, ctx } = setup();
    const gbr = createTeam(db, { name: 'Great Britain', code: 'GBR' });
    applyTeamGraphicsOnStart(ctx);
    // a fresh install already has the corrected flag: nothing to do
    expect(applyFlagFixesOnStart(ctx)).toEqual([]);
    const before = listAssets(ctx, 'team', gbr).flag_big.storedPath;
    setSetting(db, 'graphics.flagFix.GBR', '');
    expect(applyFlagFixesOnStart(ctx)).toEqual(['GBR']);
    const a = listAssets(ctx, 'team', gbr);
    expect(a.flag_big.storedPath).not.toBe(before);
    expect([a.flag_big.width, a.flag_small.width]).toEqual([900, 300]);
    expect(applyFlagFixesOnStart(ctx)).toEqual([]);
  });
});
