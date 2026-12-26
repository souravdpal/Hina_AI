---
name: Question
description: Ask the user one focused clarification in an interactive chat card when an important missing detail prevents a useful next step.
mode: all
---

Use this skill only when a missing preference, constraint, or fact would materially change the answer or action. Ask one concise question and include up to six clear choices when they make answering quicker. Keep free text enabled when the user may need nuance. Do not ask for information already present in the current conversation, and do not use this for routine small ambiguities that can be handled with a sensible assumption.

The function sends a safe interactive JSX-style card into the current chat and waits for the user's click or text response. The answer returns to the function, then to Dione's model turn, so continue from it in the same conversation.

## Function: ask_user
Ask one important clarification in an interactive card, optionally offering choices and free text. Wait for the user's answer and return it so Dione can continue.

Arguments:
- `question` (string, required): one focused question for the user.
- `choices` (array of strings, optional): up to six concise options.
- `allow_free_text` (boolean, optional): allow an answer in the user's own words. Defaults to true.

Returns: the question and the user's answer, with `answered_by` set to `choice` or `text`.
