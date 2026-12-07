import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';
import { showRun, showSky } from '../examples/consumers.mjs';
import { createEvenBridge } from '../src/bridge.mjs';
import { createEvenAppTransport } from '../src/even-app-transport.mjs';
import { manualClock } from './controlled-transport.mjs';

class Payload {
  constructor(fields) { Object.assign(this, fields); }
}
class TextContainerProperty extends Payload {}
class CreateStartUpPageContainer extends Payload {}
class TextContainerUpgrade extends Payload {}

function setup({ statusOnSubscribe } = {}) {
  const clock = manualClock();
  const events = [];
  const starts = [];
  const writes = [];
  const inputs = [];
  const statuses = [];
  const hostWaits = [];
  let inFlight = 0;
  let peak = 0;

  function call(calls, payload) {
    const result = Promise.withResolvers();
    calls.push({ payload, ...result });
    peak = Math.max(peak, ++inFlight);
    return result.promise.finally(() => { inFlight--; });
  }

  function subscribe(subscriptions, emit) {
    const entry = { emit, releases: 0 };
    subscriptions.push(entry);
    return () => { entry.releases++; };
  }

  const host = {
    createStartUpPageContainer: payload => call(starts, payload),
    textContainerUpgrade: payload => call(writes, payload),
    onEvenHubEvent: emit => subscribe(inputs, emit),
    onDeviceStatusChanged(emit) {
      const release = subscribe(statuses, emit);
      if (statusOnSubscribe) emit(statusOnSubscribe);
      return release;
    },
  };
  const sdk = {
    waitForEvenAppBridge() {
      const wait = Promise.withResolvers();
      hostWaits.push({ resolve: () => wait.resolve(host) });
      return wait.promise;
    },
    TextContainerProperty, CreateStartUpPageContainer, TextContainerUpgrade,
    OsEventTypeList: { CLICK_EVENT: 0, DOUBLE_CLICK_EVENT: 3, FOREGROUND_EXIT_EVENT: 5 },
    DeviceConnectType: { Disconnected: 'disconnected' },
  };
  const transport = createEvenAppTransport({
    hasHost: () => true, now: clock.now, loadSdk: async () => sdk,
  });
  const bridge = createEvenBridge({ transport, clock, onEvent: event => events.push(event) });

  async function deliverHost() {
    await flush();
    hostWaits.at(-1).resolve();
    await flush();
  }

  async function connect() {
    const opening = bridge.connect();
    await deliverHost();
    if (starts.length === 1 && inputs.length === 0) starts[0].resolve(0);
    assert.equal(await opening, true);
  }

  return { bridge, clock, events, starts, writes, inputs, statuses, hostWaits,
    deliverHost, connect, peak: () => peak };
}

const sky = (bridge, expiresAt) => showSky(bridge, {
  label: '土星', azimuthDeg: 156, altitudeDeg: 35, expiresAt,
});
const run = (bridge, expiresAt) => showRun(bridge, {
  distanceKm: 2.4, paceSecondsPerKm: 315, expiresAt,
});

test('absent WebView host leaves the SDK unloaded', async () => {
  let loads = 0;
  const transport = createEvenAppTransport({ loadSdk: async () => { loads++; } });
  const bridge = createEvenBridge({ transport });
  assert.equal(await bridge.connect(), false);
  assert.deepEqual(bridge.getStatus(), { state: 'unavailable', error: null });
  assert.equal(loads, 0);
});

test('startup uses one text container and both canned consumers update it verbatim', async () => {
  const { bridge, clock, connect, starts, writes } = setup();
  await connect();
  assert.deepEqual(starts.map(call => call.payload), [new CreateStartUpPageContainer({
    containerTotalNum: 1,
    textObject: [new TextContainerProperty({
      containerID: 1, containerName: 'hud', xPosition: 0, yPosition: 0, width: 576, height: 288,
      borderWidth: 0, borderColor: 5, paddingLength: 4, content: 'Even', isEventCapture: 1,
    })],
  })]);
  assert.equal(sky(bridge, clock.now() + 1_000), true);
  assert.deepEqual(writes[0].payload, new TextContainerUpgrade({
    containerID: 1, containerName: 'hud', content: '土星  方位 156°  高度 35°',
  }));
  writes[0].resolve(true);
  await flush();
  assert.equal(run(bridge, clock.now() + 1_000), true);
  clock.advance(249);
  assert.equal(writes.length, 1);
  clock.advance(1);
  assert.deepEqual(writes[1].payload, new TextContainerUpgrade({
    containerID: 1, containerName: 'hud', content: '2.40 km  5:15 /km',
  }));
  writes[1].resolve(true);
  await flush();
  assert.deepEqual(bridge.getStatus(), { state: 'ready', error: null });
  bridge.stop();
});

