# Local Open-Source Voice Engines for Cece (Voicebox & Qwen3-TTS)

Cece supports **4 Neural Voice backends** out of the box from `apps/web/src/app/api/cece/tts/route.ts`:

1. **Voicebox (`http://127.0.0.1:17493`)** — *Recommended for Windows + RTX 4050 6 GB GPU*
   - Open-source local AI voice studio ([jamiepine/voicebox](https://github.com/jamiepine/voicebox) / [voicebox.sh](https://voicebox.sh)) wrapping **Qwen3-TTS (0.6B/1.7B)**, **Kokoro (82M)**, **LuxTTS (~1 GB VRAM)**, and **Chatterbox Turbo (350M)** with 1-click Windows CUDA setup and 3-second voice cloning.
   - Install and launch Voicebox, create or clone a voice profile (e.g. `Cece`), and Cece automatically discovers it on `http://127.0.0.1:17493/profiles` and speaks via `POST http://127.0.0.1:17493/v1/audio/speech`.

2. **OpenAI Neural TTS (`gpt-4o-mini-tts`)**
   - Uses your `OPENAI_API_KEY` (`coral`, `sage`, `nova`, `shimmer`, `ash`) with natural-language tone instructions.

3. **Standalone Qwen3-TTS (`http://127.0.0.1:8880`)**
   - Run `server.py` directly on your RTX 4050 6 GB GPU (`~2.0 GB` VRAM in `bfloat16` + PyTorch `sdpa`):
     ```powershell
     python -m venv .venv
     .\.venv\Scripts\Activate.ps1
     pip install -U qwen-tts fastapi uvicorn soundfile
     python server.py
     ```

4. **Edge Neural HD (`edge-tts-universal`)**
   - Zero-key studio neural voice (`en-US-AvaMultilingualNeural`, `en-US-EmmaMultilingualNeural`, `en-US-AriaNeural`) active immediately with zero setup.
