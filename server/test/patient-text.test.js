import test from "node:test";
import assert from "node:assert/strict";
import { PATIENT_TEXT, patientText } from "../../client/src/patientText.js";

test("every patient language has every UI string English has", () => {
  const en = PATIENT_TEXT.en;
  for (const [lang, t] of Object.entries(PATIENT_TEXT)) {
    for (const k of Object.keys(en)) assert.equal(typeof t[k], typeof en[k], `${lang}.${k}`);
    for (const k of Object.keys(en.status)) assert.ok(t.status[k], `${lang}.status.${k}`);
  }
  assert.equal(patientText("xx"), en);
});
