# 9. Running a workspace server

This chapter is for the person who sets up the server a team shares. Using it from the app is in
[chapter 7](07-teams.md).

## What you need

- A small Linux machine (1 CPU, 1 GB of memory is enough to start) with Docker installed.
- A name for it, such as `review.example.com`, pointing at the machine, with ports 80 and 443 reachable so the
  certificate that secures connections (HTTPS) can be issued automatically.

## Install

Copy the `server` folder to the machine and run:

```bash
./install.sh --domain review.example.com --team "Fraud review" --owner "Your name"
```

The script starts the database, the server and a web server that handles HTTPS on its own, then prints an
**owner invite link**. Open the app, go to **Settings › Workspace server**, paste the link under **Invite link**
and press **Join the workspace**. You are now the team's first owner. The link works once.

To try it on your own computer first:

```bash
./install.sh --local
```

That runs the server at `http://localhost:8787`, reachable from this computer only.

## On DigitalOcean

Two ready-made ways to put the server on DigitalOcean. Both need a DigitalOcean account, and DigitalOcean bills
you for what they create. Neither has been tested as widely as the install script above; tell us if one fails.

### One click: App Platform

[Deploy to DigitalOcean](https://cloud.digitalocean.com/apps/new?repo=https://github.com/CiteSeal/CiteSeal/tree/main)
creates one small app that runs the server and one development PostgreSQL database. You need no machine and no
domain name: DigitalOcean gives the server an HTTPS address ending in `ondigitalocean.app`.

1. Follow the link, change **TEAM_NAME** if you like, and create the app.
2. When the first deployment finishes, open the app's **Runtime Logs** and copy the line that starts
   `OWNER INVITE LINK:`. Do this straight away; the link is printed once.
3. In the app, go to **Settings › Workspace server**, paste the link under **Invite link** and press **Join the workspace**.

Keep the app at one instance. Live updates between teammates pass through the memory of a single server process,
so a second instance would make them unreliable. A development database is DigitalOcean's smallest kind; read
their terms for how it is backed up before you rely on it.

### A droplet you control

`server/deploy/digitalocean-droplet.sh` is a start-up script for a new Ubuntu droplet (DigitalOcean's name for a virtual machine). It installs Docker, fetches
CiteSeal and runs the same `install.sh` as above.

1. Create a droplet (Ubuntu, 1 GB of memory is enough to start) and paste the script into **Advanced Options >
   Add Initialization scripts**. Set `DOMAIN` at the top of the script to a name that already points at the
   droplet, or leave it empty for a trial.
2. Wait about five minutes, then log in over SSH (a remote command line) as root, the administrator account. The owner invite link is shown at login and kept in
   `/root/citeseal-server.txt`.

With `DOMAIN` left empty the server gets a name made from the droplet's address, such as
`203-0-113-7.sslip.io`. That works without owning a domain, but it depends on the free sslip.io service and
changes if the droplet's address changes. Use your own domain for a server your team will rely on.

## What the server stores

- **An account list:** names, roles, each computer's public keys (codes that identify it), and who is in which project.
- **Locked (encrypted) project logs and conversations.** The server has no key for these. They can only be read on the
  computers of that project's members.
- **The workspace's AI model setup, locked**, if an owner made one: the model, its address and its API key, which
  only owners' and reviewers' computers can open (see [chapter 2](02-ai-models.md#the-workspace-setup)).
- **A log of account changes:** who was invited, who joined, who was added to which project, and when the workspace's
  AI model setup was set, changed or removed.

It stores no documents and no cloud sign-ins, and no access key for an AI model that it can read.

## Looking after it

| Task | How |
|---|---|
| Back up | Back up the `harness-db` Docker volume, where the database keeps its data. The backup is unreadable without members' computers, by design. |
| Update | Back up first. Then replace the `server` folder with the new version and run `./install.sh` again. Data and settings are kept. When a new version needs the database laid out differently, the server changes it as it starts and names what it applied in its log (`Applied migrations: …`). |
| Turn on single sign-on | So people can join with their usual work login (single sign-on): set `OIDC_ISSUER` and `OIDC_AUDIENCE` (your login service's details) in `.env`, the server's settings file, and run `./install.sh` again. Invite people with their email address; they join with **Sign in with your organization's account**. |
| An owner lost every computer | `docker compose run --rm server node src/index.ts new-owner-invite` prints a fresh owner link, valid for a day. |
| See what is running | `docker compose ps`, and `docker compose logs server` or `docker compose logs web`. |

## Things to know

- **If every computer in a project is lost, that project's shared data cannot be recovered.** The server cannot
  read it. Keep at least two members, on separate computers, in every project that matters.
- **Removing someone stops them receiving anything new.** They keep what their computer already downloaded.
- **The server operator can see** team and member names, roles, project membership, when entries arrive and how
  large they are. Not their content.
