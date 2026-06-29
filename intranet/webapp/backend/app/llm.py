"""
llm.py — DeepSeek client (OpenAI-compatible Chat Completions).

DeepSeek exposes an OpenAI-compatible REST API, so we talk to it with plain
HTTP via httpx — no vendor SDK needed, and the same code would work against any
OpenAI-compatible endpoint by changing DEEPSEEK_BASE_URL.

Env vars:
  DEEPSEEK_API_KEY   (required)  your key
  DEEPSEEK_BASE_URL  (optional)  default https://api.deepseek.com
  DEEPSEEK_MODEL     (optional)  default "deepseek-chat"
                                 Set this to your exact model string — e.g. the
                                 "v4 flash" model id from DeepSeek's docs.
"""
import json
import os

import httpx

BASE_URL = (os.environ.get("DEEPSEEK_BASE_URL", "").strip() or "https://api.deepseek.com").rstrip("/")
# Empty/unset env falls back to the Flash model (env wins when set non-empty).
MODEL = os.environ.get("DEEPSEEK_MODEL", "").strip() or "deepseek-v4-flash"
API_KEY = os.environ.get("DEEPSEEK_API_KEY", "")
MAX_OUTPUT_TOKENS = int(os.environ.get("MAX_OUTPUT_TOKENS", "500"))

TIMEOUT = httpx.Timeout(120.0, connect=10.0)


def is_configured() -> bool:
    return bool(API_KEY)


async def stream_chat(messages: list):
    """
    Yield response text chunks as they arrive.

    `messages` is a list of {"role": "system"|"user"|"assistant", "content": str}.
    Raises RuntimeError with a readable message on configuration/HTTP errors so
    the caller can surface it to the UI.
    """
    if not API_KEY:
        raise RuntimeError(
            "DEEPSEEK_API_KEY is not set on the server. Add it as a secret/env var."
        )

    payload = {
        "model": MODEL,
        "messages": messages,
        "stream": True,
        "temperature": 0.3,
        "max_tokens": MAX_OUTPUT_TOKENS,
    }
    headers = {
        "Authorization": f"Bearer {API_KEY}",
        "Content-Type": "application/json",
    }
    url = f"{BASE_URL}/chat/completions"

    async with httpx.AsyncClient(timeout=TIMEOUT) as client:
        async with client.stream("POST", url, json=payload, headers=headers) as resp:
            if resp.status_code >= 400:
                body = (await resp.aread()).decode("utf-8", "replace")
                raise RuntimeError(f"DeepSeek API error {resp.status_code}: {body[:500]}")
            async for line in resp.aiter_lines():
                if not line or not line.startswith("data:"):
                    continue
                data = line[len("data:"):].strip()
                if data == "[DONE]":
                    break
                try:
                    obj = json.loads(data)
                except json.JSONDecodeError:
                    continue
                choices = obj.get("choices") or []
                if not choices:
                    continue
                delta = choices[0].get("delta") or {}
                piece = delta.get("content")
                if piece:
                    yield piece


async def complete_chat(messages: list) -> str:
    """Non-streaming convenience wrapper that accumulates the full reply."""
    out = []
    async for piece in stream_chat(messages):
        out.append(piece)
    return "".join(out)
