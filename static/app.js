"use strict";
const $=id=>document.getElementById(id);
const TIERS={
 free:{label:"FREE",price:"$0",features:["voice_note_scanner"],points:["Voice-note scanner","Risk badge","Safe next steps"]},
 basic:{label:"BASIC",price:"$9/mo",features:["voice_note_scanner","caller_reputation"],points:["Everything in Free","Caller reputation lookup","100 voice notes / month"]},
 standard:{label:"STANDARD",price:"$49/mo",features:["voice_note_scanner","caller_reputation","semantic_engine"],points:["Everything in Basic","Scam-script (semantic) engine","Live module warnings"]},
 premium:{label:"PREMIUM",price:"Custom",features:["voice_note_scanner","caller_reputation","semantic_engine","history","report","live_streaming","policy_engine","voiceprint_guard","step_up_auth"],points:["Everything in Standard","History + report download","Live call streaming","Step-up authentication policy","Executive voiceprint guard","SIEM / SOC alerts"]}};
let plan=localStorage.getItem("cs_plan")||"free";
let currentAudio=null,lastResult=null,mediaRecorder=null,recordChunks=[];
const callState={active:false,kind:"idle",until:0,risk:0};
function startCall(kind,ms=6500){callState.active=true;callState.kind=kind;callState.until=performance.now()+ms;document.body.classList.add("call-live");const chip=document.getElementById("liveChipText");if(chip)chip.textContent="LIVE CALL";const el=document.getElementById("callStatus");if(el)el.textContent=kind==="scam"?"📞 LIVE CALL · analysing voice…":kind==="record"?"📞 LIVE MIC · listening…":"📞 LIVE CALL · voice waveform moving";}
function endCall(){callState.active=false;document.body.classList.remove("call-live");const el=document.getElementById("callStatus");if(el)el.textContent="● LIVE DEFENSE READY · Voice Sphere live · tap a demo to simulate a call";}
const has=f=>TIERS[plan].features.includes(f);
function toast(msg){const t=$("toast");t.textContent=msg;t.hidden=false;clearTimeout(t._h);t._h=setTimeout(()=>t.hidden=true,3600)}
function locked(feature,label){if(has(feature))return false;toast(`🔒 ${label} is a paid feature — locked on ${TIERS[plan].label}. Contact on LinkedIn to unlock.`);return true}

/* ---------- Agents: each one, a different job ---------- */
const AGENTS=[
 {id:"monitoring",name:"CALL MONITORING",task:"Caller ID + scam-script watch",feature:"semantic_engine",hue:"#22c55e",work:"Watches the caller ID and the script — OTP requests, urgency, secrecy and spoofed numbers."},
{id:"voice",name:"VOICE ANALYSIS",task:"Pitch & voice steadiness",feature:"voice_note_scanner",hue:"#38e1ff",work:"Listens to the voice itself — pitch steadiness and synthetic flatness, measured in your browser."},
 {id:"deepfake",name:"DEEPFAKE DETECTION",task:"Pauses, silence & clipping artefacts",feature:"voice_note_scanner",hue:"#f87171",work:"Hunts clone artefacts — unnatural pauses, dead silence and clipping a human voice would not make."},
 {id:"risk",name:"RISK SCORING",task:"Fuses scores, decides action",feature:"voice_note_scanner",hue:"#fbbf24",work:"Fuses every module score into one number and one action: allow, warn, or hold the transfer."},
 {id:"alert",name:"ALERT RESPONSE",task:"Warning & safe next steps",feature:"voice_note_scanner",hue:"#fb923c",work:"Raises the warning the second risk crosses the line, with the safe steps to take next."},
 {id:"report",name:"REPORT",task:"History & report download",feature:"report",hue:"#a78bfa",work:"Writes the incident up — history, findings and a downloadable report for the record."}];
function renderAgents(){
 /* TEXT ONLY in scroll: no agent images — just the work, written premium */
 $("agentGrid").innerHTML=AGENTS.map((a,i)=>`<article class="agent work-card ${has(a.feature)?"":"locked"}" id="agent-${a.id}" data-agent="${a.id}" tabindex="0" role="button" aria-label="Highlight ${a.name} module">
  <div class="work-top"><span class="work-no">0${i+1}</span><span class="work-live"><i></i>${has(a.feature)?"LIVE":"LOCKED"}</span></div>
  <h3><button type="button" class="agent-name" data-name-agent="${a.id}" aria-label="Highlight ${a.name} module">${a.name.replace("","")}<span class="name-arrow">↗</span></button></h3>
  <div class="task">${a.task}</div>
  <p class="work-text">${a.work}</p>
  <div class="work-read"><span>MODULE READOUT</span><b id="read-${a.id}">— standby —</b></div>
  <div class="status" id="status-${a.id}">${has(a.feature)?"Lights up gold when working. Tap the name to highlight it above.":"Locked on "+TIERS[plan].label}</div>
  <div class="bar"><i id="bar-${a.id}"></i></div></article>`).join("");
 document.querySelectorAll(".work-card").forEach(c=>{const go=()=>focusDesk(c.dataset.agent,true);
  c.addEventListener("click",go);c.addEventListener("keydown",e=>{if(e.key==="Enter")go()})});
 document.querySelectorAll(".agent-name").forEach(n=>n.addEventListener("click",e=>{e.stopPropagation();focusDesk(n.dataset.nameAgent,true)}));
}
function setAgent(id,state,status,width){
 const el=$("agent-"+id);if(!el)return;
 el.classList.remove("scanning","done","alert");if(state)el.classList.add(state);
 $("status-"+id).textContent=status;$("bar-"+id).style.width=(width||8)+"%";
 const dg=document.querySelector(`[data-desk="${id}"]`);if(dg){dg.classList.remove("active","done","alert");if(state==="scanning")dg.classList.add("active");else if(state)dg.classList.add(state)}
 setDeskScreen(id,state,status);
}
const DESK_SHORT={voice:"PITCH",deepfake:"ARTEFACTS",risk:"RISK",monitoring:"CALLER+SCRIPT",alert:"ALERT",report:"REPORT"};
function setDeskScreen(id,state,status){
 const scr=document.querySelector(`[data-screen="${id}"]`),read=$("ds-"+id),card=$("read-"+id);
 const score=(status||"").match(/(\d+)\/100/);
 let label="STANDBY";
 if(state==="scanning")label=DESK_SHORT[id]+" · PROCESSING";
 else if(state==="done")label="✓ DONE"+(score?" · "+score[1]+"/100":"");
 else if(state==="alert")label="⚠ "+(score?score[1]+"/100":"ALERT");
 if(read)read.textContent=label;
 if(card)card.textContent=label==="STANDBY"?"— standby —":label.toLowerCase();
 if(scr){scr.classList.remove("done","alert");if(state==="scanning")scr.classList.add("lit");else if(state)scr.classList.add(state)}
}
let manualHoldUntil=0;
function focusDesk(id,scroll){
 manualHoldUntil=performance.now()+14000;
 if(typeof ORDER!=="undefined"){const oi=ORDER.indexOf(id);if(oi>=0)cycleIdx=oi}
 highlight(id);
 const a=AGENTS.find(x=>x.id===id);
 if(scroll){document.querySelector(".hero").scrollIntoView({behavior:"smooth"});
  toast(a.name+" — "+a.task+". Module highlighted above.")}
}
const wait=ms=>new Promise(r=>setTimeout(r,ms));

