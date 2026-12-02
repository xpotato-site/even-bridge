const systemClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: id => globalThis.clearTimeout(id),
};

function copyFrame(value, now) {
  if (!value || typeof value !== "object" || Reflect.ownKeys(value).length !== 2 ||
      !Object.hasOwn(value, "text") || !Object.hasOwn(value, "expiresAt")) return null;
  const { text, expiresAt } = value;
  if (typeof text !== "string" || !text.trim() || text.length > 160 ||
      [...text].length > 80 || /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(text) ||
      !Number.isFinite(expiresAt) || expiresAt <= now) return null;
  return Object.freeze({ text, expiresAt });
}

// Only the adapter can translate a verified vendor response into Promise<void>.
function runOperation(operation, complete) {
  let promise;
  try {
    promise = operation();
    if (typeof promise?.then !== "function") throw new TypeError("Expected a promise");
  } catch {
    complete(false);
    return;
  }
  Promise.resolve(promise).then(value => complete(value === undefined), () => complete(false));
}

export function createEvenBridge({
  transport = null, clock = systemClock, minIntervalMs = 250, onEvent = () => {},
} = {}) {
  if (!Number.isSafeInteger(minIntervalMs) || minIntervalMs < 0 || minIntervalMs > 2147483647) {
    throw new RangeError("Invalid minIntervalMs");
  }
  let state = transport ? "idle" : "unavailable";
  let error = null;
  let active = null;
  // This gate survives reconnects. A late write can only release its own gate.
  let writing = false;
  let lastWriteAt = -Infinity;

  function retire(next, reason = null) {
    const session = active;
    active = null;
    state = next;
    error = reason;
    if (!session) return;
    session.finishOpen(false);
    session.pending = null;
    if (session.timer !== null) clock.clearTimeout(session.timer);
    session.controller.abort();
    try {
      if (typeof session.handle?.close === "function") session.handle.close();
    } catch {
      if (active === null && state === next) {
        if (next !== "stopped") state = "error";
        error = "close-failed";
      }
    }
  }

  function flush() {
    const session = active;
    if (state !== "ready" || writing || !session?.pending || session.timer !== null) return;
    const now = clock.now();
    const frame = session.pending;
    if (frame.expiresAt <= now) {
      session.pending = null;
      return;
    }
    const delay = lastWriteAt + minIntervalMs - now;
    if (delay > 0) {
      session.timer = clock.setTimeout(() => {
        if (active !== session) return;
        session.timer = null;
        flush();
      }, Math.min(Math.ceil(delay), 2147483647));
      return;
    }
    session.pending = null;
    writing = true;
    lastWriteAt = now;
    runOperation(() => session.handle.write(frame), ok => {
      writing = false;
      if (!ok && active === session) retire("error", "write-failed");
      flush();
    });
  }

  function receive(session, event) {
    if (active !== session) return;
    const type = event?.type;
    if (type === "disconnected") retire("idle");
    else if (state !== "ready" || (type !== "select" && type !== "back")) return;
    try {
      onEvent({ type });
    } catch {
      if (active === session) retire("error", "listener-failed");
    }
  }

  function connect() {
    if (state === "stopped") return Promise.resolve(false);
    if (active) return active.opened;
    try {
      if (transport?.isAvailable?.() !== true) {
        retire("unavailable");
        return Promise.resolve(false);
      }
    } catch {
      retire("error", "probe-failed");
      return Promise.resolve(false);
    }
    const session = {
      controller: new AbortController(), handle: null, pending: null, timer: null,
    };
    session.opened = new Promise(resolve => { session.finishOpen = resolve; });
    active = session;
    state = "connecting";
    error = null;
    try {
      const handle = transport.createSession({
        signal: session.controller.signal, onEvent: event => receive(session, event),
      });
      if (active !== session) {
        if (typeof handle?.close === "function") handle.close();
        return session.opened;
      }
      session.handle = handle;
      if (!handle || !["open", "write", "close"].every(key => typeof handle[key] === "function")) {
        throw new TypeError("Invalid transport session");
      }
      runOperation(() => handle.open(), ok => {
        if (active !== session) return;
        if (!ok) {
          retire("error", "open-failed");
          return;
        }
        state = "ready";
        session.finishOpen(true);
        flush();
      });
    } catch {
      if (active === session) retire("error", "open-failed");
    }
    return session.opened;
  }

  function publish(value) {
    if (state !== "ready" && state !== "connecting") return false;
    const frame = copyFrame(value, clock.now());
    if (!frame) return false;
    active.pending = frame;
    flush();
    return true;
  }

  return Object.freeze({
    connect, publish, getStatus: () => ({ state, error }),
    disconnect() {
      if (state !== "stopped") retire(transport ? "idle" : "unavailable");
    },
    stop() {
      if (state !== "stopped") retire("stopped");
    },
  });
}
