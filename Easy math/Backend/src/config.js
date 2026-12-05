import dotenv from "dotenv";

dotenv.config();

export const config = {
  port: Number.parseInt(process.env.PORT ?? "3000", 10),
  mongoUri: process.env.MONGODB_URI ?? "",
  limiteBaseUrl: (process.env.LIMITE_BASE_URL ?? "http://127.0.0.1:8000").replace(/\/$/, ""),
  limiteModel: process.env.LIMITE_MODEL || "paradigma-inc/limite-1b-violetto",
  limiteTimeoutMs: Number.parseInt(process.env.LIMITE_TIMEOUT_MS ?? "120000", 10),
  cloudProvider: process.env.CLOUD_MODEL_PROVIDER || "agy-cli",
  agyCliPath: process.env.AGY_CLI_PATH || "agy",
  cloudBaseUrl: (process.env.CLOUD_MODEL_BASE_URL || (process.env.OPENAI_API_KEY ? "https://api.openai.com/v1" : "")).replace(/\/$/, ""),
  cloudApiKey: process.env.CLOUD_MODEL_API_KEY || process.env.OPENAI_API_KEY || "",
  cloudModel: process.env.CLOUD_MODEL_NAME || process.env.OPENAI_MODEL || "agy",
  cloudThinkingLevel: process.env.CLOUD_MODEL_THINKING_LEVEL || "high",
  cloudNormalizeEffort: process.env.CLOUD_NORMALIZE_EFFORT || "low",
  sympyBaseUrl: (process.env.SYMPY_BASE_URL ?? "http://127.0.0.1:8001").replace(/\/$/, ""),
  cloudTimeoutMs: Number.parseInt(process.env.CLOUD_MODEL_TIMEOUT_MS ?? "120000", 10),
  tavilyApiKey: process.env.TAVILY_API_KEY ?? "",
  webSearchTimeoutMs: Number.parseInt(process.env.WEB_SEARCH_TIMEOUT_MS ?? "20000", 10),
  ocrConfirmationThreshold: Number.parseFloat(process.env.OCR_CONFIRMATION_THRESHOLD ?? "0.75"),
  allowedOrigins: new Set(
    (process.env.FRONTEND_ORIGINS ?? "http://localhost:5173,http://127.0.0.1:5173")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
  ),
};
