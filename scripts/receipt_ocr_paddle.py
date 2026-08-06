import argparse
import json
import os
import sys


def ensure_dependency(name: str):
    try:
        return __import__(name)
    except ModuleNotFoundError as error:
        raise RuntimeError(
            f"Missing Python dependency '{name}'. Install paddleocr and paddlepaddle in the OCR environment."
        ) from error


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Run PaddleOCR v5 mobile receipt OCR locally")
    parser.add_argument("--image", required=True, help="Absolute path to the receipt image")
    parser.add_argument("--lang", default="en", help="OCR language code")
    parser.add_argument("--det-model-name", default="PP-OCRv5_mobile_det", help="Detection model name")
    parser.add_argument("--rec-model-name", default="PP-OCRv5_mobile_rec", help="Recognition model name")
    parser.add_argument("--det-model-dir", default="", help="Optional local detection model directory")
    parser.add_argument("--rec-model-dir", default="", help="Optional local recognition model directory")
    parser.add_argument("--model-source", default="HuggingFace", help="Paddle model source")
    parser.add_argument("--device", default=os.getenv("PADDLEOCR_DEVICE", "cpu"), help="Execution device")
    parser.add_argument(
        "--enable-mkldnn",
        default=os.getenv("PADDLEOCR_ENABLE_MKLDNN", "false"),
        help="Enable Paddle MKLDNN acceleration (true/false)",
    )
    return parser


def parse_bool(value: str) -> bool:
    return str(value).strip().lower() in {"1", "true", "yes", "on"}


def normalize_result(first_result):
    if isinstance(first_result, dict):
        payload = first_result
    elif hasattr(first_result, "to_dict"):
        payload = first_result.to_dict()
    elif hasattr(first_result, "__dict__"):
        payload = dict(first_result.__dict__)
    else:
        payload = {}

    res = payload.get("res") if isinstance(payload.get("res"), dict) else payload

    texts = [str(value).strip() for value in res.get("rec_texts", []) if str(value).strip()]
    raw_text = "\n".join(texts).strip()

    scores = []
    for score in res.get("rec_scores", []):
        try:
            numeric = float(score)
        except (TypeError, ValueError):
            continue
        scores.append(numeric)

    confidence = round(sum(scores) / len(scores), 4) if scores else None
    return raw_text, confidence


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()

    if not os.path.exists(args.image):
        print(json.dumps({"error": f"Receipt image not found: {args.image}"}))
        return 1

    ensure_dependency("paddle")
    paddleocr_module = ensure_dependency("paddleocr")
    PaddleOCR = getattr(paddleocr_module, "PaddleOCR", None)
    if PaddleOCR is None:
        print(json.dumps({"error": "paddleocr.PaddleOCR is not available"}))
        return 1

    ocr_kwargs = {
        "lang": args.lang,
        "text_detection_model_name": args.det_model_name,
        "text_recognition_model_name": args.rec_model_name,
        "use_doc_orientation_classify": False,
        "use_doc_unwarping": False,
        "use_textline_orientation": False,
        "device": args.device,
        "enable_mkldnn": parse_bool(args.enable_mkldnn),
    }

    if args.det_model_dir:
        ocr_kwargs["text_detection_model_dir"] = args.det_model_dir
    if args.rec_model_dir:
        ocr_kwargs["text_recognition_model_dir"] = args.rec_model_dir
    if args.model_source:
        os.environ.setdefault("PADDLE_PDX_MODEL_SOURCE", args.model_source)

    try:
        ocr = PaddleOCR(**ocr_kwargs)
        result_iter = ocr.predict(args.image)
        first_result = next(iter(result_iter), None)
        if first_result is None:
            print(json.dumps({"error": "PaddleOCR returned no result"}))
            return 1

        raw_text, confidence = normalize_result(first_result)
        if not raw_text:
            print(json.dumps({"error": "PaddleOCR returned empty text"}))
            return 1

        print(
            json.dumps(
                {
                    "confidence": confidence,
                    "provider": "PADDLEOCR_V5_MOBILE_LOCAL",
                    "rawText": raw_text,
                }
            )
        )
        return 0
    except Exception as error:
        print(json.dumps({"error": str(error)}))
        return 1


if __name__ == "__main__":
    sys.exit(main())
