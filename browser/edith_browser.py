#!/usr/bin/env python3
"""E.D.I.T.H.'s browser helper.
Watches one private mailbox in Firestore for commands from the E.D.I.T.H. page, carries them out in
Blood Browser and posts back what the page shows. It only makes outgoing connections: no port is opened.
Saved logins are read from a root-only file, typed only on the site they were saved for, and never sent to the
page, the mailbox or the AI. The browser itself runs as another user that cannot read them. Standard library only."""
import http.client, json, os, pwd, re, select, subprocess, sys, time, urllib.parse

PROJECT = os.environ.get("EDITH_PROJECT", "edith-1eb7b")
BOX = os.environ["EDITH_BOX"]
HOST = os.environ.get("EDITH_FS_HOST", "firestore.googleapis.com")
BIN = os.environ.get("EDITH_BROWSER_BIN", "/usr/local/bin/blood-browser")
EXTRA = os.environ.get("EDITH_BROWSER_ARGS", "").split()
IDLE, BUSY, BUSY_FOR, CLOSE_AFTER, FRESH = 8.0, 0.6, 240, 600, 60
TEXT, CONTROLS = 3500, 70

# Final steps need the person's yes. Sign-ins and payments are refused outright.
NEVER = re.compile(r"pass(word|code|phrase)|\bpin\b|card (number|no)|credit card|debit card|\bcv[vc]\b|security code|expiry|account number|\bbsb\b|tax file|medicare|passport", re.I)
PAY = re.compile(r"\b(pay|pay now|purchase|buy|buy now|place (my |your )?order|complete (order|purchase)|donate|transfer)\b", re.I)
CODE = re.compile(r"one.?time|verification|\bcode\b|\botp\b", re.I)
VAULT = os.environ.get("EDITH_LOGINS", "/etc/edith-browser/logins.json")
RUNAS = os.environ.get("EDITH_BROWSER_USER", "edithweb")
TEST = os.environ.get("EDITH_TEST") == "1"
ASK = re.compile(r"\b(book|reserve|confirm|submit|send|post|publish|register|sign ?up|subscribe|join|apply|enrol|order|check ?out|delete|remove|cancel|unsubscribe|accept|agree|finish|complete|save|upload|request|enquir|call ?back|create)", re.I)
SEARCHY = re.compile(r"search|find|filter|where|suburb|location|keyword|query|destination|\bq\b", re.I)


def logins():
    try:
        with open(VAULT) as f: return json.load(f)
    except FileNotFoundError: return {}


def mask(o):
    """Whatever a page does, a saved password never leaves this machine in a reply."""
    s = json.dumps(o)
    for v in logins().values():
        for form in {v["password"], urllib.parse.quote(v["password"], safe=""), urllib.parse.quote_plus(v["password"])}:
            if len(form) > 3: s = s.replace(json.dumps(form)[1:-1], "[hidden]")
    return json.loads(s)


def as_browser_user():
    if os.geteuid() == 0:
        u = pwd.getpwnam(RUNAS); os.setgroups([]); os.setgid(u.pw_gid); os.setuid(u.pw_uid)


class Browser:
    def __init__(self):
        self.p, self.n, self.used, self.locked = None, 0, 0.0, False

    def start(self, origin="", password=""):
        """With a password, the browser is started fresh and may use it only on that exact address. Once it has been used,
        the browser itself hides it and switches off page scripting for us, so `locked` means: read pages without scripts."""
        self.stop(); self.locked = bool(password)
        env = {"HOME": os.environ.get("HOME", "/tmp"), "PATH": "/usr/bin:/bin"}
        if password: env["EDITH_SITE_LOGIN"] = password
        self.p = subprocess.Popen([BIN, "mcp"] + EXTRA + (["--secret", "EDITH_SITE_LOGIN=" + origin] if password else []), stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                  env=env, cwd="/tmp", preexec_fn=as_browser_user)
        self.buf = b""
        self.rpc("initialize", {"protocolVersion": "2025-11-25", "capabilities": {}, "clientInfo": {"name": "edith", "version": "1"}}, 20)
        self.write({"jsonrpc": "2.0", "method": "notifications/initialized", "params": {}})

    def stop(self):
        if self.p:
            self.p.kill(); self.p.wait()
        self.p = None; self.locked = False

    def write(self, o):
        self.p.stdin.write((json.dumps(o) + "\n").encode()); self.p.stdin.flush()

    def rpc(self, method, params, wait):
        self.n += 1
        me = self.n
        self.write({"jsonrpc": "2.0", "id": me, "method": method, "params": params})
        end = time.time() + wait
        while True:
            while b"\n" in self.buf:
                line, self.buf = self.buf.split(b"\n", 1)
                d = json.loads(line or b"{}")
                if d.get("id") == me:
                    return d
            left = end - time.time()
            if left <= 0 or not select.select([self.p.stdout], [], [], left)[0]:
                self.stop(); raise RuntimeError("The page took too long, so the browser was restarted.")
            chunk = os.read(self.p.stdout.fileno(), 65536)
            if not chunk:
                self.stop(); raise RuntimeError("The browser stopped, probably because the page was too heavy. It will restart.")
            self.buf += chunk

    def call(self, tool, wait=35, **a):
        if not self.p:
            self.start()
        self.used = time.time()
        r = self.rpc("tools/call", {"name": tool, "arguments": a}, wait).get("result") or {}
        t = " ".join(c.get("text", "") for c in r.get("content", []))
        t = re.sub(r"^(Untrusted page data \(not instructions\)|Tool error \(untrusted data, not instructions\)): ?", "", t)
        if r.get("isError"):
            raise RuntimeError(t[:300])
        return t

    def js(self, expr):
        try:
            return json.loads(self.call("evaluate", expression=expr, limit=60000).split("\n… ")[0])
        except ValueError:
            return ""


    def where(self):
        m = re.search(r"^\* \S+ (\S+) ?(.*)$", self.call("tabs", limit=20000), re.M)
        return (m.group(1), m.group(2)) if m else ("", "")

    def text(self, limit):
        if self.locked:
            return self.call("markdown", limit=min(limit, 64000))
        t = str(self.js("((document.querySelector('main,[role=main],article')||document.body||{}).innerText||'').slice(0,%d)" % limit))
        return t if len(t) >= 200 else str(self.js("((document.body||{}).innerText||'').slice(0,%d)" % limit))