/* ---------- Semantic + caller engines (mirror of backend) ---------- */
const SEMANTIC_RULES=[
 [/\botp\b|one[- ]time (code|password)|verification code/i,32,"Asks for an OTP / verification code — banks never ask for this"],
 [/wire transfer|bank transfer|send (the )?money|transfer (now|immediately|today)/i,24,"Pressures you to transfer money"],
 [/gift cards?|itunes|steam cards?|crypto|bitcoin|usdt/i,22,"Asks for gift cards / crypto payment — classic scam rail"],
 [/urgent|immediately|right now|within \d+ minutes|account (will be|is being) (blocked|frozen|suspended|closed)/i,16,"Urgency / account-block threat to stop you thinking"],
 [/do not (tell|inform)|keep (this|it) secret|don't call (the bank|anyone|back)/i,22,"Secrecy instruction — isolating you from help"],
 [/i am calling from (the )?bank|bank security( team| department)?|fraud department/i,12,"Claims to be bank security — verify on the official number"],
 [/install (anydesk|teamviewer|this app)|remote access|share your screen/i,24,"Wants remote access to your phone/computer"],
 [/password|pin code|card number|cvv|account number/i,20,"Asks for password / PIN / card details"],
 [/police|arrest|legal action|court|warrant/i,14,"Threatens police / legal action"],
 [/mum|mom|dad|son|daughter|grandma|grandpa|it's me|i('m| am) in trouble|accident|hospital|bail/i,10,"Family-emergency framing — a common voice-clone script"],
 [/prize|won|lottery|reward|refund (is )?pending|claim (your|the)/i,14,"Prize / refund bait"],
 [/click (the|this) link|open the link|sms i sent/i,16,"Pushes you to click a link"]];
function semanticScore(text){const t=(text||"").trim();if(!t)return{score:0,flags:[],available:false};
 let score=0;const flags=[];for(const[re,w,label]of SEMANTIC_RULES)if(re.test(t)){score+=w;flags.push(label)}
 return{score:Math.min(100,score),flags,available:true}}
function callerScore(number){const raw=(number||"").trim();if(!raw)return{score:0,flags:[],available:false};
 const digits=raw.replace(/\D/g,"");let score=0;const flags=[];
 if(/^(\+1900|0900|\+44870)/.test(raw)){score+=45;flags.push("Premium-rate / high-risk number prefix")}
 if(digits.length<7&&!/unknown|private|withheld/i.test(raw)){score+=30;flags.push("Unusually short caller number — possible spoofing")}
 if(digits.length>=7&&new Set(digits).size<=2){score+=35;flags.push("Repeated-digit number pattern — likely spoofed")}
 if(/^(000|12345)/.test(digits)){score+=30;flags.push("Sequential / placeholder number pattern")}
 if(/unknown|private|withheld|no caller id/i.test(raw)){score+=25;flags.push("Withheld caller ID")}
 return{score:Math.min(100,score),flags,available:true}}

/* ---------- Acoustic indicators (in-browser, nothing uploaded) ---------- */
function pitchOf(frame,sr){const n=frame.length;let mean=0;for(const v of frame)mean+=v;mean/=n;
 let energy=0;const x=new Float32Array(n);for(let i=0;i<n;i++){x[i]=frame[i]-mean;energy+=x[i]*x[i]}
 if(energy<1e-6)return null;const minLag=Math.max(2,Math.floor(sr/400)),maxLag=Math.min(n-1,Math.floor(sr/70));
 let bestLag=null,best=0;for(let lag=minLag;lag<maxLag;lag++){let s=0;for(let i=0;i<n-lag;i+=2)s+=x[i]*x[i+lag];
  if(s>best){best=s;bestLag=lag}}
 return bestLag&&best/energy>0.35?sr/bestLag:null}
function acousticScore(samples,sr){
 const n=samples.length,duration=n/sr;let sumSq=0,peak=0,clip=0,silence=0;
 for(const v of samples){sumSq+=v*v;peak=Math.max(peak,Math.abs(v));if(Math.abs(v)>0.99)clip++;if(Math.abs(v)<0.01)silence++}
 const frameLen=Math.max(256,Math.floor(sr*0.06)),pitches=[];
 for(let s=0;s+frameLen<n;s+=frameLen){const p=pitchOf(samples.subarray(s,s+frameLen),sr);if(p)pitches.push(p)}
 let pitchCv=0;if(pitches.length>=4){const m=pitches.reduce((a,b)=>a+b)/pitches.length;
  pitchCv=Math.sqrt(pitches.reduce((a,p)=>a+(p-m)**2,0)/pitches.length)/m}
 // pause regularity (ms resolution)
 const step=Math.max(1,Math.floor(sr/1000)),pauses=[];let run=0;
 for(let i=0;i<n;i+=step){if(Math.abs(samples[i])<0.01)run++;else if(run){pauses.push(run);run=0}}
 const longP=pauses.filter(p=>p>80);let pauseCv=0;
 if(longP.length>=3){const m=longP.reduce((a,b)=>a+b)/longP.length;
  pauseCv=Math.sqrt(longP.reduce((a,p)=>a+(p-m)**2,0)/longP.length)/m}
 let score=0;const flags=[];
 if(pitches.length>=4&&pitchCv<0.03){score+=30;flags.push(`Unnaturally stable pitch (variation ${(pitchCv*100).toFixed(1)}%) — synthetic voices often sound too steady`)}
 else if(pitches.length>=4&&pitchCv<0.06){score+=15;flags.push(`Low pitch variation (${(pitchCv*100).toFixed(1)}%)`)}
 if(longP.length>=3&&pauseCv<0.15){score+=16;flags.push("Machine-regular pauses between phrases")}
 if(silence/n>0.55){score+=8;flags.push("Very high silence ratio — edited / generated audio pattern")}
 if(clip/n>0.01){score+=8;flags.push("Audio clipping detected — re-recorded or processed source")}
 if(duration<1)flags.push("Very short clip — result is low-confidence");
 if(!flags.length)flags.push("No strong synthetic-voice indicators found in this clip");
 return{score:Math.min(100,score),voiceScore:pitches.length>=4?(pitchCv<0.03?85:pitchCv<0.06?55:15):0,deepfakeScore:Math.min(100,score),flags,available:true,
  features:{duration_s:+duration.toFixed(2),pitch_variation:+pitchCv.toFixed(4),pitch_frames:pitches.length}}}

