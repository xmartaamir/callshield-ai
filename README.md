# CallShield AI — Enterprise Voice Fraud Defense

Real-time deepfake-voice & vishing (voice phishing) defense: scan a voice
note or call recording before you trust it. Six agents each do one job —
Acoustic, Semantic, Caller ID, Policy, Alert, Voiceprint.

## Run it
```bash
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
# open http://localhost:8000
```
Or open `index.html` directly / deploy the folder to GitHub Pages — the
scanner runs fully in the browser (audio never leaves the device).

## What works today (MVP/pilot)
- **Voice-note scanner**: upload / record / demo audio, analysed in-browser
  (WebAudio) or via `POST /v1/voice-notes/analyze`. Zero raw-audio retention.
- **Acoustic indicators**: pitch stability, pause regularity, silence/clipping
  patterns — synthetic voices are often *too steady*.
- **Semantic vishing engine**: OTP requests, urgency, secrecy, gift-card /
  crypto rails, remote-access, bank impersonation, family-emergency scripts.
- **Caller reputation**: spoofing patterns (withheld ID, repeated/sequential
  digits, premium-rate prefixes).
- **Risk fusion + policy**: ALLOW / SOFT_WARN / STEP_UP_AUTH / HOLD_TRANSFER
  with hysteresis for streaming chunks (`POST /v1/policies/evaluate`).
- **Tiers**: Free (scanner) · Basic (+caller reputation) · Standard
  (+semantic, history, report) · Premium (+live streaming, policy engine,
  voiceprint guard, step-up auth). Paid tiers locked, no fake checkout.
- Login/signup (demo account stored only in the browser, SHA-256 hashed),
  scan history, downloadable report, shareable family warning.

## Honest limits
This is a **heuristic indicator engine, not a trained/certified deepfake
detector**. It cannot prove a voice is cloned; it surfaces risk signals and
safe next steps. Production accuracy needs a trained anti-spoofing model,
telephony media taps (SIP/WebRTC/Twilio), STIR/SHAKEN verification and
compliance review — see `ARCHITECTURE.md` for the full enterprise blueprint,
latency budget, threat model and evaluation plan.

## Tests
```bash
python -m pytest tests -q   # 25 tests: engine, fusion, policy, tiers, API
```
