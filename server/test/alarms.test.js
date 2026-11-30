import test from "node:test";
import assert from "node:assert/strict";
import { dueAlarm, alarmKey } from "../../client/src/alarms.js";

const T = (hhmm) => Date.parse(`2026-11-30T${hhmm}:00Z`);
const row = (o) => ({ id: 1, alarms_sent: 0, status: "pending", due_at: "2026-11-30T08:00:00Z", next_alarm_at: null, ...o });

test("dose alarm rings once when due, then waits for next_alarm_at instead of every tick", () => {
  const fired = new Set();
  assert.equal(dueAlarm([row()], T("07:59"), fired), null, "not before due");
  const r = dueAlarm([row()], T("08:00"), fired);
  assert.ok(r);
  fired.add(alarmKey(r));
  // Server recorded one unanswered alarm and scheduled the next ring 15 min later.
  const after = row({ alarms_sent: 1, next_alarm_at: "2026-11-30T08:15:00Z" });
  assert.equal(dueAlarm([after], T("08:01"), fired), null, "the old bug: re-rang against the past due time");
  assert.ok(dueAlarm([after], T("08:15"), fired), "rings again at next_alarm_at");
});

test("old, taken and missed doses never ring", () => {
  const fired = new Set();
  assert.equal(dueAlarm([row()], T("10:00"), fired), null, "due 2h ago: shown in list, not rung");
  assert.equal(dueAlarm([row({ status: "taken" })], T("08:05"), fired), null);
  assert.equal(dueAlarm([row({ status: "missed" })], T("08:05"), fired), null);
});
