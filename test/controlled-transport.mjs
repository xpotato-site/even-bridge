// Test controls only. There is no SDK, WebView, device or wall-clock dependency.
export function manualClock() {
  let time = 10_000;
  let sequence = 0;
  const timers = new Map();
  return {
    now: () => time,
    setTimeout(callback, delay) {
      const id = ++sequence;
      timers.set(id, { due: time + delay, callback });
      return id;
    },
    clearTimeout: id => timers.delete(id),
    // Keep a callback to simulate one already queued by the host at shutdown.
    pendingCallbacks: () => [...timers.values()].map(timer => timer.callback),
    advance(ms) {
      const target = time + ms;
      for (let count = 0; ; count++) {
        const next = [...timers].sort((a, b) => a[1].due - b[1].due || a[0] - b[0])[0];
        if (!next || next[1].due > target) break;
        if (count > 1000) throw new Error('Timer did not make progress');
        timers.delete(next[0]);
        time = next[1].due;
        next[1].callback();
      }
      time = target;
    },
  };
}

// Each session has a separate open gate, a gate per write, and an event source.
// Deliberately allow a callback or completion to arrive after close/abort.
export function controlledTransport() {
  const sessions = [];
  let activeWrites = 0;
  let peakWrites = 0;
  const transport = {
    isAvailable: () => true,
    createSession({ signal, onEvent }) {
      const opening = Promise.withResolvers();
      const session = { opening, signal, emit: onEvent, writes: [], closes: 0 };
      sessions.push(session);
      return {
        open: () => opening.promise,
        write(frame) {
          const pending = Promise.withResolvers();
          session.writes.push({ frame: structuredClone(frame), ...pending });
          activeWrites++;
          peakWrites = Math.max(peakWrites, activeWrites);
          return pending.promise.finally(() => { activeWrites--; });
        },
        close() { session.closes++; },
      };
    },
  };
  return { transport, sessions, peakWrites: () => peakWrites };
}
