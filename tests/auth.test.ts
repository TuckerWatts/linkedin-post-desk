// The admin session cookie and the scheduler's bearer token.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { checkPassword, isCronRequest, isValidSession, sessionValue } from "../src/lib/auth";
import { sign } from "../src/lib/crypto";

const SECRET = "s".repeat(44);
const saved = { ...process.env };

beforeEach(() => {
  process.env.APP_SECRET = SECRET;
  process.env.ADMIN_PASSWORD = "correct horse battery staple";
  process.env.CRON_SECRET = "cron-secret-value";
});
afterEach(() => { process.env = { ...saved }; });

test("a fresh session cookie is valid and lasts about 30 days", () => {
  const v = sessionValue();
  assert.equal(isValidSession(v), true);
  const exp = Number(v.split(".")[0].split(":")[1]);
  const days = (exp - Date.now()) / 86_400_000;
  assert.ok(days > 29.9 && days <= 30, `expires in ${days} days`);
});

test("missing, tampered, expired or foreign-signed cookies are refused", () => {
  assert.equal(isValidSession(undefined), false);
  assert.equal(isValidSession(""), false);
  const v = sessionValue();
  assert.equal(isValidSession(v.replace("admin:", "admin:9")), false, "changed expiry breaks the signature");
  assert.equal(isValidSession(sign(`admin:${Date.now() - 1000}`, SECRET)), false, "expired");
  assert.equal(isValidSession(sign("admin:not-a-number", SECRET)), false);
  assert.equal(isValidSession(sign(`admin:${Date.now() + 60_000}`, "x".repeat(44))), false, "signed with another secret");
});

test("changing APP_SECRET signs everyone out", () => {
  const v = sessionValue();
  process.env.APP_SECRET = "t".repeat(44);
  assert.equal(isValidSession(v), false);
});

test("checkPassword matches the exact password only", () => {
  assert.equal(checkPassword("correct horse battery staple"), true);
  assert.equal(checkPassword("correct horse battery staple "), false);
  assert.equal(checkPassword("Correct horse battery staple"), false);
  assert.equal(checkPassword(""), false);
});

test("cron requests need the exact bearer token, and none is accepted when CRON_SECRET is unset", () => {
  const req = (auth?: string) => new Request("http://localhost/api/cron/all", { headers: auth ? { authorization: auth } : {} });
  assert.equal(isCronRequest(req("Bearer cron-secret-value")), true);
  assert.equal(isCronRequest(req("Bearer cron-secret-valu")), false);
  assert.equal(isCronRequest(req("bearer cron-secret-value")), false, "scheme is case-sensitive as sent by the schedulers");
  assert.equal(isCronRequest(req("cron-secret-value")), false);
  assert.equal(isCronRequest(req("Bearer ")), false);
  assert.equal(isCronRequest(req()), false);
  delete process.env.CRON_SECRET;
  assert.equal(isCronRequest(req("Bearer cron-secret-value")), false);
  assert.equal(isCronRequest(req("Bearer ")), false);
});
