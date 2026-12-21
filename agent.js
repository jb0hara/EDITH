/* E.D.I.T.H. relay. Sends chat messages to the helper on the VM through Firestore.
   Loaded by Voice.js. In Settings, set Brain server URL to: https://edith.agent
   Nothing is sent to that address. This script catches it and uses Firestore instead. */
(function () {
  var SDK = "https://www.gstatic.com/firebasejs/10.12.2/";
  var MAGIC = "https://edith.agent/";
  var origFetch = window.fetch.bind(window);

  function reply(text) {
    return new Response(JSON.stringify({ choices: [{ message: { content: text } }] }),
      { status: 200, headers: { "Content-Type": "application/json" } });
  }

  function ask(d, text, kind) {
    var user = d.auth.currentUser;
    if (!user) return Promise.resolve("Please sign in first, in Settings.");
    if (!text) return Promise.resolve("I didn't catch that.");
    return d.F.addDoc(d.F.collection(d.db, "users", user.uid, "requests"),
      Object.assign({ text: String(text).slice(0, kind === "json" ? 12000 : 4000), status: "pending", createdAt: d.F.serverTimestamp() }, kind === "json" ? { kind: "json" } : {}))
      .then(function (ref) {
        return new Promise(function (resolve) {
          var done = false, un = null;
          var claimTimer = setTimeout(function () {
            finish("My helper isn't running at the moment, so I can't answer that yet.");
          }, 25000);
          var hardTimer = setTimeout(function () {
            finish("That took too long. Please try again.");
          }, 180000);
          function finish(t) {
            if (done) return;
            done = true;
            clearTimeout(claimTimer);
            clearTimeout(hardTimer);
            if (un) un();
            resolve(t);
          }
          un = d.F.onSnapshot(ref, function (snap) {
            var x = snap.data();
            if (!x) return;
            if (x.status !== "pending") clearTimeout(claimTimer);
            if (x.status === "done") finish(x.reply || "Done.");
            else if (x.status === "error") finish(x.reply || "Something went wrong.");
            else if (x.status === "expired") finish("That request expired. Please try again.");
          }, function () { finish("I couldn't reach my helper."); });
        });
      });
  }

  function install(d) {
    window.fetch = function (url, opts) {
      var u = typeof url === "string" ? url : (url && url.url) || "";
      if (u.indexOf(MAGIC) !== 0) return origFetch(url, opts);
      var text = "", kind = "";
      try {
        var b = JSON.parse(opts.body);
        text = b.messages[b.messages.length - 1].content;
        kind = b.kind || "";
      } catch (e) {}
      return ask(d, text, kind).then(reply, function (e) { return reply(String((e && e.message) || e)); });
    };
  }
  window.edithAgentInstall = install;

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  async function boot() {
    try {
      var A = await import(SDK + "firebase-app.js");
      var Au = await import(SDK + "firebase-auth.js");
      var F = await import(SDK + "firebase-firestore.js");
      var tries = 0;
      while (!A.getApps().length && tries < 40) { await sleep(250); tries++; }
      if (!A.getApps().length) return;
      var app = A.getApp();
      install({ F: F, db: F.getFirestore(app), auth: Au.getAuth(app) });
    } catch (e) {}
  }
  boot();
})();
