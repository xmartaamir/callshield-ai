"""CallShield AI analysis engine.

Honest scope: this is a heuristic acoustic + semantic risk engine, NOT a
trained/certified deepfake detector. It surfaces indicators (unnaturally
stable pitch, flat spectrum, regular pauses, coercion language, caller-ID
patterns) and fuses them into a risk score with plain-language reasons.
Production deepfake classification requires a trained anti-spoofing model
(see ARCHITECTURE.md); this engine is the working MVP/pilot core.
"""
from __future__ import annotations
import math, re
from dataclasses import dataclass, field

TIERS = {
    "free":     {"label": "Free",     "features": ["voice_note_scanner"], "voice_notes_month": 10, "live_minutes_month": 0},
    "basic":    {"label": "Basic",    "features": ["voice_note_scanner", "caller_reputation"], "voice_notes_month": 100, "live_minutes_month": 30},
    "standard": {"label": "Standard", "features": ["voice_note_scanner", "caller_reputation", "semantic_engine", "history", "report"], "voice_notes_month": 1000, "live_minutes_month": 10000},
    "premium":  {"label": "Premium",  "features": ["voice_note_scanner", "caller_reputation", "semantic_engine", "history", "report", "live_streaming", "policy_engine", "voiceprint_guard", "step_up_auth"], "voice_notes_month": -1, "live_minutes_month": -1},
}

def entitlements(tier: str) -> dict:
    return TIERS.get((tier or "free").lower(), TIERS["free"])

def has_feature(tier: str, feature: str) -> bool:
    return feature in entitlements(tier)["features"]

# ---------------- Semantic vishing engine ----------------
SEMANTIC_RULES = [
    (r"\botp\b|one[- ]time (code|password)|verification code", 32, "Asks for an OTP / verification code — banks never ask for this"),
    (r"wire transfer|bank transfer|send (the )?money|transfer (now|immediately|today)", 24, "Pressures you to transfer money"),
    (r"gift cards?|itunes|steam cards?|crypto|bitcoin|usdt", 22, "Asks for gift cards / crypto payment — classic scam rail"),
    (r"urgent|immediately|right now|within \d+ minutes|account (will be|is being) (blocked|frozen|suspended|closed)", 16, "Urgency / account-block threat to stop you thinking"),
    (r"do not (tell|inform)|keep (this|it) secret|don't call (the bank|anyone|back)", 22, "Secrecy instruction — isolating you from help"),
    (r"i am calling from (the )?bank|bank security( team| department)?|fraud department", 12, "Claims to be bank security — verify on the official number"),
    (r"install (anydesk|teamviewer|this app)|remote access|share your screen", 24, "Wants remote access to your phone/computer"),
    (r"password|pin code|card number|cvv|account number", 20, "Asks for password / PIN / card details"),
    (r"police|arrest|legal action|court|warrant", 14, "Threatens police / legal action"),
    (r"mum|mom|dad|son|daughter|grandma|grandpa|it's me|i('m| am) in trouble|accident|hospital|bail", 10, "Family-emergency framing — a common voice-clone script"),
    (r"prize|won|lottery|reward|refund (is )?pending|claim (your|the)", 14, "Prize / refund bait"),
    (r"click (the|this) link|open the link|sms i sent", 16, "Pushes you to click a link"),
]

def semantic_score(text: str) -> dict:
    t = (text or "").lower()
    if not t.strip():
        return {"score": 0, "flags": [], "available": False}
    score, flags = 0, []
    for pattern, weight, label in SEMANTIC_RULES:
        if re.search(pattern, t):
            score += weight; flags.append(label)
    return {"score": min(100, score), "flags": flags, "available": True}

# ---------------- Caller reputation ----------------
KNOWN_SCAM_PREFIXES = ("+1900", "0900", "+44870")  # premium-rate style prefixes (demo list)

