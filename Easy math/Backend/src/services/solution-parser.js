function asText(value) {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function asTextList(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      if (typeof item === "string") return item.trim();
      if (item && typeof item === "object") {
        const action = asText(item.action);
        const math = asText(item.math);
        if (action && math) return `${action}: $${math}$`;
        return action || math;
      }
      return "";
    })
    .filter(Boolean);
}

function stripThinkBlock(text) {
  const thinkEnd = text.indexOf("</think>");
  if (thinkEnd !== -1) {
    return text.slice(thinkEnd + "</think>".length).trim();
  }
  return text.replace(/^<think>[\s\S]*$/i, "").trim();
}

function extractLastBoxed(text) {
  const marker = "\\boxed{";
  let lastContent = "";
  let searchFrom = 0;

  while (true) {
    const start = text.indexOf(marker, searchFrom);
    if (start === -1) break;
    let depth = 1;
    let cursor = start + marker.length;
    while (cursor < text.length && depth > 0) {
      if (text[cursor] === "{") depth += 1;
      else if (text[cursor] === "}") depth -= 1;
      cursor += 1;
    }
    if (depth === 0) {
      lastContent = text.slice(start + marker.length, cursor - 1).replace(/^\\displaystyle\s*/, "").trim();
    }
    searchFrom = cursor;
  }

  return lastContent;
}

export function parseSolution(content) {
  const trimmed = content.trim();
  const hasUnclosedThink = trimmed.includes("<think>") && !trimmed.includes("</think>");
  if (hasUnclosedThink) {
    const partialTail = trimmed.replace(/^<think>/i, "").trim().slice(-1500);
    return {
      method: "",
      steps: partialTail ? [partialTail] : [],
      finalAnswer: "",
      assumptions: ["Limite draft was clipped inside <think>; AGY reviewer should complete the derivation."],
    };
  }

  const visible = stripThinkBlock(trimmed) || trimmed;
  const withoutFence = visible
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();

  let parsed;
  try {
    parsed = JSON.parse(withoutFence);
  } catch {
    const objectMatch = withoutFence.match(/\{[\s\S]*\}/);
    if (objectMatch) {
      try {
        parsed = JSON.parse(objectMatch[0]);
      } catch {
        parsed = undefined;
      }
    }
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    const boxed = extractLastBoxed(visible);
    const steps = visible
      .split(/\n{2,}/)
      .map((block) => block.trim())
      .filter(Boolean);
    return {
      method: "",
      steps,
      finalAnswer: boxed || visible,
      assumptions: [],
    };
  }

  return {
    method: asText(parsed.method),
    steps: asTextList(parsed.steps),
    finalAnswer: asText(parsed.finalAnswer) || asText(parsed.answer) || extractLastBoxed(visible) || visible,
    assumptions: asTextList(parsed.assumptions),
  };
}
