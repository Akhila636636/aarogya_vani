import { useEffect, useState } from "react";
import { subscribeSpeak } from "./voice.js";

export default function SpokenBanner() {
  const [spoken, setSpoken] = useState({ text: "", lang: "en" });
  useEffect(() => subscribeSpeak(setSpoken), []);
  if (!spoken.text) return null;
  return (
    <div className="spoken-live" aria-live="polite" dir={spoken.lang === "ur" ? "rtl" : "ltr"}>
      <strong>Spoken:</strong> {spoken.text}
    </div>
  );
}