def caller_score(number: str) -> dict:
    raw = (number or "").strip()
    if not raw:
        return {"score": 0, "flags": [], "available": False}
    digits = re.sub(r"\D", "", raw)
    score, flags = 0, []
    if raw.startswith(KNOWN_SCAM_PREFIXES):
        score += 45; flags.append("Premium-rate / high-risk number prefix")
    if len(digits) < 7 and raw.lower() not in ("unknown","private","withheld","no caller id"):
        score += 30; flags.append("Unusually short caller number — possible spoofing")
    if len(set(digits)) <= 2 and len(digits) >= 7:
        score += 35; flags.append("Repeated-digit number pattern — likely spoofed")
    if digits.startswith("000") or digits.startswith("12345"):
        score += 30; flags.append("Sequential / placeholder number pattern")
    if raw.lower() in ("unknown", "private", "withheld", "no caller id"):
        score += 25; flags.append("Withheld caller ID")
    return {"score": min(100, score), "flags": flags, "available": True}

# ---------------- Acoustic indicators ----------------
def _autocorr_pitch(frame, sr):
    """Rough F0 estimate for one frame; returns Hz or None."""
    n = len(frame)
    if n < 64: return None
    mean = sum(frame) / n
    x = [v - mean for v in frame]
    energy = sum(v * v for v in x)
    if energy < 1e-6: return None
    min_lag, max_lag = max(2, int(sr / 400)), min(n - 1, int(sr / 70))
    best_lag, best_val = None, 0.0
    for lag in range(min_lag, max_lag):
        s = 0.0
        for i in range(0, n - lag, 2):
            s += x[i] * x[i + lag]
        if s > best_val:
            best_val, best_lag = s, lag
    if best_lag is None or best_val / energy < 0.35:
        return None
    return sr / best_lag

