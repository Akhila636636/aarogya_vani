import "dotenv/config";
import crypto from "node:crypto";

export const PROD = process.env.NODE_ENV === "production";
export const DEMO_MODE = !PROD && process.env.DEMO_MODE === "true";
export const PORT = Number(process.env.PORT || 8080);
export const TZ = process.env.TZ || "Asia/Kolkata";
export const GROQ_KEY = process.env.GROQ_API_KEY || "";
export const STT_MODEL = process.env.GROQ_STT_MODEL || "whisper-large-v3";
export const LLM_MODEL = process.env.GROQ_LLM_MODEL || "llama-3.3-70b-versatile";
export const MOCK_AI = process.env.MOCK_AI === "true" || !GROQ_KEY;

let secret = process.env.JWT_SECRET;
if (!secret) {
  if (PROD) throw new Error("JWT_SECRET must be set in production (see .env.example).");
  secret = crypto.randomBytes(48).toString("hex");
  console.warn("[config] JWT_SECRET not set: using a temporary one. Logins reset on restart.");
}
export const JWT_SECRET = secret;
export const today = () => new Date().toLocaleDateString("en-CA", { timeZone: TZ });
