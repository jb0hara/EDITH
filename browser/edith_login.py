#!/usr/bin/env python3
"""Saves website logins for E.D.I.T.H.'s browser, on this machine only.
  sudo edith-login add      save or replace a login
  sudo edith-login list     show saved sites (never passwords)
  sudo edith-login remove   delete one"""
import getpass, json, os, re, sys

PATH = os.environ.get("EDITH_LOGINS", "/etc/edith-browser/logins.json")
RISKY = re.compile(r"(google|gmail|apple|icloud|microsoft|outlook|live|paypal|afterpay|commbank|nab|anz|westpac|bankwest|bendigo|suncorp|ing|macquarie|my\.gov|ato\.gov|medicare|health|paypal|amazon|oracle|github|firebase)\b", re.I)


def load():
    try:
        with open(PATH) as f: return json.load(f)
    except FileNotFoundError: return {}


def save(d):
    os.makedirs(os.path.dirname(PATH), mode=0o700, exist_ok=True)
    fd = os.open(PATH + ".new", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f: json.dump(d, f)
    os.replace(PATH + ".new", PATH)


def host(s):
    h = re.sub(r"^https?://", "", s.strip().lower()).split("/")[0].split(":")[0]
    return h[4:] if h.startswith("www.") else h


def main():
    if os.geteuid() != 0: sys.exit("Start the command with sudo.")
    do, d = (sys.argv[1:] or ["help"])[0], load()
    if do == "add":
        h = host(input("Website address where you type the password (e.g. example.com.au): "))
        if not re.fullmatch(r"[a-z0-9-]+(\.[a-z0-9-]+)+", h) or len(h.split(".")) < 2 or h in ("com.au", "net.au", "org.au", "gov.au", "co.uk"):
            sys.exit("That doesn't look like a website address.")
        if RISKY.search(h):
            print("\nThis looks like an email, money, government, health or account-control site.\nIf this browser were ever broken into, the damage could be serious. I'd leave it out.")
            if input("Type YES to save it anyway: ") != "YES": sys.exit("Not saved.")
        u = input("Username or email: ").strip()
        p = getpass.getpass("Password (nothing shows while you type or paste): ")
        if not u or not p: sys.exit("Not saved: both are needed.")
        d[h] = {"user": u, "password": p}; save(d)
        print(f"Saved for {h}. E.D.I.T.H. can only use it on that site.")
    elif do == "list":
        print("\n".join(f"{h}  ({v['user']})" for h, v in sorted(d.items())) or "No logins saved.")
    elif do == "remove":
        h = host(input("Website to remove: "))
        if d.pop(h, None) is None: sys.exit("Not in the list.")
        save(d); print(f"Removed {h}.")
    else: print(__doc__)


if __name__ == "__main__":
    try: main()
    except (KeyboardInterrupt, EOFError): print("\nNot saved.")