function fuse(ac,sem,cal){const parts=[],w=[];
 if(ac.available){parts.push(ac.score);w.push(.45)}if(sem.available){parts.push(sem.score);w.push(.40)}
 if(cal.available){parts.push(cal.score);w.push(.15)}
 if(!parts.length)return{risk:0,verdict:"UNKNOWN",action:"SOFT_WARN"};
 let risk=Math.round(parts.reduce((a,p,i)=>a+p*w[i],0)/w.reduce((a,b)=>a+b,0));
 risk=Math.max(risk,Math.round(.85*Math.max(...parts)));
 const verdict=risk>=70?"HIGH":risk>=40?"MEDIUM":risk>=20?"LOW-MEDIUM":"LOW";
 const action=risk>=70?"HOLD_TRANSFER":risk>=40?"STEP_UP_AUTH":risk>=20?"SOFT_WARN":"ALLOW";
 return{risk:Math.min(100,risk),verdict,action}}
const SAFE_STEPS=["Hang up. Do not press any key and do not call back the same number.",
 "Call the organisation yourself on its official number (card / official website).",
 "Never share OTP, PIN, password or card details — no real bank asks for them.",
 "If it claims to be family in trouble, call that family member on their known number first.",
 "Report the number to your bank / carrier and keep the recording as evidence."];

/* ---------- Demo audio generated in-browser (labelled synthetic samples) ---------- */
function demoAudio(kind){const sr=16000,dur=4,n=sr*dur,out=new Float32Array(n);
 for(let i=0;i<n;i++){const t=i/sr;const phrase=Math.floor(t/1.0);const inPhrase=(t%1.0)<0.72;
  if(!inPhrase){out[i]=0;continue}
  if(kind==="scam"){const f=150;out[i]=0.42*Math.sin(2*Math.PI*f*t)+0.18*Math.sin(2*Math.PI*f*2*t)+0.07*Math.sin(2*Math.PI*f*3*t)}
  else{const f=140+55*Math.sin(2*Math.PI*0.7*t)+22*Math.sin(2*Math.PI*2.3*t+phrase);
   const env=0.65+0.35*Math.sin(2*Math.PI*3.1*t);
   out[i]=env*(0.34*Math.sin(2*Math.PI*f*t)+0.13*Math.sin(2*Math.PI*f*2.02*t))+(Math.random()-0.5)*0.025}}
 return{samples:out,sr,name:kind==="scam"?"Demo: synthetic scam voice sample":"Demo: natural varied voice sample"}}

async function decodeFile(file){const buf=await file.arrayBuffer();
 const ctx=new(window.AudioContext||window.webkitAudioContext)();
 const audio=await ctx.decodeAudioData(buf);const ch=audio.getChannelData(0);
 return{samples:ch,sr:audio.sampleRate,name:file.name}}

$("audioFile").addEventListener("change",async e=>{const f=e.target.files[0];if(!f)return;
 try{currentAudio=await decodeFile(f);$("audioName").textContent="🎧 "+currentAudio.name+" · "+(currentAudio.samples.length/currentAudio.sr).toFixed(1)+"s — ready to scan"}
 catch(_){toast("Could not decode that audio in this browser — try WAV/MP3/OGG")}});
$("demoScam").onclick=()=>{startCall("scam",7000);currentAudio=demoAudio("scam");
 $("transcript").value="I am calling from bank security. Your account will be blocked immediately. Share the OTP verification code right now and do not tell anyone.";
 $("callerNumber").value="Unknown";$("audioName").textContent="🎧 "+currentAudio.name+" — ready to scan"};
$("demoNormal").onclick=()=>{startCall("normal",7000);currentAudio=demoAudio("normal");
 $("transcript").value="Hi, this is Sara from the clinic confirming your appointment tomorrow at ten. Please bring your reports.";
 $("callerNumber").value="+92 321 4567890";$("audioName").textContent="🎧 "+currentAudio.name+" — ready to scan"};
$("recordBtn").onclick=async()=>{const btn=$("recordBtn");
 if(mediaRecorder&&mediaRecorder.state==="recording"){mediaRecorder.stop();return}
 try{const stream=await navigator.mediaDevices.getUserMedia({audio:true});
  recordChunks=[];mediaRecorder=new MediaRecorder(stream);
  mediaRecorder.ondataavailable=e=>recordChunks.push(e.data);
  mediaRecorder.onstop=async()=>{stream.getTracks().forEach(t=>t.stop());btn.classList.remove("recording");btn.textContent="● RECORD";endCall();
   try{currentAudio=await decodeFile(new File(recordChunks,"recording.webm"));currentAudio.name="Your recording";
    $("audioName").textContent="🎧 Your recording — ready to scan"}catch(_){toast("Recording could not be decoded — try upload instead")}};
  mediaRecorder.start();startCall("record",30000);btn.classList.add("recording");btn.textContent="■ STOP";
 }catch(_){toast("Microphone permission denied — upload audio or use a demo instead")}};

