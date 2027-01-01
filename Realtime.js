/* E.D.I.T.H. live voice. Opens a real-time call to Google's Gemini Live API with the person's own free key.
   The model hears the microphone and speaks back directly, so there is no separate speech-to-text, chat and
   text-to-speech step. The browser's echo cancellation lets the mic stay open while she talks. */
const HOST = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
const WORKLET = `class P extends AudioWorkletProcessor{constructor(){super();this.o=new Int16Array(640);this.n=0;this.s=0;this.c=0;this.p=0;this.e=0}
process(i){const x=i[0][0];if(!x)return true;const step=16000/sampleRate;for(let k=0;k<x.length;k++){this.s+=x[k];this.c++;this.p+=step;if(this.p>=1){this.p-=1;const v=Math.max(-1,Math.min(1,this.s/this.c));this.s=0;this.c=0;this.e+=v*v;this.o[this.n++]=v<0?v*32768:v*32767;
if(this.n===640){const b=this.o.slice();this.port.postMessage({b:b.buffer,r:Math.sqrt(this.e/640)},[b.buffer]);this.n=0;this.e=0}}}return true}}registerProcessor("edith-mic",P);`;
const b64 = buf => { const a = new Uint8Array(buf); let s = ""; for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]); return btoa(s); };

/* Free allowances differ by model and by account, so each is tried once, and the one that worked is remembered. */
const MODELS = ["gemini-4-live", "gemini-3.8-live", "gemini-live-1", "gemini-2.5-flash-native-audio-preview-12-2025"];

