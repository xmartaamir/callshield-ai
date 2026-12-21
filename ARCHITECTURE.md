# CallShield AI — Enterprise Architecture Blueprint

## System diagram (tier-based routing)
```mermaid
flowchart LR
  A[Live call: SIP / WebRTC / Twilio tap] --> G[Media Gateway<br/>VAD, diarization, 16kHz PCM]
  B[Voice note: WhatsApp / Slack / email] --> G
  G --> E{Entitlement Gatekeeper<br/>Redis / OPA}
  E -->|Basic| T1[Acoustic engine<br/>lightweight classifier]
  E -->|Standard| T1
  E -->|Standard| T2[Semantic engine<br/>streaming ASR + coercion]
  E -->|Premium| T3[GPU fast path<br/>TensorRT anti-spoofing]
  E -->|Premium| VP[Voiceprint guard<br/>opt-in executives]
  T1 --> F[Risk Fusion + Policy<br/>hysteresis state machine]
  T2 --> F
  T3 --> F
  VP --> F
  ID[STIR/SHAKEN + carrier reputation] --> F
  F -->|ALLOW / SOFT_WARN| HUD[Agent HUD]
  F -->|STEP_UP_AUTH| AUTH[FIDO2 / passkey push]
  F -->|HOLD_TRANSFER / AUTO_TERMINATE| PBX[Telephony action]
  F --> BUS[Kafka/NATS telemetry] --> SIEM[SIEM/SOAR, Slack, CRM]
```

## Latency budget (per 250 ms chunk, Standard/Premium target <300 ms p95)
| Stage | Budget |
|---|---|
| Chunk accumulation | 250 ms window, decision every 250 ms (pipelined) |
| Network to edge inference | 20–40 ms |
| Acoustic inference (ONNX/TensorRT) | 15–40 ms |
| ASR partial + semantic rules | 60–120 ms (async, Tier-2) |
| Fusion + policy | <5 ms |
| **Fast-path verdict** | **~60–90 ms after chunk close** |

MVP today: whole-clip analysis in browser / FastAPI, measured latency shown
in the UI. The streaming numbers above are the production design target, not
a claim about this pilot.

## ML / signal-processing spec (production)
- Features: log-mel spectrogram, LFCC, pitch/jitter/shimmer, pause structure.
- Model: AASIST / RawNet-style anti-spoofing, ONNX → TensorRT, temperature
  scaling calibration, per-codec (G.711/AMR/Opus) augmentation.
- Adversarial plan: re-recording, pitch-shift, prosody cloning, multilingual
  accents, packet-loss simulation; quarterly red-team vishing suite.
- Metrics: EER, minDCF, TPR @ 0.1% FPR, p95 latency, MTTD, drift triggers.

## API contracts
- `POST /v1/voice-notes/analyze` (multipart: file, transcript, caller_number, tier)
- `POST /v1/policies/evaluate` `{risk_scores:[...]}` → hysteresis actions
- `GET /v1/tiers`, `GET /v1/tenants/{id}/entitlements?tier=`
- Production adds: WebSocket chunk streaming, webhook alert payloads
  `{tenant, call_id, risk, verdict, action, reasons[], ts}`.

## Security & governance (STRIDE summary)
- Spoofing: STIR/SHAKEN attestation + voiceprint guard (Premium, opt-in).
- Tampering: signed models, immutable audit logs, BYOK/KMS.
- Repudiation: metadata-only audit trail, false-positive appeal workflow.
- Information disclosure: zero raw-audio retention by default, tenant
  isolation, RBAC/ABAC, SSO SAML/OIDC, SCIM (Premium).
- DoS: per-tenant rate limits, KEDA autoscaling, circuit breakers,
  fail-open (Basic) vs fail-closed (Premium finance) policy choice.
- Elevation: entitlement checks server-side on every pipeline route.

## Deployment & scaling
MVP: single FastAPI service + static UI (this repo, docker-compose).
Scale-out: Kubernetes, GPU inference pools (Triton), Kafka telemetry,
Prometheus/OpenTelemetry, SLOs per tier (99.9% Standard / 99.99% Premium).

## Failure modes (honest)
Poor cellular audio, a legitimate executive with laryngitis, heavy accents
and background noise all raise false positives — hence SOFT_WARN and
step-up verification instead of silent blocking, and "verify on an official
number" as the universal safe step.

## Gaps completed (19 Dec 2026)
- Free tier added: Free 1 feature, Basic 2, Standard 3, Premium (top) all features.
- Exactly six agents, one job each, matching the approved 6-agent thumbnail: Voice Analysis, Deepfake Detection, Risk Scoring, Call Monitoring, Alert Response, Report Agent. No extra humans.
- Agents walk human-like to their desks during a scan, work, then sit at the desk with DONE status (hero floor + agent cards).
- Honest limit: browser heuristic acoustic indicators (pitch steadiness, pause regularity, silence, clipping) + scam-script/caller-ID analysis. Not a certified deepfake model; enterprise telephony/STIR-SHAKEN/voiceprint are Premium roadmap, locked, no fake checkout.
- Zero raw-audio retention: analysis in browser, demo account local only.
