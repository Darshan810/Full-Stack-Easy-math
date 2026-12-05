import express from "express";
import { config } from "./config.js";
import { connectDatabase, databaseStatus } from "./database.js";
import apiRouter from "./routes/api.js";

const app = express();
const port = Number.isInteger(config.port) && config.port > 0 ? config.port : 3000;

app.disable("x-powered-by");
app.use((req, res, next) => {
  const origin = req.headers.origin;
  res.vary("Origin");
  if (origin && !config.allowedOrigins.has(origin)) {
    return res.status(403).json({ error: "This origin is not allowed." });
  }
  if (origin) res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

app.use(express.json({ limit: "32kb" }));
app.use("/api", apiRouter);

app.use((req, res) => res.status(404).json({ error: "Route not found." }));

app.use((error, _req, res, _next) => {
  if (error instanceof SyntaxError && "body" in error) {
    return res.status(400).json({ error: "Request body must be valid JSON." });
  }
  if (error?.type === "entity.too.large") {
    return res.status(413).json({ error: "Request body is too large." });
  }
  console.error("Unhandled API error:", error?.stack || error?.message || error);
  return res.status(500).json({ error: "An unexpected server error occurred." });
});

await connectDatabase();
const server = app.listen(port, "127.0.0.1", () => {
  console.log(`MathMind API listening at http://127.0.0.1:${port} (database: ${databaseStatus()})`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}

export { app };