/* o: {key, voice, system, tools, run(name,args), onState(s), onUser(text,done), onEdith(text,done), onError(msg), onLatency(sec)} */
export function startCall(o) {
  const AC = window.AudioContext || window.webkitAudioContext;
  let ended = false, ws = null, ready = false, stream = null, mic = null, handle = null, tries = 0, step = 0, refused = [];
  try { const k = MODELS.indexOf(localStorage.getItem("edith-rt-model")); if (k > 0) MODELS.unshift(MODELS.splice(k, 1)[0]); } catch (e) {}
  let cursor = 0, playing = new Set(), userT = "", edithT = "", lastVoice = 0, turnStarted = false, stateNow = "";
  try { if (navigator.audioSession) navigator.audioSession.type = o.sample ? "playback" : "play-and-record"; } catch (e) {}
  const ctx = new AC(); ctx.resume && ctx.resume(); // must happen inside the tap

  const state = s => { if (s !== stateNow && !ended) { stateNow = s; o.onState(s); } };
  const send = m => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };
  const hush = () => { playing.forEach(s => { try { s.onended = null; s.stop(); } catch (e) {} }); playing.clear(); cursor = 0; };

  function end(msg) {
    if (ended) return;
    flush(); ended = true;
    try { ws && ws.close(); } catch (e) {}
    try { stream && stream.getTracks().forEach(t => t.stop()); } catch (e) {}
    hush();
    try { ctx.close(); } catch (e) {}
    try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch (e) {}
    document.removeEventListener("visibilitychange", wakeUp);
    try { navigator.mediaDevices.removeEventListener("devicechange", swap); } catch (e) {}
    o.onEnd(msg || "");
  }
  function wakeUp() { if (!document.hidden && !ended && ctx.state !== "running") ctx.resume().catch(() => {}); }
  document.addEventListener("visibilitychange", wakeUp);

  function flush() {
    if (userT) { o.onUser(userT.trim(), true); userT = ""; }
    if (edithT) { o.onEdith(edithT.trim(), true); edithT = ""; }
  }

  /* Newest model first. If Google rejects a set-up, the next one is tried. */
  function setups() {
    const speech = v => ({ voiceConfig: { prebuiltVoiceConfig: { voiceName: v } } });
    const base = model => ({
      model: "models/" + model,
      systemInstruction: { parts: [{ text: o.system }] },
      tools: o.tools.length ? [{ functionDeclarations: o.tools }] : [], // no googleSearch: free keys are refused with a quota error if it is included
      inputAudioTranscription: {}, outputAudioTranscription: {},
      realtimeInputConfig: { automaticActivityDetection: { silenceDurationMs: 600 } },
      contextWindowCompression: { triggerTokens: 20000, slidingWindow: { targetTokens: 8000 } },
      sessionResumption: handle ? { handle } : {}
    });
    const nested = (m, v) => Object.assign(base(m), { generationConfig: { responseModalities: ["AUDIO"], speechConfig: speech(v) } });
    const plain = m => ({ model: "models/" + m, generationConfig: { responseModalities: ["AUDIO"], speechConfig: speech("Kore") }, systemInstruction: { parts: [{ text: o.system }] }, tools: o.tools.length ? [{ functionDeclarations: o.tools }] : [], inputAudioTranscription: {}, outputAudioTranscription: {} });
    const out = [];
    MODELS.forEach(m => { out.push({ m, s: nested(m, o.voice) }, { m, s: plain(m), stock: true }); });
    return out;
  }

  function connect() {
    if (ended) return;
    ready = false;
    const list = setups(), w = new WebSocket(HOST + "?key=" + encodeURIComponent(o.key));
    ws = w; w.binaryType = "arraybuffer";
    const slow = setTimeout(() => { if (!ready && ws === w) end("Google’s voice service didn’t answer. Check your connection and try again."); }, 15000);
    w.onopen = () => w.send(JSON.stringify({ setup: list[step].s }));
    w.onmessage = e => { let m; try { m = JSON.parse(typeof e.data === "string" ? e.data : new TextDecoder().decode(e.data)); } catch (x) { return; } if (ws === w) { if (m.setupComplete) clearTimeout(slow); onMsg(m); } };
    w.onclose = e => {
      clearTimeout(slow);
      if (ended || ws !== w) return;
      const why = String(e.reason || "").replace(o.key, "[key]").slice(0, 180);
      if (!ready) {
        if (/api key|unregistered|permission|denied/i.test(why)) return end("Google refused the key. Check it in Settings under Brain. (" + why + ")");
        const quota = /quota|exhaust/i.test(why), was = list[step].m;
        if (quota) refused.push(was);
        do step++; while (quota && list[step] && list[step].m === was);
        if (list[step]) { state("Connecting"); return setTimeout(connect, 500); }
        if (refused.length) return end("Google’s free tier turned down every live voice model for this key: " + refused.join(", ") + ". " + (why ? "(" + why + ")" : ""));
        return end("Couldn’t start the live voice. (Code " + e.code + (why ? ": " + why : "") + ")");
      }
      if (/quota|exhaust/i.test(why)) return end("The free voice limit is used up for now. (" + why + ")");
      if (++tries > 3) return end("The live voice keeps dropping out. (Code " + e.code + (why ? ": " + why : "") + ")");
      hush(); flush(); state("Reconnecting"); setTimeout(connect, 400 * tries);
    };
  }

  function onMsg(m) {
    if (m.setupComplete) { ready = true; try { localStorage.setItem("edith-rt-model", setups()[step].m); } catch (e) {} if (setups()[step].stock && o.onNote) o.onNote("Google didn’t accept that voice, so the standard one is being used."); if (o.sample) send({ realtimeInput: { text: o.sample } }); else state("Live · listening"); return; }
    if (m.sessionResumptionUpdate && m.sessionResumptionUpdate.resumable && m.sessionResumptionUpdate.newHandle) handle = m.sessionResumptionUpdate.newHandle;
    if (m.goAway) { const old = ws; tries = 0; hush(); flush(); state("Reconnecting"); connect(); try { old.close(); } catch (e) {} return; }
    if (m.toolCall) (m.toolCall.functionCalls || []).forEach(async f => {
      let response; try { response = { result: await o.run(f.name, f.args || {}) }; } catch (e) { response = { error: String(e && e.message || e).slice(0, 200) }; }
      send({ toolResponse: { functionResponses: [{ id: f.id, name: f.name, response }] } });
    });
    const c = m.serverContent; if (!c) return;
    tries = 0;
    if (c.inputTranscription && c.inputTranscription.text) { if (edithT) { o.onEdith(edithT.trim(), true); edithT = ""; } userT += c.inputTranscription.text; o.onUser(userT.trim(), false); }
    if (c.interrupted) { hush(); flush(); turnStarted = false; state("Live · listening"); }
    if (c.outputTranscription && c.outputTranscription.text) { if (userT) { o.onUser(userT.trim(), true); userT = ""; } edithT += c.outputTranscription.text; o.onEdith(edithT.trim(), false); }
    ((c.modelTurn && c.modelTurn.parts) || []).forEach(p => { if (p.inlineData && p.inlineData.data && /audio/.test(p.inlineData.mimeType || "audio")) play(p.inlineData); });
    if (c.turnComplete) { flush(); turnStarted = false; done = true; if (!playing.size) quiet(); }
  }

  /* a voice sample hangs up by itself once she has finished */
  let done = false;
  function quiet() { if (o.sample) { if (done) end(""); } else state("Live · listening"); }

  function play(d) {
    const bin = atob(d.data), n = bin.length >> 1; if (!n) return;
    const rate = +((/rate=(\d+)/.exec(d.mimeType || "") || [])[1] || 24000), buf = ctx.createBuffer(1, n, rate), f = buf.getChannelData(0);
    for (let i = 0; i < n; i++) { let v = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8); if (v > 32767) v -= 65536; f[i] = v / 32768; }
    if (ctx.state !== "running") ctx.resume().catch(() => {});
    if (!turnStarted) { turnStarted = true; if (lastVoice) o.onLatency((Date.now() - lastVoice) / 1000); }
    const s = ctx.createBufferSource(); s.buffer = buf; s.connect(ctx.destination);
    if (cursor < ctx.currentTime + 0.04) cursor = ctx.currentTime + 0.04;
    s.start(cursor); cursor += buf.duration; playing.add(s); state("Speaking");
    s.onended = () => { playing.delete(s); if (!playing.size) quiet(); };
    done = false;
  }

  /* ---- microphone: the chosen one if it is connected (earphones, audio glasses), otherwise whatever the device picks ---- */
  let src = null, lastEye = 0, swapping = false;
  const picture = url => send({ realtimeInput: { video: { data: url.split(",")[1], mimeType: "image/jpeg" } } });
  async function openMic() {
    const a = { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }, want = o.mic ? o.mic() : "";
    if (want) { try { const d = (await navigator.mediaDevices.enumerateDevices()).find(x => x.kind === "audioinput" && x.label === want); if (d) return await navigator.mediaDevices.getUserMedia({ audio: Object.assign({ deviceId: { exact: d.deviceId } }, a) }); } catch (e) {} }
    return navigator.mediaDevices.getUserMedia({ audio: a });
  }
  function plug() {
    if (src) try { src.disconnect(); } catch (e) {}
    src = ctx.createMediaStreamSource(stream); src.connect(mic);
    const t = stream.getAudioTracks()[0], s = stream; t.onended = () => { if (s === stream) swap(true); };
    if (o.onMic) o.onMic(t.label || "");
  }
  /* earphones were connected or dropped mid-conversation */
  async function swap(force) {
    if (ended || swapping || !mic) return;
    swapping = true;
    try {
      const t = stream.getAudioTracks()[0], want = o.mic ? o.mic() : "", list = await navigator.mediaDevices.enumerateDevices();
      const better = want && t.label !== want && list.some(d => d.kind === "audioinput" && d.label === want);
      if (force === true || t.readyState === "ended" || better) {
        t.onended = null; stream.getTracks().forEach(x => x.stop());
        const s = await openMic(); if (ended) { s.getTracks().forEach(x => x.stop()); return; }
        stream = s; plug(); if (ctx.state !== "running") ctx.resume().catch(() => {});
      }
    } catch (e) { end("The microphone was disconnected. Tap the ring to start again."); }
    finally { swapping = false; }
  }

  (async () => {
    state("Connecting");
    if (o.sample) return connect();
    try {
      stream = await openMic();
    } catch (e) { return end("I couldn’t reach the microphone. Allow it when asked, or in the iPad’s Settings under Safari, Microphone."); }
    if (ended) { stream.getTracks().forEach(t => t.stop()); return; }
    try {
      const url = URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
      await ctx.audioWorklet.addModule(url); URL.revokeObjectURL(url);
      if (ended) return;
      mic = new AudioWorkletNode(ctx, "edith-mic", { numberOfOutputs: 1 });
      const mute = ctx.createGain(); mute.gain.value = 0;
      plug(); navigator.mediaDevices.addEventListener && navigator.mediaDevices.addEventListener("devicechange", swap); mic.connect(mute); mute.connect(ctx.destination);
      mic.port.onmessage = e => { if (e.data.r > 0.02) { if (!playing.size) lastVoice = Date.now(); if (ready && o.eyes && Date.now() - lastEye > 1000) { lastEye = Date.now(); const im = o.eyes(); if (im) picture(im); } } if (ready) send({ realtimeInput: { audio: { data: b64(e.data.b), mimeType: "audio/pcm;rate=16000" } } }); };
    } catch (e) { return end("The microphone couldn’t start on this device. (" + String(e && e.message || e).slice(0, 100) + ")"); }
    connect();
  })();

  return { end: () => end(""), text: t => { lastVoice = Date.now(); send({ realtimeInput: { text: t } }); }, ready: () => ready, picture, swapMic: () => swap(true) };
}
