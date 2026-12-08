"""
Optional standalone Qwen3-TTS local GPU microservice for CeCortex.

Optimized for 6 GB NVIDIA GPUs (e.g. RTX 4050 Laptop GPU) using
Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice in bfloat16 + PyTorch SDPA (~2.0 GB VRAM),
with zero Windows flash-attn compilation required.

Expose OpenAI-compatible POST /v1/audio/speech on http://127.0.0.1:8880.
"""

from __future__ import annotations

import io
import os
from typing import Optional

import soundfile as sf
import torch
from fastapi import FastAPI, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel
from qwen_tts import Qwen3TTSModel

MODEL_ID = os.environ.get(
    "QWEN3_TTS_MODEL", "Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice"
)
CLONE_REF_WAV = os.environ.get("CECE_CLONE_REF_WAV", "").strip()
CLONE_REF_TEXT = os.environ.get("CECE_CLONE_REF_TEXT", "").strip()

app = FastAPI(title="CeCortex Qwen3-TTS Local Server")
_model: Optional[Qwen3TTSModel] = None


def get_model() -> Qwen3TTSModel:
    global _model
    if _model is None:
        device = "cuda:0" if torch.cuda.is_available() else "cpu"
        dtype = torch.bfloat16 if torch.cuda.is_available() else torch.float32
        _model = Qwen3TTSModel.from_pretrained(
            MODEL_ID,
            device_map=device,
            dtype=dtype,
            attn_implementation="sdpa",
        )
    return _model


class SpeechRequest(BaseModel):
    model: str = "qwen3-tts-0.6b"
    input: str
    voice: str = "Serena"
    language: str = "English"
    instruct: str = "Speak warmly and naturally like a helpful personal assistant."


@app.get("/health")
def health():
    return {
        "ok": True,
        "model": MODEL_ID,
        "cuda": torch.cuda.is_available(),
    }


@app.post("/v1/audio/speech")
def create_speech(req: SpeechRequest):
    text = req.input.strip()
    if not text:
        raise HTTPException(status_code=400, detail="input is required")

    model = get_model()
    if CLONE_REF_WAV and "Base" in MODEL_ID:
        wavs, sr = model.generate_voice_clone(
            text=text,
            language=req.language,
            ref_audio=CLONE_REF_WAV,
            ref_text=CLONE_REF_TEXT or None,
            x_vector_only_mode=not bool(CLONE_REF_TEXT),
        )
    else:
        wavs, sr = model.generate_custom_voice(
            text=text,
            language=req.language,
            speaker=req.voice or "Serena",
            instruct=req.instruct,
        )

    buf = io.BytesIO()
    sf.write(buf, wavs[0], sr, format="WAV")
    return Response(content=buf.getvalue(), media_type="audio/wav")


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=int(os.environ.get("PORT", "8880")))