test('startup rejects nonzero and boolean results while text updates require literal true', async () => {
  for (const result of [1, 2, 3, false, true, '0']) {
    const { bridge, starts, writes, deliverHost } = setup();
    const opening = bridge.connect();
    await deliverHost();
    starts[0].resolve(result);
    assert.equal(await opening, false);
    assert.deepEqual(bridge.getStatus(), { state: 'error', error: 'open-failed' });
    const retry = bridge.connect();
    await deliverHost();
    assert.equal(await retry, false);
    assert.equal(starts.length, 1);
    assert.deepEqual(writes, []);
    bridge.stop();
  }

  for (const result of [false, 0, 1, undefined]) {
    const { bridge, connect, clock, writes, inputs, statuses } = setup();
    await connect();
    sky(bridge, clock.now() + 1_000);
    writes[0].resolve(result);
    await flush();
    clock.advance(2_000);
    assert.deepEqual(bridge.getStatus(), { state: 'error', error: 'write-failed' });
    assert.equal(writes.length, 1);
    assert.equal(inputs[0].releases, 1);
    assert.equal(statuses[0].releases, 1);
    bridge.stop();
  }
});

test('a retired host wait cannot start or subscribe after a new generation opens', async () => {
  const { bridge, connect, hostWaits, starts, inputs, statuses } = setup();
  const retired = bridge.connect();
  await flush();
  bridge.disconnect();
  assert.equal(await retired, false);
  await connect();
  hostWaits[0].resolve();
  await flush();
  assert.equal(starts.length, 1);
  assert.equal(inputs.length, 1);
  assert.equal(statuses.length, 1);
  bridge.stop();
});

test('reconnect during startup shares the one native call and drops queued content at expiry', async () => {
  const { bridge, clock, starts, writes, inputs, deliverHost, peak } = setup();
  const retired = bridge.connect();
  await deliverHost();
  assert.equal(sky(bridge, clock.now() + 1_000), true);
  bridge.disconnect();
  assert.equal(await retired, false);

  const opening = bridge.connect();
  await deliverHost();
  assert.equal(bridge.getStatus().state, 'connecting');
  assert.equal(run(bridge, clock.now() + 250), true);
  clock.advance(250);
  assert.equal(starts.length, 1);
  starts[0].resolve(0);
  assert.equal(await opening, true);
  assert.deepEqual(writes, []);
  assert.equal(inputs.length, 1);
  assert.equal(peak(), 1);
  bridge.stop();
});

test('newest live update waits for the old one across reconnect, with no replay or expiry clear', async () => {
  const { bridge, connect, clock, writes, starts, peak } = setup();
  await connect();
  sky(bridge, clock.now() + 1_000);
  run(bridge, clock.now() + 1_000);
  bridge.disconnect();
  await connect();
  run(bridge, clock.now() + 250);
  clock.advance(250);
  assert.equal(writes.length, 1);
  writes[0].reject(new Error('private delayed host response'));
  await flush();
  assert.equal(writes.length, 1);
  assert.deepEqual(bridge.getStatus(), { state: 'ready', error: null });
  run(bridge, clock.now() + 1_000);
  bridge.disconnect();
  await connect();
  sky(bridge, clock.now() + 1_000);
  assert.equal(showRun(bridge, {
    distanceKm: 3.2, paceSecondsPerKm: 300, expiresAt: clock.now() + 1_000,
  }), true);
  clock.advance(250);
  assert.equal(writes.length, 2);
  writes[1].resolve(true);
  await flush();
  assert.deepEqual(writes.map(write => write.payload.content), [
    '土星  方位 156°  高度 35°', '2.40 km  5:15 /km', '3.20 km  5:00 /km',
  ]);
  writes[2].resolve(true);
  await flush();
  clock.advance(2_000);
  assert.equal(writes.length, 3);
  assert.equal(starts.length, 1);
  assert.equal(peak(), 1);
  bridge.stop();
});

test('only documented gestures and explicit disconnected status are forwarded', async () => {
  const { bridge, connect, inputs, statuses, events } = setup();
  await connect();
  inputs[0].emit({ sysEvent: { eventType: 0, eventSource: 1 } });
  inputs[0].emit({ sysEvent: {} });
  inputs[0].emit({ sysEvent: { eventType: 3 } });
  inputs[0].emit({ sysEvent: { eventType: 5 } });
  inputs[0].emit({ sysEvent: { eventType: 99 } });
  inputs[0].emit({ textEvent: { eventType: 1 } });
  statuses[0].emit({ connectType: 'connecting' });
  statuses[0].emit({ connectType: 'disconnected', sn: 'do not forward' });
  assert.equal(bridge.getStatus().state, 'idle');
  assert.equal(inputs[0].releases, 1);
  assert.equal(statuses[0].releases, 1);

  await connect();
  inputs[0].emit({ sysEvent: {} });
  statuses[0].emit({ connectType: 'disconnected' });
  assert.deepEqual(events, [
    { type: 'select' }, { type: 'select' }, { type: 'back' }, { type: 'disconnected' },
  ]);
  assert.equal(bridge.getStatus().state, 'ready');
  bridge.stop();
  bridge.stop();
  assert.equal(inputs[1].releases, 1);
  assert.equal(statuses[1].releases, 1);
});

test('disconnect during subscription releases both callbacks exactly once', async () => {
  const { bridge, starts, inputs, statuses, deliverHost } = setup({
    statusOnSubscribe: { connectType: 'disconnected' },
  });
  const opening = bridge.connect();
  await deliverHost();
  starts[0].resolve(0);
  assert.equal(await opening, false);
  assert.equal(bridge.getStatus().state, 'idle');
  assert.equal(inputs[0].releases, 1);
  assert.equal(statuses[0].releases, 1);
});
