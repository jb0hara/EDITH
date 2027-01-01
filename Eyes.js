/* E.D.I.T.H.'s eyes: a small live viewfinder. Nothing is recorded or kept. A picture leaves the device only when the
   person taps the button, or (in a live conversation) about once a second while they are actually speaking. */
const css = `
.ey{position:fixed;z-index:40;left:50%;transform:translateX(-50%);top:calc(env(safe-area-inset-top,0px) + 52px);width:min(94vw,460px);background:#06100d;border:1px solid #2ee6a6;padding:8px;box-sizing:border-box}
.ey video{display:block;width:100%;height:36vh;object-fit:cover;background:#000}
.ey .rw{display:flex;gap:8px;margin-top:8px}
.ey button{flex:1;min-height:46px;font:inherit;font-size:16px;color:#dff7ee;background:#0b1512;border:1px solid #2a4a40;border-radius:2px;padding:0 10px}
.ey button.p{flex:2;background:#2ee6a6;color:#04110c;border-color:#2ee6a6;font-weight:600}
.ey button:focus-visible{outline:2px solid #fff;outline-offset:2px}
.ey p{margin:8px 2px 0;font-size:13px;line-height:1.35;color:#9fc4b7}
.pk{position:fixed;inset:0;z-index:90;background:#000;color:#3b5a50;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;font:inherit;text-align:center;touch-action:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}
.pk i{display:block;width:120px;height:3px;background:#12201b}.pk i b{display:block;height:100%;width:0;background:#2ee6a6}
.pk.h i b{width:100%;transition:width 1s linear}
.ph{display:block;max-width:180px;max-height:180px;margin:0 0 6px auto}`;
document.head.appendChild(Object.assign(document.createElement("style"), { textContent: css }));

let box = null, stream = null, video = null, back = true, idle = null, opening = 0;
export const isOpen = () => !!(box && stream);

/* a JPEG of what the camera sees now, or "" */
export function grab(max = 1024, q = 0.7) {
  if (!video || !video.videoWidth) return "";
  const k = Math.min(1, max / Math.max(video.videoWidth, video.videoHeight)), c = document.createElement("canvas");
  c.width = Math.round(video.videoWidth * k); c.height = Math.round(video.videoHeight * k);
  c.getContext("2d").drawImage(video, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", q);
}
export function touch() { clearTimeout(idle); idle = setTimeout(close, 180000); } // closes itself after three quiet minutes

export function close() {
  opening++; clearTimeout(idle);
  if (stream) stream.getTracks().forEach(t => t.stop());
  if (box) box.remove();
  box = stream = video = null;
}

async function start() {
  const me = ++opening, note = box.querySelector("p");
  if (stream) stream.getTracks().forEach(t => t.stop());
  stream = null;
  try {
    // video only: asking for sound as well would cut off the live conversation's microphone on iOS
    const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: back ? "environment" : "user", width: { ideal: 1280 }, height: { ideal: 960 } } });
    if (me !== opening || !box) { s.getTracks().forEach(t => t.stop()); return; }
    stream = s; video.srcObject = s; await video.play().catch(() => {});
    s.getVideoTracks()[0].onended = () => { if (stream === s) close(); };
    touch();
  } catch (e) {
    if (me !== opening || !box) return;
    note.textContent = e && e.name === "NotAllowedError" ? "Camera access is off. Allow it in Settings, Safari, Camera, then try again." : "The camera couldn’t start. Another app may be using it.";
  }
}

/* o: {note, onShot(dataUrl)} */
export function open(o) {
  if (box) { close(); return; }
  box = document.createElement("div"); box.className = "ey"; box.setAttribute("role", "dialog"); box.setAttribute("aria-label", "Camera");
  box.innerHTML = '<video playsinline muted autoplay></video><div class="rw"><button type="button" class="p" data-e="shot">Ask about this</button><button type="button" data-e="flip">Flip</button><button type="button" data-e="close">Close</button></div><p></p>';
  box.querySelector("p").textContent = o.note;
  video = box.querySelector("video");
  box.onclick = e => {
    const b = e.target.closest("[data-e]"); if (!b) return;
    if (b.dataset.e === "close") close();
    else if (b.dataset.e === "flip") { back = !back; start(); }
    else { const d = grab(); if (d) { touch(); o.onShot(d); } }
  };
  document.body.appendChild(box); start();
}

/* Pocket mode: a black screen that ignores stray touches while the conversation carries on. Hold for a second to leave. */
let pk = null;
export function pocket(status) {
  if (pk) return;
  let t = null;
  pk = document.createElement("div"); pk.className = "pk"; pk.setAttribute("role", "button"); pk.tabIndex = 0; pk.setAttribute("aria-label", "Pocket mode. Hold to leave.");
  pk.innerHTML = "<span></span><div>Hold anywhere to leave</div><i><b></b></i>";
  const line = pk.querySelector("span"), tick = setInterval(() => { line.textContent = status(); }, 700); line.textContent = status();
  const leave = () => { clearInterval(tick); clearTimeout(t); if (pk) pk.remove(); pk = null; };
  const down = e => { e.preventDefault(); pk.classList.add("h"); clearTimeout(t); t = setTimeout(leave, 1000); }, up = () => { clearTimeout(t); if (pk) pk.classList.remove("h"); };
  pk.addEventListener("pointerdown", down); ["pointerup", "pointercancel", "pointerleave"].forEach(n => pk.addEventListener(n, up));
  pk.addEventListener("keydown", e => { if (e.key === "Escape" || e.key === "Enter") leave(); }); pk.addEventListener("contextmenu", e => e.preventDefault());
  document.body.appendChild(pk); pk.focus();
  pocket.leave = leave;
}
pocket.leave = () => {};