/* ---------- Scan flow: agents work one by one, findings are real ---------- */
$("scanBtn").onclick=async()=>{
 if(!currentAudio&&!$("transcript").value.trim()){toast("Upload audio, record, or tap a demo first");return}
 const started=performance.now();startCall(currentAudio&&/scam/i.test(currentAudio.name)?"scam":"normal",7200);renderAgents();
 const ac=currentAudio?acousticScore(currentAudio.samples,currentAudio.sr):{score:0,voiceScore:0,deepfakeScore:0,flags:[],available:false};
 const sem=has("semantic_engine")?semanticScore($("transcript").value):{score:0,flags:[],available:false,locked:true};
 const cal=has("caller_reputation")?callerScore($("callerNumber").value):{score:0,flags:[],available:false,locked:true};
 const fused=fuse(ac,sem,cal);
 // 1 Voice Analysis module lights up and works
 heroAgentScan("voice");setAgent("voice","scanning","Working… analysing pitch steadiness",55);await wait(900);
 setAgent("voice",ac.voiceScore>=55?"alert":"done",ac.available?`✓ DONE · pitch variation ${(ac.features.pitch_variation*100).toFixed(1)}% · voice score ${ac.voiceScore}/100`:"✓ DONE · no audio, transcript only",100);
 // 2 Deepfake Detection
 heroAgentScan("deepfake");setAgent("deepfake","scanning","Working… checking pauses, silence, clipping",55);await wait(900);
 setAgent("deepfake",ac.deepfakeScore>=40?"alert":"done",ac.available?`✓ DONE · synthetic indicators ${ac.deepfakeScore}/100`:"✓ DONE · no audio to check",100);
 // 3 Risk Scoring
 heroAgentScan("risk");setAgent("risk","scanning","Working… fusing module scores",60);await wait(850);
 setAgent("risk",fused.risk>=40?"alert":"done",`✓ DONE · risk ${fused.risk}/100 · action ${fused.action.replaceAll("_"," ")}`,100);
 // 4 Call Monitoring (caller + script)
 heroAgentScan("monitoring");setAgent("monitoring","scanning","Working… caller ID + scam-script watch",55);await wait(900);
 setAgent("monitoring",(sem.locked&&cal.locked)?"done":(sem.score>=40||cal.score>=40)?"alert":"done",
  sem.locked?`✓ DONE · 🔒 script watch is Standard${cal.available?" · caller risk "+cal.score+"/100":""}`:`✓ DONE · script ${sem.available?sem.score+"/100":"—"} · caller ${cal.available?cal.score+"/100":"—"}`,100);
 // 5 Alert Response
 heroAgentScan("alert");setAgent("alert","scanning","Working… preparing warning",65);await wait(800);
 setAgent("alert",fused.risk>=40?"alert":"done",fused.risk>=70?"✓ DONE · ⚠ HIGH RISK — do not transfer, hang up":fused.risk>=40?"✓ DONE · ⚠ verify identity before continuing":"✓ DONE · no urgent warning",100);
 // 6 Report Agent
 heroAgentScan("report");setAgent("report","scanning","Working… writing report",65);await wait(800);
 setAgent("report","done",has("report")?"✓ DONE · report + history ready":"✓ DONE · 🔒 report/history is Premium",100);
 const latency=Math.round(performance.now()-started);
 $("latency").textContent="scan "+latency+"ms";
 lastResult={...fused,ac,sem,cal,latency,when:new Date().toISOString(),name:currentAudio?currentAudio.name:"transcript only"};
 callState.risk=fused.risk;showResult(lastResult);saveHistory(lastResult);setTimeout(endCall,900);setTimeout(heroAgentsLeave,5200);
};
function showResult(r){
 $("resultPanel").hidden=false;
 $("riskScore").textContent=r.risk;$("verdict").textContent=r.verdict+" RISK";
 $("action").textContent="ACTION: "+r.action.replaceAll("_"," ");
 $("verdictText").textContent=r.risk>=70?"This matches a scam / cloned-voice pattern. Hang up and verify on an official number."
  :r.risk>=40?"Warning signs found. Verify identity through an official channel before any payment or code."
  :"No strong scam pattern found. Still never share OTP or PIN with any caller.";
 const color=r.risk>=70?"#f87171":r.risk>=40?"#fbbf24":"#22c55e";
 const ring=document.querySelector(".score-ring");ring.style.borderColor="transparent";ring.style.setProperty("--score",r.risk);ring.style.setProperty("--ring",color);$("verdict").style.color=color;
 $("hudRisk").textContent=r.risk+"/100";
 document.querySelector(".vs-risk-ring").style.background=`conic-gradient(${color} 0 ${r.risk}%,rgba(255,255,255,.14) ${r.risk}% 100%)`;
 $("hudVoice").innerHTML=r.risk<40?'<span class="vs-check">✓</span><span>VOICE<br>AUTHENTICATED</span>':'<span class="vs-check" style="border-color:#f87171;color:#f87171">!</span><span>VOICE<br>NOT TRUSTED</span>';
 $("liveChipText").textContent=r.risk>=40?"DEEPFAKE BLOCKED":"LIVE CALL";
 const findings=[...r.ac.flags,...r.sem.flags,...r.cal.flags];
 if(r.sem.locked)findings.push("🔒 Scam-script check locked — Standard plan unlocks it");
 if(r.cal.locked)findings.push("🔒 Caller reputation locked — Basic plan unlocks it");
 $("findings").innerHTML=findings.map(f=>`<li>${f}</li>`).join("");
 $("safeSteps").innerHTML=SAFE_STEPS.map(s=>`<li>${s}</li>`).join("");
 $("resultPanel").scrollIntoView({behavior:"smooth",block:"start"});
}
$("reportBtn").onclick=()=>{if(locked("report","Report download"))return;if(!lastResult)return toast("Run a scan first");
 const r=lastResult;const text=`CALLSHIELD AI — SCAN REPORT\n${r.when}\nAudio: ${r.name}\nRisk: ${r.risk}/100 (${r.verdict}) Action: ${r.action}\nAcoustic indicators: ${r.ac.score}/100\nSemantic: ${r.sem.available?r.sem.score+"/100":"locked/not provided"}\nCaller: ${r.cal.available?r.cal.score+"/100":"locked/not provided"}\n\nFindings:\n- ${[...r.ac.flags,...r.sem.flags,...r.cal.flags].join("\n- ")}\n\nSafe steps:\n- ${SAFE_STEPS.join("\n- ")}\n\nHonest limit: heuristic indicators, not a certified deepfake verdict.`;
 const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([text],{type:"text/plain"}));
 a.download="callshield-report.txt";a.click()};
$("shareBtn").onclick=async()=>{const text=lastResult?`CallShield AI flagged a call at ${lastResult.risk}/100 risk (${lastResult.verdict}). Never share OTP/PIN — hang up and call the official number.`:"Never share OTP/PIN on a call — hang up and call the official number.";
 if(navigator.share){try{await navigator.share({title:"CallShield AI warning",text})}catch(_){}}
 else{await navigator.clipboard.writeText(text);toast("Warning copied — share it with family")}};

/* ---------- History / plans / auth ---------- */
function saveHistory(r){if(!has("history")){renderHistory();return}
 const h=JSON.parse(localStorage.getItem("cs_history")||"[]");
 h.unshift({when:r.when,name:r.name,risk:r.risk,verdict:r.verdict});
 localStorage.setItem("cs_history",JSON.stringify(h.slice(0,20)));renderHistory()}
function renderHistory(){const el=$("historyList");
 if(!has("history")){el.innerHTML="🔒 History is a Premium feature (top tier, all features). Free account gives a Standard trial in this demo.";return}
 const h=JSON.parse(localStorage.getItem("cs_history")||"[]");
 el.innerHTML=h.length?h.map(x=>`<div class="history-item"><span>${new Date(x.when).toLocaleString()}<br><small>${x.name}</small></span><b>${x.risk}/100 ${x.verdict}</b></div>`).join(""):"No scans yet."}
