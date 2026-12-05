import { z } from "zod";
import { parseLimitedMath } from "./math-safety.js";

const axisSchema = z.object({
  min: z.number().finite().min(-100_000).max(100_000),
  max: z.number().finite().min(-100_000).max(100_000),
}).refine((axis) => axis.min < axis.max, "Axis min must be less than max.");

const expressionSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,32}$/),
  expression: z.string().trim().min(1).max(256),
  label: z.string().trim().max(80).optional(),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
}).strict();

export const visualizationSchema = z.object({
  problemId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  type: z.enum(["cartesian_2d", "polar_2d", "parametric_2d"]),
  expressions: z.array(expressionSchema).min(1).max(10),
  bounds: z.object({ x: axisSchema, y: axisSchema }).strict(),
}).strict();

export function validateVisualization(input) {
  const parsed = visualizationSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join("."), message })) };
  }

  try {
    const symbols = parsed.data.type === "polar_2d" ? ["r", "theta"] : ["x", "y", "t"];
    for (const item of parsed.data.expressions) {
      parseLimitedMath(item.expression, { symbols, functions: ["sin", "cos", "tan", "sqrt", "abs", "log", "ln", "exp"] });
    }
  } catch (error) {
    return { success: false, issues: [{ path: "expressions", message: error.message }] };
  }

  return { success: true, data: parsed.data };
}
