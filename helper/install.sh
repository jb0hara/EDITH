#!/bin/bash
# Run on the Arm VM from inside the helper folder:  bash install.sh you@example.com
set -e
if [ -z "$1" ]; then echo "Usage: bash install.sh YOUR_GOOGLE_EMAIL"; exit 1; fi
cd "$(dirname "$0")"
HERE="$(pwd)"
[ -f package.json ] || npm init -y >/dev/null
npm install firebase-admin
mkdir -p ~/.config/edith ~/edith-work ~/.config/systemd/user
chmod 700 ~/.config/edith
cat > ~/.config/edith/env <<ENVEOF
EDITH_OWNER_EMAIL=$1
GOOGLE_APPLICATION_CREDENTIALS=$HOME/.config/edith/service-account.json
ENVEOF
chmod 600 ~/.config/edith/env
cat > ~/.config/systemd/user/edith-helper.service <<UNITEOF
[Unit]
Description=E.D.I.T.H. helper
After=network-online.target

[Service]
WorkingDirectory=$HERE
EnvironmentFile=%h/.config/edith/env
Environment=PATH=%h/.local/bin:/usr/local/bin:/usr/bin:/bin
ExecStart=/usr/bin/node $HERE/helper.mjs
Restart=always
RestartSec=10

[Install]
WantedBy=default.target
UNITEOF
systemctl --user daemon-reload
echo "Installed. Add the service account key, then run: systemctl --user enable --now edith-helper"