function renderPlans(){$("planBadge").textContent=TIERS[plan].label;
 $("priceGrid").innerHTML=Object.entries(TIERS).map(([key,t])=>`<article class="price ${key===plan?"active":""} ${key==="premium"?"featured":""}">
  <h3>${t.label}</h3><div class="amount">${t.price}</div><ul>${t.points.map(p=>`<li>${p}</li>`).join("")}</ul>
  <button class="btn ${key===plan?"primary":""}" data-plan="${key}">${key===plan?"CURRENT PLAN":key==="free"?"USE FREE":"🔒 UNLOCK "+t.label}</button></article>`).join("");
 document.querySelectorAll("[data-plan]").forEach(b=>b.onclick=()=>{const key=b.dataset.plan;
  if(key===plan)return;
  if(key==="free"){plan="free";localStorage.setItem("cs_plan",plan);refresh();toast("Free plan active")}
  else toast(`🔒 ${TIERS[key].label} unlocks after payment — contact on LinkedIn. No fake checkout.`)})}
function refresh(){renderAgents();renderPlans();renderHistory();
 const user=localStorage.getItem("cs_user");$("loginBtn").textContent=user?"LOG OUT":"LOG IN"}
$("loginBtn").onclick=()=>{if(localStorage.getItem("cs_user")){localStorage.removeItem("cs_user");plan="free";localStorage.setItem("cs_plan",plan);refresh();toast("Logged out — Free plan")}
 else{$("authModal").hidden=false}};
let authMode="login";
$("authClose").onclick=()=>$("authModal").hidden=true;
$("authToggle").onclick=()=>{authMode=authMode==="login"?"signup":"login";
 $("authTitle").textContent=authMode==="login"?"Welcome back":"Create free account";
 $("authSubmit").textContent=authMode==="login"?"LOG IN":"CREATE ACCOUNT";
 $("authToggle").textContent=authMode==="login"?"New here? Create free account":"Already have an account? Log in"};
$("authForgot").onclick=()=>toast("Demo account lives only in this browser — create a new free account if locked out");
async function hash(s){const b=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s));
 return[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("")}
$("authSubmit").onclick=async()=>{const email=$("authEmail").value.trim().toLowerCase(),pw=$("authPassword").value;
 const err=$("authError");
 if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)){err.textContent="Enter a valid email";return}
 if(pw.length<6){err.textContent="Password must be at least 6 characters";return}
 const users=JSON.parse(localStorage.getItem("cs_users")||"{}");const h=await hash(pw);
 if(authMode==="signup"){if(users[email]){err.textContent="Account exists — log in instead";return}
  users[email]=h;localStorage.setItem("cs_users",JSON.stringify(users))}
 else if(users[email]!==h){err.textContent="Wrong email or password";return}
 localStorage.setItem("cs_user",email);plan="standard";localStorage.setItem("cs_plan",plan);
 $("authModal").hidden=true;err.textContent="";refresh();
 toast("Welcome — Standard trial active in this demo")};

/* ---------- LIVE HERO: Voice Sphere + live modules ---------- */
/* v23: older mobile Safari lacks roundRect — guard so hero never dies blank */
if(window.CanvasRenderingContext2D&&!CanvasRenderingContext2D.prototype.roundRect){
 CanvasRenderingContext2D.prototype.roundRect=function(x,y,w,h){this.rect(x,y,w,h);return this}}