def acoustic_features(samples, sr: int) -> dict:
    """samples: sequence of floats in [-1, 1], mono."""
    if not samples or sr <= 0:
        return {"available": False, "score": 0, "flags": ["No audio to analyse"], "features": {}}
    n = len(samples)
    duration = n / sr
    rms = math.sqrt(sum(v * v for v in samples) / n)
    peak = max(abs(v) for v in samples)
    clipping = sum(1 for v in samples if abs(v) > 0.99) / n
    silence = sum(1 for v in samples if abs(v) < 0.01) / n
    zcr = sum(1 for i in range(1, n) if (samples[i] >= 0) != (samples[i - 1] >= 0)) / max(1, n - 1)

    # Pitch track over 60ms frames
    frame_len = max(256, int(sr * 0.06))
    pitches = []
    for start in range(0, n - frame_len, frame_len):
        p = _autocorr_pitch(samples[start:start + frame_len], sr)
        if p: pitches.append(p)
    pitch_cv = 0.0
    if len(pitches) >= 4:
        m = sum(pitches) / len(pitches)
        sd = math.sqrt(sum((p - m) ** 2 for p in pitches) / len(pitches))
        pitch_cv = sd / m if m else 0.0

    # Pause regularity: lengths of silent runs
    pauses, run = [], 0
    for v in samples[::max(1, sr // 1000)]:
        if abs(v) < 0.01: run += 1
        elif run: pauses.append(run); run = 0
    pause_cv = 0.0
    long_pauses = [p for p in pauses if p > 80]
    if len(long_pauses) >= 3:
        m = sum(long_pauses) / len(long_pauses)
        sd = math.sqrt(sum((p - m) ** 2 for p in long_pauses) / len(long_pauses))
        pause_cv = sd / m if m else 0.0

    # Spectral flatness on a middle window (numpy if present, else skip)
    flatness = None
    try:
        import numpy as np
        seg = np.asarray(samples[:min(n, sr * 2)], dtype=float)
        if len(seg) >= 1024:
            mag = np.abs(np.fft.rfft(seg * np.hanning(len(seg)))) + 1e-12
            flatness = float(np.exp(np.mean(np.log(mag))) / np.mean(mag))
    except Exception:
        flatness = None

    score, flags = 0, []
    if len(pitches) >= 4 and pitch_cv < 0.03:
        score += 30; flags.append(f"Unnaturally stable pitch (variation {pitch_cv*100:.1f}%) — synthetic voices often sound too steady")
    elif len(pitches) >= 4 and pitch_cv < 0.06:
        score += 15; flags.append(f"Low pitch variation ({pitch_cv*100:.1f}%)")
    if flatness is not None and flatness > 0.45:
        score += 18; flags.append("Flat, noisy spectrum — possible vocoder / re-recording artefact")
    if len(long_pauses) >= 3 and pause_cv < 0.15:
        score += 16; flags.append("Machine-regular pauses between phrases")
    if silence > 0.55:
        score += 8; flags.append("Very high silence ratio — edited / generated audio pattern")
    if clipping > 0.01:
        score += 8; flags.append("Audio clipping detected — re-recorded or processed source")
    if duration < 1.0:
        flags.append("Very short clip — result is low-confidence")
    if not flags:
        flags.append("No strong synthetic-voice indicators found in this clip")

    return {
        "available": True, "score": min(100, score), "flags": flags,
        "features": {
            "duration_s": round(duration, 2), "sample_rate": sr,
            "rms": round(rms, 4), "peak": round(peak, 3),
            "silence_ratio": round(silence, 3), "clipping_ratio": round(clipping, 4),
            "zero_crossing_rate": round(zcr, 4),
            "pitch_frames": len(pitches), "pitch_variation": round(pitch_cv, 4),
            "spectral_flatness": None if flatness is None else round(flatness, 3),
        },
    }

# ---------------- Fusion + policy ----------------
def fuse(acoustic: dict, semantic: dict, caller: dict) -> dict:
    parts, weights = [], []
    if acoustic.get("available"): parts.append(acoustic["score"]); weights.append(0.45)
    if semantic.get("available"): parts.append(semantic["score"]); weights.append(0.40)
    if caller.get("available"): parts.append(caller["score"]); weights.append(0.15)
    if not parts:
        return {"risk_score": 0, "verdict": "UNKNOWN", "action": "SOFT_WARN"}
    risk = round(sum(p * w for p, w in zip(parts, weights)) / sum(weights))
    # A single very strong signal must not be averaged away.
    risk = max(risk, round(0.85 * max(parts)))
    if risk >= 70: verdict, action = "HIGH", "HOLD_TRANSFER"
    elif risk >= 40: verdict, action = "MEDIUM", "STEP_UP_AUTH"
    elif risk >= 20: verdict, action = "LOW-MEDIUM", "SOFT_WARN"
    else: verdict, action = "LOW", "ALLOW"
    return {"risk_score": int(min(100, risk)), "verdict": verdict, "action": action}

@dataclass
class PolicyState:
    """Hysteresis so live alerts do not flicker between chunks."""
    level: str = "ALLOW"
    history: list = field(default_factory=list)
    def update(self, risk: int) -> str:
        self.history.append(risk)
        smooth = round(sum(self.history[-3:]) / len(self.history[-3:]))
        if smooth >= 70: self.level = "HOLD_TRANSFER"
        elif smooth >= 40 and self.level != "HOLD_TRANSFER": self.level = "STEP_UP_AUTH"
        elif smooth >= 20 and self.level == "ALLOW": self.level = "SOFT_WARN"
        elif smooth < 15: self.level = "ALLOW"
        return self.level

SAFE_STEPS = [
    "Hang up. Do not press any key and do not call back the same number.",
    "Call the organisation yourself on its official number (card / official website).",
    "Never share OTP, PIN, password or card details — no real bank asks for them.",
    "If it claims to be family in trouble, call that family member on their known number first.",
    "Report the number to your bank / carrier and keep the recording as evidence.",
]

def analyze(samples, sr, transcript="", caller_number="", tier="free") -> dict:
    tier = (tier or "free").lower()
    acoustic = acoustic_features(samples, sr)
    semantic = semantic_score(transcript) if has_feature(tier, "semantic_engine") else {"score": 0, "flags": [], "available": False, "locked": True}
    caller = caller_score(caller_number) if has_feature(tier, "caller_reputation") else {"score": 0, "flags": [], "available": False, "locked": True}
    fused = fuse(acoustic, semantic, caller)
    return {
        "tier": tier, **fused,
        "acoustic": acoustic, "semantic": semantic, "caller": caller,
        "safe_steps": SAFE_STEPS,
        "honest_limit": "Heuristic indicators only — not a certified deepfake verdict. Always verify on an official number.",
    }
