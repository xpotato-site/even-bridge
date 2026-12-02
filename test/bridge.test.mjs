import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as flush } from 'node:timers/promises';
import { createEvenBridge } from '../src/bridge.mjs';
import { showSky, showRun } from '../examples/consumers.mjs';
import { controlledTransport, manualClock } from './controlled-transport.mjs';
import { registerPortContract } from './port-contract.mjs';

registerPortContract('制御可能なtransport', controlledTransport);

test('正規化前のSDK戻り値をopen・writeの成功扱いにしない', async () => {
  const { transport, sessions } = controlledTransport();
  const clock = manualClock();
  const bridge = createEvenBridge({ transport, clock });
  const pending = bridge.connect();
  const concurrent = bridge.connect();
  await flush();
  assert.equal(sessions.length, 1);
  sessions[0].opening.resolve({ unknownStatus: 0 });
  assert.equal(await pending, false);
  assert.equal(await concurrent, false);
  assert.equal(bridge.getStatus().state, 'error');
  const retry = bridge.connect();
  await flush();
  sessions[1].opening.resolve();
  assert.equal(await retry, true);
  bridge.publish({ text: '表示', expiresAt: clock.now() + 1000 });
  await flush();
  sessions[1].writes[0].resolve(true);
  await flush();
  assert.equal(bridge.getStatus().state, 'error');
  assert.equal(sessions[1].closes, 1);
  bridge.stop();
});

test('通常WebではSDKや端末を用意せず、二つのconsumerも呼べる', async () => {
  const bridge = createEvenBridge();
  assert.equal(await bridge.connect(), false);
  assert.equal(bridge.getStatus().state, 'unavailable');
  const expiresAt = Date.now() + 1000;
  assert.equal(showSky(bridge, { label: '月', azimuthDeg: 45, altitudeDeg: 20, expiresAt }), false);
  assert.equal(showRun(bridge, { distanceKm: 1.25, paceSecondsPerKm: 330, expiresAt }), false);
  bridge.stop();
  let sessions = 0;
  const unavailable = createEvenBridge({ transport: {
    isAvailable: () => false, createSession() { sessions++; throw new Error('unexpected'); },
  } });
  assert.equal(await unavailable.connect(), false);
  assert.equal(unavailable.getStatus().state, 'unavailable');
  assert.equal(sessions, 0);
  unavailable.stop();
});

test('機能検出と後片付けの例外を安定したエラーにし、停止を維持する', async () => {
  const probe = createEvenBridge({ transport: {
    isAvailable() { throw new Error('synthetic host failure'); },
  } });
  assert.equal(await probe.connect(), false);
  assert.deepEqual(probe.getStatus(), { state: 'error', error: 'probe-failed' });
  probe.stop();
  let closes = 0;
  const bridge = createEvenBridge({ transport: {
    isAvailable: () => true,
    createSession: () => ({
      async open() {}, async write() {},
      close() { closes++; throw new Error('synthetic close failure'); },
    }),
  } });
  assert.equal(await bridge.connect(), true);
  bridge.disconnect();
  assert.deepEqual(bridge.getStatus(), { state: 'error', error: 'close-failed' });
  assert.equal(await bridge.connect(), true);
  bridge.stop();
  bridge.stop();
  assert.deepEqual(bridge.getStatus(), { state: 'stopped', error: 'close-failed' });
  assert.equal(closes, 2);
});

test('期限・表示文字・フレーム項目を検査し、待機中の入力を書き換えられない', async () => {
  const { transport, sessions } = controlledTransport();
  const clock = manualClock();
  const bridge = createEvenBridge({ transport, clock });
  const expiry = clock.now() + 2000;
  const pending = bridge.connect();
  await flush();
  for (const frame of [
    null, {}, { text: ' ', expiresAt: expiry }, { text: 'a\u0000b', expiresAt: expiry },
    { text: '星'.repeat(81), expiresAt: expiry }, { text: '月', expiresAt: NaN },
    { text: '月', expiresAt: Infinity }, { text: '月', expiresAt: clock.now() },
    { text: '月', expiresAt: expiry, lat: 35 },
  ]) assert.equal(bridge.publish(frame), false);
  const astral = '𠮷'.repeat(80);
  const frame = { text: astral, expiresAt: expiry };
  assert.equal(bridge.publish(frame), true);
  frame.text = '変更後';
  frame.expiresAt = 0;
  sessions[0].opening.resolve();
  assert.equal(await pending, true);
  await flush();
  assert.deepEqual(sessions[0].writes.map(w => w.frame), [{ text: astral, expiresAt: expiry }]);
  sessions[0].writes[0].resolve();
  bridge.stop();
});

test('天体とランのconsumerは同じ表示ポートに派生表示だけを渡す', async () => {
  const clock = manualClock();
  const { transport, sessions } = controlledTransport();
  const bridge = createEvenBridge({ transport, clock, minIntervalMs: 250 });
  const expiresAt = clock.now() + 1000;
  const pending = bridge.connect();
  await flush();
  const current = sessions[0];
  current.opening.resolve();
  assert.equal(await pending, true);
  assert.equal(showSky(bridge, { label: '土星', azimuthDeg: 45, altitudeDeg: 20, expiresAt }), true);
  await flush();
  const sky = current.writes[0].frame;
  assert.deepEqual(Object.keys(sky).sort(), ['expiresAt', 'text']);
  assert.equal(sky.expiresAt, expiresAt);
  assert.match(sky.text, /土星/);
  assert.match(sky.text, /20/);
  current.writes[0].resolve();
  await flush();
  clock.advance(250);
  assert.equal(showRun(bridge, { distanceKm: 1.25, paceSecondsPerKm: 330, expiresAt }), true);
  await flush();
  const run = current.writes[1].frame;
  assert.deepEqual(Object.keys(run).sort(), ['expiresAt', 'text']);
  assert.equal(run.expiresAt, expiresAt);
  assert.match(run.text, /km/i);
  assert.match(run.text, /5:30/);
  current.writes[1].resolve();
  bridge.stop();
});