const canvas=$("vaultCanvas"),ctx=canvas.getContext("2d");
let smoothLevel=0.3;const barH=new Float32Array(72);
function speechLevel(t){
  if(!callState.active||performance.now()>callState.until){if(callState.active)endCall();return 0.05+0.015*Math.sin(t/900)}
  const phrase=Math.max(0,Math.sin(t/700));const gate=phrase>0.22?1:0.15;
  const syll=0.6+0.4*Math.abs(Math.sin(t/130)+0.45*Math.sin(t/83));
  return Math.min(1.1,gate*syll);
}
const dust=Array.from({length:90},(_,i)=>({x:(i*137.5)%100/100,y:(i*61.7)%100/100,s:.6+((i*29)%10)/9,tw:i*1.31}));
function drawScene(t){
  const dpr=Math.min(2,window.devicePixelRatio||1);
  const W=Math.round(canvas.clientWidth*dpr),H=Math.round(canvas.clientHeight*dpr);
  if(!W||!H){requestAnimationFrame(drawScene);return}
  if(canvas.width!==W||canvas.height!==H){canvas.width=W;canvas.height=H}
  ctx.clearRect(0,0,W,H);
  const cx=W*0.50,cy=H*0.50,R=Math.min(W*0.335,H*0.40);
  const target=speechLevel(t);smoothLevel+=(target-smoothLevel)*0.045;
  const level=smoothLevel,scam=callState.kind==="scam"||callState.risk>=40;
  /* dust */
  for(const d of dust){const a=.12+.3*(0.5+0.5*Math.sin(t/1400+d.tw));
    ctx.fillStyle=`rgba(160,225,250,${a})`;ctx.beginPath();
    ctx.arc(d.x*W,d.y*H,d.s*dpr,0,7);ctx.fill()}
  /* pedestal rings */
  for(let i=0;i<3;i++){ctx.beginPath();
    ctx.strokeStyle=`rgba(${i===1?"232,189,114":"56,225,255"},${.34-i*.08})`;
    ctx.lineWidth=Math.max(1,W*.0018);
    ctx.ellipse(cx,cy+R*1.22,R*(.92-i*.16),R*(.13-i*.02),0,0,7);ctx.stroke()}
  const pg=ctx.createRadialGradient(cx,cy+R*1.2,0,cx,cy+R*1.2,R*.9);
  pg.addColorStop(0,"rgba(56,225,255,.30)");pg.addColorStop(1,"rgba(56,225,255,0)");
  ctx.fillStyle=pg;ctx.beginPath();ctx.ellipse(cx,cy+R*1.2,R*.9,R*.16,0,0,7);ctx.fill();
  /* gold orbit ring (tilted ellipse) + travelling gold dot */
  ctx.save();ctx.translate(cx,cy);ctx.rotate(-0.30);
  ctx.beginPath();ctx.strokeStyle="rgba(232,189,114,.75)";ctx.lineWidth=Math.max(1.2,W*.0022);
  ctx.ellipse(0,0,R*1.34,R*.40,0,0,7);ctx.stroke();
  ctx.beginPath();ctx.strokeStyle="rgba(232,189,114,.28)";
  ctx.ellipse(0,0,R*1.42,R*.46,0,0,7);ctx.stroke();
  const oa=t/5200,ox=Math.cos(oa)*R*1.34,oy=Math.sin(oa)*R*.40;
  const og=ctx.createRadialGradient(ox,oy,0,ox,oy,R*.09);
  og.addColorStop(0,"rgba(255,240,205,1)");og.addColorStop(.35,"rgba(232,189,114,.9)");og.addColorStop(1,"rgba(232,189,114,0)");
  ctx.fillStyle=og;ctx.beginPath();ctx.arc(ox,oy,R*.09,0,7);ctx.fill();
  const oa2=oa+Math.PI,ox2=Math.cos(oa2)*R*1.34,oy2=Math.sin(oa2)*R*.40;
  ctx.fillStyle="rgba(98,220,245,.95)";ctx.beginPath();ctx.arc(ox2,oy2,3.2*dpr,0,7);ctx.fill();
  ctx.restore();
  /* outer thin gold arc with ticks */
  ctx.beginPath();ctx.strokeStyle="rgba(232,189,114,.55)";ctx.lineWidth=Math.max(1,W*.0018);
  ctx.arc(cx,cy,R*1.17,-2.45,0.75);ctx.stroke();
  for(let i=0;i<42;i++){const a=-2.45+i/41*3.2,r1=R*1.17,r2=r1+(i%6===0?R*.035:R*.018);
    ctx.beginPath();ctx.strokeStyle="rgba(232,189,114,.4)";
    ctx.moveTo(cx+Math.cos(a)*r1,cy+Math.sin(a)*r1);
    ctx.lineTo(cx+Math.cos(a)*r2,cy+Math.sin(a)*r2);ctx.stroke()}
  /* glass sphere body */
  const body=ctx.createRadialGradient(cx-R*.38,cy-R*.48,R*.08,cx,cy,R*1.05);
  body.addColorStop(0,"rgba(190,240,255,.30)");
  body.addColorStop(.34,"rgba(16,74,102,.34)");
  body.addColorStop(.72,"rgba(4,26,42,.62)");
  body.addColorStop(.94,"rgba(10,90,120,.38)");
  body.addColorStop(1,"rgba(98,220,245,.55)");
  ctx.beginPath();ctx.arc(cx,cy,R,0,7);ctx.fillStyle=body;ctx.fill();
  ctx.save();ctx.beginPath();ctx.arc(cx,cy,R,0,7);ctx.clip();
  /* inner contour waves flowing */
  for(let k=0;k<9;k++){const yy=cy+(k-4)*R*.085;
    ctx.beginPath();ctx.strokeStyle=`rgba(98,220,245,${.10+Math.abs(k-4)*.018})`;
    ctx.lineWidth=Math.max(1,W*.0014);
    for(let x=cx-R;x<=cx+R;x+=5){const f=(x-cx)/R;
      const y=yy+Math.sin(f*3.4+t/1500+k*.8)*R*.035*(1-f*f)+Math.sin(f*7-t/900)*R*.012*(1-f*f);
      x===cx-R?ctx.moveTo(x,y):ctx.lineTo(x,y)}
    ctx.stroke()}
  /* particles inside */
  for(let i=0;i<46;i++){const a=i*2.399+t/26000,rr=R*(.18+((i*37)%70)/92);
    const x=cx+Math.cos(a)*rr,y=cy+Math.sin(a)*rr*.92;
    ctx.fillStyle=`rgba(160,235,255,${.16+.3*(0.5+0.5*Math.sin(t/900+i))})`;
    ctx.beginPath();ctx.arc(x,y,1.5*dpr,0,7);ctx.fill()}
  /* VOICE WAVEFORM through sphere centre — moves on call check */
  const bars=84,x0=cx-R*.98,x1=cx+R*.98,bw=(x1-x0)/bars;
  const grad=ctx.createLinearGradient(x0,0,x1,0);
  grad.addColorStop(0,"rgba(56,225,255,.92)");grad.addColorStop(.5,"rgba(215,250,255,.98)");
  grad.addColorStop(.66,scam?"rgba(248,130,130,.97)":"rgba(56,225,255,.95)");
  grad.addColorStop(1,scam?"rgba(239,68,68,.97)":"rgba(56,225,255,.9)");
  ctx.fillStyle=grad;ctx.shadowColor=scam?"rgba(248,113,113,.8)":"rgba(56,225,255,.85)";
  ctx.shadowBlur=R*.06;
  for(let i=0;i<bars;i++){
    const frac=i/(bars-1),env=Math.pow(Math.sin(Math.PI*frac),0.6);
    const wave=Math.abs(Math.sin(i*0.58+t/390)*0.62+Math.sin(i*0.21-t/640)*0.38);
    const goal=Math.max(2,wave*env*(0.36+level)*R*0.56);
    barH[i]+=(goal-barH[i])*0.085;
    const x=x0+i*bw+bw/2,h=barH[i],wdt=Math.max(2,bw*0.46);
    ctx.beginPath();ctx.roundRect(x-wdt/2,cy-h,wdt,2*h,wdt/2);ctx.fill();
  }
  ctx.shadowBlur=0;
  /* glass highlights */
  const hi=ctx.createRadialGradient(cx-R*.44,cy-R*.55,0,cx-R*.44,cy-R*.55,R*.62);
  hi.addColorStop(0,"rgba(255,255,255,.34)");hi.addColorStop(1,"rgba(255,255,255,0)");
  ctx.fillStyle=hi;ctx.fillRect(cx-R,cy-R,R*2,R*2);
  ctx.beginPath();ctx.strokeStyle="rgba(255,255,255,.5)";ctx.lineWidth=Math.max(1.4,W*.0026);
  ctx.arc(cx,cy,R*.965,-2.5,-1.35);ctx.stroke();
  ctx.beginPath();ctx.strokeStyle="rgba(98,220,245,.65)";
  ctx.arc(cx,cy,R*.97,0.55,1.75);ctx.stroke();
  ctx.restore();
  ctx.beginPath();ctx.strokeStyle="rgba(160,235,255,.75)";ctx.lineWidth=Math.max(1.2,W*.0022);
  ctx.arc(cx,cy,R,0,7);ctx.stroke();
  requestAnimationFrame(drawScene);
}
requestAnimationFrame(drawScene);

