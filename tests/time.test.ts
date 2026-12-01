// Time-zone helpers and suggested times around daylight-saving changes and in unusual zones.
import { test } from "node:test";
import assert from "node:assert/strict";
import { formatInZone, tzOffsetMinutes, zonedParts, zonedTime } from "../src/lib/time";
import { nextSlot, planSlots, slotTimes } from "../src/lib/slots";

const NY = "America/New_York";
const d = (s: string) => new Date(s);

test("tzOffsetMinutes follows each zone's own rules, half hours and southern summers included", () => {
  assert.equal(tzOffsetMinutes(d("2026-01-15T12:00:00Z"), NY), -300);
  assert.equal(tzOffsetMinutes(d("2026-07-15T12:00:00Z"), NY), -240);
  assert.equal(tzOffsetMinutes(d("2026-07-15T12:00:00Z"), "Asia/Kolkata"), 330);
  assert.equal(tzOffsetMinutes(d("2026-07-15T12:00:00Z"), "Australia/Sydney"), 600, "winter in July");
  assert.equal(tzOffsetMinutes(d("2026-01-15T12:00:00Z"), "Australia/Sydney"), 660, "summer time in January");
  assert.equal(tzOffsetMinutes(d("2026-07-15T12:00:00Z"), "UTC"), 0);
});

test("zonedTime lands on the right instant on change days and across the date line", () => {
  assert.equal(zonedTime(2026, 3, 29, 9, 15, "Europe/London").toISOString(), "2026-03-29T08:15:00.000Z", "BST starts that morning");
  assert.equal(zonedTime(2026, 11, 1, 1, 30, NY).toISOString(), "2026-11-01T05:30:00.000Z", "a repeated hour reads as the first one");
  assert.equal(zonedTime(2026, 12, 31, 23, 59, "Asia/Kolkata").toISOString(), "2026-12-31T18:29:00.000Z");
  const p = zonedParts(zonedTime(2027, 1, 1, 0, 5, "Pacific/Auckland"), "Pacific/Auckland");
  assert.deepEqual([p.year, p.month, p.day, p.hour, p.minute], [2027, 1, 1, 0, 5]);
});

test("formatInZone shows the zone's wall clock and takes overrides", () => {
  assert.equal(formatInZone("2026-03-02T14:05:00Z", NY), "Mon, Mar 2, 9:05 AM");
  assert.equal(formatInZone(d("2026-03-02T14:05:00Z"), "Europe/London", { weekday: undefined }), "Mar 2, 2:05 PM");
});

test("the same post keeps the same suggested time, and past posts don't push it later", () => {
  const now = d("2026-03-05T15:00:00Z");
  const a = nextSlot([], "post-123", NY, now);
  assert.equal(nextSlot([], "post-123", NY, now).getTime(), a.getTime());
  assert.equal(nextSlot([d("2026-03-01T12:00:00Z")], "post-123", NY, now).getTime(), a.getTime(), "only future posts count");
  assert.ok(a.getTime() > now.getTime());
});

test("a run of suggestions across the spring change keeps its wall-clock times and spacing", () => {
  const now = d("2026-03-05T15:00:00Z");                    // the clocks change on Sunday, March 8
  const allowed = new Set(slotTimes().map(([h, m]) => `${h}:${m}`));
  const plan = planSlots(6, [], ["a", "b", "c", "d", "e", "f"], NY, now);
  for (let i = 0; i < plan.length; i++) {
    const p = zonedParts(plan[i], NY);
    assert.ok(allowed.has(`${p.hour}:${p.minute}`), `${plan[i].toISOString()} is ${p.hour}:${p.minute} in New York`);
    assert.notEqual(p.weekday, 0);
    if (i > 0) {
      const gapDays = (plan[i].getTime() - plan[i - 1].getTime()) / 86_400_000;
      assert.ok(gapDays > 1 && gapDays < 6, `gap ${gapDays.toFixed(2)} days`);
    }
  }
});

test("a suggestion is never in the past, even when the chosen time today has gone by", () => {
  const now = d("2026-03-05T23:59:00Z");
  for (let i = 0; i < 20; i++) assert.ok(nextSlot([], `late-${i}`, NY, now).getTime() > now.getTime());
});
