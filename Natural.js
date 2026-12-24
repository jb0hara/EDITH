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

  function load() {
    if (tts) return Promise.resolve(tts);
    if (loading) return loading;
    set(K.busy, "1"); set(K.crashed, "0");
    setStatus("Starting the download. About 90 MB, once. Keep this page open.");
    loading = import(LIB).then(function (m) {
      return m.KokoroTTS.from_pretrained(MODEL, {
        dtype: "q8", device: "wasm",
        progress_callback: function (p) {
          if (!p || !p.file) return;
          if (p.status === "progress" && p.total) files[p.file] = p;
          var best = null;
          Object.keys(files).forEach(function (f) { if (!best || files[f].total > best.total) best = files[f]; });
          if (best) setStatus("Downloading the voice… " + Math.round(best.progress || 0) + "%");
        }
      });
    }).then(function (t) {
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

  function parts(text) {
    var raw = String(text || "").replace(/\s+/g, " ").trim().match(/[^.!?]+[.!?]*\s*/g) || [];
    var out = [], cur = "";
    raw.forEach(function (s) {
      if ((cur + s).length > 280 && cur) { out.push(cur.trim()); cur = s; } else cur += s;
    });
    if (cur.trim()) out.push(cur.trim());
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
  function speak(text) {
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
        var a = await tts.generate(list[i], { voice: v, speed: sp });
        if (my !== gen) return;
        schedule(a);
      }
      if (my === gen) generating = false;
    })().catch(function (e) { generating = false; setStatus("The natural voice stopped: " + String((e && e.message) || e).slice(0, 80)); });
  }

  window.edithNatural = {
    active: function () { return !!tts && get(K.on, "0") === "1"; },
    speak: speak, stop: stop,
    busy: function () { return generating || (!!ctx && ctx.currentTime < cursor); },
    isOn: function () { return get(K.on, "0") === "1"; },
    enable: function () { audio(); set(K.on, "1"); return load().then(function () { speak("Hello. I'm E.D.I.T.H."); }); },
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
      '<button class="s" id="nvtest"' + (tts ? "" : " disabled") + '>Test voice</button></div>' +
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
      load().then(function () { speak("Hello. I'm E.D.I.T.H."); }).catch(function () {});
      return;
    }
    if (t.closest("#nvtest")) { audio(); speak("Good afternoon. I'm E.D.I.T.H. How can I help?"); return; }
    if (t.closest("#orb") || t.closest("#mic")) stop();
  });

  var view = document.getElementById("view");
  if (view && window.MutationObserver) new MutationObserver(inject).observe(view, { childList: true, subtree: true });
  inject();
  (function () { var b = document.getElementById("vbuild"); if (b) b.textContent = "Voice build 20, natural voice script loaded"; })();

  /* If it was on last time, load it quietly in the background. */
  if (get(K.on, "0") === "1") setTimeout(function () { load().catch(function () {}); }, 1500);
})();
