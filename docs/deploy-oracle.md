# Deploying DevDesk on Oracle Cloud Always Free

This guide puts DevDesk on one Oracle Cloud virtual machine: the website, the API, the monitoring
worker and PostgreSQL together, with nightly encrypted backups to Oracle Object Storage. Every
resource used is in Oracle's Always Free list. Follow the steps in order.

**Nothing in this guide has been run on a real Oracle VM yet.** Sections 5 to 12 were rehearsed
in an emulated Arm64 Ubuntu 24.04 container on Windows, which has no systemd, no Oracle network
and no real Object Storage. Expect small fixes on first use. Section 18 lists what is still
unverified.

## 0. Before you start: blockers

Do not launch for real users until each of these is settled.

| Blocker                     | Why                                                                                                                                                                                                                                                                                         |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Commercial use**          | Oracle's Free Tier documentation describes Always Free as being for "small-scale applications or perform proof-of-concept testing" and does not say whether commercial use is allowed. **This is not confirmed.** Read Oracle's current Cloud Services Agreement, or ask Oracle in writing. |
| **Idle reclaim**            | Oracle "may reclaim" an Always Free VM that is idle for 7 days (CPU, network and memory all under 20%). DevDesk is light, so this can happen. The documentation does not say whether you are warned. Backups and the rebuild steps (section 15) are your protection.                        |
| **Home region is for life** | Always Free VMs exist only in the home region you pick at sign-up. India has Mumbai (`ap-mumbai-1`) and Hyderabad (`ap-hyderabad-1`), each with one availability domain. If Arm capacity is "out of host capacity", the only option is to try again later.                                  |
| **A hostname**              | HTTPS needs a domain name pointing at the VM. A free dynamic-DNS subdomain costs $0; your own domain costs about $10–15 a year.                                                                                                                                                             |
| **No support, no SLA**      | Oracle's FAQ says accounts using only Always Free resources "are not eligible for Oracle Support" and have no service level agreement. Help comes from community forums.                                                                                                                    |
| **Stay active**             | Oracle's FAQ says accounts "left idle for 30 days or more may be deemed abandoned" and can be suspended. Sign in to the Oracle console at least every few weeks.                                                                                                                            |

## 1. What you will build

```
Browser ──HTTPS──▶ Caddy (ports 80, 443)
                     ├── /api/*  ──▶ DevDesk API     127.0.0.1:4000   (devdesk-api.service)
                     └── other   ──▶ /srv/devdesk/web (built frontend)
                   DevDesk worker                                    (devdesk-worker.service)
                   PostgreSQL 17                     127.0.0.1:5432
                   Nightly backup ──age-encrypted──▶ Object Storage bucket (devdesk-backup.timer)
```

| Thing on the server        | Owner                                            | Purpose                                                                                    |
| -------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| `/opt/devdesk/app`         | `ubuntu` (you)                                   | The code. Services can read it but not change it.                                          |
| `/srv/devdesk/web`         | root, readable by all                            | The built frontend that Caddy serves                                                       |
| `/etc/devdesk/*.env`       | root, mode 600                                   | Settings and secrets, read by systemd                                                      |
| `/etc/devdesk/rclone.conf` | `devdesk_backup`, mode 600                       | Object Storage keys for uploads                                                            |
| `/var/lib/devdesk-backup`  | `devdesk_backup`, mode 700                       | The last few local backups                                                                 |
| OS user `devdesk`          | no login, no home                                | Runs the API and the worker                                                                |
| OS user `devdesk_backup`   | no login, no home                                | Runs the backup                                                                            |
| Database roles             | `devdesk_owner`, `devdesk_app`, `devdesk_backup` | Owns tables (migrations only); reads and writes rows (the app); reads everything (backups) |

## 2. Keep it at $0

- **Never upgrade the account** to Pay As You Go. Oracle says Always Free accounts are not charged
  unless you upgrade.
- During the first 30 days the account also has trial credits. **Only create resources labelled
  "Always Free-eligible".** Anything else stops working when the trial ends.
- Create a **budget alert**: Billing & Cost Management → Budgets → Create Budget, amount 1 (USD),
  alert at 1% of actual spend, sent to your email. Budgets are free. **A budget only sends an
  email; it never stops or caps spending**, and Oracle checks it about once a day. It is a warning,
  not a safety net.
