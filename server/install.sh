#!/bin/sh
# Installs the Forensic AI Harness workspace server on this machine with Docker.
#
#   ./install.sh --domain review.example.com      a server your team reaches over HTTPS
#   ./install.sh --local                          a trial on this computer only (http://localhost:8787)
#
# Options: --team "Team name"   --owner "Your name"
#
# For --domain: point the name at this machine first and leave ports 80 and 443 reachable, so the
# HTTPS certificate can be issued. Run it again at any time; it keeps the existing data and settings.
set -eu
cd "$(dirname "$0")"

DOMAIN=""; LOCAL=0; TEAM="Review team"; OWNER=""
while [ $# -gt 0 ]; do
  case "$1" in
    --domain) DOMAIN="${2:?--domain needs a name}"; shift 2 ;;
    --local) LOCAL=1; shift ;;
    --team) TEAM="${2:?--team needs a name}"; shift 2 ;;
    --owner) OWNER="${2:?--owner needs a name}"; shift 2 ;;
    -h|--help) sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown option: $1 (try --help)" >&2; exit 2 ;;
  esac
done

command -v docker >/dev/null 2>&1 || { echo "Docker is not installed. Install Docker Engine (https://docs.docker.com/engine/install/) and run this again." >&2; exit 1; }
docker compose version >/dev/null 2>&1 || { echo "This Docker has no 'docker compose'. Install the Compose plugin and run this again." >&2; exit 1; }
docker info >/dev/null 2>&1 || { echo "Docker is installed but not running, or this user may not use it (try: sudo ./install.sh ...)." >&2; exit 1; }

if [ ! -f .env ]; then
  if [ "$LOCAL" = 1 ]; then
    PUBLIC_URL="http://localhost:8787"; SITE=":80"; BIND="127.0.0.1"; HTTP_PORT=8787; HTTPS_PORT=8443
  elif [ -n "$DOMAIN" ]; then
    case "$DOMAIN" in *://*|*/*|*:*) echo "--domain takes a bare name such as review.example.com" >&2; exit 2 ;; esac
    PUBLIC_URL="https://$DOMAIN"; SITE="$DOMAIN"; BIND="0.0.0.0"; HTTP_PORT=80; HTTPS_PORT=443
  else
    echo "Say where the server will live: --domain review.example.com, or --local for a trial on this computer." >&2; exit 2
  fi
  PASSWORD="$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  umask 077
  cat > .env <<ENV
# Written by install.sh. Keep this file private: it holds the database password.
POSTGRES_PASSWORD=$PASSWORD
PUBLIC_URL=$PUBLIC_URL
SITE_ADDRESS=$SITE
BIND=$BIND
HTTP_PORT=$HTTP_PORT
HTTPS_PORT=$HTTPS_PORT
TEAM_NAME=$TEAM
OWNER_NAME=$OWNER
# Optional single sign-on (set both, then run ./install.sh again):
OIDC_ISSUER=
OIDC_AUDIENCE=
ENV
  echo "Wrote settings to $(pwd)/.env"
else
  echo "Using the existing settings in $(pwd)/.env"
fi

echo "Starting the server (the first run builds it, which takes a minute or two)..."
docker compose up -d --build --quiet-pull

printf "Waiting for it to come up"
i=0
until [ "$(docker compose ps --format '{{.Health}}' server 2>/dev/null)" = "healthy" ]; do
  i=$((i + 1))
  if [ "$i" -gt 90 ]; then
    echo; echo "The server did not become healthy. Its log:" >&2
    docker compose logs --tail 40 server >&2
    exit 1
  fi
  printf "."; sleep 2
done
# The web server starts once the server is healthy; give it a moment to begin answering.
i=0
until docker compose exec -T web wget -q --spider http://server:8787/healthz >/dev/null 2>&1; do
  i=$((i + 1)); [ "$i" -gt 30 ] && break
  printf "."; sleep 1
done
sleep 2
echo " ready."

PUBLIC_URL="$(sed -n 's/^PUBLIC_URL=//p' .env | tail -1)"
LINK="$(docker compose logs --no-log-prefix server 2>/dev/null | sed -n 's/^OWNER INVITE LINK: //p' | tail -1)"
echo
echo "The server is running at $PUBLIC_URL"
if [ -n "$LINK" ]; then
  echo
  echo "You are the first owner. Open Forensic AI Harness on your computer, go to"
  echo "Settings > Workspace server, and paste this link under \"Invite link\":"
  echo
  echo "  $LINK"
  echo
  echo "It works once. Invite everyone else from Settings > Team in the app."
else
  echo "An owner has already joined. Invite others from Settings > Team in the app."
  echo "Lost every owner computer? Run:  docker compose run --rm server node src/index.ts new-owner-invite"
fi
case "$PUBLIC_URL" in
  https://*) echo; echo "If the app cannot connect yet, the HTTPS certificate may still be on its way: check 'docker compose logs web'." ;;
esac
