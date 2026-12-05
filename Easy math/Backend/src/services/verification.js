import { evaluateLimitedMath, getSymbols, parseLimitedMath } from "./math-safety.js";

function unverified(reason) {
  return { status: "unsupported", tool: "mathjs", reason };
}

function cleanMathText(value) {
  let text = value
    .trim()
    .replace(/^\$+|\$+$/g, "")
    .replace(/^\\\[|\\\]$/g, "")
    .replace(/^\\\(|\\\)$/g, "")
    .replace(/^`+|`+$/g, "")
    .replace(/^(?:final answer|answer)\s*:\s*/i, "")
    .trim();

  const boxed = text.match(/^\\boxed\{([\s\S]*)\}$/);
  if (boxed) text = boxed[1].trim();

  return text
    .replace(/\\displaystyle\s*/g, "")
    .replace(/\\left|\\right/g, "")
    .replace(/\\(?:cdot|times)/g, "*")
    .replace(/\\div/g, "/")
    .replace(/\\pi\b/g, "pi")
    .replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, "(($1)/($2))")
    .replace(/\\sqrt\{([^{}]+)\}/g, "sqrt($1)")
    .replace(/[{}]/g, (ch) => (ch === "{" ? "(" : ")"))
    .trim();
}

function answerExpression(answer, variableName) {
  const cleaned = cleanMathText(answer);
  const assignment = cleaned.match(/^([A-Za-z])\s*=\s*(.+)$/);
  if (assignment) {
    if (variableName && assignment[1] !== variableName) return null;
    return assignment[2];
  }
  return cleaned;
}

function isClose(left, right) {
  return Math.abs(left - right) <= 1e-9 * Math.max(1, Math.abs(left), Math.abs(right));
}

export function verifySolution(problem, solution) {
  const equals = problem.match(/=/g) ?? [];
  try {
    if (equals.length === 1) {
      const [leftText, rightText] = problem.split("=").map((part) => part.trim());
      const allowed = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
      const left = parseLimitedMath(leftText, { symbols: allowed });
      const right = parseLimitedMath(rightText, { symbols: allowed });
      const variables = new Set([...getSymbols(left), ...getSymbols(right)]);

      if (variables.size !== 1) return unverified("Only single-variable equations are checked automatically.");
      const variable = [...variables][0];
      const valueText = answerExpression(solution.finalAnswer, variable);
      if (!valueText) return unverified("The answer variable does not match the equation.");
      const value = evaluateLimitedMath(valueText);
      const leftValue = left.evaluate({ [variable]: value });
      const rightValue = right.evaluate({ [variable]: value });
      if (![leftValue, rightValue].every((item) => typeof item === "number" && Number.isFinite(item))) {
        return unverified("The equation did not reduce to finite numeric values.");
      }

      const valid = isClose(leftValue, rightValue);
      return {
        status: valid ? "verified" : "mismatch",
        tool: "mathjs",
        reason: valid ? "The proposed value satisfies the equation." : "The proposed value does not satisfy the equation.",
      };
    }

    if (equals.length > 1) return unverified("Chained equations are not checked automatically.");
    const expression = parseLimitedMath(problem);
    if (getSymbols(expression).size > 0) return unverified("Expressions with variables are not checked automatically.");
    const expected = expression.evaluate();
    const answerText = answerExpression(solution.finalAnswer);
    const actual = evaluateLimitedMath(answerText);
    if (![expected, actual].every((item) => typeof item === "number" && Number.isFinite(item))) {
      return unverified("The expression did not reduce to finite numeric values.");
    }

    const valid = isClose(expected, actual);
    return {
      status: valid ? "verified" : "mismatch",
      tool: "mathjs",
      reason: valid ? "The answer matches the evaluated expression." : "The answer does not match the evaluated expression.",
    };
  } catch (error) {
    return unverified(error.message || "This problem format is not supported by deterministic verification.");
  }
}
