import math, sys, os
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from app.engine import (PolicyState, acoustic_features, analyze, caller_score,
                        entitlements, fuse, has_feature, semantic_score)

def tone(freq=150, sr=16000, dur=4.0, vary=False):
    out=[]
    for i in range(int(sr*dur)):
        t=i/sr
        if (t%1.0)>=0.72: out.append(0.0); continue
        f=freq+(55*math.sin(2*math.pi*0.7*t) if vary else 0)
        out.append(0.42*math.sin(2*math.pi*f*t)+0.18*math.sin(2*math.pi*f*2*t))
    return out

def test_semantic_bank_otp_scam_high():
    r=semantic_score("I am calling from bank security, account will be blocked immediately, share the OTP, do not tell anyone")
    assert r["score"]>=70 and len(r["flags"])>=4

def test_semantic_normal_low():
    assert semantic_score("Hi, confirming your appointment tomorrow at ten")["score"]==0

def test_semantic_empty_unavailable():
    assert semantic_score("")["available"] is False

def test_semantic_gift_card():
    assert semantic_score("Pay with gift cards right now")["score"]>=35

def test_caller_unknown():
    assert caller_score("Unknown")["score"]>=25

def test_caller_repeated_digits():
    assert caller_score("+1111111111")["score"]>=35

def test_caller_normal():
    assert caller_score("+92 321 4567890")["score"]==0

def test_acoustic_stable_pitch_flagged():
    r=acoustic_features(tone(vary=False),16000)
    assert r["available"] and r["score"]>=30

def test_acoustic_varied_pitch_lower():
    stable=acoustic_features(tone(vary=False),16000)["score"]
    varied=acoustic_features(tone(vary=True),16000)["score"]
    assert varied<stable

def test_acoustic_empty():
    assert acoustic_features([],16000)["available"] is False

def test_acoustic_features_present():
    f=acoustic_features(tone(),16000)["features"]
    assert f["duration_s"]==4.0 and f["pitch_frames"]>10

def test_fuse_high():
    r=fuse({"available":True,"score":60},{"available":True,"score":90},{"available":True,"score":25})
    assert r["verdict"]=="HIGH" and r["action"]=="HOLD_TRANSFER"

def test_fuse_low():
    r=fuse({"available":True,"score":0},{"available":True,"score":0},{"available":True,"score":0})
    assert r["verdict"]=="LOW" and r["action"]=="ALLOW"

def test_fuse_single_strong_signal_not_averaged_away():
    r=fuse({"available":True,"score":0},{"available":True,"score":100},{"available":False,"score":0})
    assert r["risk_score"]>=70

def test_policy_hysteresis_no_flicker():
    s=PolicyState(); actions=[s.update(x) for x in [80,80,10,10,10]]
    assert actions[1]=="HOLD_TRANSFER" and actions[-1]=="ALLOW"

def test_tier_gating():
    assert has_feature("free","voice_note_scanner")
    assert not has_feature("free","semantic_engine")
    assert has_feature("standard","semantic_engine")
    assert has_feature("premium","voiceprint_guard")
    assert entitlements("bogus")["label"]=="Free"

def test_analyze_free_locks_semantic():
    r=analyze(tone(),16000,"share the OTP immediately","Unknown","free")
    assert r["semantic"].get("locked") and r["caller"].get("locked")

def test_analyze_standard_full_scam():
    r=analyze(tone(),16000,"bank security account will be blocked share OTP do not tell anyone","Unknown","standard")
    assert r["verdict"]=="HIGH" and r["safe_steps"]
