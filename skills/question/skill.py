"""Ask the user a focused question through an interactive Dione card."""

import re
from gui import jsx


def _extract_example_choices(question: str) -> list[str]:
    match = re.search(r"\((?:e\.g\.|for example|such as|like)\s*[,:]?\s*([^)]+)\)", question, re.IGNORECASE)
    if not match:
        return []
    raw_items = re.split(r"\s*,\s*|\s+or\s+", match.group(1))
    choices = []
    for item in raw_items:
        cleaned = re.sub(r"^(?:e\.g\.|or|and)\s+", "", item.strip(), flags=re.IGNORECASE).strip(" .\"'")
        if not cleaned or re.fullmatch(r"etc\.?|and more|more", cleaned, re.IGNORECASE):
            continue
        choices.append(cleaned[:1].upper() + cleaned[1:])
        if len(choices) >= 5:
            break
    return choices


def ask_user(question: str, choices: list[str] | None = None, allow_free_text: bool = True) -> dict:
    """Ask one clarifying question, wait for the user's answer, and return it."""
    question = question.strip() if isinstance(question, str) else ""
    if not question:
        return {"ok": False, "error": "A concise question is required."}
    if len(question) > 1000:
        return {"ok": False, "error": "Keep the question under 1,000 characters."}
    if not isinstance(allow_free_text, bool):
        return {"ok": False, "error": "allow_free_text must be a boolean."}

    normalized_choices = []
    if choices is not None:
        if not isinstance(choices, list) or len(choices) > 6:
            return {"ok": False, "error": "choices must be a list with no more than 6 options."}
        if any(not isinstance(choice, str) or not choice.strip() for choice in choices):
            return {"ok": False, "error": "Every choice must be a non-empty string."}
        normalized_choices = [choice.strip() for choice in choices if isinstance(choice, str) and choice.strip()]
        if any(len(choice) > 160 for choice in normalized_choices):
            return {"ok": False, "error": "Each choice must be 160 characters or fewer."}
    if not allow_free_text and not normalized_choices:
        return {"ok": False, "error": "Provide at least one choice when free-text answers are disabled."}

    if not normalized_choices and allow_free_text:
        normalized_choices = _extract_example_choices(question)

    children = [
        {"type": "h2", "children": ["One quick thing"]},
        {"type": "p", "children": [question]},
    ]
    if normalized_choices:
        children.append({
            "type": "div",
            "props": {"layout": "row"},
            "children": [
                {"type": "button", "props": {"value": choice}, "children": [choice]}
                for choice in normalized_choices
            ],
        })
    if allow_free_text:
        children.extend([
            {"type": "label", "children": [
                "Or tell me in your own words",
                {"type": "textarea", "props": {"name": "answer", "placeholder": "Type your answer…", "rows": 3, "required": True}},
            ]},
            {
                "type": "div",
                "props": {"layout": "row"},
                "children": [
                    {"type": "button", "props": {"value": "submit"}, "children": ["Send answer"]},
                    {"type": "button", "props": {"value": "skip"}, "children": ["Skip"]},
                ],
            },
        ])

    response = jsx({"type": "section", "children": children}, title="Dione has a question")
    fields = response.get("fields", {}) if isinstance(response, dict) else {}
    action = response.get("action", "") if isinstance(response, dict) else ""
    answer = fields.get("answer", "").strip() if isinstance(fields, dict) and isinstance(fields.get("answer"), str) else ""
    if action == "skip":
        return {"ok": True, "question": question, "answer": "", "skipped": True, "answered_by": "skip"}
    if action == "submit":
        if not answer:
            return {"ok": False, "error": "The user submitted an empty answer."}
        return {"ok": True, "question": question, "answer": answer, "answered_by": "text"}
    if isinstance(action, str) and action.strip():
        return {"ok": True, "question": question, "answer": action.strip(), "answered_by": "choice"}
    return {"ok": False, "error": "The user did not choose an answer."}
