import { config } from "../config.js";
import { verifySolution } from "./verification.js";

export async function verifyWithSympyOrMathjs(problem, solution) {
  const mathjsResult = verifySolution(problem, solution);
  if (mathjsResult.status === "verified" || mathjsResult.status === "mismatch") {
    return mathjsResult;
  }

  try {
    const response = await fetch(`${config.sympyBaseUrl}/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        problem,
        final_answer: solution?.finalAnswer ?? "",
      }),
      signal: AbortSignal.timeout(2_500),
    });
    if (!response.ok) return mathjsResult;
    const data = await response.json();
    if (data && typeof data.status === "string") {
      return {
        status: data.status,
        tool: data.tool || "sympy",
        reason: data.reason || mathjsResult.reason,
      };
    }
  } catch {
    // FastAPI sidecar is optional; fall back silently to mathjs result.
  }

  return mathjsResult;
}
