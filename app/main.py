"""CallShield AI FastAPI service (MVP/pilot).

Zero raw-audio retention: uploaded audio is decoded in memory / temp file,
analysed, and discarded. Nothing is stored by this service.
"""
from __future__ import annotations
import io, os, subprocess, tempfile, time, wave
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from .engine import TIERS, PolicyState, analyze, entitlements

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
app = FastAPI(title="CallShield AI", version="1.0.0")
app.mount("/static", StaticFiles(directory=os.path.join(ROOT, "static")), name="static")

@app.get("/")
def home():
    return FileResponse(os.path.join(ROOT, "index.html"))

@app.get("/health")
def health():
    return {"status": "ok", "service": "callshield-ai", "retention": "zero raw-audio retention"}

@app.get("/v1/tiers")
def tiers():
    return TIERS

@app.get("/v1/tenants/{tenant_id}/entitlements")
def tenant_entitlements(tenant_id: str, tier: str = "free"):
    return {"tenant_id": tenant_id, "tier": tier, **entitlements(tier)}

def _decode_wav(data: bytes):
    with wave.open(io.BytesIO(data), "rb") as w:
        sr, ch, width, frames = w.getframerate(), w.getnchannels(), w.getsampwidth(), w.readframes(w.getnframes())
    if width != 2:
        raise HTTPException(415, "Only 16-bit WAV is decoded natively; other formats need ffmpeg on the server")
    import struct
    ints = struct.unpack("<%dh" % (len(frames) // 2), frames)
    if ch > 1:
        ints = tuple(int(sum(ints[i:i + ch]) / ch) for i in range(0, len(ints), ch))
    return [v / 32768.0 for v in ints], sr

def _decode_any(data: bytes, filename: str):
    if filename.lower().endswith(".wav"):
        return _decode_wav(data)
    # MP3/OGG/Opus/M4A via ffmpeg if present; honest 415 otherwise.
    with tempfile.TemporaryDirectory() as td:
        src = os.path.join(td, "in" + os.path.splitext(filename)[1])
        dst = os.path.join(td, "out.wav")
        open(src, "wb").write(data)
        r = subprocess.run(["ffmpeg", "-y", "-i", src, "-ac", "1", "-ar", "16000", dst],
                           capture_output=True, timeout=60)
        if r.returncode != 0 or not os.path.exists(dst):
            raise HTTPException(415, "Could not decode this audio format on the server — try WAV/MP3/OGG")
        return _decode_wav(open(dst, "rb").read())

@app.post("/v1/voice-notes/analyze")
async def analyze_voice_note(file: UploadFile = File(...), transcript: str = Form(""),
                             caller_number: str = Form(""), tier: str = Form("free")):
    started = time.perf_counter()
    data = await file.read()
    if len(data) > 25 * 1024 * 1024:
        raise HTTPException(413, "Audio file too large (max 25 MB)")
    samples, sr = _decode_any(data, file.filename or "audio.wav")
    result = analyze(samples, sr, transcript, caller_number, tier)
    result["latency_ms"] = round((time.perf_counter() - started) * 1000, 1)
    return JSONResponse(result)

@app.post("/v1/policies/evaluate")
def evaluate_policy(payload: dict):
    """Streaming-chunk policy with hysteresis. payload: {risk_scores:[...]}"""
    scores = payload.get("risk_scores") or []
    if not scores or not all(isinstance(s, (int, float)) and 0 <= s <= 100 for s in scores):
        raise HTTPException(422, "risk_scores must be a non-empty list of numbers 0-100")
    state = PolicyState()
    actions = [state.update(int(s)) for s in scores]
    return {"actions": actions, "final_action": actions[-1]}
