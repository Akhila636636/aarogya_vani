import { createApp } from "./app.js";
import { PORT, MOCK_AI, DEMO_MODE } from "./config.js";
import { db } from "./db.js";

// Fresh demo install (e.g. docker compose up): create demo accounts so one-click login works.
if (DEMO_MODE && !db.prepare("SELECT 1 FROM users LIMIT 1").get()) await import("./seed.js");

createApp().listen(PORT, () => console.log(`DischargeVoice on http://localhost:${PORT} (AI: ${MOCK_AI ? "offline demo mode" : "Groq"})`));
