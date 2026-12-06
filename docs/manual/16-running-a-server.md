# 16. Running a workspace server

This chapter is for whoever sets up the server a team shares. Using it from the app is in
[chapter 10](10-teams.md).

## What you need

- A small Linux machine with Docker installed (1 CPU and 1 GB of memory is enough to start).
- A name for it, such as `review.example.com`, pointing at the machine, with ports 80 and 443 reachable so the
  certificate that secures connections (HTTPS) can be issued automatically.

## Install

Copy the `server` folder to the machine and run:

```bash
./install.sh --domain review.example.com --team "Fraud review" --owner "Your name"
```

The script starts the database, the server and a web server that handles HTTPS itself, then prints a one-time
**owner invite link**. In the app, go to **Settings › Workspace server**, paste the link under **Invite link**
and press **Join the workspace**. You are now the team's first owner. Opening the link in a browser instead shows a
page with **Open in CiteSeal**, which fills the link in for you ([chapter 10](10-teams.md#joining)).

To try it on your own computer first:

```bash
./install.sh --local
```

That runs the server at `http://localhost:8787`, reachable from this computer only.

## On DigitalOcean

There are two ready-made ways to put the server on DigitalOcean. Both need a DigitalOcean account, and DigitalOcean
bills you for what they create. Neither has been tested as widely as the install script, so use the install script for a
server your team relies on.

### One click: App Platform

[Deploy to DigitalOcean](https://cloud.digitalocean.com/apps/new?repo=https://github.com/CiteSeal/CiteSeal/tree/main)
creates one small app that runs the server and one development PostgreSQL database. You need no machine and no
domain name: DigitalOcean gives the server an HTTPS address ending in `ondigitalocean.app`.

1. Follow the link, change **TEAM_NAME** if you like, and create the app.
2. When the first deployment finishes, open the app's **Runtime Logs** and copy the line that starts
   `OWNER INVITE LINK:`. Do this straight away; the link is printed once.
3. In the app, go to **Settings › Workspace server**, paste the link under **Invite link** and press **Join the
   workspace**.

Keep the app at one instance. Live updates between teammates pass through a single server process's memory, so a
second instance would make them unreliable. A development database is DigitalOcean's smallest kind; check their
terms for how it is backed up before you rely on it.

### A droplet you control

`server/deploy/digitalocean-droplet.sh` is a start-up script for a new Ubuntu droplet (DigitalOcean's name for a
virtual machine). It installs Docker, fetches CiteSeal and runs the same `install.sh` as above.

1. Create a droplet (Ubuntu, 1 GB of memory is enough to start) and paste the script into **Advanced Options >
   Add Initialization scripts**. Set `DOMAIN` at the top of the script to a name that already points at the
   droplet, or leave it empty for a trial.
2. Wait about five minutes, then log in over SSH (a remote command line) as root, the administrator account. The
   owner invite link is shown at login and kept in `/root/citeseal-server.txt`.

With `DOMAIN` left empty the server gets a name made from the droplet's address, such as
`203-0-113-7.sslip.io`. That works without owning a domain, but it depends on the free sslip.io service and
changes if the droplet's address changes. Use your own domain for a server your team will rely on.

## What the server stores

- **An account list:** names, roles, each computer's public keys (codes that identify it), and who is in which project.
- **Encrypted audit logs and conversations of each project.** The server has no key for these. Only the computers of
  that project's members can read them.
- **A log of account changes:** who was invited, who joined, who was added to which project.

It stores no documents, no access keys for AI models and no cloud sign-ins. The workspace AI model setup
([chapter 13](13-ai-models.md#the-workspace-setup)) is a CiteSeal Cloud feature; this server does not offer it.

## Looking after it

| Task | How |
|---|---|
| Back up | Back up the `harness-db` Docker volume, where the database keeps its data. By design, the backup is unreadable without members' computers. |
| Update | Back up first. Then replace the `server` folder with the new version and run `./install.sh` again. Data and settings are kept. If a new version needs a different database layout, the server applies the change as it starts and names it in its log (`Applied migrations: …`). |
| Turn on single sign-on | To let people join with their usual work login: set `OIDC_ISSUER` and `OIDC_AUDIENCE` (your login service's details) in `.env`, the server's settings file, and run `./install.sh` again. Invite people by email address; they join with **Sign in with your organization's account**. |
| An owner lost every computer | `docker compose run --rm server node src/index.ts new-owner-invite` prints a fresh owner link, valid for a day. |
| See what is running | `docker compose ps`, and `docker compose logs server` or `docker compose logs web`. |

## Things to know

- **Keep two members, on separate computers, in every project that matters**: the server cannot recover a project's
  data (see [chapter 10](10-teams.md#what-is-shared-and-what-stays-on-your-computer)).
- **Removing someone stops anything new reaching them**; they keep what they already downloaded (see
  [chapter 10](10-teams.md#what-is-shared-and-what-stays-on-your-computer)).
- **The server operator can see** team and member names, roles, project membership, and when entries arrive and how
  large they are, but not their content.
