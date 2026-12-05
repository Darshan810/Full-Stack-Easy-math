import * as math from "mathjs";

const arithmeticOperators = new Set(["+", "-", "*", "/", "^", "%"]);
const relationOperators = new Set(["<", ">", "<=", ">=", "==", "!="]);
const graphFunctions = new Set(["sin", "cos", "tan", "sqrt", "abs", "log", "ln", "exp"]);

export function parseLimitedMath(expression, { symbols = [], functions = [] } = {}) {
  if (typeof expression !== "string" || expression.length === 0 || expression.length > 256) {
    throw new Error("Expression length is outside the supported range.");
  }

  const tree = math.parse(expression);
  let visited = 0;
  tree.traverse((node) => {
    visited += 1;
    if (visited > 100) throw new Error("Expression is too complex.");

    if (node.type === "ConstantNode" || node.type === "ParenthesisNode") return;
    if (node.type === "SymbolNode") {
      if (![...symbols, ...functions, "pi", "e"].includes(node.name)) {
        throw new Error(`Symbol '${node.name}' is not allowed.`);
      }
      return;
    }
    if (node.type === "OperatorNode") {
      if (!arithmeticOperators.has(node.op) && !relationOperators.has(node.op)) {
        throw new Error(`Operator '${node.op}' is not allowed.`);
      }
      return;
    }
    if (node.type === "FunctionNode") {
      if (!functions.includes(node.name) || !graphFunctions.has(node.name)) {
        throw new Error(`Function '${node.name}' is not allowed.`);
      }
      return;
    }
    throw new Error(`Expression node '${node.type}' is not allowed.`);
  });

  return tree;
}

export function getSymbols(tree) {
  const symbols = new Set();
  tree.traverse((node) => {
    if (node.type === "SymbolNode" && node.name !== "pi" && node.name !== "e") {
      symbols.add(node.name);
    }
  });
  return symbols;
}

export function evaluateLimitedMath(expression, scope = {}, { symbols = [] } = {}) {
  const tree = parseLimitedMath(expression, { symbols });
  const value = tree.evaluate(scope);
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error("Expression did not produce a finite number.");
  }
  return value;
}
