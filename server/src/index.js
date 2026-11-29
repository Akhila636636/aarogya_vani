import { createApp } from "./app.js";
import { PORT, MOCK_AI } from "./config.js";

createApp().listen(PORT, () => console.log(`Aarogya Vani on http://localhost:${PORT} (AI: ${MOCK_AI ? "offline demo mode" : "Groq"})`));
