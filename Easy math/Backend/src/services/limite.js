import { config } from "../config.js";
import { parseSolution } from "./solution-parser.js";

export async function checkLimiteHealth() {
  const response = await fetch(`${config.limiteBaseUrl}/health`, { signal: AbortSignal.timeout(2_500) });
  if (!response.ok) throw new Error(`Limite health returned ${response.status}`);
  return { ok: true, status: response.status };
}

async function postLimite(path, body) {
  let response;
  try {
    response = await fetch(`${config.limiteBaseUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(config.limiteTimeoutMs),
    });
  } catch (error) {
    if (error?.name === "TimeoutError" || error?.name === "AbortError") {
      const timeout = new Error("The Limite math specialist timed out.");
      timeout.status = 504;
      throw timeout;
    }
    const unavailable = new Error("The Limite math specialist is unavailable.");
    unavailable.status = 503;
    throw unavailable;
  }

  if (!response.ok) {
    const unavailable = new Error(`The Limite math specialist returned ${response.status}.`);
    unavailable.status = 502;
    throw unavailable;
  }

  try {
    return await response.json();
  } catch {
    const invalid = new Error("The Limite math specialist returned an invalid JSON response.");
    invalid.status = 502;
    throw invalid;
  }
}

function extractLastEquation(thinkText) {
  const lines = thinkText
    .replace(/^<think>/i, "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.includes("=") && line.length <= 220);
  return lines.length ? lines[lines.length - 1] : "";
}

async function streamLimiteChat(body, { maxThinkChunks = 3500 } = {}) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(new Error("timeout")), config.limiteTimeoutMs);

  let response;
  try {
    response = await fetch(`${config.limiteBaseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, stream: true }),
      signal: controller.signal,
    });
  } catch (error) {
    clearTimeout(timeoutId);
    if (error?.name === "TimeoutError" || error?.name === "AbortError") {
      const timeout = new Error("The Limite math specialist timed out.");
      timeout.status = 504;
      throw timeout;
    }
    const unavailable = new Error("The Limite math specialist is unavailable.");
    unavailable.status = 503;
    throw unavailable;
  }

  if (!response.ok) {
    clearTimeout(timeoutId);
    const unavailable = new Error(`The Limite math specialist returned ${response.status}.`);
    unavailable.status = 502;
    throw unavailable;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let content = "";
  let finishReason = null;
  let model = config.limiteModel;
  let chunks = 0;
  let cutEarlyInThink = false;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const data = trimmed.slice(5).trim();
        if (data === "[DONE]") break;
        try {
          const parsed = JSON.parse(data);
          if (parsed.model) model = parsed.model;
          const delta = parsed?.choices?.[0]?.delta?.content;
          if (typeof delta === "string" && delta.length > 0) {
            content += delta;
            chunks += 1;
            if (chunks >= maxThinkChunks && content.includes("<think>") && !content.includes("</think>")) {
              cutEarlyInThink = true;
              finishReason = "length";
              controller.abort();
              break;
            }
          }
          if (parsed?.choices?.[0]?.finish_reason) {
            finishReason = parsed.choices[0].finish_reason;
          }
        } catch {
          // Ignore partial SSE JSON chunks.
        }
      }
      if (cutEarlyInThink) break;
    }
  } catch (error) {
    if (!cutEarlyInThink) {
      if (error?.name === "AbortError") {
        const timeout = new Error("The Limite math specialist timed out.");
        timeout.status = 504;
        throw timeout;
      }
      throw error;
    }
  } finally {
    clearTimeout(timeoutId);
  }

  return { content, finishReason: finishReason || "stop", model, chunks, cutEarlyInThink };
}

export async function solveWithLimite(problem, { onPartialDraft } = {}) {
  const startedAt = Date.now();
  console.log("[MathMind][Limite] Streaming problem to Limite 1B...");
  const first = await streamLimiteChat({
    model: config.limiteModel,
    messages: [{ role: "user", content: problem }],
    max_tokens: 7500,
    temperature: 0.6,
    top_p: 0.95,
  });

  let content = first.content;
  if (typeof content !== "string" || !content.trim()) {
    const invalid = new Error("The Limite math specialist returned no solution.");
    invalid.status = 502;
    throw invalid;
  }

  console.log(
    `[MathMind][Limite] Initial stream in ${((Date.now() - startedAt) / 1000).toFixed(2)}s ` +
    `(finish_reason=${first.finishReason}, chunks=${first.chunks}, cutEarly=${first.cutEarlyInThink}).`,
  );

  let clipped = false;
  let recoveryStrategy = "none";
  let part1Text = "";
  let lastEquation = "";
  let part2Text = "";

  // Strategy A / B from limit1b-math_model.md when clipped before \boxed{...}
  if (first.finishReason === "length" && !content.includes("\\boxed{")) {
    clipped = true;
    const stuckInThink = content.includes("<think>") && !content.includes("</think>");
    part1Text = stuckInThink
      ? content.replace(/^<think>/i, "").trim().slice(-4000)
      : content.trim().slice(-4000);
    lastEquation = extractLastEquation(content);
    recoveryStrategy = stuckInThink ? "strategy_b" : "strategy_a";

    if (onPartialDraft) {
      await onPartialDraft({ part1Text, lastEquation, recoveryStrategy }).catch((err) => {
        console.warn("[MathMind][Limite] Could not persist partial draft checkpoint:", err.message);
      });
    }

    if (stuckInThink) {
      // Strategy B: sub-problem handoff to Limite using the last derived equation.
      const handoffPrompt = lastEquation
        ? `Solve directly and concisely: ${problem}\nKey equation already identified: ${lastEquation}`
        : `Solve directly and concisely: ${problem}`;
      console.log("[MathMind][Limite] Clipped inside <think>; running Strategy B sub-problem handoff...");
      try {
        const retry = await postLimite("/v1/chat/completions", {
          model: config.limiteModel,
          messages: [{ role: "user", content: handoffPrompt }],
          max_tokens: 2000,
          temperature: 0.6,
          top_p: 0.95,
        });
        const retryContent = retry?.choices?.[0]?.message?.content;
        if (typeof retryContent === "string" && retryContent.trim()) {
          part2Text = retryContent.trim();
          content = retryContent;
        }
      } catch (err) {
        console.warn("[MathMind][Limite] Strategy B handoff failed:", err.message);
      }
    } else {
      // Strategy A: raw /v1/completions continuation (reuses vLLM KV prefix cache).
      console.log("[MathMind][Limite] Clipped after </think>; running Strategy A /v1/completions continuation...");
      try {
        const continuation = await postLimite("/v1/completions", {
          model: config.limiteModel,
          prompt: content,
          max_tokens: 2000,
          temperature: 0.6,
          top_p: 0.95,
        });
        const extra = continuation?.choices?.[0]?.text;
        if (typeof extra === "string" && extra) {
          part2Text = extra.trim();
          content += extra;
        }
      } catch (err) {
        console.warn("[MathMind][Limite] Strategy A continuation failed:", err.message);
      }
    }
  }

  return {
    solution: parseSolution(content),
    model: first.model ?? config.limiteModel,
    reasoningAvailable: content.includes("<think>"),
    clipped,
    recoveryStrategy,
    part1Text,
    lastEquation,
    part2Text,
  };
}
