import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { setup } from './helpers.js';
import { activeEvent } from '../src/db/db.js';
import { createScheduleItem, getScheduleOptions, setScheduleOptions } from '../src/services/general.js';
import { CANCELLED_TEXT, ROW_TEXT, scheduleDoublePath, scheduleHighlightPath, showDataFields, unknownFlagPath } from '../src/services/showData.js';
import { createFleet, createSet, placeTeam } from '../src/services/fleets.js';
import { createTeam } from '../src/services/teams.js';
import { saveUpload } from '../src/services/assets.js';
import { encodePng } from '../src/services/png.js';
import { setDayOverride, todayIn } from '../src/services/dates.js';

const day = '2026-11-11';
function board() {
  const s = setup();
  const ev = activeEvent(s.db).id;
  const ids = [['10:00', '1'], ['10:30', '2'], ['11:00', '3']].map(([time, race]) => createScheduleItem(s.db, ev, { date: day, time, race, fleet: 'QS A' }));
  const fields = () => showDataFields(s.ctx, 'schedule', { eventId: ev, today: day, auto: { enabled: false } as never })!;
  return { s, ids, fields };
}

describe('day schedule board', () => {
  it('fills the rows with TIME by default and leaves the centred copies empty', () => {
    const { fields } = board();
    const f = fields();
    expect(f.get('TIME 1.Text')).toBe('10:00');
    expect(f.get('RACE 2.Text')).toBe('RACE 2');
    expect(f.get('POSITION 3.Text')).toBe('3');
    expect(f.get('RACE 2 C.Text')).toBe('');
    expect(f.get('POSITION 1 C.Text')).toBe('');
    expect(f.get('Date.Text')).toBe('11.11.2026');
    expect(f.get('location.Text')).toBe('RIO DE JANEIRO, BRAZIL');
    for (let i = 1; i <= 4; i++) expect(f.get(`HIGHLIGHT ${i}.Source`)).toBe('');
  });

  it('shows the DOUBLE PTS label only on a day ticked for it', () => {
    const { s, fields } = board();
    expect(fields().get('DOUBLE PTS.Text')).toBe('');
    expect(fields().get('DOUBLE PTS BG.Source')).toBe('');
    setScheduleOptions(s.db, { date: day, double: true });
    expect(getScheduleOptions(s.db).double).toEqual({ [day]: true });
    expect(fields().get('DOUBLE PTS.Text')).toBe('DOUBLE PTS');
    expect(fields().get('DOUBLE PTS BG.Source')).toBe(scheduleDoublePath(s.ctx));
    expect(fs.existsSync(`${s.ctx.assetsDir}/icons/schedule_double_pts.png`)).toBe(true);
    // its own text for the day (only race 4 on is double): the wide pill
    setScheduleOptions(s.db, { date: day, doubleLabel: 'r4 – double pts' });
    expect(fields().get('DOUBLE PTS.Text')).toBe('R4 – DOUBLE PTS');
    expect(fields().get('DOUBLE PTS BG.Source')).toBe(scheduleDoublePath(s.ctx, true));
    expect(fs.existsSync(`${s.ctx.assetsDir}/icons/schedule_double_pts_wide.png`)).toBe(true);
    setScheduleOptions(s.db, { date: day, doubleLabel: '' });
    expect(fields().get('DOUBLE PTS.Text')).toBe('DOUBLE PTS');
    expect(getScheduleOptions(s.db).doubleLabel).toEqual({});
    setScheduleOptions(s.db, { date: '2026-11-12', double: true });
    setScheduleOptions(s.db, { date: day, double: false });
    expect(fields().get('DOUBLE PTS.Text')).toBe('');
  });

  it('with TIME off fills the centred copies and empties the row fields and TIME', () => {
    const { s, fields } = board();
    setScheduleOptions(s.db, { showTime: false });
    const f = fields();
    expect(f.get('TIME 1.Text')).toBe('');
    expect(f.get('RACE 1.Text')).toBe('');
    expect(f.get('GROUP A.Text')).toBe('');
    expect(f.get('RACE 1 C.Text')).toBe('RACE 1');
    expect(f.get('POSITION 2 C.Text')).toBe('2');
    expect(f.get('GROUP 1 C.Text')).not.toBe('');
  });

  it('a group with only some teams known: their flags, the neutral “?” flag in the other places', () => {
    const { s, fields } = board();
    const ev = activeEvent(s.db).id;
    const set = createSet(s.db, ev, 'Final day');
    const qr = createFleet(s.db, set, 'Qualification Race', 4);
    const png = encodePng(4, 4, () => [0, 0, 255, 255]);
    for (const [code, position] of [['BRA', 1], ['CHI', 3]] as const) {
      const teamId = createTeam(s.db, { name: code, code });
      saveUpload(s.ctx, 'team', teamId, 'flag_small', png, `${code}.png`);
      placeTeam(s.db, set, { teamId, fleetId: qr, position });
    }
    createScheduleItem(s.db, ev, { date: day, time: '12:00', race: 'Qualification', fleet: 'Qualification Race' });
    setScheduleOptions(s.db, { showTime: false });
    const f = fields();
    expect(f.get('GROUP 4 C.Text')).toBe('Qualification Race'); // as written, like Group H
    expect(f.get('RACE 4 C.Text')).toBe('QUALIFICATION');
    expect(f.get('FLAG 13 C.Source')).toMatch(/BRA/);
    const unknown = unknownFlagPath(s.ctx);
    expect(unknown).toMatch(/flag_unknown\.png$/);
    expect(fs.readFileSync(unknown).readUInt32BE(0)).toBe(0x89504e47);
    expect(f.get('FLAG 14 C.Source')).toBe(unknown); // unknown yet: the “?” flag
    expect(f.get('FLAG 15 C.Source')).toMatch(/CHI/);
    expect(f.get('FLAG 16 C.Source')).toBe(unknown);
    // with TIME on, the same in the row's own flags
    setScheduleOptions(s.db, { showTime: true });
    expect(fields().get('FLAG 14.Source')).toBe(unknown);
    expect(fields().get('FLAG 13.Source')).toMatch(/BRA/);
    setScheduleOptions(s.db, { showTime: false });
    // rows that are not in the schedule are still emptied
    expect(f.get('FLAG 17 C.Source')).toBe('');
  });

  it('a schedule row typed QR takes the Qualification Race group; the rows follow the day picked at the top', () => {
    const s = setup();
    const ev = activeEvent(s.db).id;
    const set = createSet(s.db, ev, 'Final day');
    const qr = createFleet(s.db, set, 'Qualification Race', 4);
    const teamId = createTeam(s.db, { name: 'BRA', code: 'BRA' });
    saveUpload(s.ctx, 'team', teamId, 'flag_small', encodePng(4, 4, () => [0, 0, 255, 255]), 'BRA.png');
    placeTeam(s.db, set, { teamId, fleetId: qr, position: 2 });
    createScheduleItem(s.db, ev, { date: '2026-11-15', time: '13:00', race: '3', fleet: 'QR' });
    setScheduleOptions(s.db, { showTime: false });
    setDayOverride('2026-11-15');
    try {
      const f = showDataFields(s.ctx, 'schedule', { eventId: ev, today: todayIn('America/Sao_Paulo'), auto: { enabled: false } as never })!;
      expect(f.get('FLAG 2 C.Source')).toMatch(/BRA/);
      expect(f.get('FLAG 1 C.Source')).toBe(unknownFlagPath(s.ctx));
    } finally { setDayOverride(''); }
  });

  it('highlights the row picked as the next race, only on its day', () => {
    const { s, ids, fields } = board();
    setScheduleOptions(s.db, { date: day, next: ids[1] });
    const f = fields();
    const hl = scheduleHighlightPath(s.ctx);
    expect(f.get('HIGHLIGHT 2.Source')).toBe(hl);
    expect(f.get('HIGHLIGHT 1.Source')).toBe('');
    expect(f.get('HIGHLIGHT 3.Source')).toBe('');
    expect(fs.readFileSync(hl).readUInt32BE(0)).toBe(0x89504e47);
    expect(getScheduleOptions(s.db).next).toEqual({ [day]: ids[1] });
    setScheduleOptions(s.db, { date: day, next: null });
    expect(fields().get('HIGHLIGHT 2.Source')).toBe('');
  });

  it('greys out a race called off: faded texts and flags, no band; back to white when ticked off', () => {
    const { s, ids, fields } = board();
    setScheduleOptions(s.db, { date: day, next: ids[0] });
    setScheduleOptions(s.db, { cancel: ids[0], cancelled: true });
    let f = fields();
    expect(f.get('HIGHLIGHT 1.Source')).toBe(''); // called off: not even the next race's band
    expect(f.get('RACE 1.Colour')).toBe(CANCELLED_TEXT);
    expect(f.get('RACE 2.Colour')).toBe(ROW_TEXT);
    expect(f.get('FLAG 1.Source')).toMatch(/schedule-faded/);
    setScheduleOptions(s.db, { cancel: ids[0], cancelled: false });
    f = fields();
    expect([f.get('RACE 1.Colour'), f.get('HIGHLIGHT 1.Source')]).toEqual([ROW_TEXT, scheduleHighlightPath(s.ctx)]);
    expect(getScheduleOptions(s.db).cancelled).toEqual([]);
  });
});

import { weight2 } from '../src/services/showData.js';
describe('team weight in Team comparison', () => {
  it('always has two decimals', () => {
    expect(weight2('702.5')).toBe('702.50');
    expect(weight2('698')).toBe('698.00');
    expect(weight2('701,25 kg')).toBe('701.25 kg');
    expect(weight2('')).toBe('');
  });
});
