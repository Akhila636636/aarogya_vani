// Only ring for doses that came due recently. Older ones stay in the list for the patient to tick,
// so opening the app in the evening doesn't ring for every dose since morning.
export const ALARM_WINDOW_MS = 60 * 60_000;

// Returns the schedule row that should ring now, or null. `fired` holds keys already rung.
export function dueAlarm(rows, nowMs, fired) {
  for (const row of rows) {
    if (row.status === "taken" || row.status === "missed") continue;
    // After any alarm (unanswered or "later") the server sets next_alarm_at; wait for it instead of
    // re-ringing on every tick against the original, already-past due time.
    const target = Date.parse(row.next_alarm_at || row.due_at);
    if (nowMs >= target && nowMs - target < ALARM_WINDOW_MS && !fired.has(alarmKey(row))) return row;
  }
  return null;
}

export const alarmKey = (row) => `${row.id}-${row.alarms_sent}-${row.status}`;