- Once you upgrade there is no way back: Oracle's FAQ says there is "no option to downgrade".
- Stay inside these limits: Arm (A1) VMs 2 OCPU and 12 GB memory in total; block storage 200 GB in
  total including boot volumes; 5 volume backups; Object Storage 20 GB and 50,000 requests a
  month; everything in the home region. Oracle deletes **all** your objects if you are over 20 GB
  when the trial ends.
- Do not create a load balancer, a second region subscription, a reserved public IP, paid
  monitoring or logging services, or block-volume backup policies.
- Keep `AI_PROVIDER=off`. Real AI briefings are billed by Anthropic.

## 3. Create the VM

In the Oracle console: Compute → Instances → Create instance.

| Setting     | Value                                                                                 |
| ----------- | ------------------------------------------------------------------------------------- |
| Image       | Canonical Ubuntu 24.04 (the **aarch64** build)                                        |
| Shape       | Ampere → `VM.Standard.A1.Flex`, **1 OCPU, 4 GB memory**                               |
| Networking  | Create a new virtual cloud network with a public subnet; assign a public IPv4 address |
| SSH keys    | Upload your public key, or let Oracle generate a pair and download both               |
| Boot volume | 50 GB (the default)                                                                   |

Check that the shape and image show "Always Free-eligible" before choosing Create.

Then open the VM's subnet → Security List → Add Ingress Rules:

| Source CIDR | Protocol | Port | Why                                 |
| ----------- | -------- | ---- | ----------------------------------- |
| `0.0.0.0/0` | TCP      | 80   | HTTPS certificates and the redirect |
| `0.0.0.0/0` | TCP      | 443  | The website                         |

Change the existing SSH rule (port 22) from `0.0.0.0/0` to your own IP address followed by `/32`.

Finally, point your hostname's DNS **A record** at the VM's public IP address. Caddy cannot get a
certificate until this resolves.

## 4. First login and base setup

From your computer (Git Bash, PowerShell or a terminal):

```bash
ssh -i path/to/your-key ubuntu@YOUR_VM_IP
```

On the VM:

```bash
sudo apt update && sudo apt full-upgrade -y
sudo reboot
```

Log in again, then add 2 GB of swap (the build briefly needs more memory than 4 GB leaves free):

```bash
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

Open ports 80 and 443 in the VM's own firewall. Oracle's Ubuntu images block everything except
SSH, separately from the security list:

```bash
sudo iptables -I INPUT -p tcp -m multiport --dports 80,443 -m conntrack --ctstate NEW -j ACCEPT
sudo netfilter-persistent save
sudo iptables -L INPUT -n --line-numbers
```

The list should show the new ACCEPT rule above the final REJECT rule. Do not also switch on
`ufw`: Oracle's images manage the firewall with these iptables rules. Nothing else needs opening:
PostgreSQL and the API listen on 127.0.0.1 only.

Confirm that SSH accepts keys only (the output should say `passwordauthentication no`):

```bash
sudo sshd -T | grep -i passwordauthentication
```

Ubuntu installs its own security updates automatically (`unattended-upgrades`). Leave that on.
It does **not** update the extra repositories added in section 5 (Node.js, PostgreSQL, Caddy), and
it does not reboot. Once a month, run:

```bash
sudo apt update && sudo apt upgrade -y
ls /var/run/reboot-required 2>/dev/null && echo "Reboot needed: run sudo reboot"
```

## 5. Install the software

All of these publish Arm64 builds.

**Node.js 22** (from NodeSource; see https://github.com/nodesource/distributions):

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x -o nodesource_setup.sh
sudo bash nodesource_setup.sh
sudo apt install -y nodejs
node --version
```

The version must start with `v22`. The services expect Node at `/usr/bin/node`; check with
`which node`.

**PostgreSQL 17** from the PostgreSQL project's repository (Ubuntu 24.04's own packages are
version 16; see https://www.postgresql.org/download/linux/ubuntu/):

```bash
sudo apt install -y postgresql-common
sudo /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh
sudo apt install -y postgresql-17
pg_lsclusters
```

`pg_lsclusters` should show `17 main 5432 online`. PostgreSQL listens on the VM only, not on the
internet.

