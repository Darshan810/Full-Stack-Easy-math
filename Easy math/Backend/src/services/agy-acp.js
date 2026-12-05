import { spawn } from "node:child_process";
import { config } from "../config.js";

class AgyAcpClient {
  constructor() {
    this.proc = null;
    this.buffer = "";
    this.nextId = 1;
    this.pending = new Map();
    this.sessionText = new Map();
    this.initPromise = null;
  }

  reset(reason = "ACP process closed") {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
    }
    this.pending.clear();
    this.sessionText.clear();
    this.initPromise = null;
    this.proc = null;
    this.buffer = "";
  }

  ensureStarted() {
    if (this.proc && !this.proc.killed && this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = (async () => {
      console.log("[MathMind][AGY-ACP] Starting persistent agy acp keep-alive server...");
      const proc = spawn(
        config.agyCliPath,
        ["acp", "--stdio", "--dangerously-skip-permissions"],
        { stdio: ["pipe", "pipe", "pipe"], windowsHide: true },
      );
      this.proc = proc;

      proc.stdout.on("data", (chunk) => {
        this.buffer += chunk.toString("utf8");
        const lines = this.buffer.split("\n");
        this.buffer = lines.pop() ?? "";
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          this.handleMessage(trimmed);
        }
      });

      proc.stderr.on("data", (chunk) => {
        const text = chunk.toString("utf8").trim();
        if (text) console.warn("[MathMind][AGY-ACP][stderr]", text);
      });

      proc.on("error", (err) => {
        console.error("[MathMind][AGY-ACP] Process error:", err.message);
        this.reset(`AGY ACP process error: ${err.message}`);
      });

      proc.on("close", (code) => {
        console.warn(`[MathMind][AGY-ACP] Process exited (code=${code}).`);
        this.reset(`AGY ACP exited with code ${code}`);
      });

      await this.request("initialize", { protocolVersion: 1, clientCapabilities: {} }, 15_000);
      console.log("[MathMind][AGY-ACP] Warm and ready.");
    })();

    return this.initPromise;
  }

  handleMessage(raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }

    if (msg.method === "session/update" && msg.params?.sessionId) {
      const sid = msg.params.sessionId;
      const update = msg.params.update;
      if (update?.sessionUpdate === "agent_message_chunk" && update?.content?.type === "text") {
        const prev = this.sessionText.get(sid) || "";
        this.sessionText.set(sid, prev + (update.content.text || ""));
      }
      return;
    }

    if (msg.id !== undefined && this.pending.has(msg.id)) {
      const entry = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.error) {
        entry.reject(new Error(msg.error.message || "AGY ACP RPC error"));
      } else {
        entry.resolve(msg.result);
      }
    }
  }

  request(method, params, timeoutMs = 120_000) {
    if (!this.proc || this.proc.killed) {
      return Promise.reject(new Error("AGY ACP process is not running."));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`AGY ACP '${method}' timed out after ${timeoutMs}ms.`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  }

  async prompt({ promptText, image = null, images = null, effort = "high", timeoutMs = 120_000 }) {
    await this.ensureStarted();
    const created = await this.request("session/new", { cwd: process.cwd(), mcpServers: [] }, 15_000);
    const sessionId = created?.sessionId;
    if (!sessionId) throw new Error("AGY ACP did not return a sessionId.");

    this.sessionText.set(sessionId, "");
    try {
      if (effort) {
        await this.request(
          "session/set_config_option",
          { sessionId, configId: "thought_level", value: effort },
          5_000,
        ).catch(() => {});
      }

      const promptParts = [{ type: "text", text: promptText }];
      const imageList = Array.isArray(images) && images.length > 0 ? images : (image ? [image] : []);
      for (const img of imageList) {
        if (img?.buffer) {
          promptParts.push({
            type: "image",
            data: img.buffer.toString("base64"),
            mimeType: img.mimetype,
          });
        }
      }

      await this.request("session/prompt", { sessionId, prompt: promptParts }, timeoutMs);
      const text = (this.sessionText.get(sessionId) || "").trim();
      return { content: text, model: `agy-acp (${effort})` };
    } finally {
      this.sessionText.delete(sessionId);
    }
  }
}

export const agyAcp = new AgyAcpClient();

process.on("exit", () => {
  if (agyAcp.proc && !agyAcp.proc.killed) {
    agyAcp.proc.kill();
  }
});
