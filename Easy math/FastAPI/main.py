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


class VerifyRequest(BaseModel):
    problem: str
    final_answer: str


class CloudRequest(BaseModel):
    prompt: str
    effort: str = "high"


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
    s = re.sub(r"\\pi\b", "pi", s)
    s = re.sub(r"\\frac\{([^{}]+)\}\{([^{}]+)\}", r"((\1)/(\2))", s)
    s = re.sub(r"\\sqrt\{([^{}]+)\}", r"sqrt(\1)", s)
    s = s.replace("^", "**")
    s = s.replace("{", "(").replace("}", ")")
    return s.strip()


def safe_parse(expr_text: str) -> sp.Expr:
    cleaned = clean_latex_to_sympy(expr_text)
    if not cleaned or len(cleaned) > 300:
        raise ValueError("Expression empty or too long.")
    return parse_expr(cleaned, transformations=TRANSFORMATIONS, evaluate=True)


def parse_assignment(answer_text: str) -> tuple[Optional[str], str]:
    cleaned = clean_latex_to_sympy(answer_text)
    match = re.match(r"^([A-Za-z][A-Za-z0-9_]*)\s*=\s*(.+)$", cleaned)
    if match:
        return match.group(1), match.group(2).strip()
    return None, cleaned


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
            diff = sp.simplify(lhs.subs(var, val) - rhs.subs(var, val))
            if diff == 0:
                return {"status": "verified", "tool": "sympy", "reason": "SymPy verified exact symbolic equality."}
            num = sp.N(diff)
            if num.is_number and abs(complex(num)) < 1e-7:
                return {"status": "verified", "tool": "sympy", "reason": "SymPy verified numeric equality."}
            return {"status": "mismatch", "tool": "sympy", "reason": "Proposed value does not satisfy the equation."}

        if equals_count == 0:
            expected = safe_parse(problem)
            _, ans_expr_raw = parse_assignment(answer)
            actual = safe_parse(ans_expr_raw)
            diff = sp.simplify(expected - actual)
            if diff == 0:
                return {"status": "verified", "tool": "sympy", "reason": "SymPy verified exact symbolic equivalence."}
            num = sp.N(diff)
            if num.is_number and abs(complex(num)) < 1e-7:
                return {"status": "verified", "tool": "sympy", "reason": "SymPy verified numeric equivalence."}
            return {"status": "mismatch", "tool": "sympy", "reason": "Answer does not match the expression."}

        return {"status": "unsupported", "tool": "sympy", "reason": "Multi-equation systems are reviewed by AGY."}
    except Exception as exc:
        return {"status": "unsupported", "tool": "sympy", "reason": f"SymPy could not parse format: {exc}"}


@app.post("/cloud/complete")
def cloud_complete(_req: CloudRequest) -> dict[str, Any]:
    if not HAS_AGY_SDK:
        raise HTTPException(status_code=501, detail="Antigravity Python SDK is not installed; use agy-cli fallback.")
    raise HTTPException(status_code=501, detail="Use agy-cli fallback until SDK credentials are configured.")
