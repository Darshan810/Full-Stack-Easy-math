import re
from typing import Any, Optional

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
import sympy as sp
from sympy.parsing.sympy_parser import (
    implicit_multiplication_application,
    parse_expr,
    standard_transformations,
)

try:
    import antigravity as agy_sdk  # type: ignore
    HAS_AGY_SDK = True
except Exception:
    agy_sdk = None
    HAS_AGY_SDK = False

app = FastAPI(title="MathMind SymPy & AGY Sidecar", version="1.0.0")

TRANSFORMATIONS = standard_transformations + (implicit_multiplication_application,)
SYMPY_LOCALS = {
    "erf": sp.erf,
    "erfc": sp.erfc,
    "sin": sp.sin,
    "cos": sp.cos,
    "tan": sp.tan,
    "asin": sp.asin,
    "acos": sp.acos,
    "atan": sp.atan,
    "sinh": sp.sinh,
    "cosh": sp.cosh,
    "tanh": sp.tanh,
    "sqrt": sp.sqrt,
    "abs": sp.Abs,
    "log": sp.log,
    "ln": sp.log,
    "exp": sp.exp,
    "pi": sp.pi,
    "e": sp.E,
    "E": sp.E,
    "oo": sp.oo,
    "inf": sp.oo,
}


class VerifyRequest(BaseModel):
    problem: str
    final_answer: str


class CloudRequest(BaseModel):
    prompt: str
    effort: str = "medium"


def clean_latex_to_sympy(text: str) -> str:
    s = (text or "").strip()
    s = re.sub(r"^\$+|\$+$", "", s).strip()
    s = re.sub(r"^\\\[|\\\]$", "", s).strip()
    s = re.sub(r"^\\\(|\\\)$", "", s).strip()
    s = re.sub(r"^(?:final answer|answer)\s*:\s*", "", s, flags=re.IGNORECASE).strip()

    boxed = re.match(r"^\\boxed\{([\s\S]*)\}$", s)
    if boxed:
        s = boxed.group(1).strip()

    s = s.replace("\\displaystyle", "").replace("\\left", "").replace("\\right", "")
    s = s.replace("\\cdot", "*").replace("\\times", "*").replace("\\div", "/")
    s = re.sub(r"\\operatorname\{([a-zA-Z0-9_]+)\}", r"\1", s)
    s = re.sub(r"\\text\{([^{}]*)\}", "", s)
    s = re.sub(r"\\pi\b", "pi", s)
    s = re.sub(r"\\infty\b", "oo", s)

    # Convert common \frac and \sqrt (repeatedly for simple nesting)
    for _ in range(3):
        s = re.sub(r"\\frac\{([^{}]+)\}\{([^{}]+)\}", r"((\1)/(\2))", s)
        s = re.sub(r"\\sqrt\{([^{}]+)\}", r"sqrt(\1)", s)

    s = s.replace("^", "**")
    s = s.replace("{", "(").replace("}", ")")
    return s.strip()


def safe_parse(expr_text: str) -> sp.Expr:
    cleaned = clean_latex_to_sympy(expr_text)
    if not cleaned or len(cleaned) > 400:
        raise ValueError("Expression empty or too long.")
    return parse_expr(cleaned, local_dict=SYMPY_LOCALS, transformations=TRANSFORMATIONS, evaluate=True)


def parse_assignment(answer_text: str) -> tuple[Optional[str], str]:
    cleaned = clean_latex_to_sympy(answer_text)
    match = re.match(r"^([A-Za-z][A-Za-z0-9_]*)\s*=\s*(.+)$", cleaned)
    if match:
        return match.group(1), match.group(2).strip()
    return None, cleaned


def expressions_equal(expected: sp.Expr, actual: sp.Expr) -> bool:
    diff = sp.simplify(expected - actual)
    if diff == 0:
        return True
    try:
        num = sp.N(diff)
        if num.is_number and abs(complex(num)) < 1e-6:
            return True
    except Exception:
        pass
    return False


