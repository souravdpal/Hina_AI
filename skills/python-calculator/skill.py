"""Restricted arithmetic skill; callable functions are invoked by the shared bridge."""

import ast
import math
import operator


OPS = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.FloorDiv: operator.floordiv,
    ast.Mod: operator.mod,
    ast.Pow: operator.pow,
    ast.UAdd: operator.pos,
    ast.USub: operator.neg,
}
CONSTANTS = {"pi": math.pi, "e": math.e}


def _evaluate(node, budget):
    budget[0] -= 1
    if budget[0] < 0:
        raise ValueError("Expression is too complex.")
    if isinstance(node, ast.Expression):
        return _evaluate(node.body, budget)
    if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)) and not isinstance(node.value, bool):
        value = node.value
    elif isinstance(node, ast.Name) and node.id in CONSTANTS:
        value = CONSTANTS[node.id]
    elif isinstance(node, ast.UnaryOp) and type(node.op) in OPS:
        value = OPS[type(node.op)](_evaluate(node.operand, budget))
    elif isinstance(node, ast.BinOp) and type(node.op) in OPS:
        left = _evaluate(node.left, budget)
        right = _evaluate(node.right, budget)
        if isinstance(node.op, ast.Pow) and (abs(right) > 12 or abs(left) > 1e8):
            raise ValueError("Exponent is outside the allowed range.")
        value = OPS[type(node.op)](left, right)
    else:
        raise ValueError("Only arithmetic operators, numeric literals, pi, and e are allowed.")
    if not isinstance(value, (int, float)) or not math.isfinite(value) or abs(value) > 1e100:
        raise ValueError("Result is outside the allowed numeric range.")
    return value


def calculate(expression: str) -> dict:
    """Evaluate a bounded arithmetic expression without executing Python code."""
    if not isinstance(expression, str) or not expression.strip() or len(expression) > 256:
        return {"ok": False, "error": "Provide a non-empty expression of at most 256 characters."}
    try:
        result = _evaluate(ast.parse(expression, mode="eval"), [64])
        return {"ok": True, "expression": expression, "result": result}
    except Exception as error:
        return {"ok": False, "error": str(error)}