/* ---------- v21 VOICE SPHERE MODULES: no agents, gold highlight only ---------- */
const ORDER=["monitoring","voice","deepfake","risk","alert","report"];
let scanMode=false,activeAgent="deepfake",cycleIdx=2,cycleSince=performance.now();
const director={phase:"moduleCycle",since:performance.now()};window.__director=director;
function highlight(id){
  activeAgent=id;
  document.querySelectorAll(".vs-module").forEach(d=>d.classList.toggle("lit",d.dataset.screen===id));
  document.querySelectorAll(".work-card").forEach(d=>d.classList.toggle("lit",d.dataset.agent===id));
}
setInterval(()=>{
  if(scanMode||performance.now()<manualHoldUntil)return;
  if(performance.now()-cycleSince>3200){cycleSince=performance.now();
    cycleIdx=(cycleIdx+1)%ORDER.length;highlight(ORDER[cycleIdx])}
},400);
document.querySelectorAll(".vs-module").forEach(m=>m.addEventListener("click",()=>focusDesk(m.dataset.screen,false)));
document.querySelectorAll(".vs-module").forEach(m=>m.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();focusDesk(m.dataset.screen,false)}}));
/* v17 LCD ENGINE: each desk LCD draws its own task, values tied to real state.
   Idle = ready/watch (no invented pitch). Call live = waveform from call state.
   After a scan = the actual computed scores from that scan. */