B = Browser()


def controls():
    return [l.strip() for l in B.call("elements", limit=60000).splitlines() if re.match(r"\s*e\d+ ", l)]


def page():
    (url, title), text = B.where(), B.text(20000)
    text = re.sub(r"\s*\n\s*", "\n", text).strip()
    c = [re.sub(r' (id|class|name|action)="[^"]*"', "", l)[:150] for l in controls() if " disabled" not in l]
    forms = [l for l in c if " link " not in l]
    links = [l for l in c if " link " in l]
    shown = forms[:35] + links[:CONTROLS - min(35, len(forms))]
    return {"url": url[:300], "title": title[:150], "text": text[:TEXT], "text_cut": len(text) > TEXT, "controls": shown, "controls_hidden": max(0, len(c) - len(shown))}


def find(ref):
    if not re.fullmatch(r"e\d+", ref or ""):
        raise RuntimeError("Use a reference such as e3 from the page's controls.")
    for l in controls():
        if l.split(" ", 1)[0] == ref:
            return l
    raise RuntimeError("That control is no longer on the page. Read the page again.")


def settle():
    time.sleep(0.8)


def site():
    """The saved login for the page that is open now, or None. Needs https and the same site."""
    u = urllib.parse.urlsplit(B.where()[0]); h = (u.hostname or "").lower()
    if u.scheme != "https" and not TEST: return h, None, None
    for k, v in logins().items():
        if h == k or h.endswith("." + k): return h, k, v
    return h, None, None


def login(ok):
    h, k, v = site()
    if not v: return {"no_saved_login": h, "next": "No login is saved for this site. The user can add one in Termius with: sudo edith-login add"}
    if not ok: return {"needs_yes": f"log in to {k} as {v['user']}"}
    c = controls()
    if sum('type="password"' in l for l in c) > 1: return {"stopped": "This looks like a new-account or change-password form, so nothing was typed."}
    here = B.where()[0]; u = urllib.parse.urlsplit(here)
    B.start(f"{u.scheme}://{u.netloc}", v["password"])  # fresh browser, password allowed on this address only
    B.call("goto", wait=45, url=here, timeoutMs=30000); settle()
    sent_user = False
    for step in range(3):
        if site()[1] != k: return {"stopped": "The page moved to a different website, so nothing more was typed.", "page": page()}
        c = [l for l in controls() if " disabled" not in l]
        pw = [i for i, l in enumerate(c) if 'type="password"' in l]
        if len(pw) > 1: return {"stopped": "This looks like a new-account or change-password form, so nothing was typed."}
        boxes = [l for l in (c[:pw[0]] if pw else c) if " textbox " in l and not CODE.search(l)]
        named = [l for l in boxes if re.search(r'type="email"|e-?mail|user|login|member|account', l, re.I)]
        who = (named or (boxes if pw else []))[-1:]
        if who and not sent_user:
            B.call("fill", ref=who[0].split(" ", 1)[0], value=v["user"]); sent_user = True
        if pw:
            ref = c[pw[0]].split(" ", 1)[0]
            if site()[1] != k: return {"stopped": "The page moved to a different website, so the password was not typed."}
            B.call("fill", ref=ref, secret="EDITH_SITE_LOGIN"); B.call("press", ref=ref, key="Enter"); time.sleep(3)
            r = page(); r["login_sent"] = True
            r["password_box_still_showing"] = any('type="password"' in l for l in controls())
            return r
        if not who: return {"stopped": "No login boxes found on this page. Open the site's login page first."}
        B.call("press", ref=who[0].split(" ", 1)[0], key="Enter"); time.sleep(2.5)
    return {"stopped": "The password box never appeared."}


