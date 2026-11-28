#!/bin/sh
# Start-up script ("user data") for a new DigitalOcean droplet running Ubuntu.
# Paste it into Advanced Options > Add Initialization scripts when creating the droplet, or pass it
# with `doctl compute droplet create ... --user-data-file digitalocean-droplet.sh`.
#
# It installs Docker, fetches CiteSeal and runs server/install.sh. About five minutes after the
# droplet starts, the owner invite link is shown when you log in over SSH, and kept in
# /root/citeseal-server.txt. A log of the set-up is in /var/log/citeseal-setup.log.

# The name your team will reach the server at. Point it at the droplet's address before the droplet
# starts (a reserved IP makes that possible). Leave it empty to get a name made from the droplet's
# address, such as 203-0-113-7.sslip.io: fine for a trial, but it depends on the sslip.io service.
DOMAIN=""
TEAM="Review team"
OWNER=""

set -eu
exec >/var/log/citeseal-setup.log 2>&1
export DEBIAN_FRONTEND=noninteractive

command -v curl >/dev/null 2>&1 || { apt-get update -y; apt-get install -y curl; }
command -v git >/dev/null 2>&1 || { apt-get update -y; apt-get install -y git; }
command -v docker >/dev/null 2>&1 || curl -fsSL https://get.docker.com | sh

if [ -z "$DOMAIN" ]; then
  IP="$(curl -fsS --max-time 5 http://169.254.169.254/metadata/v1/interfaces/public/0/ipv4/address || true)"
  [ -n "$IP" ] || { echo "Could not find this droplet's public address. Set DOMAIN at the top of the script."; exit 1; }
  DOMAIN="$(printf '%s' "$IP" | tr . -).sslip.io"
fi

[ -d /opt/citeseal ] || git clone --depth 1 https://github.com/CiteSeal/CiteSeal.git /opt/citeseal
cd /opt/citeseal/server

umask 077
if [ -n "$OWNER" ]; then
  ./install.sh --domain "$DOMAIN" --team "$TEAM" --owner "$OWNER" | tee /root/citeseal-server.txt
else
  ./install.sh --domain "$DOMAIN" --team "$TEAM" | tee /root/citeseal-server.txt
fi

# Show the result at the next SSH login. Only root can read it: the link makes its holder the owner.
cat > /etc/profile.d/citeseal.sh <<'MOTD'
[ -r /root/citeseal-server.txt ] && { echo; echo "CiteSeal workspace server (from /root/citeseal-server.txt):"; sed -n '/The server is running/,$p' /root/citeseal-server.txt; echo; }
MOTD
