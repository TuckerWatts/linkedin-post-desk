// Sign-in throttling: locks out guessing, forgets it again, and never grows without limit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { clientKey, LOGIN_THROTTLE, LoginThrottle, waitMessage } from "../src/lib/throttle";

const MIN = 60_000;
const T0 = Date.parse("2026-03-02T14:00:00Z");

function failTimes(t: LoginThrottle, key: string, n: number, at = T0) {
  let last = t.check(key, at);
  for (let i = 0; i < n; i++) last = t.fail(key, at);
  return last;
}

test("five wrong tries lock the address; the fifth is already refused", () => {
  const t = new LoginThrottle();
  for (let i = 1; i <= 4; i++) assert.deepEqual(t.fail("1.2.3.4", T0), { allowed: true }, `try ${i}`);
  const fifth = t.fail("1.2.3.4", T0);
  assert.equal(fifth.allowed, false);
  assert.equal(!fifth.allowed && fifth.retryAfterMs, LOGIN_THROTTLE.lockoutMs);
  assert.equal(t.check("1.2.3.4", T0 + MIN).allowed, false, "still locked a minute later");
});

test("other addresses are not affected by one address's lockout", () => {
  const t = new LoginThrottle();
  failTimes(t, "1.2.3.4", 5);
  assert.equal(t.check("1.2.3.4", T0).allowed, false);
  assert.equal(t.check("5.6.7.8", T0).allowed, true);
});

test("a lockout that runs out starts afresh: one more wrong try doesn't lock again", () => {
  const t = new LoginThrottle();
  failTimes(t, "1.2.3.4", 5);
  const later = T0 + LOGIN_THROTTLE.lockoutMs;
  assert.equal(t.check("1.2.3.4", later).allowed, true, "unlocked exactly when the lockout ends");
  assert.deepEqual(t.fail("1.2.3.4", later), { allowed: true }, "the count restarted");
  for (let i = 0; i < 3; i++) t.fail("1.2.3.4", later);
  assert.equal(t.fail("1.2.3.4", later).allowed, false, "five new wrong tries lock it again");
});

test("failures spread beyond the window are forgotten", () => {
  const t = new LoginThrottle();
  failTimes(t, "1.2.3.4", 4);
  const afterWindow = T0 + LOGIN_THROTTLE.windowMs;
  assert.deepEqual(t.fail("1.2.3.4", afterWindow), { allowed: true }, "the old four don't count");
  assert.equal(t.size, 1);
});

test("failures inside the window add up even when spaced out", () => {
  const t = new LoginThrottle();
  for (let i = 0; i < 4; i++) t.fail("1.2.3.4", T0 + i * 2 * MIN);
  assert.equal(t.fail("1.2.3.4", T0 + 9 * MIN).allowed, false);
});

test("a right password clears the history", () => {
  const t = new LoginThrottle();
  failTimes(t, "1.2.3.4", 4);
  t.succeed("1.2.3.4");
  assert.equal(t.size, 0);
  for (let i = 0; i < 4; i++) assert.equal(t.fail("1.2.3.4", T0).allowed, true);
});

test("the lockout runs from the locking try, not from the first failure", () => {
  const t = new LoginThrottle();
  for (let i = 0; i < 4; i++) t.fail("1.2.3.4", T0);
  const lockedAt = T0 + 10 * MIN;
  const r = t.fail("1.2.3.4", lockedAt);
  assert.equal(!r.allowed && r.retryAfterMs, LOGIN_THROTTLE.lockoutMs);
  const c = t.check("1.2.3.4", lockedAt + 2 * MIN);
  assert.equal(!c.allowed && c.retryAfterMs, LOGIN_THROTTLE.lockoutMs - 2 * MIN);
});

test("the oldest addresses are forgotten first once the limit is reached", () => {
  const t = new LoginThrottle({ ...LOGIN_THROTTLE, maxEntries: 3 });
  for (const ip of ["10.0.0.1", "10.0.0.2", "10.0.0.3"]) t.fail(ip, T0);
  t.fail("10.0.0.1", T0 + 1);            // touched again, so now the newest
  t.fail("10.0.0.4", T0 + 2);            // pushes out 10.0.0.2, the least recently failed
  assert.equal(t.size, 3);
  failTimes(t, "10.0.0.1", 4, T0 + 3);
  assert.equal(t.check("10.0.0.1", T0 + 3).allowed, false, "kept its count of 5");
  for (let i = 0; i < 4; i++) assert.equal(t.fail("10.0.0.2", T0 + 4).allowed, true, "starts again from nothing");
});

test("custom limits are honoured", () => {
  const t = new LoginThrottle({ maxFailures: 2, windowMs: MIN, lockoutMs: 30_000, maxEntries: 10 });
  t.fail("a", T0);
  const r = t.fail("a", T0);
  assert.equal(!r.allowed && r.retryAfterMs, 30_000);
  assert.equal(t.check("a", T0 + 30_000).allowed, true);
});

test("clientKey takes the first forwarded address, then X-Real-IP, else one shared bucket", () => {
  const h = (init: Record<string, string>) => new Headers(init);
  assert.equal(clientKey(h({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" })), "203.0.113.7");
  assert.equal(clientKey(h({ "x-forwarded-for": " 2001:DB8::1 " })), "2001:db8::1");
  assert.equal(clientKey(h({ "x-real-ip": "198.51.100.2" })), "198.51.100.2");
  assert.equal(clientKey(h({})), "unknown");
  assert.equal(clientKey(h({ "x-forwarded-for": "<script>" })), "unknown", "junk never becomes its own bucket");
  assert.equal(clientKey(h({ "x-forwarded-for": "a".repeat(200) })), "unknown");
});

test("waitMessage rounds up to whole minutes and never says zero", () => {
  assert.equal(waitMessage(5 * MIN), "Too many tries. Wait 5 minutes.");
  assert.equal(waitMessage(4 * MIN + 1), "Too many tries. Wait 5 minutes.");
  assert.equal(waitMessage(MIN), "Too many tries. Wait a minute.");
  assert.equal(waitMessage(1), "Too many tries. Wait a minute.");
  assert.equal(waitMessage(0), "Too many tries. Wait a minute.");
});
