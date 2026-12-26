/* E.D.I.T.H. natural voice. Runs the open-source Kokoro text-to-speech model inside the page,
   so no server and no cost. Optional: nothing downloads until you turn it on in Settings.
   Loaded by Voice.js, which falls back to the device's built-in voices whenever this isn't ready. */
(function () {
  var K = { on: "edith-nv-on", voice: "edith-nv-voice", busy: "edith-nv-loading", crashed: "edith-nv-crashed" };
  var LIB = "https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/dist/kokoro.web.js";
  var MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX";
  var tts = null, loading = null, status = "", ctx = null, gen = 0, cursor = 0, playing = [], files = {};

  function get(k, d) { try { var x = localStorage.getItem(k); return x === null ? d : x; } catch (e) { return d; } }
  function set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function rate() { return parseFloat(get("edith-voice-rate", "1")) || 1; }
  function voice() { return "af_heart"; } // Heart is the E.D.I.T.H. voice everywhere

  /* A page that dies while loading the model leaves this flag behind. Don't try again by itself. */
  if (get(K.busy, "0") === "1") {
    set(K.busy, "0"); set(K.on, "0"); set(K.crashed, "1");
    status = "The natural voice ran out of memory on this device last time, so it's off. The built-in voice is being used.";
  }

  /* Web Audio must be started from a tap on iOS. */
  function audio() {
    try {
      if (!ctx) { var AC = window.AudioContext || window.webkitAudioContext; if (AC) ctx = new AC(); }
      if (ctx && ctx.state !== "running") ctx.resume();
    } catch (e) {}
    return ctx;
  }
  ["pointerdown", "touchend", "keydown"].forEach(function (ev) { document.addEventListener(ev, audio, { passive: true }); });

  function setStatus(t) {
    status = t;
    if (window.edithNatural && window.edithNatural.onStatus) { try { window.edithNatural.onStatus(t); } catch (e) {} }
    var el = document.getElementById("nvst");
    if (el) el.textContent = t;
  }

  function onProgress(p) {
    if (!p || !p.file) return;
    if (p.status === "progress" && p.total) files[p.file] = p;
    var best = null;
    Object.keys(files).forEach(function (f) { if (!best || files[f].total > best.total) best = files[f]; });
    if (best) setStatus("Downloading the voice… " + Math.round(best.progress || 0) + "%");
  }
  /* The voice is generated in a background worker, so the page and microphone never freeze while it works. */
  function loadWorker() {
    return new Promise(function (ok, no) {
      var src = 'import {KokoroTTS} from "' + LIB + '";let t;onmessage=async e=>{const d=e.data;try{' +
        'if(d.load){t=await KokoroTTS.from_pretrained("' + MODEL + '",{dtype:"q8",device:"wasm",progress_callback:p=>{if(p&&p.file)postMessage({p:{file:p.file,status:p.status,total:p.total,progress:p.progress}})}});postMessage({ready:1});return}' +
        'const a=await t.generate(d.text,d.opt);postMessage({id:d.id,audio:a.audio,rate:a.sampling_rate},[a.audio.buffer])' +
        '}catch(x){postMessage({id:d.id,err:String(x&&x.message||x)})}}';
      var w, n = 0, wait = {}, ready = false;
      try { w = new Worker(URL.createObjectURL(new Blob([src], { type: "text/javascript" })), { type: "module" }); } catch (e) { no(e); return; }
      function dead(e) { var x = new Error((e && e.message) || "voice worker stopped"); w.terminate(); if (!ready) no(x); Object.keys(wait).forEach(function (k) { wait[k].no(x); }); wait = {}; }
      w.onerror = dead;
      w.onmessage = function (e) {
        var d = e.data;
        if (d.p) return onProgress(d.p);
        if (d.ready) {
          ready = true;
          ok({ generate: function (text, opt) { return new Promise(function (ok2, no2) { var id = ++n; wait[id] = { ok: ok2, no: no2 }; w.postMessage({ id: id, text: text, opt: opt }); }); } });
          return;
        }
        if (d.id && wait[d.id]) { var q = wait[d.id]; delete wait[d.id]; if (d.err) q.no(new Error(d.err)); else q.ok({ audio: d.audio, sampling_rate: d.rate }); return; }
        if (d.err) dead({ message: d.err });
      };
      w.postMessage({ load: 1 });
    });
  }
  function loadHere() {
    return import(LIB).then(function (m) { return m.KokoroTTS.from_pretrained(MODEL, { dtype: "q8", device: "wasm", progress_callback: onProgress }); });
  }

  /* Heart is too slow for conversation on some devices. Two slow replies in a row and the instant built-in voice takes over,
     unless "Use Heart anyway" is chosen. */
  var LIMIT = 4000;
  function forced() { return get("edith-nv-force", "0") === "1"; }
  function tooSlow() { return !forced() && parseInt(get("edith-nv-slow", "0"), 10) >= 2; }
  function mark(slow) { set("edith-nv-slow", slow ? String(parseInt(get("edith-nv-slow", "0"), 10) + 1) : "0"); if (tooSlow()) refresh(); }

  function load() {
    if (tts) return Promise.resolve(tts);
    if (loading) return loading;
    set(K.busy, "1"); set(K.crashed, "0");
    setStatus("Starting the download. About 90 MB, once. Keep this page open.");
    loading = loadWorker().catch(loadHere).then(function (t) {
      tts = t; set(K.busy, "0");
      setStatus("Ready. Replies are spoken with the natural voice.");
      refresh();
      return t;
    }).catch(function (e) {
      loading = null; set(K.busy, "0"); set(K.on, "0");
      setStatus("Couldn’t load the natural voice (" + String((e && e.message) || e).slice(0, 80) + "). The built-in voice is being used.");
      refresh();
      throw e;
    });
    return loading;
  }

  function stop() {
    gen++;
    playing.forEach(function (s) { try { s.stop(); } catch (e) {} });
    playing = []; cursor = 0; generating = false;
  }

  /* The first piece is short so she starts talking sooner; later pieces are one sentence or so. */
  function parts(text) {
    var words = String(text || "").replace(/\s+/g, " ").trim().split(" "), out = [], cur = "";
    words.forEach(function (w) {
      cur += (cur ? " " : "") + w;
      var max = out.length ? 160 : 60;
      if ((/[.!?]["”']?$/.test(w) && cur.length > 12) || (/[,;:]$/.test(w) && cur.length > max * 0.5) || cur.length >= max * 1.5) { out.push(cur); cur = ""; }
    });
    if (cur) out.push(cur);
    return out;
  }

  function schedule(a) {
    var c = audio();
    if (!c || !a || !a.audio) return;
    var buf = c.createBuffer(1, a.audio.length, a.sampling_rate || 24000);
    buf.copyToChannel(a.audio, 0);
    var src = c.createBufferSource();
    src.buffer = buf; src.connect(c.destination);
    if (cursor < c.currentTime + 0.05) cursor = c.currentTime + 0.05;
    src.start(cursor); cursor += buf.duration;
    playing.push(src);
  }

  var generating = false;
  function speak(text, test) {
    if (!tts) return;
    if (window.edithSayable) text = window.edithSayable(text);
    stop();
    var my = gen, list = parts(text), v = voice(), sp = rate();
    audio();
    generating = true;
    (async function () {
      // after the mic has been used iOS can leave the audio engine paused; if it won't wake, use the built-in voice
      for (var w = 0; w < 10 && ctx && ctx.state !== "running"; w++) { audio(); await new Promise(function (r) { setTimeout(r, 100); }); }
      if (my !== gen) return;
      if (!ctx || ctx.state !== "running") { generating = false; if (window.edithBuiltin) window.edithBuiltin(text); return; }
      for (var i = 0; i < list.length; i++) {
        if (my !== gen) return;
        var t0 = Date.now(), job = tts.generate(list[i], { voice: v, speed: sp }), a;
        if (i === 0 && !forced() && !test) {
          a = await Promise.race([job, new Promise(function (r) { setTimeout(function () { r(null); }, LIMIT); })]);
          if (my !== gen) { job.catch(function () {}); return; }
          if (!a) { job.catch(function () {}); mark(true); generating = false; if (window.edithBuiltin) window.edithBuiltin(text); return; }
        } else a = await job;
        if (my !== gen) return;
        schedule(a);
        if (i === 0) {
          var made = (Date.now() - t0) / 1000, len = a.audio.length / (a.sampling_rate || 24000);
          if (!test) mark(made > len * 1.4);
          if (test) setStatus("Heart took " + made.toFixed(1) + " s to make " + len.toFixed(1) + " s of speech." + (made > len ? " That is slower than talking speed on this device." : " Fast enough for conversation."));
          if (window.edithVoiceStarted) window.edithVoiceStarted("Heart");
        }
      }
      if (my === gen) generating = false;
    })().catch(function (e) { generating = false; setStatus("The natural voice stopped: " + String((e && e.message) || e).slice(0, 80)); });
  }

  window.edithNatural = {
    active: function () { return !!tts && get(K.on, "0") === "1" && !tooSlow(); },
    speak: speak, stop: stop,
    busy: function () { return generating || (!!ctx && ctx.currentTime < cursor); },
    isOn: function () { return get(K.on, "0") === "1"; },
    enable: function () { audio(); set(K.on, "1"); return load().then(function () { speak("Hello. I'm E.D.I.T.H.", true); }); },
    disable: function () { set(K.on, "0"); stop(); setStatus("Off. Using the built-in voice."); refresh(); },
    onStatus: null
  };

  /* ---- Settings panel ---- */
  function panelHTML() {
    var on = get(K.on, "0") === "1";
    return '<section class="pn" id="nvpn"><h3>Natural voice</h3>' +
      '<p class="empty" style="margin:0 0 8px">A much more natural voice that runs on this device. The first time, it downloads about 90 MB. After that it works offline and costs nothing.</p>' +
      '<div class="r"><span class="g">Voice<small>Heart (American, warm). Used everywhere in E.D.I.T.H.</small></span></div>' +
      '<div class="bt"><button class="p" id="nvon">' + (on ? "Turn off" : (get(K.crashed, "0") === "1" ? "Try again" : "Download and turn on")) + '</button>' +
      '<button class="s" id="nvtest"' + (tts ? "" : " disabled") + '>Test voice</button>' + (on && tooSlow() ? '<button class="s" id="nvforce">Use Heart anyway</button>' : '') + (on && forced() ? '<button class="s" id="nvauto">Prefer fast replies</button>' : '') + '</div>' +
      (on && tooSlow() ? '<p class="empty">Heart is too slow on this device for conversation, so replies use the built-in voice, which starts straight away.</p>' : '') +
      '<p class="empty" id="nvst">' + (status || (on ? "Loading…" : "Off. Using the built-in voice.")) + "</p></section>";
  }
  function inject() {
    var v = document.getElementById("view"), vp = document.getElementById("voicepn");
    if (!v || !vp || document.getElementById("nvpn")) return;
    var w = document.createElement("div");
    w.innerHTML = panelHTML();
    vp.parentNode.insertBefore(w.firstChild, vp);
  }
  function refresh() {
    var p = document.getElementById("nvpn");
    if (!p) return;
    var w = document.createElement("div");
    w.innerHTML = panelHTML();
    p.parentNode.replaceChild(w.firstChild, p);
  }

  document.addEventListener("click", function (e) {
    var t = e.target;
    if (!t || !t.closest) return;
    if (t.closest("#nvon")) {
      audio();
      if (get(K.on, "0") === "1") { set(K.on, "0"); stop(); setStatus("Off. Using the built-in voice."); refresh(); return; }
      set(K.on, "1"); refresh();
      load().then(function () { speak("Hello. I'm E.D.I.T.H.", true); }).catch(function () {});
      return;
    }
    if (t.closest("#nvforce")) { set("edith-nv-force", "1"); refresh(); return; }
    if (t.closest("#nvauto")) { set("edith-nv-force", "0"); set("edith-nv-slow", "0"); refresh(); return; }
    if (t.closest("#nvtest")) { audio(); speak("Good afternoon. I'm E.D.I.T.H. How can I help?", true); return; }
    if (t.closest("#orb") || t.closest("#mic")) stop();
  });

  var view = document.getElementById("view");
  if (view && window.MutationObserver) new MutationObserver(inject).observe(view, { childList: true, subtree: true });
  inject();
  (function () { var b = document.getElementById("vbuild"); if (b) b.textContent = "Voice build 22, natural voice script loaded"; })();

  /* If it was on last time, load it quietly in the background. */
  if (get(K.on, "0") === "1") setTimeout(function () { if (window.edithSkipNatural && window.edithSkipNatural()) { setStatus("Not needed: real-time voice is on."); return; } load().catch(function () {}); }, 1500);
})();
