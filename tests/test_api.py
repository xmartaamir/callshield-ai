import io, math, os, struct, sys, wave
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from fastapi.testclient import TestClient
from app.main import app
client=TestClient(app)

def wav_bytes(freq=150,sr=16000,dur=3.0):
    buf=io.BytesIO()
    with wave.open(buf,"wb") as w:
        w.setnchannels(1);w.setsampwidth(2);w.setframerate(sr)
        frames=b"".join(struct.pack("<h",int(12000*math.sin(2*math.pi*freq*i/sr))) if (i/sr)%1<0.72 else struct.pack("<h",0) for i in range(int(sr*dur)))
        w.writeframes(frames)
    return buf.getvalue()

def test_health(): assert client.get("/health").json()["status"]=="ok"
def test_home(): assert "CALLSHIELD" in client.get("/").text
def test_tiers(): assert set(client.get("/v1/tiers").json())=={"free","basic","standard","premium"}
def test_entitlements():
    r=client.get("/v1/tenants/acme/entitlements?tier=premium").json()
    assert "voiceprint_guard" in r["features"]
def test_analyze_voice_note():
    r=client.post("/v1/voice-notes/analyze",files={"file":("note.wav",wav_bytes(),"audio/wav")},
                  data={"transcript":"share the OTP immediately, account will be blocked","caller_number":"Unknown","tier":"standard"})
    body=r.json(); assert r.status_code==200 and body["verdict"] in ("HIGH","MEDIUM") and "latency_ms" in body
def test_policy_evaluate():
    r=client.post("/v1/policies/evaluate",json={"risk_scores":[10,50,85,85]})
    assert r.json()["final_action"]=="HOLD_TRANSFER"
def test_policy_invalid():
    assert client.post("/v1/policies/evaluate",json={"risk_scores":[999]}).status_code==422
