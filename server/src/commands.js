// Pure deterministic voice command parser and readback prompt builder.
// Usable on both server and client; never calls an LLM.

const WORD_NUMS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, fourteen: 14, thirty: 30 };

function parseNumToken(tok) {
  if (!tok) return null;
  const n = Number(tok);
  if (Number.isFinite(n) && n > 0) return n;
  return WORD_NUMS[tok.toLowerCase()] ?? null;
}

function parseFreq(text) {
  const s = text.toLowerCase();
  if (/\b(four times|4 times|qid)\b/.test(s)) return 4;
  if (/\b(thrice|three times|3 times|tid)\b/.test(s)) return 3;
  if (/\b(twice|two times|2 times|bd|bid)\b/.test(s)) return 2;
  if (/\b(once|one time|1 time|od|daily|every day|at night|nightly)\b/.test(s)) return 1;
  return null;
}

export function parseCommand(raw) {
  if (typeof raw !== "string") return { type: "unknown", raw: "" };
  const text = raw.trim().replace(/[.,!?]+$/g, "").trim();
  const s = text.toLowerCase().replace(/\s+/g, " ");
  if (!s) return { type: "unknown", raw };

  if (/^(yes|yeah|yep|confirm|confirmed|correct|right|ok|okay)$/.test(s)) {
    return { type: "confirm" };
  }

  if (/^(approve|approve and release|release to patient)$/.test(s)) {
    return { type: "approve" };
  }

  // "remove cetirizine" / "delete paracetamol"
  const rem = s.match(/^(?:remove|delete)\s+([a-z0-9\s-]+)$/);
  if (rem) {
    return { type: "remove_med", name: rem[1].trim() };
  }

  // "add follow-up in 2 weeks" / "follow up in 5 days" / "change follow-up to 10 days"
  const fu = s.match(/^(?:add |set |change )?follow[\s-]?up(?:\s+(?:in|to))?\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten|fourteen|thirty)\s*(day|days|week|weeks)$/);
  if (fu) {
    const n = parseNumToken(fu[1]);
    if (n) {
      const days = fu[2].startsWith("week") ? n * 7 : n;
      return { type: "set_followup", follow_up_days: days };
    }
  }

  // "change duration to 3 days" / "set duration to 2 weeks"
  const dur = s.match(/^(?:change|set|update)\s+duration(?:\s+to)?\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten|fourteen|thirty)\s*(day|days|week|weeks)$/);
  if (dur) {
    const n = parseNumToken(dur[1]);
    if (n) {
      const days = dur[2].startsWith("week") ? n * 7 : n;
      return { type: "change_duration", duration_days: days };
    }
  }

  // "change dosage to 500 mg twice daily" / "change dose to 1 g once a day at night after food"
  const dos = s.match(/^(?:change|set|update)\s+(?:dosage|dose)(?:\s+to)?\s+(.+)$/);
  if (dos) {
    const body = dos[1].trim();
    const dm = body.match(/(\d+(?:\.\d+)?)\s*(mg|g|mcg|ug|µg|ml)\b/i);
    const dose = dm ? `${dm[1]} ${dm[2].toLowerCase()}` : null;
    const frequency_per_day = parseFreq(body);
    const timing = /\bnight\b/.test(body) ? "night" : null;
    const food = /\bafter (?:food|meal)\b/.test(body) ? "after" : /\bbefore (?:food|meal)\b/.test(body) ? "before" : null;
    if (dose || frequency_per_day || timing || food) {
      return { type: "change_dosage", dose, frequency_per_day, timing, food };
    }
  }

  return { type: "unknown", raw };
}

const UNIT_WORDS = { mg: "milligrams", g: "grams", mcg: "micrograms", ug: "micrograms", ml: "milliliters" };
const FREQ_WORDS = ["", "once a day", "twice a day", "three times a day", "four times a day"];

export function buildReadbackPrompt(med) {
  if (!med) return "";
  const doseSpoken = (med.dose || "").replace(
    /(\d+(?:\.\d+)?)\s*(mg|g|mcg|ug|ml)\b/i,
    (_, n, u) => `${n} ${UNIT_WORDS[u.toLowerCase()] || u}`
  );
  const freq = FREQ_WORDS[med.frequency_per_day] || "as directed";
  const days = med.duration_days ? `for ${med.duration_days} days` : "";
  return `Did you say ${doseSpoken || med.dose || "unknown dose"}, ${freq}${days ? `, ${days}` : ""}?`.replace(/\s+/g, " ");
}
