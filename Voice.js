/* E.D.I.T.H. spoken replies + voice picker. Loaded by index.html. Also loads agent.js. */
(function () {
  var ss = window.speechSynthesis;
  var K = { on: "edith-voice-on", v: "edith-voice-name", r: "edith-voice-rate" };
  var armed = false;

  function get(k, d) { try { var x = localStorage.getItem(k); return x === null ? d : x; } catch (e) { return d; } }
  function set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  /* iOS only lets a page speak after a tap. A silent utterance on the first tap unlocks it. */
  function unlock() {
    if (!ss || armed) return;
    armed = true;
    try { var u = new SpeechSynthesisUtterance(" "); u.volume = 0; ss.speak(u); } catch (e) {}
  }
  ["pointerdown", "touchend", "keydown"].forEach(function (ev) {
    document.addEventListener(ev, unlock, { passive: true });
  });

  function voices() { try { return ss ? ss.getVoices() : []; } catch (e) { return []; } }
  function norm(l) { return String(l || "").replace("_", "-"); }

  function pick() {
    var all = voices(), n = get(K.v, "");
    var m = all.filter(function (v) { return v.name === n; })[0];
    if (m) return m;
    // no voice chosen yet: prefer a calm Enhanced or Premium English voice if one is installed
    var good = all.filter(function (v) { return /premium|enhanced/i.test(v.name) && /^en/i.test(v.lang); });
    var want = ["Catherine", "Serena", "Kate", "Karen", "Stephanie", "Ava", "Zoe", "Samantha"];
    for (var j = 0; j < want.length; j++) {
      var g = good.filter(function (v) { return v.name.indexOf(want[j]) === 0; })[0];
      if (g) return g;
    }
    if (good.length) return good[0];
    var pref = ["en-AU", "en-GB", "en-US"];
    for (var i = 0; i < pref.length; i++) {
      var f = all.filter(function (v) { return norm(v.lang) === pref[i]; })[0];
      if (f) return f;
    }
    return null;
  }

  /* Spoken as the word "Edith", never spelled out letter by letter. The screen still shows E.D.I.T.H. */
  window.edithSayable = function (x) {
    return String(x || "")
      .replace(/[Ee]\.\s?[Dd]\.\s?[Ii]\.\s?[Tt]\.\s?[Hh]\.?(?=\s*$|\s+[A-Z“"])/g, "Edith.")
      .replace(/E\.\s?D\.\s?I\.\s?T\.\s?H\.?/gi, "Edith")
      .replace(/\bE\s?D\s?I\s?T\s?H\b/g, "Edith");
  };

  function say(t, builtin) {
    var s = window.edithSayable(String(t || "").trim());
    if (!s) return;
    // the natural voice (Natural.js) takes over whenever it has finished loading
    if (!builtin && window.edithNatural && window.edithNatural.active()) { if (ss) ss.cancel(); window.edithNatural.speak(s); return; }
    if (!ss) return;
    try {
      ss.cancel();
      var u = new SpeechSynthesisUtterance(s), v = pick();
      if (v) { u.voice = v; u.lang = v.lang; } else { u.lang = "en-AU"; }
      u.rate = parseFloat(get(K.r, "1")) || 1;
      u.volume = 1;
      u.onstart = function () { if (window.edithVoiceStarted) window.edithVoiceStarted("built-in voice"); };
      setTimeout(function () { try { ss.resume(); ss.speak(u); } catch (e) {} }, 120);
    } catch (e) {}
  }

  window.edithBuiltin = function (t) { say(t, true); };
  /* Called by the page for every reply from E.D.I.T.H. */
  window.edithSpeak = function (t) {
    if (!armed || get(K.on, "1") !== "1") return;
    say(t);
  };

  function panelHTML() {
    var on = get(K.on, "1") === "1", rate = parseFloat(get(K.r, "1")) || 1;
    return '<section class="pn" id="voicepn"><h3>Voice</h3>' +
      '<div class="r"><span class="g">Speak replies<small>Uses the voices built into this device</small></span>' +
      '<button class="sw" id="vsw" role="switch" aria-checked="' + on + '" aria-label="Speak replies"></button></div>' +
      '<label class="fld">Voice<select id="vsel" style="width:100%;background:#0c1412;border:1px solid var(--edge);padding:10px;margin-top:6px;color:inherit"></select></label>' +
      '<label class="fld">Speed <span id="vrv">' + rate.toFixed(2) + '</span><input type="range" id="vrate" min="0.7" max="1.3" step="0.05" value="' + rate + '"></label>' +
      '<div class="bt"><button class="s" id="vtest">Test voice</button></div>' +
      '<p class="empty">Saved on this device only. For a better voice, download an Enhanced or Premium one in Settings, Accessibility, Spoken Content, Voices, then reopen this page. <span id="vbuild">Voice build 21</span></p></section>';
  }

  function fill() {
    var sel = document.getElementById("vsel");
    if (!sel) return;
    var novelty = /^(Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Good News|Jester|Organ|Superstar|Trinoids|Whisper|Wobble|Zarvox|Fred|Junior|Ralph|Kathy)\b/;
    var all = voices().filter(function (v) { return /^en/i.test(v.lang) && !novelty.test(v.name); });
    sel.innerHTML = "";
    if (!all.length) {
      var o = document.createElement("option");
      o.textContent = "No English voices found on this device";
      sel.appendChild(o);
      return;
    }
    var rank = function (v) { return /premium/i.test(v.name) ? 0 : /enhanced/i.test(v.name) ? 1 : 2; };
    all.sort(function (a, b) { return rank(a) - rank(b) || norm(a.lang).localeCompare(norm(b.lang)) || a.name.localeCompare(b.name); });
    var cur = pick();
    all.forEach(function (v) {
      var o = document.createElement("option");
      o.value = v.name;
      o.textContent = v.name + " (" + norm(v.lang) + ")";
      if (cur && cur.name === v.name) o.selected = true;
      sel.appendChild(o);
    });
  }

  function inject() {
    var v = document.getElementById("view");
    if (!v || document.getElementById("voicepn")) return;
    var dg = v.querySelector(".scroll .dg");
    if (!dg || !/Chat history/.test(dg.textContent)) return;
    var w = document.createElement("div");
    w.innerHTML = panelHTML();
    dg.appendChild(w.firstChild);
    fill();
  }

  document.addEventListener("click", function (e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var sw = t.closest("#vsw");
    if (sw) {
      var was = get(K.on, "1") === "1";
      set(K.on, was ? "0" : "1");
      sw.setAttribute("aria-checked", was ? "false" : "true");
      if (was) { if (ss) ss.cancel(); if (window.edithNatural) window.edithNatural.stop(); }
      return;
    }
    if (t.closest("#vtest")) { unlock(); say("Hello. This is how I sound."); return; }
    if (t.closest("#orb") || t.closest("#mic")) { if (ss) ss.cancel(); }
  });
  document.addEventListener("change", function (e) {
    if (e.target && e.target.id === "vsel") { set(K.v, e.target.value); say("Voice selected."); }
  });
  document.addEventListener("input", function (e) {
    if (e.target && e.target.id === "vrate") {
      set(K.r, e.target.value);
      var l = document.getElementById("vrv");
      if (l) l.textContent = parseFloat(e.target.value).toFixed(2);
    }
  });

  if (ss) {
    try { ss.addEventListener("voiceschanged", fill); } catch (e) { ss.onvoiceschanged = fill; }
  }
  var view = document.getElementById("view");
  if (view && window.MutationObserver) new MutationObserver(inject).observe(view, { childList: true, subtree: true });
  inject();

  /* Load the relay that sends chat to the helper on the VM. */
  ["agent.js", "Natural.js"].forEach(function (src) {
    var a = document.createElement("script");
    a.src = src + "?v=6";
    document.body.appendChild(a);
  });
})();
