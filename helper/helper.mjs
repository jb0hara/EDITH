// E.D.I.T.H. helper. Runs on the Arm VM. Listens for chat requests in Firestore,
// asks Claude Code for an answer, and writes the reply back.
// Only the owner's requests are answered. Anyone else who signs in to the public page is ignored.
import admin from "firebase-admin";
import { handle, runClaude, makeQueue } from "./core.mjs";

const OWNER_EMAIL = process.env.EDITH_OWNER_EMAIL;
if (!OWNER_EMAIL) {
  console.error("Set EDITH_OWNER_EMAIL to your Google account email.");
  process.exit(1);
}

admin.initializeApp({ credential: admin.credential.applicationDefault() });
const db = admin.firestore();
const owner = await admin.auth().getUserByEmail(OWNER_EMAIL);
const uid = owner.uid;
console.log("E.D.I.T.H. helper started for the owner account.");

const deps = { run: runClaude, now: () => Date.now(), serverTimestamp: () => admin.firestore.FieldValue.serverTimestamp() };
const enqueue = makeQueue();
const requests = db.collection("users").doc(uid).collection("requests");

requests.where("status", "==", "pending").onSnapshot(
  (snap) => {
    snap.docChanges().forEach((ch) => {
      if (ch.type === "removed") return;
      const ref = ch.doc.ref, data = ch.doc.data();
      enqueue(() => handle(ref, data, deps).then((r) => console.log(new Date().toISOString(), "request", ref.id, r)));
    });
  },
  (err) => { console.error("listener error:", err.message); process.exit(1); } // systemd restarts us
);

// Delete finished requests older than one day.
async function tidy() {
  try {
    const cutoff = admin.firestore.Timestamp.fromMillis(Date.now() - 24 * 3600 * 1000);
    const old = await requests.where("createdAt", "<", cutoff).limit(200).get();
    const batch = db.batch();
    old.forEach((d) => batch.delete(d.ref));
    if (!old.empty) await batch.commit();
  } catch (e) { console.error("tidy failed:", e.message); }
}
tidy();
setInterval(tidy, 3600 * 1000);
