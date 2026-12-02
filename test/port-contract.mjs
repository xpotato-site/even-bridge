import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as flush } from 'node:timers/promises';
import { createEvenBridge } from '../src/bridge.mjs';
import { manualClock } from './controlled-transport.mjs';

// A future vendored adapter can run this same suite by supplying its own
// instrumented SDK driver. The driver implements the test controls described
// by controlledTransport(): session gates, writes, events and close counters.
export function registerPortContract(name, makeDriver) {
  function setup() {
    const driver = makeDriver();
    const clock = manualClock();
    const events = [];
    const bridge = createEvenBridge({ transport: driver.transport, clock,
      minIntervalMs: 250, onEvent: event => events.push(event) });
    const frame = (text, ttl = 10_000) => ({ text, expiresAt: clock.now() + ttl });
    async function ready() {
      const connected = bridge.connect();
      await flush();
      const current = driver.sessions.at(-1);
      current.opening.resolve();
      assert.equal(await connected, true);
      return current;
    }
    return { ...driver, events, clock, bridge, frame, ready };
  }

  test(name + ': open中の最新値を一度だけ表示し、期限を再確認する', async () => {
    const { sessions, bridge, clock, frame } = setup();
    const connected = bridge.connect();
    await flush();
    assert.equal(bridge.getStatus().state, 'connecting');
    assert.equal(bridge.publish(frame('最初')), true);
    assert.equal(bridge.publish(frame('最新', 50)), true);
    clock.advance(50);
    sessions[0].opening.resolve();
    assert.equal(await connected, true);
    await flush();
    assert.equal(sessions[0].writes.length, 0);
    const fresh = frame('新しい表示');
    assert.equal(bridge.publish(fresh), true);
    await flush();
    assert.deepEqual(sessions[0].writes.map(w => w.frame), [fresh]);
    sessions[0].writes[0].resolve();
    bridge.stop();
  });

  test(name + ': 書込みは一つ、待ち行列は最新値一つ、最短間隔を守る', async () => {
    const { bridge, clock, frame, ready, peakWrites } = setup();
    const current = await ready();
    bridge.publish(frame('1'));
    await flush();
    bridge.publish(frame('2'));
    bridge.publish(frame('3'));
    clock.advance(500);
    await flush();
    assert.deepEqual(current.writes.map(w => w.frame.text), ['1']);
    current.writes[0].resolve();
    await flush();
    clock.advance(250);
    await flush();
    assert.deepEqual(current.writes.map(w => w.frame.text), ['1', '3']);
    current.writes[1].resolve();
    await flush();
    // Use a known last dispatch time, irrespective of whether an adapter took
    // the previous 250 ms to deliver the write.
    clock.advance(250);
    bridge.publish(frame('4'));
    await flush();
    current.writes[2].resolve();
    await flush();
    bridge.publish(frame('5'));
    clock.advance(249);
    await flush();
    assert.equal(current.writes.length, 3);
    clock.advance(1);
    await flush();
    assert.deepEqual(current.writes.map(w => w.frame.text), ['1', '3', '4', '5']);
    assert.equal(peakWrites(), 1);
    current.writes[3].resolve();
    bridge.stop();
  });

  test(name + ': 間隔待ちの値は送信時刻で失効し、後から復活しない', async () => {
    const { bridge, clock, frame, ready } = setup();
    const current = await ready();
    bridge.publish(frame('A'));
    await flush();
    current.writes[0].resolve();
    await flush();
    assert.equal(bridge.publish(frame('境界', 250)), true);
    clock.advance(250);
    await flush();
    clock.advance(60_000);
    await flush();
    assert.deepEqual(current.writes.map(w => w.frame.text), ['A']);
    bridge.stop();
  });

  test(name + ': 旧接続のopenとイベントでは新セッションの状態を変えない', async () => {
    const { bridge, sessions, frame, events, ready } = setup();
    const stale = bridge.connect();
    await flush();
    const old = sessions[0];
    bridge.publish(frame('旧接続用'));
    bridge.disconnect();
    const current = await ready();
    old.opening.resolve();
    assert.equal(await stale, false);
    old.emit({ type: 'disconnected' });
    old.emit({ type: 'select' });
    await flush();
    assert.equal(bridge.getStatus().state, 'ready');
    assert.deepEqual(events, []);
    assert.equal(old.signal.aborted, true);
    assert.equal(old.closes, 1);
    assert.equal(current.closes, 0);
    assert.deepEqual(current.writes, []);
    bridge.stop();
  });

  test(name + ': 再接続後も旧書込みの決着を待ち、新しい最新値だけを送る', async () => {
    const { bridge, clock, frame, ready, peakWrites } = setup();
    const old = await ready();
    bridge.publish(frame('送信中'));
    await flush();
    bridge.publish(frame('旧キュー'));
    bridge.disconnect();
    const current = await ready();
    bridge.publish(frame('新接続の値1'));
    bridge.publish(frame('新接続の値2'));
    clock.advance(1000);
    await flush();
    assert.equal(current.writes.length, 0);
    old.writes[0].reject(new Error('delayed failure'));
    await flush();
    clock.advance(250);
    await flush();
    assert.equal(bridge.getStatus().state, 'ready');
    assert.deepEqual(current.writes.map(w => w.frame.text), ['新接続の値2']);
    assert.equal(peakWrites(), 1);
    current.writes[0].resolve();
    bridge.stop();
  });

  test(name + ': 停止後のopen・イベント・書込み応答は動作を起こさない', async () => {
    const { bridge, sessions, events, clock, frame } = setup();
    const pending = bridge.connect();
    await flush();
    const session = sessions[0];
    bridge.publish(frame('遅延中'));
    bridge.stop();
    bridge.stop();
    session.opening.reject(new Error('late open'));
    assert.equal(await pending, false);
    session.emit({ type: 'back' });
    assert.equal(await bridge.connect(), false);
    assert.equal(bridge.publish(frame('停止後')), false);
    clock.advance(90_000);
    await flush();
    assert.equal(bridge.getStatus().state, 'stopped');
    assert.equal(session.signal.aborted, true);
    assert.equal(session.closes, 1);
    assert.deepEqual(session.writes, []);
    assert.deepEqual(events, []);
    assert.equal(sessions.length, 1);

    const running = setup();
    const active = await running.ready();
    running.bridge.publish(running.frame('書込み中'));
    await flush();
    running.bridge.publish(running.frame('次の値'));
    running.bridge.stop();
    active.writes[0].reject(new Error('late write'));
    running.clock.advance(1000);
    await flush();
    assert.equal(running.bridge.getStatus().state, 'stopped');
    assert.equal(active.closes, 1);
    assert.equal(active.writes.length, 1);

  });

  test(name + ': 切断・停止時に実タイマー登録を解除し、配送済みの旧callbackも捨てる', async () => {
    const { bridge, clock, frame, ready } = setup();
    const old = await ready();
    bridge.publish(frame('最初'));
    await flush();
    old.writes[0].resolve();
    await flush();
    bridge.publish(frame('旧接続の間隔待ち'));
    const [atDisconnect] = clock.pendingCallbacks();
    assert.equal(typeof atDisconnect, 'function');
    bridge.disconnect();
    assert.deepEqual(clock.pendingCallbacks(), []);

    const current = await ready();
    bridge.publish(frame('新接続の表示'));
    const [freshCallback] = clock.pendingCallbacks();
    assert.equal(typeof freshCallback, 'function');
    atDisconnect();
    assert.deepEqual(clock.pendingCallbacks(), [freshCallback]);
    assert.equal(old.writes.length, 1);
    assert.equal(current.writes.length, 0);
    clock.advance(250);
    await flush();
    assert.deepEqual(current.writes.map(w => w.frame.text), ['新接続の表示']);
    current.writes[0].resolve();
    await flush();
    bridge.publish(frame('終了前の間隔待ち'));
    const [atStop] = clock.pendingCallbacks();
    assert.equal(typeof atStop, 'function');
    bridge.stop();
    assert.deepEqual(clock.pendingCallbacks(), []);
    clock.advance(500);
    atDisconnect();
    atStop();
    await flush();
    assert.equal(bridge.getStatus().state, 'stopped');
    assert.deepEqual(clock.pendingCallbacks(), []);
    assert.equal(old.writes.length, 1);
    assert.equal(current.writes.length, 1);
  });

  test(name + ': 未知のイベントを無視し、切断後の入力を破棄する', async () => {
    const { bridge, frame, ready, events } = setup();
    const current = await ready();
    current.emit({ type: 'select', nativePayload: { synthetic: true } });
    current.emit({ type: 'back', nativePayload: { synthetic: true } });
    current.emit({ type: 'gps', raw: [1, 2] });
    await flush();
    assert.deepEqual(events, [{ type: 'select' }, { type: 'back' }]);
    current.emit({ type: 'disconnected' });
    await flush();
    assert.equal(bridge.getStatus().state, 'idle');
    assert.deepEqual(events.at(-1), { type: 'disconnected' });
    assert.equal(bridge.publish(frame('無効')), false);
    assert.equal(current.closes, 1);
    const count = events.length;
    current.emit({ type: 'back' });
    assert.equal(events.length, count);
    bridge.stop();
  });

  test(name + ': open・write失敗で停止し、自動再試行しない', async () => {
    const { sessions, bridge, clock, frame, ready } = setup();
    const pending = bridge.connect();
    await flush();
    sessions[0].opening.reject(new Error('vendor open error'));
    assert.equal(await pending, false);
    assert.equal(bridge.getStatus().state, 'error');
    assert.ok(bridge.getStatus().error);
    clock.advance(60_000);
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].closes, 1);
    const current = await ready();
    bridge.publish(frame('再接続後'));
    await flush();
    current.writes[0].reject(new Error('vendor write error'));
    await flush();
    clock.advance(60_000);
    await flush();
    assert.equal(bridge.getStatus().state, 'error');
    assert.ok(bridge.getStatus().error);
    assert.equal(sessions.length, 2);
    assert.equal(current.closes, 1);
    bridge.stop();
  });
}
