"""Local OCR for image attachments explicitly passed by Dione's skill bridge."""

import json
import os
from pathlib import Path


def _ocr_images(image_ids: list[str]) -> dict:
    """Recognize text in allowlisted image attachments using one OCR engine."""
    try:
        files = json.loads(os.environ.get("HINA_OCR_FILES_JSON", "[]"))
    except (TypeError, ValueError):
        return {"ok": False, "error": "The attachment list could not be read."}
    if not isinstance(files, list):
        return {"ok": False, "error": "The attachment list is invalid."}

    available = [
        item for item in files
        if isinstance(item, dict)
        and str(item.get("mimeType", "")).lower().startswith("image/")
        and Path(str(item.get("path", ""))).is_file()
    ]
    selected = []
    for image_id in image_ids[:10]:
        if not isinstance(image_id, str) or not image_id.strip():
            continue
        attachment = next(
            (item for item in files if isinstance(item, dict) and item.get("id") == image_id),
            None,
        )
        if attachment is None or not str(attachment.get("mimeType", "")).lower().startswith("image/"):
            continue
        image_path = Path(str(attachment.get("path", ""))).resolve()
        if image_path.is_file():
            selected.append((attachment, image_path))
    if not selected and len(available) == 1:
        # The bridge only supplies images attached to this user's current request.
        # If the model mistypes the sole image ID, reading that one allowlisted
        # attachment is safer and more useful than asking the user to upload again.
        attachment = available[0]
        selected.append((attachment, Path(str(attachment["path"])).resolve()))
    if not selected:
        return {"ok": False, "error": "No requested image attachments are available to OCR in this turn."}

    try:
        from rapidocr import ModelType, RapidOCR

        engine = RapidOCR(
            params={
                "Det.model_type": ModelType.SMALL,
                "Rec.model_type": ModelType.SMALL,
                "Global.text_score": 0.7,
                "Global.log_level": "warning",
            }
        )
    except ImportError:
        return {
            "ok": False,
            "error": "RapidOCR is not installed in Dione's Python environment. Install the project's requirements.txt.",
        }
    except Exception as error:
        return {"ok": False, "error": f"OCR failed: {type(error).__name__}: {str(error)[:300]}"}

    images = []
    for attachment, image_path in selected:
        try:
            result = engine(str(image_path))
            lines = [str(line).strip() for line in (getattr(result, "txts", None) or []) if str(line).strip()]
            text = "\n".join(lines)
            if len(text) > 8_000:
                text = text[:8_000] + "\n[OCR text truncated]"
            images.append({
                "filename": str(attachment.get("filename", "image"))[:180],
                "text": text,
                "count": len(lines),
            })
        except Exception as error:
            images.append({
                "filename": str(attachment.get("filename", "image"))[:180],
                "error": f"OCR failed: {type(error).__name__}: {str(error)[:300]}",
            })
    return {"ok": True, "images": images}


def extract_text_from_images(image_ids: list[str]) -> dict:
    """Recognize text in up to ten allowlisted image attachments in one OCR run."""
    if not isinstance(image_ids, list) or not image_ids:
        return {"ok": False, "error": "Provide one or more image attachment IDs."}
    return _ocr_images(image_ids)


def extract_text_from_image(image_id: str) -> dict:
    """Recognize text in one allowlisted image attachment using RapidOCR."""
    if not isinstance(image_id, str) or not image_id.strip():
        return {"ok": False, "error": "Provide an image attachment ID."}
    result = _ocr_images([image_id])
    if not result.get("ok"):
        return result
    image = (result.get("images") or [{}])[0]
    return {"ok": "error" not in image, **image}
