---
name: Safe calculator
description: Evaluate arithmetic expressions with a restricted set of numeric operations.
mode: all
---

Use this skill when a calculation needs exact arithmetic. It accepts `+`, `-`, `*`, `/`, `//`, `%`, `**`, parentheses, unary signs, and the constants `pi` and `e`. It does not execute Python expressions, calls, imports, or arbitrary code.

## Function: calculate
Evaluate one restricted arithmetic expression.

Arguments:
- `expression` (string): arithmetic expression, up to 256 characters.

Returns: an object with `ok`, the original expression, and either the numeric result or an error.