**Caddy** from its official repository (the commands from "Debian, Ubuntu, Raspbian" at
https://caddyserver.com/docs/install; check them there if anything fails):

```bash
sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
sudo apt update
sudo apt install -y caddy
caddy version
```

**age, rclone, curl and git**:

```bash
sudo apt install -y age rclone curl git
```

## 6. Users, folders and the database

Service users with no password, no home folder and no login shell:

```bash
sudo useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin devdesk
sudo useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin devdesk_backup
sudo install -d -m 755 /etc/devdesk /srv/devdesk
sudo install -d -m 755 -o ubuntu -g ubuntu /opt/devdesk
```

Get the code onto the VM. Until there is a Git remote, use a bundle. On **your computer**, in the
repository (commit your changes first):

```bash
git bundle create devdesk.bundle HEAD main
git bundle verify devdesk.bundle
scp -i path/to/your-key devdesk.bundle ubuntu@YOUR_VM_IP:~/
```

On the **VM**:

```bash
git clone --branch main ~/devdesk.bundle /opt/devdesk/app
test ! -e /opt/devdesk/app/.env && echo "Good: no .env file in the checkout"
```

Copy the settings templates. The `.env` files on the server live in `/etc/devdesk`, never in the
checkout: the API and worker would also read a `.env` file in `/opt/devdesk/app`, so make sure
there is none.

```bash
cd /opt/devdesk/app
sudo install -m 600 deploy/env/api.env.example /etc/devdesk/api.env
sudo install -m 600 deploy/env/worker.env.example /etc/devdesk/worker.env
sudo install -m 600 deploy/env/migrate.env.example /etc/devdesk/migrate.env
```

Create the database and its three roles. The two passwords are generated, written straight into
the settings files and never shown:

```bash
APP_PW=$(openssl rand -hex 24)
OWNER_PW=$(openssl rand -hex 24)
sudo -u postgres psql -v ON_ERROR_STOP=1 -v app_pw="$APP_PW" -v owner_pw="$OWNER_PW" <<'SQL'
CREATE ROLE devdesk_owner LOGIN PASSWORD :'owner_pw';
CREATE ROLE devdesk_app LOGIN PASSWORD :'app_pw';
CREATE ROLE devdesk_backup LOGIN;
GRANT pg_read_all_data TO devdesk_backup;
CREATE DATABASE devdesk OWNER devdesk_owner;
REVOKE ALL ON DATABASE devdesk FROM PUBLIC;
GRANT CONNECT ON DATABASE devdesk TO devdesk_app, devdesk_backup;
\connect devdesk
GRANT USAGE ON SCHEMA public TO devdesk_app;
-- Tables created later by migrations (run as devdesk_owner) are usable by the app.
ALTER DEFAULT PRIVILEGES FOR ROLE devdesk_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO devdesk_app;
ALTER DEFAULT PRIVILEGES FOR ROLE devdesk_owner IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO devdesk_app;
SQL
sudo sed -i "s|REPLACE_WITH_APP_PASSWORD|$APP_PW|" /etc/devdesk/api.env /etc/devdesk/worker.env
sudo sed -i "s|REPLACE_WITH_OWNER_PASSWORD|$OWNER_PW|" /etc/devdesk/migrate.env
unset APP_PW OWNER_PW
```

`devdesk_backup` has no password: it logs in through the local socket as the matching OS user.

## 7. Settings

Generate the production encryption key directly into the file (it is not displayed here):

```bash
sudo sed -i "s|^TOKEN_ENCRYPTION_KEY=.*|TOKEN_ENCRYPTION_KEY=$(openssl rand -base64 32)|" /etc/devdesk/api.env
```

**Save a copy of this key in your password manager**, next to the backup key from section 11. A
restored database is only fully usable with the same key (section 15). To copy it, display it
once with `sudo grep ^TOKEN_ENCRYPTION_KEY= /etc/devdesk/api.env`, paste it into the password
manager, then clear the terminal.

Create a **separate GitHub App for production**, following
[github-app-setup.md](github-app-setup.md) with:

| Field        | Value                                            |
| ------------ | ------------------------------------------------ |
| Homepage URL | `https://YOUR_HOSTNAME`                          |
| Callback URL | `https://YOUR_HOSTNAME/api/auth/github/callback` |

Then edit the API settings and fill in `WEB_ORIGIN`, `GITHUB_APP_CLIENT_ID`,
`GITHUB_APP_CLIENT_SECRET` and `GITHUB_APP_SLUG`:

```bash
sudo nano /etc/devdesk/api.env
```

Leave `NODE_ENV=production`, `API_HOST=127.0.0.1` and `AI_PROVIDER=off` as they are.

## 8. Build, migrate and publish

**Never set `NODE_ENV=production` in your shell.** `npm ci` would then skip the build tools
(`prisma`, `vite`) and the build would fail. Production mode comes only from the service settings
files.

```bash
cd /opt/devdesk/app
npm ci
npm run build
```

Apply the migrations as the owner role. The subshell `( … )` keeps the owner password out of your
session afterwards:

```bash
( set -a; . <(sudo cat /etc/devdesk/migrate.env); set +a; npm run db:deploy && npm run db:status )
```

The last line should say the database schema is up to date.

Publish the frontend where Caddy can read it:

```bash
sudo rm -rf /srv/devdesk/web.new
sudo cp -r /opt/devdesk/app/apps/web/dist /srv/devdesk/web.new
sudo chmod -R a+rX /srv/devdesk/web.new
sudo rm -rf /srv/devdesk/web
sudo mv /srv/devdesk/web.new /srv/devdesk/web
```

## 9. Start the services

```bash
cd /opt/devdesk/app
sudo cp deploy/systemd/devdesk-api.service deploy/systemd/devdesk-worker.service /etc/systemd/system/
sudo systemd-analyze verify /etc/systemd/system/devdesk-api.service /etc/systemd/system/devdesk-worker.service
sudo systemctl daemon-reload
sudo systemctl enable --now devdesk-api devdesk-worker
systemctl status devdesk-api devdesk-worker --no-pager
curl -s http://127.0.0.1:4000/api/health/ready
```

The last command should print `{"status":"ok"}`. If a service is not running, read its log:

```bash
journalctl -u devdesk-api -n 50 --no-pager
```

Configuration errors name the variable, never its value.

## 10. Caddy and HTTPS

```bash
cd /opt/devdesk/app
sudo cp deploy/caddy/Caddyfile /etc/caddy/Caddyfile
sudo sed -i 's/devdesk.example.com/YOUR_HOSTNAME/' /etc/caddy/Caddyfile
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

Open `https://YOUR_HOSTNAME`. The first visit can take a few seconds while Caddy obtains the
certificate. If it fails, check `journalctl -u caddy -n 50 --no-pager`: usually DNS does not point
at the VM yet, or port 80 or 443 is closed in the security list or the VM firewall.

## 11. Backups

Each night at about 03:15 UTC the database is dumped, encrypted with
[age](https://github.com/FiloSottile/age) to a public key, and uploaded to a private Object
Storage bucket. The private key that can decrypt it never goes on the server, so someone who
breaks into the VM cannot read old backups.

**a. Make the key pair on your computer.** On Windows: `winget install FiloSottile.age`, then in a
new terminal:

```bash
age-keygen -o devdesk-backup-key.txt
```

It prints `Public key: age1…`. Store `devdesk-backup-key.txt` in your password manager and keep an
offline copy: **without it, no backup can be restored.** The public key is not secret.

**b. Put the public key on the VM:**

```bash
echo "age1...your public key..." | sudo tee /etc/devdesk/backup-recipients.txt
```

**c. Create the bucket.** Storage → Buckets → Create bucket, named `devdesk-backups`, Standard
tier, in the home region. Leave it private. Note the **namespace** shown on the bucket's page.

**d. Give uploads their own limited user.** Identity & Security:

1. Create a group `devdesk-backup-writers` and a user `devdesk-backup` in it (no console password).
2. Create a policy in your compartment. This is Oracle's documented "write-only access to a
   bucket" example. If the group is in an identity domain other than the default one, write it
   as `DOMAIN_NAME/devdesk-backup-writers`:

   ```
   Allow group devdesk-backup-writers to read buckets in compartment YOUR_COMPARTMENT where target.bucket.name = 'devdesk-backups'
   Allow group devdesk-backup-writers to manage objects in compartment YOUR_COMPARTMENT where all {target.bucket.name = 'devdesk-backups', any {request.permission = 'OBJECT_CREATE', request.permission = 'OBJECT_INSPECT'}}
   ```

   This user can add new backups and list them, but not download, overwrite or delete them, so
   someone who breaks into the VM cannot destroy your backup history. It also cannot do
   multipart uploads (those need `OBJECT_OVERWRITE` and `OBJECT_READ`), which is why
   `rclone.conf` sends every backup in a single request (`upload_cutoff = 4G`).

3. On the user, create a **Customer Secret Key**. Oracle shows the secret once: put it straight
   into the rclone settings in step e.

**e. rclone settings:**

```bash
cd /opt/devdesk/app
sudo install -m 600 -o devdesk_backup -g devdesk_backup deploy/env/rclone.conf.example /etc/devdesk/rclone.conf
sudo nano /etc/devdesk/rclone.conf
```

Fill in the namespace, the region identifier (such as `ap-mumbai-1`), and the access key and
secret from step d. The endpoint format comes from Oracle's S3 Compatibility API documentation.

**f. Delete old backups automatically.** Allow Object Storage to apply lifecycle rules (replace the
region):

```
Allow service objectstorage-ap-mumbai-1 to manage object-family in compartment YOUR_COMPARTMENT
```

Then on the bucket → Lifecycle Policy Rules, add two rules: delete objects with prefix `daily/`
after 14 days, and with prefix `weekly/` after 60 days (about 8 weekly copies). Nightly backups of
DevDesk are small, far below the 20 GB Always Free limit.

**g. Install and run the first backup:**

```bash
cd /opt/devdesk/app
sudo install -m 755 deploy/scripts/backup.sh /usr/local/sbin/devdesk-backup
sudo install -m 600 deploy/env/backup.env.example /etc/devdesk/backup.env
sudo cp deploy/systemd/devdesk-backup.service deploy/systemd/devdesk-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl start devdesk-backup.service
journalctl -u devdesk-backup -n 20 --no-pager
```

The log should end with `devdesk-backup: uploaded devdesk-….dump.age (… bytes).` Check the object
appears under `daily/` in the bucket, then switch on the nightly timer:

```bash
sudo systemctl enable --now devdesk-backup.timer
systemctl list-timers devdesk-backup.timer --no-pager
```

**h. Get told when a backup fails or never runs.** Without this, a broken backup is silent. The
script calls a "ping URL" when it starts, succeeds or fails. Use a **dead man's switch** service,
which emails you when the success ping is late, so you also hear about it when the VM is gone
and the backup never ran at all.

1. Create a check with a free dead-man's-switch service, for example
   [Healthchecks.io](https://healthchecks.io), which uses exactly this `/start` and `/fail`
   convention. **Read its terms and plan limits first**: whether its free plan allows commercial
   use has not been checked. Set the period to 1 day and the grace time to 3 hours.
2. Put its ping URL in the backup settings (never in Git), and run a backup:

   ```bash
   sudo nano /etc/devdesk/backup.env
   sudo systemctl start devdesk-backup.service
   ```

   In `nano`, set `BACKUP_PING_URL=https://...` to the URL the service gave you.

3. The service should show a successful ping. Then test a failure: in `backup.env` change
   `PGDATABASE=devdesk` to `PGDATABASE=wrong`, start the service again, and check that you get
   a failure alert. Change it back and run it once more.

Oracle's own Notifications service is also Always Free (1,000 emails a month), but sending from
the VM needs the OCI command-line tool and extra permissions, and it cannot tell you when the VM
itself has disappeared.

**i. Check the most recent successful backup** at any time:

```bash
sudo cat /var/lib/devdesk-backup/last-success
systemctl list-timers devdesk-backup.timer --no-pager
journalctl -u devdesk-backup --since "2 days ago" --no-pager | tail -n 5
sudo -u devdesk_backup env HOME=/var/lib/devdesk-backup RCLONE_CONFIG=/etc/devdesk/rclone.conf rclone lsl oci:devdesk-backups/daily/
```

The first line shows the time, file name and size of the last backup that was uploaded. The last
command lists what is really in the bucket.

## 12. Prove a backup restores

Do this after the first backup, and again every month. On **your computer**, with Docker running:

1. Download the newest object under `daily/` from the bucket in the Oracle console.
2. In Git Bash, from the DevDesk repository root, with `age` installed:

   ```bash
   bash deploy/scripts/restore-test.sh ~/Downloads/devdesk-XXXX.dump.age path/to/devdesk-backup-key.txt
   ```

It restores into a throwaway PostgreSQL 17 container, checks with Prisma that every migration in
your checkout is applied, prints the rows in each table, and deletes the container and the
decrypted copy. It ends with `restore-test: PASSED`. Compare the row counts with what you expect
(for example, your number of users and sites).

The drill decrypts production data on your computer for a minute. Use your own machine only.

## 13. Check that it works

- [ ] `https://YOUR_HOSTNAME` loads with a valid certificate; `http://` redirects to `https://`.
- [ ] In the browser's developer tools, the session cookie is named `__Host-devdesk_session` and is
      `Secure` and `HttpOnly`.
- [ ] Sign in with two different GitHub accounts; neither sees the other's projects or sites.
- [ ] Monitoring refuses `http://127.0.0.1` and `http://169.254.169.254`.
- [ ] Add a real public site; within a few minutes it shows a check (the worker is running).
- [ ] The Briefing page says briefings are switched off.
- [ ] `curl -sI http://YOUR_VM_IP:4000` from your computer fails: the API is not reachable directly.
- [ ] A free external uptime monitor checks `https://YOUR_HOSTNAME/api/health/ready`.
- [ ] A backup was uploaded, a test failure produced an alert, and the restore drill passed.
- [ ] `sudo ls -l /etc/devdesk` shows every `.env` file as `-rw-------` owned by root, and
      `rclone.conf` owned by `devdesk_backup`.
- [ ] `test ! -e /opt/devdesk/app/.env` succeeds (no stray settings file).

## 14. Updating DevDesk

On your computer, commit, then make and copy a new bundle as in section 6. On the VM:

```bash
sudo systemctl start devdesk-backup.service
cd /opt/devdesk/app
git pull ~/devdesk.bundle main
npm ci
npm run build
( set -a; . <(sudo cat /etc/devdesk/migrate.env); set +a; npm run db:deploy )
sudo rm -rf /srv/devdesk/web.new
sudo cp -r apps/web/dist /srv/devdesk/web.new
sudo chmod -R a+rX /srv/devdesk/web.new
sudo rm -rf /srv/devdesk/web
sudo mv /srv/devdesk/web.new /srv/devdesk/web
sudo systemctl restart devdesk-api devdesk-worker
```

If a `deploy/` file changed, copy it again as in sections 9–11 and run
`sudo systemctl daemon-reload` before restarting.

## 15. If the VM is lost or reclaimed

1. Create a new VM and repeat sections 3 to 7 (new database passwords are fine).
2. Instead of starting from an empty database, restore the newest backup. On your computer, with
   `age` installed, this decrypts locally and streams the dump to the VM over SSH, so the private
   key never leaves your computer:

   ```bash
   age --decrypt --identity path/to/devdesk-backup-key.txt devdesk-XXXX.dump.age \
     | ssh -i path/to/your-key ubuntu@NEW_VM_IP \
       'sudo -u postgres pg_restore --no-owner --no-acl --role=devdesk_owner --exit-on-error -d devdesk'
   ```

   `--role=devdesk_owner` makes the owner role own the restored tables, so the app role's
   default privileges apply.

3. Put your saved `TOKEN_ENCRYPTION_KEY` (section 7) into `/etc/devdesk/api.env` instead of a
   new one. If it is lost, use a new key and then sign everyone out, as in section 16: the
   stored GitHub tokens cannot be read with a different key until each user signs in again.
4. Continue from section 8 (`npm run db:deploy` will report nothing to apply), then section 9
   onwards, and check with `npm run db:status`.
5. The new VM gets a new public IP address: update the DNS record. (Stopping and starting a VM
   keeps its address; Oracle documents that the ephemeral public IP is released only when the
   instance is terminated.)

Time this once on a spare VM so you know how long recovery takes. **This procedure has not been
tested yet.**

## 16. Rotating credentials

Rotate a credential whenever it may have leaked, when someone who had access leaves, and at least
once a year. Restart the affected service afterwards, then repeat the checks in section 13.

| Credential                | How to rotate                                                                                                                                                                                                                                                                       |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Database passwords        | Generate a new one with `openssl rand -hex 24`, set it with `sudo -u postgres psql -c "\password devdesk_app"` (or `devdesk_owner`), and replace the old value in `api.env` and `worker.env` (app) or `migrate.env` (owner) with `sudo nano`. Restart `devdesk-api devdesk-worker`. |
| GitHub App client secret  | In the GitHub App settings, generate a new client secret, put it in `api.env`, restart `devdesk-api`, check that sign-in works, then delete the old secret on GitHub.                                                                                                               |
| `TOKEN_ENCRYPTION_KEY`    | Generate a new key as in section 7 and restart `devdesk-api`. Then sign everyone out with `sudo -u postgres psql -d devdesk -c 'DELETE FROM sessions'`. Signing in again stores each user's GitHub token under the new key. Save the new key in your password manager.              |
| Object Storage secret key | On the `devdesk-backup` user, create a second Customer Secret Key (two are allowed), put it in `rclone.conf`, run a backup, then delete the old key.                                                                                                                                |
| age backup key            | Make a new pair (11a) and replace `backup-recipients.txt`. **Keep the old private key** until every backup made with it has expired from the bucket (60 days).                                                                                                                      |
| Backup ping URL           | Create a new check in the alert service, update `BACKUP_PING_URL`, then delete the old check.                                                                                                                                                                                       |
| SSH key                   | Add the new public key to `~/.ssh/authorized_keys` on the VM, log in with it, then remove the old line.                                                                                                                                                                             |

The `TOKEN_ENCRYPTION_KEY` procedure follows from how the code stores tokens; it has not been
tested.

## 17. Costs and how to avoid them

| Could cost money                                     | How to avoid it                                               |
| ---------------------------------------------------- | ------------------------------------------------------------- |
| Upgrading to Pay As You Go                           | Never upgrade                                                 |
| Using trial credits on non-Always-Free resources     | Only create "Always Free-eligible" resources                  |
| More than 2 OCPU / 12 GB of A1, or 200 GB of storage | One 1 OCPU / 4 GB VM with a 50 GB boot volume                 |
| More than 5 volume backups                           | No block-volume backup policies; backups go to Object Storage |
| Object Storage over 20 GB                            | Lifecycle rules (section 11f)                                 |
| Resources in another region                          | Everything in the home region                                 |
| Load balancers, paid monitoring and logging          | Not needed: Caddy and systemd do the job                      |
| Anthropic API                                        | `AI_PROVIDER=off`, no key                                     |
| A domain name                                        | A free dynamic-DNS subdomain                                  |
| Anything unexpected                                  | The $1 budget alert (section 2)                               |

## 18. Not yet verified

- Every command in this guide on a real Oracle VM: the systemd units (including the hardening
  options), the Caddyfile, the iptables rule, the NodeSource, PostgreSQL and Caddy installs on
  Arm64.
- rclone uploading to Oracle's S3-compatible endpoint with the narrow policy in 11d. If uploads
  fail with a permission error, the policy may also need `OBJECT_READ`.
- The lifecycle rules deleting old backups.
- Whether the VM keeps its public IP when stopped and started.
- Restoring onto a new VM over SSH (section 15).
- Real `age` encryption and decryption inside the scripts.
- Whether Oracle allows commercial use of Always Free, and how reclaiming an idle VM works in
  practice.

What was checked locally, in throwaway PostgreSQL 17 containers in Docker, using the test
database and sample rows (never production data):

- `restore-test.sh` restored a dump into an empty database; Prisma reported all 4 migrations
  applied, and the row counts matched the source.
- `backup.sh` ran with the real `pg_dump` 17 but with stand-ins for `age` (no encryption) and
  `rclone` (a local folder). Its failure paths stopped with an error and left no partial file.
- The role SQL in section 6: migrations applied as `devdesk_owner`; `devdesk_app` could read,
  write and lock rows but not create or drop tables; `devdesk_backup` could dump but not write;
  the section 15 `pg_restore --role=devdesk_owner` gave the app access without extra grants.
