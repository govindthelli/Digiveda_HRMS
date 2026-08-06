#!/usr/bin/env python3
import argparse
import json
import os
import sys


def build_prompt(payload: dict) -> str:
    system_prompt = str(payload.get("systemPrompt") or "").strip()
    user_prompt = str(payload.get("userPrompt") or "").strip()
    prompt_parts = []
    if system_prompt:
        prompt_parts.append(f"<|system|>\n{system_prompt}")
    if user_prompt:
        prompt_parts.append(f"<|user|>\n{user_prompt}")
    prompt_parts.append("<|assistant|>")
    return "\n".join(prompt_parts)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model-id", required=True)
    parser.add_argument("--model-path", default="")
    parser.add_argument("--max-new-tokens", type=int, default=1024)
    parser.add_argument("--temperature", type=float, default=0.2)
    args = parser.parse_args()

    try:
      from transformers import AutoModelForCausalLM, AutoTokenizer
      import torch
    except Exception as exc:  # pragma: no cover
      sys.stderr.write(f"Missing generation dependencies: {exc}\n")
      return 1

    raw_stdin = sys.stdin.read().strip()
    if not raw_stdin:
      sys.stderr.write("Missing stdin payload\n")
      return 1

    try:
      payload = json.loads(raw_stdin)
    except json.JSONDecodeError as exc:
      sys.stderr.write(f"Invalid JSON payload: {exc}\n")
      return 1

    model_source = args.model_path.strip() or args.model_id.strip()
    local_only = os.environ.get("LETTER_FORM_AI_ALLOW_REMOTE", "").strip().lower() not in {"1", "true", "yes"}
    device = "cuda" if torch.cuda.is_available() else "cpu"
    dtype = torch.float16 if device == "cuda" else torch.float32

    tokenizer = AutoTokenizer.from_pretrained(
      model_source,
      local_files_only=local_only,
      trust_remote_code=False,
    )
    model = AutoModelForCausalLM.from_pretrained(
      model_source,
      local_files_only=local_only,
      trust_remote_code=False,
      torch_dtype=dtype,
      low_cpu_mem_usage=True,
    )
    model.to(device)
    model.eval()

    prompt = build_prompt(payload)
    encoded = tokenizer(prompt, return_tensors="pt")
    encoded = {key: value.to(device) for key, value in encoded.items()}

    with torch.no_grad():
      output = model.generate(
        **encoded,
        max_new_tokens=max(128, args.max_new_tokens),
        do_sample=args.temperature > 0,
        temperature=max(0.0, args.temperature),
        pad_token_id=tokenizer.eos_token_id,
      )

    generated_tokens = output[0][encoded["input_ids"].shape[1]:]
    generated_text = tokenizer.decode(generated_tokens, skip_special_tokens=True).strip()
    sys.stdout.write(generated_text)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