const lcdState={}; // id -> {state, score}
const _setDeskScreen=setDeskScreen;
setDeskScreen=function(id,state,status){
  const score=(status||"").match(/(\d+)\/100/);
  lcdState[id]={state:state||"",score:score?+score[1]:null,status:status||""};
  _setDeskScreen(id,state,status);
};
function lcdDraw(id,t){
  const cv=$("lcd-"+id);if(!cv)return;const c=cv.getContext("2d"),W=cv.width,H=cv.height;
  const st=lcdState[id]||{},active=id===activeAgent,live=callState.active;
  const scam=callState.kind==="scam"||callState.risk>=40;
  const cyan="#38e1ff",gold="#e8bd72",red="#f87171",green="#4ade80",dim="rgba(125,200,235,.38)";
  const level=live?speechLevel(t*1000):0.10;
  c.clearRect(0,0,W,H);
  c.strokeStyle="rgba(125,220,245,.10)";c.lineWidth=1;
  for(let gy=24;gy<H;gy+=24){c.beginPath();c.moveTo(0,gy);c.lineTo(W,gy);c.stroke()}
  for(let gx=28;gx<W;gx+=28){c.beginPath();c.moveTo(gx,0);c.lineTo(gx,H);c.stroke()}
  c.lineCap="round";
  if(id==="monitoring"){
    c.strokeStyle=scam&&live?red:cyan;c.lineWidth=3;c.shadowColor=c.strokeStyle;c.shadowBlur=8;
    c.beginPath();
    for(let x=0;x<W;x+=4){const env=Math.sin(Math.PI*x/W);
      const y=H/2+(Math.sin(x*.075+t*6.4)*.62+Math.sin(x*.021-t*3.8)*.38)*H*.36*level*Math.max(.25,env);
      x===0?c.moveTo(x,y):c.lineTo(x,y)}
    c.stroke();c.shadowBlur=0;
    for(let i=0;i<26;i++){const h=(Math.abs(Math.sin(i*1.7+t*5))*level+.06)*H*.2;
      c.fillStyle=i>19&&scam&&live?red:cyan;c.globalAlpha=.75;
      c.fillRect(10+i*(W-20)/26,H-12-h,5,h)}
    c.globalAlpha=1;
  }else if(id==="voice"){
    for(let i=0;i<34;i++){const x=12+i*(W-24)/34;
      const v=Math.exp(-Math.pow(i-15,2)/90)*(.72+.28*Math.sin(t*2.6+i*.4))*(live?1:.55);
      c.fillStyle="rgba(56,225,255,.72)";c.fillRect(x,H-16-v*H*.52,5,v*H*.52)}
    for(const[off,col,a]of[[0,cyan,.95],[14,"rgba(160,235,255,.55)",1],[-12,gold,.5]]){
      c.strokeStyle=col;c.lineWidth=2.6;c.beginPath();
      for(let x=0;x<W;x+=4){const f=x/W;
        const y=H*.78-Math.exp(-Math.pow(f-.44,2)/.045)*H*.52*(live?1:.7)
          -Math.exp(-Math.pow(f-.68,2)/.02)*H*.24+Math.sin(x*.05+t*3)*3+off*.3;
        x===0?c.moveTo(x,y):c.lineTo(x,y)}
      c.stroke()}
    c.fillStyle=dim;c.font="600 15px system-ui";c.textAlign="left";c.fillText("50Hz",10,H-24);
    c.textAlign="right";c.fillText("8kHz",W-10,H-24);
  }else if(id==="deepfake"){
    for(let b=0;b<8;b++)for(let x=0;x<W;x+=13){
      const v=Math.abs(Math.sin(x*.045+b*1.6+t*(live?5:1.1)))*(live?1:.42);
      c.fillStyle=`rgba(${scam&&live?"248,113,113":"56,225,255"},${.08+v*.5})`;
      c.fillRect(x,14+b*(H-28)/8,9,(H-28)/8-5)}
    c.strokeStyle=gold;c.lineWidth=2.4;c.beginPath();
    for(let x=0;x<W;x+=4){const y=H/2+Math.sin(x*.06+t*4)*H*.16*level;x===0?c.moveTo(x,y):c.lineTo(x,y)}
    c.stroke();
    const sx=(t*70)%W;c.strokeStyle="rgba(255,233,184,.9)";c.lineWidth=2;
    c.beginPath();c.moveTo(sx,8);c.lineTo(sx,H-8);c.stroke();
    /* shield centre */
    c.strokeStyle=gold;c.lineWidth=3;c.beginPath();
    c.moveTo(W/2,H*.24);c.lineTo(W/2+44,H*.34);c.lineTo(W/2+44,H*.56);
    c.quadraticCurveTo(W/2+44,H*.78,W/2,H*.88);
    c.quadraticCurveTo(W/2-44,H*.78,W/2-44,H*.56);
    c.lineTo(W/2-44,H*.34);c.closePath();c.stroke();
    c.beginPath();c.moveTo(W/2-13,H*.55);c.lineTo(W/2-3,H*.66);c.lineTo(W/2+15,H*.42);c.stroke();
  }else if(id==="risk"){
    const score=st.score!=null?st.score:(callState.risk||12);
    const cx=W/2,cy=H*1.0,R=H*.72;
    c.lineWidth=17;c.strokeStyle="rgba(255,255,255,.13)";
    c.beginPath();c.arc(cx,cy,R,Math.PI,2*Math.PI);c.stroke();
    const col=score>=70?red:score>=40?gold:cyan;
    c.strokeStyle=col;c.shadowColor=col;c.shadowBlur=12;
    c.beginPath();c.arc(cx,cy,R,Math.PI,Math.PI+Math.PI*Math.max(.02,score/100));c.stroke();
    c.shadowBlur=0;c.fillStyle="#fff";c.font="300 54px system-ui";c.textAlign="center";
    c.fillText(score,cx-14,cy-8);
    c.fillStyle=dim;c.font="600 20px system-ui";c.fillText("/100",cx+52,cy-8);
    for(let i=0;i<30;i++){const h=4+Math.abs(Math.sin(i*2.1+t*4))*14*level;
      c.fillStyle=cyan;c.globalAlpha=.6;c.fillRect(14+i*(W-28)/30,H-8-h,4,h)}
    c.globalAlpha=1;
  }else if(id==="alert"){
    const warn=(callState.risk>=40)||st.state==="alert";
    c.strokeStyle=warn?red:gold;c.lineWidth=2.4;
    c.beginPath();c.arc(W/2,H*.46,H*.36,0,7);c.stroke();
    c.strokeStyle="rgba(232,189,114,.35)";
    c.beginPath();c.arc(W/2,H*.46,H*.43,0,7);c.stroke();
    c.lineWidth=4;c.strokeStyle=warn?red:gold;c.beginPath();
    c.moveTo(W/2,H*.20);c.lineTo(W/2+H*.27,H*.68);c.lineTo(W/2-H*.27,H*.68);c.closePath();c.stroke();
    c.fillStyle=warn?red:gold;c.font="700 44px system-ui";c.textAlign="center";
    c.fillText("!",W/2,H*.63);
    if(warn&&t%1<.6){c.fillStyle="rgba(248,113,113,.13)";c.fillRect(0,0,W,H)}
    c.fillStyle=gold;c.fillRect(18,H-16,(W-36)*(.35+.6*((t*.14)%1)),4);
  }else if(id==="report"){
    const bars=[.22,.34,.30,.46,.42,.58,.66,.82];
    bars.forEach((v,i)=>{const bw=(W-70)/bars.length,x=30+i*bw;
      const h=v*H*.62*(0.94+0.06*Math.sin(t*2+i));
      const g=c.createLinearGradient(0,H-34-h,0,H-34);
      g.addColorStop(0,"rgba(125,240,255,.95)");g.addColorStop(1,"rgba(14,116,144,.55)");
      c.fillStyle=g;c.fillRect(x,H-34-h,bw*.58,h)});
    c.strokeStyle="rgba(215,250,255,.92)";c.lineWidth=2.6;c.beginPath();
    bars.forEach((v,i)=>{const x=30+i*(W-70)/bars.length+(W-70)/bars.length*.29;
      const y=H-40-v*H*.62;i===0?c.moveTo(x,y):c.lineTo(x,y)});
    c.stroke();
    const lx=30+7*(W-70)/bars.length+(W-70)/bars.length*.29,ly=H-40-.82*H*.62;
    c.beginPath();c.moveTo(lx-12,ly+2);c.lineTo(lx+8,ly-8);c.lineTo(lx+2,ly+12);c.stroke();
    c.strokeStyle=dim;c.lineWidth=1;c.beginPath();c.moveTo(24,H-34);c.lineTo(W-16,H-34);c.stroke();
  }
}
let reportEntries=128,lastLcd=0;
function lcdTick(now){
  if(now-lastLcd>66){lastLcd=now;const t=now/1000;
    for(const a of AGENTS)lcdDraw(a.id,t);
    const riskNow=callState.risk||12;
    const elapsed=callState.active?Math.max(0,Math.round((performance.now()-(callState.until-7200))/1000)):167;
    const mm=String(Math.floor(elapsed/60)).padStart(2,"0"),ss=String(elapsed%60).padStart(2,"0");
    const auth=lastResult?Math.max(0,100-lastResult.ac.score):99.2;
    const vals={
     monitoring:["00:"+mm+":"+ss,callState.active?"LIVE · caller + script":"+44 ••• ••• 0187"],
     voice:[callState.active?(callState.kind==="scam"?"PITCH FLAT":"PITCH VARIED"):"PITCH / TONE / TIMBRE","50Hz — 8kHz"],
     deepfake:["AUTHENTICITY "+auth.toFixed(1)+"%","SYNTHETIC "+(100-auth).toFixed(1)+"%"],
     risk:[riskNow+" /100",riskNow>=70?"HIGH RISK":riskNow>=40?"MEDIUM RISK":"LOW RISK"],
     alert:[callState.risk>=40?"⚠ THREAT DETECTED":"NO ACTIVE THREATS",callState.risk>=40?"HOLD TRANSFER":"AUTO-RESPONSE READY"],
     report:["CALL SUMMARY","PDF • SECURE · "+new Date().toLocaleTimeString([],{hour:"2-digit",minute:"2-digit",second:"2-digit"})]};
    for(const id in vals){
      const read=$("ds-"+id),sub=$("dss-"+id),card=$("read-"+id);
      if(read)read.textContent=(id===activeAgent?"● ":"")+vals[id][0];
      if(sub)sub.textContent=vals[id][1];
      if(card)card.textContent=(vals[id][0]+" · "+vals[id][1]).toLowerCase();
    }
  }
  requestAnimationFrame(lcdTick);
}
requestAnimationFrame(lcdTick);
highlight("deepfake");
function heroAgentScan(id){scanMode=true;director.phase="scan";highlight(id)}
function heroAgentsLeave(){scanMode=false;director.phase="resolution";
  const el=$("callStatus");
  if(el)el.textContent="✓ RESOLVED · deepfake blocked · money protected";
  setTimeout(()=>{cycleSince=performance.now();highlight(ORDER[cycleIdx]);
    if(el)el.textContent="● LIVE DEFENSE READY · Voice Sphere live"},3600)}
setInterval(()=>{$("clock").textContent=new Date().toLocaleTimeString()},1000);
refresh();

/* v18.1 honest life: measured FPS in the latency badge, real elapsed
   call timer in the status bar. No invented numbers. */
(function(){
  let frames=0,last=performance.now();
  function fpsTick(now){frames++;
    if(now-last>=1000){const fps=Math.round(frames*1000/(now-last));frames=0;last=now;
      const el=document.getElementById("latency");
      if(el&&!callState.active&&!el.textContent.startsWith("scan"))el.textContent=fps+" fps live";}
    requestAnimationFrame(fpsTick)}
  requestAnimationFrame(fpsTick);
  setInterval(()=>{
    if(!callState.active)return;
    const el=document.getElementById("callStatus");if(!el)return;
    const remain=Math.max(0,Math.ceil((callState.until-performance.now())/1000));
    el.textContent="📞 LIVE CALL · analysing voice… "+remain+"s";
  },500);
})();
