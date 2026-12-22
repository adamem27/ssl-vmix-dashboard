import { test } from 'vitest';
import assert from 'node:assert/strict';
import { parseMessage, splitFrames } from '../../src/services/racing/parser.js';

// Próbki z testów Traccar (Gl200TextProtocolDecoderTest); prefiks C3 = rodzina GL320M.
test('GTERI z GL320M (C30303)', () => {
  const m = parseMessage('+RESP:GTERI,C30303,860201068142036,,00000100,0,0,1,1,0.0,0,219.7,8.111111,50.111111,20251221144733,,,,,,97,1,32.4,20251221144735,18B6$')!;
  assert.equal(m.deviceType, 'GL320M');
  assert.equal(m.imei, '860201068142036');
  assert.equal(m.fixes.length, 1);
  assert.equal(m.fixes[0].lat, 50.111111);
  assert.equal(m.fixes[0].lon, 8.111111);
  assert.equal(m.fixes[0].altitude, 219.7);
  assert.equal(m.fixes[0].time.toISOString(), '2025-12-21T14:47:33.000Z');
  assert.equal(m.batteryPercent, 97);
  assert.equal(m.reply, '+SACK:18B6$');
});

test('GTERI z GL320M (C30209) z danymi komórki', () => {
  const m = parseMessage('+RESP:GTERI,C30209,860201067200000,,00000080,0,16,1,1,47.2,245,169.3,-122.234955,47.906141,20260131234254,0310,0260,2CA2,014A2E17,,27,,20260131234255,51D8$')!;
  assert.equal(m.fixes[0].speedKmh, 47.2);
  assert.equal(m.fixes[0].course, 245);
  assert.equal(m.fixes[0].lat, 47.906141);
  assert.equal(m.batteryPercent, 27);
});

test('GTINF bez pozycji', () => {
  const m = parseMessage('+RESP:GTINF,C30302,860201067023286,,41,89880000000000000000,14,99,0,0.0,,3.77,0,1,2,,,20260908143011,30,,25.9,,,20260909020028,46B4$')!;
  assert.equal(m.type, 'GTINF');
  assert.equal(m.fixes.length, 0);
});

test('GTFRI z wieloma punktami w jednej wiadomości', () => {
  const m = parseMessage('+RESP:GTFRI,2C0204,867162020003125,GL300W,0,0,2,1,1.7,205,2867.0,-78.481127,-0.206828,20160215210433,0740,0000,7596,5891C,0.0,1,1.7,205,2867.0,-78.481127,-0.206828,20160215210503,0740,0000,7596,5891C,0.0,88,20160215210506,1E78$')!;
  assert.equal(m.fixes.length, 2);
  assert.equal(m.fixes[1].time.toISOString(), '2016-02-15T21:05:03.000Z');
});

test('GTSTT', () => {
  const m = parseMessage('+RESP:GTSTT,060228,862894020178276,,21,0,0.0,0,411.3,-63.169745,-17.776330,20160319132220,0736,0003,6AD4,5BAA,00,20160319092223,1FBD$')!;
  assert.equal(m.fixes.length, 1);
  assert.equal(m.fixes[0].lon, -63.169745);
});

test('heartbeat dostaje SACK', () => {
  const m = parseMessage('+ACK:GTHBD,C30303,860201061102854,,20261005112000,0011$')!;
  assert.equal(m.reply, '+SACK:GTHBD,C30303,0011$');
});

test('dzielenie strumienia TCP', () => {
  const { frames, rest } = splitFrames('+ACK:GTHBD,a,b,,1,2$+RESP:GTFRI,x');
  assert.equal(frames.length, 1);
  assert.equal(rest, '+RESP:GTFRI,x');
});