def try_calculus_problem(problem: str, answer: str) -> Optional[dict[str, str]]:
    """Verify explicit integrate/diff/limit expressions or LaTeX definite integrals."""
    # Pattern 1: LaTeX definite integral e.g. \int_{-1}^{1} ... dx
    int_match = re.search(
        r"\\int_\{?([^\}^]+)\}?\^\{?([^\}]+)\}?\s*(.+?)\s*\\?,?\s*d([a-zA-Z])\b",
        problem,
    )
    if int_match:
        lo_raw, hi_raw, body_raw, var_name = int_match.groups()
        var = sp.Symbol(var_name)
        integrand = safe_parse(body_raw)
        lo = safe_parse(lo_raw)
        hi = safe_parse(hi_raw)
        expected = sp.integrate(integrand, (var, lo, hi))
        _, ans_raw = parse_assignment(answer)
        actual = safe_parse(ans_raw)
        if expressions_equal(expected, actual):
            return {"status": "verified", "tool": "sympy", "reason": "SymPy verified definite integral."}
        return {"status": "mismatch", "tool": "sympy", "reason": "Answer does not match the definite integral."}

    # Pattern 2: SymPy-style integrate(...), diff(...), limit(...)
    if re.match(r"^\s*(?:integrate|diff|limit)\s*\(", problem, flags=re.IGNORECASE):
        expected = safe_parse(problem)
        _, ans_raw = parse_assignment(answer)
        actual = safe_parse(ans_raw)
        if expressions_equal(expected, actual):
            return {"status": "verified", "tool": "sympy", "reason": "SymPy verified symbolic calculus result."}
        return {"status": "mismatch", "tool": "sympy", "reason": "Answer does not match symbolic calculus result."}

    return None


@app.get("/health")
def health() -> dict[str, Any]:
    return {"status": "ok", "sympy": True, "antigravity_sdk": HAS_AGY_SDK}


@app.post("/verify")
def verify_math(req: VerifyRequest) -> dict[str, str]:
    problem = (req.problem or "").strip()
    answer = (req.final_answer or "").strip()
    if not problem or not answer:
        return {"status": "unsupported", "tool": "sympy", "reason": "Missing problem or answer."}

    if any(word in answer.lower() for word in ("no solution", "undefined", "no real solution")):
        return {
            "status": "unsupported",
            "tool": "sympy",
            "reason": "Non-numeric/existence conclusion is reviewed by AGY.",
        }

    try:
        calc_result = try_calculus_problem(problem, answer)
        if calc_result is not None:
            return calc_result

        equals_count = problem.count("=")
        if equals_count == 1:
            lhs_raw, rhs_raw = [part.strip() for part in problem.split("=", 1)]
            lhs = safe_parse(lhs_raw)
            rhs = safe_parse(rhs_raw)
            free_syms = sorted(lhs.free_symbols | rhs.free_symbols, key=lambda s: s.name)
            if len(free_syms) != 1:
                return {
                    "status": "unsupported",
                    "tool": "sympy",
                    "reason": "Only single-variable equations are checked automatically.",
                }
            var = free_syms[0]
            ans_var, ans_expr_raw = parse_assignment(answer)
            if ans_var and ans_var != var.name:
                return {
                    "status": "mismatch",
                    "tool": "sympy",
                    "reason": f"Answer variable '{ans_var}' does not match '{var.name}'.",
                }
            val = safe_parse(ans_expr_raw)
            if expressions_equal(lhs.subs(var, val), rhs.subs(var, val)):
                return {"status": "verified", "tool": "sympy", "reason": "SymPy verified exact symbolic equality."}
            return {"status": "mismatch", "tool": "sympy", "reason": "Proposed value does not satisfy the equation."}

        if equals_count == 0:
            expected = safe_parse(problem)
            _, ans_expr_raw = parse_assignment(answer)
            actual = safe_parse(ans_expr_raw)
            if expressions_equal(expected, actual):
                return {"status": "verified", "tool": "sympy", "reason": "SymPy verified exact symbolic equivalence."}
            return {"status": "mismatch", "tool": "sympy", "reason": "Answer does not match the expression."}

        return {"status": "unsupported", "tool": "sympy", "reason": "Multi-equation systems are reviewed by AGY."}
    except Exception as exc:
        return {"status": "unsupported", "tool": "sympy", "reason": f"SymPy could not parse format: {exc}"}


@app.post("/cloud/complete")
def cloud_complete(_req: CloudRequest) -> dict[str, Any]:
    if not HAS_AGY_SDK:
        raise HTTPException(status_code=501, detail="Antigravity Python SDK is not installed; use agy-cli fallback.")
    raise HTTPException(status_code=501, detail="Use agy-cli fallback until SDK credentials are configured.")
