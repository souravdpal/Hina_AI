"""Shared JSON bridge. Skill authors write ordinary Python functions, not an RPC loop."""

import asyncio
import ast
import contextlib
import importlib.util
import inspect
import io
import json
import re
import sys
from pathlib import Path

def emit(value):
    print(json.dumps(value, ensure_ascii=False, allow_nan=False))


def documented_function_names(markdown):
    """Read the skill's callable names from frontmatter and/or Markdown headings."""
    names = set(re.findall(r"^##\s+Function:\s*([a-zA-Z][a-zA-Z0-9_]*)\s*$", markdown, re.MULTILINE))
    front_matter = re.match(r"\A---[ \t]*\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)", markdown)
    if front_matter:
        functions_block = re.search(
            r"(?:^|\r?\n)functions:[ \t]*\r?\n((?:[ \t]+-[ \t]*[a-zA-Z][a-zA-Z0-9_]*[ \t]*(?:\r?\n|$))+)",
            front_matter.group(1),
        )
        if functions_block:
            names.update(re.findall(r"^[ \t]*-[ \t]*([a-zA-Z][a-zA-Z0-9_]*)[ \t]*$", functions_block.group(1), re.MULTILINE))
    return names


def _schema_for_annotation(annotation):
    if annotation is None:
        return {}
    if isinstance(annotation, ast.Name):
        return {
            "str": {"type": "string"},
            "Path": {"type": "string"},
            "int": {"type": "integer"},
            "float": {"type": "number"},
            "bool": {"type": "boolean"},
            "list": {"type": "array", "items": {}},
            "dict": {"type": "object", "additionalProperties": True},
        }.get(annotation.id, {})
    if isinstance(annotation, ast.BinOp) and isinstance(annotation.op, ast.BitOr):
        options = [_schema_for_annotation(annotation.left), _schema_for_annotation(annotation.right)]
        options = [option for option in options if option]
        return options[0] if len(options) == 1 else ({"anyOf": options} if options else {})
    if isinstance(annotation, ast.Subscript):
        base = ast.unparse(annotation.value).split(".")[-1]
        args = annotation.slice.elts if isinstance(annotation.slice, ast.Tuple) else [annotation.slice]
        if base in {"list", "List", "Sequence", "Iterable", "set", "Set", "tuple", "Tuple"}:
            return {"type": "array", "items": _schema_for_annotation(args[0]) if args else {}}
        if base in {"dict", "Dict", "Mapping"}:
            return {"type": "object", "additionalProperties": _schema_for_annotation(args[-1]) if len(args) > 1 else True}
        if base == "Literal":
            try:
                values = [ast.literal_eval(arg) for arg in args]
                inferred = (
                    "string" if all(isinstance(value, str) for value in values)
                    else "integer" if all(isinstance(value, int) and not isinstance(value, bool) for value in values)
                    else "number" if all(isinstance(value, (int, float)) and not isinstance(value, bool) for value in values)
                    else "boolean" if all(isinstance(value, bool) for value in values)
                    else None
                )
                return {**({"type": inferred} if inferred else {}), "enum": values}
            except (ValueError, TypeError):
                return {}
        if base == "Optional":
            return _schema_for_annotation(args[0]) if args else {}
        if base == "Union":
            options = [_schema_for_annotation(arg) for arg in args if not (isinstance(arg, ast.Constant) and arg.value is None)]
            options = [option for option in options if option]
            return options[0] if len(options) == 1 else ({"anyOf": options} if options else {})
        return {}
    if isinstance(annotation, ast.Tuple):
        return {"type": "array", "items": {}}
    return {}


def _function_contracts(script, markdown):
    tree = ast.parse(script.read_text(encoding="utf-8"), filename=str(script))
    documented = documented_function_names(markdown.read_text(encoding="utf-8"))
    contracts = {}
    for node in tree.body:
        if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) or node.name not in documented:
            continue
        positional = [*node.args.posonlyargs, *node.args.args]
        default_offset = len(positional) - len(node.args.defaults)
        defaults = {arg.arg: default for arg, default in zip(positional[default_offset:], node.args.defaults)}
        defaults.update({arg.arg: default for arg, default in zip(node.args.kwonlyargs, node.args.kw_defaults) if default is not None})
        properties = {}
        required = []
        signature_parts = []
        for arg in [*node.args.posonlyargs, *node.args.args, *node.args.kwonlyargs]:
            if arg.arg in {"self", "cls"}:
                continue
            schema = _schema_for_annotation(arg.annotation)
            annotation = ast.unparse(arg.annotation) if arg.annotation is not None else "JSON value"
            if arg.arg in defaults:
                default_text = ast.unparse(defaults[arg.arg])[:80]
                detail = f"{annotation}; optional, default {default_text}"
                signature_parts.append(f"{arg.arg}: {annotation} = {default_text}")
            else:
                detail = f"{annotation}; required"
                signature_parts.append(f"{arg.arg}: {annotation}")
                required.append(arg.arg)
            schema["description"] = detail
            properties[arg.arg] = schema
        contracts[node.name] = {
            "signature": f"{node.name}({', '.join(signature_parts)})",
            "parameters": {"type": "object", "properties": properties, "required": required, "additionalProperties": False},
            "docstring": (ast.get_docstring(node) or "").strip()[:800],
        }
    return contracts


