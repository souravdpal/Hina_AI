---
name: Image text recognition
description: Read printed or handwritten text from an image attached to the current chat using local OCR.
mode: all
---

Use this skill to extract text from images the user attached to the current message. It runs RapidOCR locally with small detection and recognition models, which are bundled with the package for faster startup. It reads only image attachments explicitly supplied by the chat server; it cannot access arbitrary paths. OCR is best for clear printed text and may make mistakes with handwriting, small text, glare, or low resolution.

## Function: extract_text_from_images
Extract recognized text from up to ten image attachments, loading the OCR engine once for the batch.

Arguments:
- `image_ids` (array of strings): uploaded image IDs shown in the current turn's attachment metadata.

Returns: an object with `ok` and `images` (`filename`, `text`, `count` per image), or `ok: false` with an error.

## Function: extract_text_from_image
Extract recognized text from one image attachment.

Arguments:
- `image_id` (string): the uploaded file ID shown in the current turn's attachment metadata.

Returns: an object with `ok`, `filename`, `text`, and `count` (recognized lines), or `ok: false` with an error.
