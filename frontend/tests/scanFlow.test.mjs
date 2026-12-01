import test from "node:test";
import assert from "node:assert/strict";
import { createScanFlow, parseScanCode, REQUEST_TIMEOUT_MS, INACTIVITY_SECONDS, FEEDBACK_FADE_MS } from "../src/utils/scanFlow.js";

class Clock {
  time = 0;
  id = 0;
  tasks = new Map();
  setTimeout(fn, ms) { return this.add(fn, ms, false); }
  setInterval(fn, ms) { return this.add(fn, ms, true); }
  clearTimeout(id) { this.tasks.delete(id); }
  clearInterval(id) { this.tasks.delete(id); }
  add(fn, ms, repeat) {
    const id = ++this.id;
    this.tasks.set(id, { fn, at: this.time + ms, ms, repeat });
    return id;
  }
  advance(ms) {
    const end = this.time + ms;
    while (true) {
      const next = [...this.tasks].filter(([, job]) => job.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      const [id, job] = next;
      this.time = job.at;
      if (job.repeat) job.at += job.ms;
      else this.tasks.delete(id);
      job.fn();
    }
    this.time = end;
  }
}

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const settle = () => new Promise((resolve) => setImmediate(resolve));
const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
const user = (code = "usr1") => ({ qr_code: code, first_name: "Test", last_name: code });
const tool = (code = "tool1") => ({ qr_code: code, name: `Werkzeug ${code}` });

function fixture(handler = () => undefined) {
  const clock = new Clock();
  const calls = [];
  let refreshes = 0, reloads = 0;
  const flow = createScanFlow({
    clock,
    now: () => clock.time,
    onSaved: () => refreshes++,
    onReload: () => reloads++,
    request: async (path, options) => {
      calls.push({ path, ...options });
      const response = handler(path, options);
      if (response !== undefined) return response;
      const code = decodeURIComponent(path.split("/").pop());
      if (path.includes("/users/qr/")) return json(user(code));
      if (path.includes("/tools/qr/")) return json(tool(code));
      if (path.includes("/tools/info/")) return json({ tool: tool(code), upcoming_reservations: [] });
      return json({ message: "OK" }, options.method === "POST" ? 201 : 200);
    },
  });
  return { flow, clock, calls, get state() { return flow.getSnapshot(); }, get refreshes() { return refreshes; }, get reloads() { return reloads; } };
}

async function ready(flow, phase) {
  if (["user", "duration", "success"].includes(phase)) await flow.scan("usr1");
  if (["duration", "success"].includes(phase)) await flow.scan("tool1");
  if (phase === "return") await flow.scan("return");
  if (phase === "info") await flow.scan("tool1");
  if (phase === "error") await flow.scan("unknown");
  if (phase === "success") await flow.scan("dur3");
}

test("only exact commands and supported duration codes are accepted", () => {
  for (const code of ["cancel", "return", "reload"]) assert.equal(parseScanCode(` ${code.toUpperCase()} `).type, code);
  for (let days = 1; days <= 5; days++) assert.equal(parseScanCode(`dur${days}`).days, days);
  for (const code of ["", "cancel1", "returning", "reload-now", "usr", "tool", "dur", "dur0", "dur6", "dur-1", "dur1.5", "dur1x", "dur01", "usr/a", "tool#1", "something", "usr one"]) {
    assert.equal(parseScanCode(code).type, "invalid", code);
  }
});

for (const phase of ["idle", "user", "duration", "return", "info", "error", "success"]) {
  test(`cancel restores origin from ${phase} and clears all previous timers`, async () => {
    const f = fixture();
    await ready(f.flow, phase);
    await f.flow.scan("cancel");
    assert.equal(f.state.phase, "idle");
    assert.equal(f.state.user, null);
    assert.equal(f.state.tool, null);
    assert.equal(f.state.result, null);
    assert.equal(f.state.returnCountdown, null);
    assert.equal(f.state.borrowCountdown, null);
    f.clock.advance(60000);
    assert.equal(f.state.message, "Bitte zuerst Benutzer scannen");
    assert.equal(f.state.result, null);
    assert.equal(f.state.previousResult, null);
  });
}

for (const phase of ["idle", "user", "duration", "return"]) {
  test(`unknown and out-of-order codes are caught without corrupting ${phase}`, async () => {
    const f = fixture();
    await ready(f.flow, phase);
    const { user: selectedUser, tool: selectedTool, phase: selectedPhase, mode } = f.state;
    for (const code of ["unexpected-code", "cancelled", "dur0", "dur9", "dur2garbage"]) {
      await f.flow.scan(code);
      assert.equal(f.state.result.type, "error");
      assert.equal(f.state.user, selectedUser);
      assert.equal(f.state.tool, selectedTool);
      assert.equal(f.state.phase, selectedPhase);
      assert.equal(f.state.mode, mode);
    }
    if (phase !== "duration") {
      await f.flow.scan("dur2");
      assert.equal(f.state.result.title, "Dauer jetzt nicht möglich");
      assert.equal(f.calls.filter((c) => c.method === "POST").length, 0);
    }
    await f.flow.scan("cancel");
    assert.equal(f.state.phase, "idle");
  });
}

for (const [kind, path] of [["user", "/users/qr/"], ["tool", "/tools/qr/"], ["info", "/tools/info/"]]) {
  for (const rejectLate of [false, true]) {
    test(`cancel during ${kind} lookup ignores its late ${rejectLate ? "error" : "success"}`, async () => {
      const delayed = deferred();
      const f = fixture((url) => url.includes(path) ? delayed.promise : undefined);
      if (kind === "tool") await f.flow.scan("usr1");
      const work = f.flow.scan(kind === "user" ? "usr1" : "tool1");
      const request = f.calls.at(-1);
      await f.flow.scan("cancel");
      assert.ok(request.signal.aborted);
      if (rejectLate) delayed.reject(new Error("Connection lost"));
      else delayed.resolve(json(kind === "user" ? user() : kind === "tool" ? tool() : { tool: tool() }));
      await work;
      assert.equal(f.state.phase, "idle");
      assert.equal(f.state.result, null);
      assert.equal(f.state.user, null);
      assert.equal(f.state.tool, null);
    });
  }
}

test("latest user and tool win when server responses arrive in reverse order", async () => {
  const oldUser = deferred(), oldTool = deferred();
  const f = fixture((url) => url.endsWith("usr1") ? oldUser.promise : url.endsWith("tool1") ? oldTool.promise : undefined);
  const firstUser = f.flow.scan("usr1");
  await f.flow.scan("usr2");
  oldUser.resolve(json(user("usr1")));
  await firstUser;
  assert.equal(f.state.user.qr_code, "usr2");
  const firstTool = f.flow.scan("tool1");
  await f.flow.scan("tool2");
  oldTool.resolve(json(tool("tool1")));
  await firstTool;
  assert.equal(f.state.tool.qr_code, "tool2");
  assert.equal(f.state.phase, "duration");
});

test("duration and tool scans during user lookup never use the previous user", async () => {
  const delayed = deferred();
  const f = fixture((url) => url.endsWith("usr2") ? delayed.promise : undefined);
  await f.flow.scan("usr1");
  const loading = f.flow.scan("usr2");
  await f.flow.scan("tool1");
  await f.flow.scan("dur1");
  assert.equal(f.state.user, null);
  assert.equal(f.state.phase, "loading-user");
  assert.equal(f.calls.length, 2);
  delayed.resolve(json(user("usr2")));
  await loading;
  assert.equal(f.state.user.qr_code, "usr2");
});

for (const returning of [false, true]) {
  for (const rejected of [false, true]) {
    test(`cancel during ${returning ? "return" : "borrow"} write keeps its late ${rejected ? "rejection" : "success"} separate`, async () => {
      const delayed = deferred();
      const f = fixture((url, options) => options.method ? delayed.promise : undefined);
      await ready(f.flow, returning ? "return" : "duration");
      const saving = f.flow.scan(returning ? "tool1" : "dur3");
      await settle();
      assert.equal(f.state.phase, "saving");
      await f.flow.scan("cancel");
      assert.equal(f.state.phase, "idle");
      assert.ok(f.state.pendingWrite);
      const resetMessage = f.state.message;
      delayed.resolve(json(rejected ? { error: "Nicht erlaubt" } : { message: "OK" }, rejected ? 400 : 200));
      await saving;
      await settle();
      assert.equal(f.state.pendingWrite, null);
      assert.equal(f.state.phase, "idle");
      assert.equal(f.state.user, null);
      assert.equal(f.state.tool, null);
      assert.equal(f.state.message, resetMessage);
      assert.equal(f.state.previousResult.detached, true);
      assert.equal(f.state.result, null);
      assert.equal(f.state.resultExpanded, false);
      assert.equal(f.state.previousResult.type, rejected ? "error" : "success");
      assert.equal(f.state.borrowCountdown, null);
      assert.equal(f.refreshes, 1);
    });
  }
}

test("duplicate scans and errors during saving never send a second write, cancel remains available", async () => {
  const delayed = deferred();
  const f = fixture((url, options) => options.method ? delayed.promise : undefined);
  await ready(f.flow, "duration");
  const saving = f.flow.scan("dur2");
  await f.flow.scan("dur2");
  await f.flow.scan("invalid");
  await f.flow.scan("usr2");
  await f.flow.scan("return");
  await f.flow.scan("reload");
  assert.equal(f.state.phase, "saving");
  assert.equal(f.state.statusType, "pending");
  assert.equal(f.calls.filter((c) => c.method).length, 1);
  assert.equal(f.reloads, 0);
  await f.flow.scan("cancel");
  assert.equal(f.state.phase, "idle");
  delayed.resolve(json({ message: "OK" }));
  await saving;
});

test("a new selection after cancel survives the old write; a second write waits for settlement", async () => {
  const delayed = deferred();
  let writes = 0;
  const f = fixture((url, options) => options.method && ++writes === 1 ? delayed.promise : undefined);
  await ready(f.flow, "duration");
  const oldWrite = f.flow.scan("dur2");
  await f.flow.scan("cancel");
  await f.flow.scan("usr2");
  await f.flow.scan("tool2");
  await f.flow.scan("dur1");
  assert.equal(writes, 1);
  assert.equal(f.state.phase, "duration");
  delayed.resolve(json({ message: "OK" }));
  await oldWrite;
  assert.equal(f.state.user.qr_code, "usr2");
  assert.equal(f.state.tool.qr_code, "tool2");
  assert.equal(f.state.resultExpanded, true);
  assert.equal(f.state.result.title, "Speicherung läuft noch");
  assert.equal(f.state.previousResult.type, "success");
  await f.flow.scan("dur1");
  assert.equal(writes, 2);
  assert.equal(JSON.parse(f.calls.at(-1).body).user, "usr2");
});

test("a return after cancel waits for the previous write without getting stuck in loading", async () => {
  const delayed = deferred();
  const f = fixture((url, options) => options.method === "POST" ? delayed.promise : undefined);
  await ready(f.flow, "duration");
  const saving = f.flow.scan("dur1");
  await f.flow.scan("cancel");
  await f.flow.scan("return");
  await f.flow.scan("tool2");
  await settle();
  assert.equal(f.state.phase, "return-ready");
  assert.equal(f.state.tool, null);
  delayed.resolve(json({ message: "OK" }));
  await saving;
  assert.equal(f.state.mode, "return");
  await f.flow.scan("tool2");
  await settle();
  assert.equal(f.state.result.title, "Rückgabe erfolgreich");
});

test("confirmed borrow retains user, clears tool, and success contracts after exactly five seconds", async () => {
  const f = fixture();
  await ready(f.flow, "duration");
  await f.flow.scan("dur5");
  assert.equal(f.state.result.type, "success");
  assert.equal(f.state.user.qr_code, "usr1");
  assert.equal(f.state.tool, null);
  assert.equal(f.state.borrowCountdown, 30);
  f.clock.advance(4999);
  assert.equal(f.state.resultExpanded, true);
  f.clock.advance(1);
  assert.equal(f.state.resultExpanded, false);
  assert.equal(f.state.result.type, "success");
  await f.flow.scan("tool2");
  assert.equal(f.state.phase, "duration");
});

test("conflict and permission errors retain the user and display server reason for eight seconds", async () => {
  for (const status of [400, 401, 403, 409]) {
    const f = fixture((url, options) => options.method ? json({ error: "Werkzeug reserviert / keine Berechtigung" }, status) : undefined);
    await ready(f.flow, "duration");
    await f.flow.scan("dur2");
    assert.equal(f.state.result.type, "error");
    assert.match(f.state.result.reason, /reserviert/);
    assert.equal(f.state.phase, "ready-tool");
    assert.equal(f.state.user.qr_code, "usr1");
    f.clock.advance(7999);
    assert.equal(f.state.resultExpanded, true);
    f.clock.advance(1);
    assert.equal(f.state.resultExpanded, false);
  }
});

test("return retries only a method-not-allowed response, never a rejection or unknown tool", async () => {
  for (const status of [400, 404, 405, 500]) {
    const f = fixture((url, options) => options.method === "PATCH" ? json({ error: "Rückgabe abgelehnt" }, status) : undefined);
    await ready(f.flow, "return");
    await f.flow.scan("tool1");
    await settle();
    assert.equal(f.calls.filter((c) => c.method).length, status === 405 ? 2 : 1);
    assert.equal(f.state.result.type, status === 405 ? "success" : "error");
    assert.equal(f.state.phase, "idle");
  }
});

test("unknown user or tool and malformed server data leave a recoverable selection", async () => {
  for (const response of [() => json({}, 404), () => json(null), () => json([]), () => json({ qr_code: "wrong" }), () => new Response("not json")]) {
    const f = fixture((url) => url.includes("/qr/") ? response() : undefined);
    await f.flow.scan("usr1");
    assert.equal(f.state.phase, "idle");
    assert.equal(f.state.result.type, "error");
    assert.equal(f.state.user, null);
  }
  const f = fixture((url) => url.includes("/tools/qr/") ? json({}, 404) : undefined);
  await ready(f.flow, "duration");
  assert.equal(f.state.phase, "ready-tool");
  assert.equal(f.state.user.qr_code, "usr1");
  assert.equal(f.state.tool, null);
});

test("network loss, server failure and write timeout report an uncertain outcome", async () => {
  for (const mode of ["network", "server", "timeout"]) {
    const f = fixture((url, options) => {
      if (!options.method) return;
      if (mode === "network") return Promise.reject(new TypeError("Network error"));
      if (mode === "server") return json({ error: "Internal error" }, 500);
      return new Promise(() => {});
    });
    await ready(f.flow, "duration");
    const saving = f.flow.scan("dur1");
    if (mode === "timeout") f.clock.advance(REQUEST_TIMEOUT_MS);
    await saving;
    assert.equal(f.state.result.title, "Ausleihe nicht bestätigt");
    assert.match(f.state.result.reason, /Kalender/);
    assert.equal(f.state.pendingWrite, null);
  }
});

test("read timeouts and session expiry cannot leave a dialog or revive a late lookup", async () => {
  const delayed = deferred();
  const f = fixture((url) => url.includes("/tools/qr/") ? delayed.promise : undefined);
  await f.flow.scan("usr1");
  const loading = f.flow.scan("tool1");
  f.clock.advance(REQUEST_TIMEOUT_MS);
  await loading;
  assert.equal(f.state.phase, "ready-tool");
  assert.equal(f.state.result.type, "error");
  f.clock.advance(15000);
  assert.equal(f.state.phase, "idle");
  delayed.resolve(json(tool()));
  await settle();
  assert.equal(f.state.phase, "idle");
  await f.flow.scan("return");
  f.clock.advance(15000);
  assert.equal(f.state.mode, "borrow");
  assert.equal(f.state.returnCountdown, null);
});

test("mode and user switches close the duration selection; reload works outside saving", async () => {
  const f = fixture();
  await ready(f.flow, "duration");
  await f.flow.scan("return");
  assert.equal(f.state.user, null);
  assert.equal(f.state.phase, "return-ready");
  await f.flow.scan("usr2");
  assert.equal(f.state.mode, "borrow");
  assert.equal(f.state.user.qr_code, "usr2");
  await f.flow.scan("reload");
  assert.equal(f.reloads, 1);
  assert.equal(f.state.phase, "idle");
});

const inactivityMs = INACTIVITY_SECONDS * 1000;
const assertOrigin = (state) => {
  assert.equal(state.phase, "idle");
  assert.equal(state.mode, "borrow");
  assert.equal(state.message, "Bitte zuerst Benutzer scannen");
  assert.equal(state.statusType, "info");
  assert.equal(state.user, null);
  assert.equal(state.tool, null);
  assert.equal(state.result, null);
  assert.equal(state.previousResult, null);
  assert.equal(state.resultExpanded, false);
  assert.equal(state.resultFading, false);
  assert.equal(state.inactivityFading, false);
  assert.equal(state.borrowCountdown, null);
  assert.equal(state.returnCountdown, null);
};

for (const phase of ["error", "info", "user", "duration", "success", "return", "cancel", "unknown-user", "unknown-tool", "write-error", "return-success", "return-error"]) {
  test(`inactivity restores the clean origin after ${phase}, including every old message`, async () => {
    const f = fixture((path, options) => {
      if (phase === "unknown-user" && path.includes("/users/qr/")) return json({}, 404);
      if (phase === "unknown-tool" && path.includes("/tools/qr/")) return json({}, 404);
      if (["write-error", "return-error"].includes(phase) && options.method) return json({ error: "Nicht verfügbar" }, 400);
    });
    if (phase === "cancel") await f.flow.scan("cancel");
    else if (phase === "unknown-user") await f.flow.scan("usr1");
    else if (phase === "unknown-tool") await ready(f.flow, "duration");
    else if (phase === "write-error") await ready(f.flow, "success");
    else if (phase.startsWith("return-")) {
      await f.flow.scan("return");
      await f.flow.scan("tool1");
      await settle();
    } else await ready(f.flow, phase);
    f.clock.advance(inactivityMs);
    await settle();
    assertOrigin(f.state);
    f.clock.advance(inactivityMs * 2);
    await settle();
    assertOrigin(f.state);
  });
}

test("each new scan restarts inactivity, including an unknown code", async () => {
  const f = fixture();
  await f.flow.scan("unknown");
  f.clock.advance(20000);
  await f.flow.scan("also-unknown");
  f.clock.advance(inactivityMs - 1);
  assert.ok(f.state.result);
  assert.equal(f.state.statusType, "error");
  f.clock.advance(1);
  assertOrigin(f.state);
});

test("automatic feedback contraction does not extend inactivity", async () => {
  const f = fixture();
  await f.flow.scan("unknown");
  f.clock.advance(8000);
  assert.equal(f.state.resultExpanded, false);
  f.clock.advance(inactivityMs - 8000);
  assertOrigin(f.state);
});

for (const success of [false, true]) {
  test(`${success ? "success" : "error"} fades before contracting at its existing display deadline`, async () => {
    const f = fixture();
    if (success) await ready(f.flow, "success");
    else await f.flow.scan("unknown");
    const duration = success ? 5000 : 8000;
    f.clock.advance(duration - FEEDBACK_FADE_MS - 1);
    assert.equal(f.state.resultFading, false);
    f.clock.advance(1);
    assert.equal(f.state.resultFading, true);
    assert.equal(f.state.resultExpanded, true);
    f.clock.advance(FEEDBACK_FADE_MS);
    assert.equal(f.state.resultFading, false);
    assert.equal(f.state.resultExpanded, false);
    assert.ok(f.state.result);
  });
}

test("a scan during result fade immediately restores visible feedback and cancels the old timer", async () => {
  const f = fixture();
  await f.flow.scan("unknown");
  f.clock.advance(8000 - FEEDBACK_FADE_MS);
  assert.equal(f.state.resultFading, true);
  await f.flow.scan("another-unknown");
  assert.equal(f.state.resultFading, false);
  assert.equal(f.state.resultExpanded, true);
  f.clock.advance(FEEDBACK_FADE_MS);
  assert.equal(f.state.resultExpanded, true);
  await f.flow.scan("cancel");
  f.clock.advance(8000);
  assert.equal(f.state.resultFading, false);
  assert.equal(f.state.result, null);
});

test("inactivity fades old feedback before restoring the origin, and a new scan cancels that fade", async () => {
  const f = fixture();
  await f.flow.scan("unknown");
  f.clock.advance(inactivityMs - FEEDBACK_FADE_MS);
  assert.equal(f.state.inactivityFading, true);
  assert.ok(f.state.result);
  await f.flow.scan("usr2");
  assert.equal(f.state.inactivityFading, false);
  f.clock.advance(FEEDBACK_FADE_MS);
  assert.equal(f.state.user.qr_code, "usr2");
  f.clock.advance(inactivityMs - FEEDBACK_FADE_MS * 2);
  assert.equal(f.state.inactivityFading, true);
  f.clock.advance(FEEDBACK_FADE_MS);
  assertOrigin(f.state);
});

test("server responses do not extend the user's inactivity deadline", async () => {
  const delayed = deferred();
  const f = fixture(() => delayed.promise);
  const loading = f.flow.scan("tool1");
  f.clock.advance(10000);
  delayed.resolve(json({ tool: tool() }));
  await loading;
  assert.match(f.state.message, /Werkzeug/);
  f.clock.advance(inactivityMs - 10000);
  assertOrigin(f.state);
});

test("an old compact background result is removed on inactivity", async () => {
  const delayed = deferred();
  const f = fixture((path, options) => options.method ? delayed.promise : undefined);
  await ready(f.flow, "duration");
  const saving = f.flow.scan("dur1");
  await f.flow.scan("cancel");
  delayed.resolve(json({ message: "OK" }));
  await saving;
  assert.ok(f.state.previousResult);
  f.clock.advance(inactivityMs);
  assertOrigin(f.state);
});

for (const rejected of [false, true]) {
  test(`late write ${rejected ? "failure" : "success"} after inactivity cannot reappear for the next user`, async () => {
    const delayed = deferred();
    const f = fixture((path, options) => options.method ? delayed.promise : undefined);
    await ready(f.flow, "duration");
    const saving = f.flow.scan("dur1");
    // Simulate background-tab throttling: wall time passes before timer callbacks.
    f.clock.time += inactivityMs + 1;
    assert.equal(f.flow.checkInactivity(), true);
    assertOrigin(f.state);
    await f.flow.scan("usr2");
    delayed.resolve(json(rejected ? { error: "Nicht erlaubt" } : { message: "OK" }, rejected ? 400 : 200));
    await saving;
    assert.equal(f.state.user.qr_code, "usr2");
    assert.equal(f.state.result, null);
    assert.equal(f.state.previousResult, null);
    assert.equal(f.state.pendingWrite, null);
    assert.equal(f.refreshes, 1);
  });
}

test("overdue reads and writes check wall time even before a delayed idle timer fires", async () => {
  for (const writing of [false, true]) {
    const delayed = deferred();
    const f = fixture((path, options) => writing ? options.method ? delayed.promise : undefined : delayed.promise);
    if (writing) await ready(f.flow, "duration");
    const work = f.flow.scan(writing ? "dur1" : "usr1");
    f.clock.time += inactivityMs + 1;
    delayed.resolve(json(writing ? { message: "OK" } : user()));
    await work;
    assertOrigin(f.state);
  }
});

test("a fresh scan checks overdue inactivity before starting its new selection", async () => {
  const f = fixture();
  await f.flow.scan("unknown");
  f.clock.time += inactivityMs + 1;
  await f.flow.scan("tool1");
  assert.equal(f.state.result, null);
  assert.match(f.state.message, /Werkzeug/);
  f.clock.advance(inactivityMs);
  assertOrigin(f.state);
});

test("mixed scans, failures, timeouts and reordered responses keep selection invariants", async () => {
  let seed = 20261201;
  const random = (max) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % max;
  };
  const waiting = [];
  const actions = [];
  const f = fixture((path, options) => {
    const pending = deferred();
    waiting.push({ path, options, ...pending });
    return pending.promise;
  });
  const resolveRequest = (index, fail = false) => {
    const [job] = waiting.splice(index, 1);
    const code = decodeURIComponent(job.path.split("/").pop());
    if (fail) job.resolve(json({ error: "Nicht verfügbar" }, random(2) ? 404 : 500));
    else if (job.options.method) job.resolve(json({ message: "OK" }));
    else if (job.path.includes("/users/")) job.resolve(json(user(code)));
    else if (job.path.includes("/info/")) job.resolve(json({ tool: tool(code) }));
    else job.resolve(json(tool(code)));
  };
  const codes = ["usr1", "usr2", "tool1", "tool2", "dur1", "dur5", "dur9", "cancel", "return", "reload", "unknown"];
  for (let step = 0; step < 500; step++) {
    const action = random(10);
    if (action < 6) {
      const code = codes[random(codes.length)];
      actions.push(f.flow.scan(code));
      if (code === "cancel") assert.equal(f.state.phase, "idle");
    } else if (action < 9 && waiting.length) resolveRequest(random(waiting.length), random(4) === 0);
    else f.clock.advance(random(20000));
    await settle();
    if (f.state.phase === "duration") assert.ok(f.state.user && f.state.tool);
    if (f.state.phase === "saving") assert.ok(f.state.pendingWrite && f.state.tool);
    if (f.state.phase === "idle") assert.equal(f.state.user, null);
    if (f.state.mode === "return") assert.equal(f.state.user, null);
    if (f.state.resultExpanded) assert.ok(f.state.result);
    assert.ok(f.state.borrowCountdown === null || f.state.borrowCountdown > 0);
    assert.ok(f.state.returnCountdown === null || f.state.returnCountdown > 0);
  }
  await f.flow.scan("cancel");
  while (waiting.length) {
    resolveRequest(0);
    await settle();
  }
  await Promise.all(actions);
  assert.equal(f.state.phase, "idle");
  assert.equal(f.state.user, null);
});
