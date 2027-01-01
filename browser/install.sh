#!/bin/bash
# Installs E.D.I.T.H.'s browser helper on the edith-browser machine. Usage: install.sh MAILBOX_CODE
set -euo pipefail
BOX="${1:-}"
[[ "$BOX" =~ ^[a-f0-9]{40}$ ]] || { echo "Copy the whole command from E.D.I.T.H.'s Settings, including the long code."; exit 1; }
[ -d ~/.oci ] && { echo "This looks like the OLD machine (it holds your Oracle key). Use edith-browser instead."; exit 1; }
[ -x /usr/local/bin/blood-browser ] || { echo "Blood Browser isn't installed on this machine yet."; exit 1; }
id edithweb >/dev/null 2>&1 || sudo useradd -r -m -s /usr/sbin/nologin edithweb
T=$(mktemp); curl -fsSL https://raw.githubusercontent.com/jb0hara/EDITH/main/browser/edith_browser.py -o "$T"; python3 -m py_compile "$T"
sudo install -D -m 644 "$T" /opt/edith-browser/edith_browser.py; rm -f "$T"
printf 'EDITH_BOX=%s\n' "$BOX" | sudo tee /etc/edith-browser.env >/dev/null; sudo chmod 600 /etc/edith-browser.env
sudo tee /etc/systemd/system/edith-browser.service >/dev/null <<'UNIT'
[Unit]
Description=EDITH browser helper
After=network-online.target
Wants=network-online.target
[Service]
User=edithweb
EnvironmentFile=/etc/edith-browser.env
Environment=HOME=/var/lib/edith-browser
StateDirectory=edith-browser
ExecStart=/usr/bin/python3 /opt/edith-browser/edith_browser.py
Restart=always
RestartSec=10
MemoryMax=800M
MemorySwapMax=1G
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectControlGroups=yes
# pages must not reach Oracle's machine-details address or the private network
IPAddressDeny=169.254.0.0/16 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16
[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload; sudo systemctl enable -q edith-browser; sudo systemctl restart edith-browser; sleep 6
echo; sudo systemctl is-active edith-browser; sudo journalctl -u edith-browser -n 3 --no-pager -o cat