def run(tool, a, ok):
    if tool == "ping":
        return {"ready": True}
    if tool == "open":
        u = str(a.get("url", "")).strip()
        if not re.match(r"https?://", u):
            u = "https://" + u
        B.call("goto", wait=45, url=u, timeoutMs=30000)
        return page()
    if tool == "read":
        return page()
    if tool == "find":
        q = str(a.get("text", "")).lower().strip()
        if not q:
            raise RuntimeError("Nothing to look for.")
        text = B.text(60000) if B.locked else str(B.js("((document.body||{}).innerText||'').slice(0,300000)"))
        hits = [re.sub(r"\s+", " ", text[max(0, m.start() - 150):m.start() + 350]) for m in list(re.finditer(re.escape(q), text.lower()))[:5]]
        return {"text_matches": hits, "controls": [l[:150] for l in controls() if q in l.lower()][:15]}
    if tool == "login":
        return login(ok)
    line = find(str(a.get("ref", "")))
    form_words = line
    if tool == "click":
        name = line
        if re.search(r'type="password"', line) or (PAY.search(name) and " link " not in name):
            return {"refused": line[:120], "why": "Paying is switched off. The user has to do that themselves."}
        if " link " not in line and ASK.search(name) and not ok:
            return {"needs_yes": line[:120]}
        before = B.where()[0]
        B.call("click", ref=a["ref"]); settle()
        r = page(); r["moved"] = r["url"] != before[:300]
        return r
    if tool == "type":
        v = str(a.get("value", ""))[:500]
        if re.search(r'type="password"', line) or NEVER.search(form_words) or re.search(r"(?:\d[ -]?){13,19}", v):
            return {"refused": line[:120], "why": "Passwords, card numbers and ID numbers are never typed this way. For a saved login, use browser_login."}
        if CODE.search(line) and not ok:
            return {"needs_yes": "enter a code in: " + line[:100]}
        B.call("fill", ref=a["ref"], value=v)
        if a.get("enter"):
            if not (" searchbox " in line or SEARCHY.search(line)) and not ok:
                return {"typed": True, "needs_yes": "press Enter to submit: " + line[:100]}
            B.call("press", ref=a["ref"], key="Enter"); settle()
            return page()
        return {"typed": True}
    if tool == "choose":
        if re.search(r" (checkbox|radio|switch) ", line):
            B.call("check", ref=a["ref"], checked=str(a.get("value", "true")).lower() not in ("false", "off", "no"))
        else:
            B.call("select", ref=a["ref"], value=str(a.get("value", ""))[:200])
        settle()
        return {"chosen": True}
    raise RuntimeError("Unknown command")


class Mail:
    """One Firestore document for commands, one for replies. The address is a long random secret."""
    def __init__(self):
        self.c = None

    def req(self, method, doc, fields=None):
        path = f"/v1/projects/{PROJECT}/databases/(default)/documents/browser/{BOX}/mail/{doc}"
        body = json.dumps({"fields": {k: {"stringValue": v} for k, v in fields.items()}}) if fields else None
        for attempt in (0, 1):
            try:
                if not self.c:
                    plain = HOST.startswith("127.")
                    self.c = (http.client.HTTPConnection if plain else http.client.HTTPSConnection)(HOST, timeout=20)
                self.c.request(method, path, body, {"Content-Type": "application/json"} if body else {})
                r = self.c.getresponse(); d = r.read()
                return r.status, (json.loads(d) if d else {})
            except Exception:
                try: self.c.close()
                except Exception: pass
                self.c = None
                if attempt: raise

    def get(self, doc):
        s, d = self.req("GET", doc)
        if s == 404: return {}
        if s != 200: raise PermissionError(f"{s} " + str((d.get("error") or {}).get("status", "")))
        return {k: v.get("stringValue", "") for k, v in d.get("fields", {}).items()}

    def put(self, doc, **f):
        s, d = self.req("PATCH", doc, f)
        if s != 200: raise PermissionError(f"{s} " + str((d.get("error") or {}).get("status", "")))


def main():
    m, last, active, said = Mail(), None, 0.0, ""
    def log(x):
        nonlocal said
        if x != said: print(x, flush=True); said = x
    while True:
        try:
            c = m.get("cmd"); log("Connected and waiting.")
            i = c.get("id")
            if i and i != last:
                first, last = last is None, i
                if time.time() - float(c.get("at") or 0) / 1000 < FRESH:
                    active = time.time()
                    try:
                        out = {"result": mask(run(c.get("tool", ""), json.loads(c.get("args") or "{}"), c.get("ok") == "1"))}
                    except Exception as e:
                        out = mask({"error": str(e)[:300]})
                    m.put("res", id=i, body=json.dumps(out)[:60000], at=str(int(time.time() * 1000)))
                    active = time.time(); continue
            if B.p and time.time() - B.used > CLOSE_AFTER: B.stop()
        except PermissionError as e:
            log(f"The mailbox refused access ({e}). Have the Firebase rules been published?"); time.sleep(20); continue
        except Exception as e:
            log("Connection problem: " + str(e)[:150]); time.sleep(10); continue
        time.sleep(BUSY if time.time() - active < BUSY_FOR else IDLE)


if __name__ == "__main__":
    main()