def describe_skill(skill_id):
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,63}", skill_id):
        emit({"ok": False, "error": "Invalid skill id."})
        return
    skill_dir = Path(__file__).resolve().parent / skill_id
    script = skill_dir / "skill.py"
    markdown = skill_dir / "skill.md"
    if not script.is_file() or not markdown.is_file():
        emit({"ok": False, "error": "Skill pair was not found."})
        return
    try:
        emit({"ok": True, "functions": _function_contracts(script, markdown)})
    except Exception as error:
        emit({"ok": False, "error": f"{type(error).__name__}: {error}"})


def main():
    if len(sys.argv) == 3 and sys.argv[1] == "--describe":
        describe_skill(sys.argv[2])
        return
    if len(sys.argv) != 3:
        emit({"ok": False, "error": "Bridge expects a skill id and function name."})
        return

    skill_id, function_name = sys.argv[1:]
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,63}", skill_id) or not re.fullmatch(r"[a-zA-Z][a-zA-Z0-9_]{0,63}", function_name):
        emit({"ok": False, "error": "Invalid skill or function name."})
        return

    skill_dir = Path(__file__).resolve().parent / skill_id
    script = skill_dir / "skill.py"
    markdown = skill_dir / "skill.md"
    if not script.is_file() or not markdown.is_file():
        emit({"ok": False, "error": "Skill pair was not found."})
        return
    documented = documented_function_names(markdown.read_text(encoding="utf-8"))
    if function_name not in documented:
        emit({"ok": False, "error": "Function is not documented in this skill's Markdown file."})
        return

    function = None
    try:
        first_line = sys.stdin.readline()
        if not first_line:
            raise ValueError("Skill arguments were not provided.")
        arguments = json.loads(first_line)
        if not isinstance(arguments, dict):
            raise ValueError("Function arguments must be a JSON object.")
        spec = importlib.util.spec_from_file_location(f"hina_skill_{skill_id.replace('-', '_')}", script)
        if spec is None or spec.loader is None:
            raise RuntimeError("Could not load the skill module.")
        module = importlib.util.module_from_spec(spec)
        with contextlib.redirect_stdout(io.StringIO()):
            spec.loader.exec_module(module)
        function = getattr(module, function_name, None)
        if not callable(function) or function_name.startswith("_"):
            raise ValueError("Documented function is not callable in skill.py.")
        signature = inspect.signature(function)
        positional_only = [parameter for parameter in signature.parameters.values() if parameter.kind is inspect.Parameter.POSITIONAL_ONLY]
        supplied_positions = [index for index, parameter in enumerate(positional_only) if parameter.name in arguments]
        positional_args = []
        if supplied_positions:
            for parameter in positional_only[:max(supplied_positions) + 1]:
                if parameter.name in arguments:
                    positional_args.append(arguments[parameter.name])
                elif parameter.default is not inspect.Parameter.empty:
                    positional_args.append(parameter.default)
                else:
                    break
        keyword_args = {name: value for name, value in arguments.items() if name not in {parameter.name for parameter in positional_only}}
        signature.bind(*positional_args, **keyword_args)
        with contextlib.redirect_stdout(io.StringIO()):
            result = function(*positional_args, **keyword_args)
            if inspect.isawaitable(result):
                result = asyncio.run(result)
        emit({"ok": True, "skill": skill_id, "function": function_name, "result": result})
    except Exception as error:
        failure = {"ok": False, "skill": skill_id, "function": function_name, "error": f"{type(error).__name__}: {error}"}
        if callable(function):
            signature = inspect.signature(function)
            failure["expected_signature"] = f"{function_name}{signature}"
            failure["expected_parameters"] = {
                "required": [name for name, param in signature.parameters.items() if param.default is inspect.Parameter.empty and param.kind in (inspect.Parameter.POSITIONAL_ONLY, inspect.Parameter.POSITIONAL_OR_KEYWORD, inspect.Parameter.KEYWORD_ONLY)],
                "accepted": list(signature.parameters),
            }
            help_text = inspect.getdoc(function)
            if help_text:
                failure["function_help"] = help_text[:800]
        emit(failure)


if __name__ == "__main__":
    main()
