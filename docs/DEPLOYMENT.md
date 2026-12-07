# Deployment and data-operations runbook — accidentalscientist.net

This is the sole operational document for releasing, operating, refreshing, and recovering the Accidental Scientist site. Product purpose, design, history, roadmap, and parking decisions belong in `docs/DESIGN.md`.

# 1. Standard update or deployment

Use this section when a code, template, static, dependency, schema, or production-configuration change is ready to go live.

## 1.1 Choose and record the version

The public version uses `MAJOR.MINOR.PATCH`:

- **Major:** fundamental site repositioning, design-system replacement, or incompatible architecture change.
- **Minor:** a new project or substantial user-facing capability.
- **Patch:** a fix, copy or accessibility improvement, small visual refinement, or operational correction.

Every deployment containing a changed artifact receives a new version. Re-deploying the identical commit keeps its version. Article publication and routine data refreshes are operations, not site releases, and do not bump the site version.

Before committing the release:

1. Update `SITE_VERSION` in `config/context_processors.py`.
2. Update the affected Part 2 current-state and product-evolution sections in `docs/DESIGN.md`.
3. Remove delivered roadmap items from Part 3.
4. Add or complete the release-ledger row in Part 1.7.
5. Commit the intended release, tag it `vMAJOR.MINOR.PATCH`, and push both the commit and tag.

Do not mark production verified in the design document until the post-deployment checks below pass.

## 1.2 Local release checks

From the repository root on Windows:

```powershell
venv\Scripts\python.exe manage.py makemigrations --check --dry-run
venv\Scripts\python.exe manage.py check
venv\Scripts\python.exe manage.py test
venv\Scripts\python.exe manage.py check --deploy
git diff --check
git status --short
```

`check --deploy` must be run with production-like security settings. Review every intended file in `git status`; unrelated work must not be swept into the release.

Create and push the release only after the checks pass:

```powershell
git tag -a v2.8.0 -m "Release v2.8.0"
git push origin main
git push origin v2.8.0
```

Replace `2.8.0` with the chosen version. The user performs pushes and production SSH commands unless they explicitly delegate them.

## 1.3 Production deploy

The live project is `/home/thibault/accidental-scientist-portfolio`, run by Gunicorn as user `thibault` through the `gunicorn` systemd unit. `/root/accidental-site` is a stale copy and must not be used.

Before a release containing migrations or material data transformations, confirm that a current DigitalOcean/PostgreSQL backup or snapshot exists. Record its timestamp. Do not print database passwords into the terminal history.

Run as a server administrator:

```bash
# Fetch and fast-forward the release branch
sudo -u thibault git -C /home/thibault/accidental-scientist-portfolio fetch origin main --tags
sudo -u thibault git -C /home/thibault/accidental-scientist-portfolio checkout main
sudo -u thibault git -C /home/thibault/accidental-scientist-portfolio pull --ff-only origin main

# Confirm the exact release artifact
sudo -u thibault git -C /home/thibault/accidental-scientist-portfolio describe --tags --exact-match

# Install runtime dependencies
sudo -u thibault /home/thibault/accidental-scientist-portfolio/venv/bin/pip install -r /home/thibault/accidental-scientist-portfolio/requirements.txt
sudo -u thibault /home/thibault/accidental-scientist-portfolio/venv/bin/pip install -r /home/thibault/accidental-scientist-portfolio/requirements-ml.txt

# Check, migrate, and collect static assets
sudo -u thibault bash -c 'cd /home/thibault/accidental-scientist-portfolio && venv/bin/python manage.py check'
sudo -u thibault bash -c 'cd /home/thibault/accidental-scientist-portfolio && venv/bin/python manage.py migrate'
sudo chown -R thibault:www-data /var/www/accidental-site/staticfiles
sudo -u thibault bash -c 'cd /home/thibault/accidental-scientist-portfolio && venv/bin/python manage.py collectstatic --noinput'

# Restart and confirm the service
sudo systemctl restart gunicorn
sudo systemctl is-active gunicorn
sudo journalctl -u gunicorn --since '10 minutes ago' --no-pager
```

If `describe --tags --exact-match` fails, stop: the production commit is not the tagged release you intended to deploy.

## 1.4 Post-deployment verification

```bash
curl -fsS https://accidentalscientist.net/ > /dev/null
curl -fsS https://accidentalscientist.net/projects/ > /dev/null
curl -fsS https://accidentalscientist.net/blog/ > /dev/null
curl -fsS https://accidentalscientist.net/nem/ > /dev/null
curl -fsS https://accidentalscientist.net/nem/price-lab/ > /dev/null
curl -fsS https://accidentalscientist.net/nem/flow-trace/ > /dev/null
curl -fsS https://accidentalscientist.net/nem/charge-trace/ > /dev/null
curl -fsS https://accidentalscientist.net/stillpoint/ > /dev/null
curl -fsS https://accidentalscientist.net/pulse/ > /dev/null
curl -fsS https://accidentalscientist.net/life-compass/ > /dev/null
curl -fsS https://accidentalscientist.net/world-ledger/ > /dev/null
```

Then check in a real browser:

- the visible site version equals the release tag;
- navigation, dark mode, static assets, images, and responsive layout work;
- the homepage, one article, and every changed project render without console errors;
- authentication and user isolation still work if Life Compass changed;
- uploads are request-scoped if Portfolio Pulse changed;
- data currency and source dates are plausible on each analytical project; and
- contact delivery works if mail configuration changed.

For a contact or mail-routing release, verify both independent paths:

1. Send a direct message from an unrelated external account to `hello@accidentalscientist.net`; it must arrive through ImprovMX forwarding.
2. Submit the live website form with a valid name, external reply address, and recognizable test message; it must redirect to `/about/message-sent/`, reach the mailbox, show the website sender as `hello@accidentalscientist.net`, and preserve the visitor address as Reply-To.
3. Confirm the corresponding `Contact` database record exists. If notification delivery fails, the record must remain and the form must show the failure rather than redirecting to success.
4. Inspect the Gunicorn journal for a Resend acceptance identifier or a surfaced delivery error. Never paste the API key, private mailbox, or full environment file into verification evidence.

After verification, update the release-ledger row in `docs/DESIGN.md` with the deployed date, exact tag and commit, and verification result.

# 2. Production configuration

## 2.1 Required environment

The server `.env` contains secrets and must never be committed or copied into documentation. Required values include Django secret, allowed hosts, PostgreSQL connection values, email settings where enabled, and:

```text
DEBUG=False
STATIC_ROOT=/var/www/accidental-site/staticfiles
```

Article imports may override `ELITE_ARTICLES_DIR`. Contact delivery uses the Resend HTTPS API and requires `RESEND_API_KEY`, `CONTACT_EMAIL`, and `DEFAULT_FROM_EMAIL`; the API key should have sending-only access restricted to `accidentalscientist.net`, and the sender must belong to that verified domain. `RESEND_TIMEOUT_SECONDS` defaults to 10 seconds. The private mailbox stays in the forwarding provider rather than the application environment.

The production Droplet has 1 GB RAM and a persistent 2 GB `/swapfile` entry in `/etc/fstab`. Verify `swapon --show` and `free -h` after provisioning or recovery. Swap is only an emergency buffer: ChargeTrace deliberately processes catch-up ranges one operating day at a time, and heavy forecast work is performed sequentially rather than relying on swap as normal working memory.

Nginx must forward:

```nginx
proxy_set_header X-Forwarded-Proto $scheme;
```

Set `SITE_URL` in `.env` only if the public origin ever changes; it defaults to `https://accidentalscientist.net`. Canonical links, `og:url`, `robots.txt` and the sitemap all use it.

Serve one hostname. Since 27 November 2026 the site file `/etc/nginx/sites-available/accidental-scientist` (enabled by symlink) has three server blocks:

1. **The site** (`listen 443 ssl`, `server_name accidentalscientist.net` only) with the Certbot certificate lines, `proxy_pass` to `/var/www/accidental-site/run/gunicorn.sock`, and these cache rules:

   ```nginx
   location = /favicon.ico { alias /var/www/accidental-site/staticfiles/images/favicon.ico; expires 1d; }
   # Compressor bundles carry a content hash in their name, so they never change in place.
   location /static/CACHE/ {
       alias /var/www/accidental-site/staticfiles/CACHE/;
       add_header Cache-Control "public, max-age=31536000, immutable";
   }
   location /static/ { alias /var/www/accidental-site/staticfiles/; expires 1d; }
   location /media/  { root /home/thibault/accidental-scientist-portfolio; expires 1d; }
   ```

   Only the compressor's hashed bundles may be cached long. Every other static file keeps its name across releases, so a one-day lifetime is the longest a returning visitor can see an old copy; app assets with a `?v=` buster change name immediately.
2. **`www` on 443**, with the same four certificate lines, returning `301 https://accidentalscientist.net$request_uri`. The certificate already covers `www`.
3. **Port 80** (Certbot's block), redirecting both names to `https://accidentalscientist.net`.

`/etc/nginx/nginx.conf` has `server_tokens off;` and, in the `gzip` section, `gzip_vary on`, `gzip_proxied any`, `gzip_comp_level 6` and `gzip_types` uncommented with `image/svg+xml` added. Before that, only HTML was compressed and the main stylesheet bundle went out at 115 KB instead of 20 KB. The pre-change copies of both files are in `~/nginx-backup-20261127/` on the server.

After any nginx change, run `sudo nginx -t && sudo systemctl reload nginx`, then check from outside:

```bash
curl -s -o /dev/null -w "%{http_code} -> %{redirect_url}\n" https://www.accidentalscientist.net/nem/   # 301 to the apex
curl -sI -H 'Accept-Encoding: gzip' https://accidentalscientist.net/static/css/base.css | grep -iE 'content-encoding|cache-control|server'
```

HSTS is set in Django, not nginx: `SECURE_HSTS_SECONDS=86400` in the server `.env` since 27 November 2026 (with `includeSubDomains`, the settings default). Raise it to `31536000` once a week has passed without an HTTPS problem, then restart Gunicorn. Leave `SECURE_HSTS_PRELOAD` off unless you intend to submit the domain to the browser preload list, which is hard to undo. Review `SECURE_SSL_REDIRECT` (nginx already redirects to HTTPS), SSH policy, firewall, `fail2ban`, and admin protection through a lockout-safe procedure.

### Operating-system updates

Run them at a quiet time, with a fresh database dump first (§2.3), and keep local configuration files rather than letting a package overwrite them:

```bash
sudo apt update && apt list --upgradable
sudo DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a apt-get -o Dpkg::Options::="--force-confdef" -o Dpkg::Options::="--force-confold" upgrade -y > ~/apt-upgrade-$(date +%Y%m%d).log 2>&1; echo "exit: $?"
systemctl is-enabled nginx gunicorn postgresql nem-suite-refresh.timer   # all must say enabled
sudo reboot
```

After the restart, confirm `/var/run/reboot-required` is gone, the three services are `active`, `systemctl list-timers nem-suite-refresh.timer` shows the next Monday 09:00 Sydney run (Sunday 22:00 or 23:00 UTC), and `swapon --show` lists the swap file. Last done 27 November 2026 (82 packages, about a minute offline). A release upgrade (`do-release-upgrade`, for example to Ubuntu 26.04) is a separate, planned job and not part of routine updates.

## 2.2 Contact mail topology and recovery

Contact mail has two deliberately separate provider paths. Resend is not the inbox provider and ImprovMX is not the website's sending API.

| Concern | Provider and configuration | Required invariant |
|---|---|---|
| Direct incoming mail | Root-domain MX records point to `mx1.improvmx.com` at priority 10 and `mx2.improvmx.com` at priority 20; the `hello` alias forwards inside ImprovMX | Keep both root MX records. The private destination address exists only in ImprovMX. |
| Website-generated mail | Django posts to Resend over HTTPS using `RESEND_API_KEY`, with `DEFAULT_FROM_EMAIL` set to the public alias | Resend domain status is verified and receiving remains disabled. The Droplet does not depend on outbound SMTP. |
| Resend authentication | Provider-supplied DKIM TXT at `resend._domainkey`, plus SPF TXT and feedback MX scoped to the `send` subdomain | The `send`-subdomain MX is a return-path record; it must not replace the root ImprovMX MX records. Copy provider values exactly without recording them in this repository. |
| Recipient and reply path | `CONTACT_EMAIL` is the public alias; Resend sets Reply-To to the visitor's validated email address | A website notification routes back through ImprovMX, while Reply targets the visitor. General-purpose Gmail **Send mail as** is a separate capability and is not implied by this configuration. |
| DMARC and unrelated DNS | `_dmarc` and site-verification records remain independent of both providers | Do not remove unrelated TXT records while changing mail providers. Tighten DMARC only after authenticated mail has been monitored. |

An ImprovMX account-transfer TXT record proves domain ownership only during the transfer. Once the destination account reports the domain active, that temporary record can be removed; it does not deliver mail. The two root MX records are the records that must remain for forwarding.

Troubleshoot by separating the paths:

- If direct mail to the alias fails, inspect the root MX records, ImprovMX domain status, alias spelling, and forwarding destination.
- If the form saves a `Contact` but Resend rejects or times out, inspect the three application settings, verified-domain status, API-key scope, and Gunicorn logs.
- If Resend accepts a message but it is absent from the inbox, inspect ImprovMX forwarding activity and the mailbox spam folder before changing application code.
- If the public sender fails authentication, inspect DKIM and `send`-subdomain SPF/feedback records; do not point the root MX records at Resend as a repair.

The production `.env` must be owned by `thibault` with mode `600`. Remove obsolete Gmail SMTP variables after Resend is working, revoke superseded app passwords or provider keys, and rotate any credential exposed in a terminal capture. A temporary environment backup also contains secrets: protect it with mode `600`, retain it only through the verified rollback window, then remove it. Never display or screenshot the complete file.

## 2.3 Persistence and backups

| Data | Location | Backup implication |
|---|---|---|
| Django records and project datasets | PostgreSQL | Back up before migrations, bulk imports, backfills, registry changes, and destructive repair |
| Uploaded article/project images and StillPoint audio | `media/` | Requires filesystem or volume backup; it does not travel through Git |
| Static source and generated World Ledger JSON | Git working tree | Reproduced by the tagged release |
| Collected static files | `/var/www/accidental-site/staticfiles` | Rebuilt with `collectstatic`; not a primary backup |
| ChargeTrace source cache | `.battery_cache` on the server | Regenerable, but preserving it makes retries cheaper |
| NEM fuel source cache | `.nem_cache` on the server | Regenerable AEMO register and dispatch archives; preserve it to make retries and audits cheaper |
| Life Compass user state | PostgreSQL plus each browser's local mirror | PostgreSQL backup is authoritative for server persistence |

# 3. Ongoing data-management responsibilities

This section answers whether the site owner must do recurring work after deployment.

| Project | Owner action required? | Cadence | Current operating method | Consequence of a missed run |
|---|---|---|---|---|
| Portfolio and articles | Yes, when content changes | As needed | Import article packages; maintain project rows and media | New content is absent; existing content remains |
| NEM Dashboard suite | No routine upload; inspect the run result | Mondays at 09:00 Australia/Sydney | `refresh_nem_suite` catches up fuel and batteries, refreshes prices/weather and gas, and publishes the latest Sunday price origin | Views become stale; the gas rolling window becomes the binding recovery risk after several missed weekly runs |
| World Ledger | Yes only when deliberately revising the dataset | Manual, reviewed release | Generate locally, inspect the dataset diff, test, commit, and deploy | Existing Giga Dataset remains stable |
| StillPoint | Only when guided content changes | As needed | Upload an MP3 through admin | Existing guided audio remains |
| Portfolio Pulse | No | None | User CSVs are processed and discarded per request | No persistent dataset exists |
| Life Compass | No routine upload | Only when interface code changes | Edit `app.html`, `v2.css` and `v2.js` in this repository, bump the `?v=` cache-buster, and deploy (see §3.8) | Existing application and user data remain |

Until automated failure notifications are installed, the owner must inspect each scheduled run or the corresponding public freshness state every week.

## 3.1 Articles and portfolio records

Article source lives in `/home/thibault/elite-analytics-articles-2026` on production. Import is idempotent by slug:

```bash
sudo -u thibault git -C /home/thibault/elite-analytics-articles-2026 pull --ff-only origin main
sudo -u thibault bash -c 'cd /home/thibault/accidental-scientist-portfolio && venv/bin/python manage.py import_elite_articles --publish'
```

Before importing, confirm the article repository has no unpushed local packages. Project catalogue rows and categories are database content and must be maintained through Django admin or an intentional data migration. Media referenced by those rows must exist in the production media store.

### Media store hygiene

From `v2.8.11`, `import_elite_articles` stores every figure at `media/blog/<slug>/<basename>` and overwrites it in place, so an unchanged re-import rewrites nothing and a changed figure replaces its own file. Before `v2.8.11` the command re-copied every figure on each run under a fresh `…_XXXXXXX.png` name; production has accumulated one orphan per figure per historical import.

One-time cleanup, run once on the first deploy of `v2.8.11` **after** the import above has completed on the new code (so rows have been repointed to the `<slug>/` paths):

```bash
# 1. Confirm a media backup / volume snapshot exists and record its timestamp.
# 2. Dry run — review the count, the size total, and a sample of paths.
sudo -u thibault bash -c 'cd /home/thibault/accidental-scientist-portfolio && venv/bin/python manage.py prune_orphan_media'
# 3. Delete once the report looks right.
sudo -u thibault bash -c 'cd /home/thibault/accidental-scientist-portfolio && venv/bin/python manage.py prune_orphan_media --delete'
```

`prune_orphan_media` only ever removes image files under `media/blog` and `media/projects` that no `BlogPost`, `BlogImage` or `Project` row references; it does not touch the database, `fuel_data_uploads/`, or `stillpoint/`. After `v2.8.11` a routine content update needs only the dry run as a spot check — steady-state orphan growth should be zero.

## 3.2 NEM Dashboard fuel mix

Normal operation is direct AEMO ingestion:

```bash
venv/bin/python manage.py refresh_fuel_mix --cache-dir .nem_cache
```

The command uses AEMO's quarterly Generation Information workbook to map DUIDs to state and fuel, then integrates positive five-minute Dispatch SCADA into daily MWh. It targets the latest common safe date, currently two days behind wall-clock time, and refuses to publish a day when mapped positive generation falls below 95%. Set `NEM_GENERATION_REGISTER_URL` in the server `.env` when AEMO publishes a new quarterly workbook; no code or database migration is required.

The admin upload remains a reviewed repair fallback.

Upload CSV through **Admin → Nem dashboard → Fuel data uploads**. Required columns are:

```text
DateTime, State, Fuel Type, Supply
```

Review the upload summary, then verify the page's reporting window and units. Do not mix a manual file and a scheduler run for the same day without checking the replacement result.

## 3.3 Price Predictor Lab

The underlying sequence is:

```bash
cd /home/thibault/accidental-scientist-portfolio
venv/bin/python manage.py ingest_nem_prices
venv/bin/python manage.py ingest_nem_weather --kind observed --months 1
venv/bin/python manage.py ingest_nem_weather --kind forecast --months 1
venv/bin/python manage.py ingest_nem_weather --forward
venv/bin/python manage.py run_price_forecast
```

The unified command runs each Monday. Observed weather supplies settled history, recent archived issue-time forecasts fill the reanalysis tail, and the live forecast supplies the coming week. It publishes `run_price_forecast` only when a region is missing the most recent Sunday origin. Verify that the new origin exists, prior origins were not overwritten, and all six models for all six displayed regions have 336 forecast intervals.

`scikit-learn` remains isolated in `requirements-ml.txt`, but production installs that file because the scheduled forecast job publishes all six documented models. The web request path still serves stored rows and never trains a model.

For audit exports in a development or job environment:

```bash
python manage.py export_price_lab_data --region NSW1 --out ./price_lab_export
```

## 3.4 Gas Monitor

One-time initial production load:

```bash
cd /home/thibault/accidental-scientist-portfolio
venv/bin/python manage.py ingest_gbb_reference
venv/bin/python manage.py ingest_gbb_flows --archive
venv/bin/python manage.py ingest_gbb_flows --weekly
venv/bin/python manage.py check_gas_coverage
```

Manual incremental operation:

```bash
venv/bin/python manage.py ingest_gbb_flows
venv/bin/python manage.py check_gas_coverage --quiet
```

The unified Monday command passes `--weekly`, refreshing the slower reference tables before current flows, forecasts, linepack adequacy and missing submissions. Review the import summary and public Data currency table.

Flows and storage are retained for roughly 31 gas days in AEMO's current directory. A missed day is recoverable by the next run; a failure lasting roughly a month can require archive or local-file recovery. Use `--file` with one explicit `--report` only when replaying a reviewed local source. Backfills belong over SSH, not behind an admin request.

## 3.5 ChargeTrace

Initial registry and history setup:

```bash
cd /home/thibault/accidental-scientist-portfolio
venv/bin/python manage.py load_battery_registry --dry-run
venv/bin/python manage.py load_battery_registry
venv/bin/python manage.py refresh_battery_data --start 2026-07-01 --end 2026-08-08 --cache-dir .battery_cache
```

The dates above reproduce the documented validation window. For a later first production load, extend the end date only after verifying source availability and database capacity.

Manual incremental operation:

```bash
venv/bin/python manage.py refresh_battery_data --cache-dir .battery_cache
```

With no dates, the command starts after the latest stored summary and targets the latest common complete source date, normally two days behind wall-clock time. It processes one operating day at a time inside one audited range so a weekly catch-up has the same bounded memory peak as a daily repair. Verify the latest successful **Battery data refresh** admin row, source receipts, warnings, summary counts, page data-through date, and the displayed weekly freshness contract.

After changing calculation logic without changing source data:

```bash
venv/bin/python manage.py recalculate_battery_summaries
```

Registry changes require a reviewed JSON diff, a dry run, a database backup, a real load, and verification of affected historical and current assets.

## 3.6 World Ledger

World Ledger has two copies of its data, and the page shows whichever was generated more recently (`meta.generated_at`):

- **The reviewed copy**, `world_lens/data/world_lens.json` and `world_lens_v2.json`, kept in git and shipped with releases.
- **The monthly copy**, `world_lens/data/live/`, written on the server by the `world-ledger-refresh` timer (section 4) and ignored by git, so `git pull` never collides with it.

Neither source year is fixed in code. Each run dates its own scoring window: it ends at the latest year for which the World Bank has real GDP growth for at least 85% of economies, runs ten years back from there, and accepts "latest" values up to five years older than that end year. It uses the newest year Harvard's Atlas has trade for. `--end-year` and `--atlas-year` override this detection.

The monthly job runs with `--guard`, which refuses to publish, and leaves the site on its current data, if:

- either dataset would go backwards in years;
- China or India would leave a cohort; or
- more than 15% of a cohort would change in one run.

The refusal and its reasons are in the journal. A refusal is not a fault to clear by hand. It means a person should look: run the same refresh locally, compare, and if the change is real, ship it as a reviewed release.

To refresh and review locally (the reviewed copy):

```powershell
venv\Scripts\python.exe manage.py refresh_world_lens_data --guard
venv\Scripts\python.exe manage.py test world_lens
```

Each write keeps the file it replaced as `<name>.previous.json` beside it (ignored by git). On the server, to undo a monthly refresh, copy `world_lens/data/live/world_lens.previous.json` over `world_lens.json`, and do the same for `_v2`. To drop the monthly copy entirely, delete `world_lens/data/live/` and the reviewed copy is served again. Neither needs a restart, because the page reads the files on each request.

## 3.7 StillPoint media

Upload guided meditation audio through **Admin → Stillpoint → Guided meditations**. Files must be MP3. Confirm media backup coverage and play the uploaded item from the public page.

### The Android app

The app is built on the Windows PC and installed by hand; nothing is published to a store. From the repository root in PowerShell:

```powershell
.\stillpoint_app\build-apk.ps1
```

It needs Java 21 in `%LOCALAPPDATA%\Programs\jdk-21` and the Android SDK in `C:\thibault\code\android-sdk` (`.\stillpoint_app\check-tools.ps1` reports both), and writes `stillpoint_app\StillPoint.apk`. Copy that to the phone's Internal storage → Download over USB and open it there; a new build installs over the old one and keeps its sits and sign-in. Rebuild after any change to StillPoint's timer, styles or bells, since the app carries its own copies.

The app signs in to the live site, so its sign-in works only once the site has migration `stillpoint.0004`. Each phone that signs in appears under **Admin → Stillpoint → App sign-ins**; delete a row to sign that phone out. Its sits are unaffected.

## 3.8 Life Compass interface

From `v2.9.0` the Life Compass interface lives entirely in this repository: `life_compass/templates/life_compass/app.html`, `life_compass/static/life_compass/v2.css` and `life_compass/static/life_compass/v2.js`. There is no separate build and no asset copy. When the interface changes:

1. Bump the `?v=` cache-buster on both the stylesheet and script tags in `app.html`, so browsers do not keep serving the previous files.
2. Run `node --check life_compass/static/life_compass/v2.js` and the Django tests.
3. Browser-check both data providers: the anonymous public demo and a signed-in private account.
4. Deploy normally; `collectstatic` publishes the new files.

The `personal_dashboard` repository and its compiled `index.html`, `strategy.html` and `execution.html` shells applied to v1 only. The legacy templates and sync API remain solely so pre-v2 data stays readable; do not build new work on them.

# 4. Scheduler setup and verification

Use the timezone-aware persistent systemd timers supplied in `nem_dashboard/deploy/` and `world_lens/deploy/`. The NEM suite command runs its source families sequentially, continues attempting later sources after a failure, and exits non-zero with a combined failure summary so the journal tells the whole story.

| Job | Intended schedule | Command |
|---|---|---|
| NEM Dashboard suite | Monday 09:00 Australia/Sydney | `refresh_nem_suite` |
| World Ledger | 1st of each month, 06:00 Australia/Sydney | `refresh_world_lens_data --guard --output-dir world_lens/data/live` (units in `world_lens/deploy/`; a failed run retries twice, two hours apart) |

Install and activate the World Ledger timer the same way, after the release that contains it is deployed:

```bash
cd /home/thibault/accidental-scientist-portfolio
sudo -u thibault venv/bin/python manage.py refresh_world_lens_data --guard --output-dir world_lens/data/live
sudo cp world_lens/deploy/world-ledger-refresh.service /etc/systemd/system/
sudo cp world_lens/deploy/world-ledger-refresh.timer /etc/systemd/system/
sudo systemctl daemon-reload
systemd-analyze calendar '*-*-01 06:00:00 Australia/Sydney'
sudo systemctl enable --now world-ledger-refresh.timer
systemctl list-timers world-ledger-refresh.timer --all
```

Install and activate the NEM suite as a server administrator:

```bash
cd /home/thibault/accidental-scientist-portfolio
sudo -u thibault venv/bin/python manage.py refresh_nem_suite

# Prevent the retired gas-only timer from duplicating one stage of the suite.
sudo systemctl disable --now gas-refresh.timer 2>/dev/null || true
sudo cp nem_dashboard/deploy/nem-suite-refresh.service /etc/systemd/system/
sudo cp nem_dashboard/deploy/nem-suite-refresh.timer /etc/systemd/system/
sudo systemctl daemon-reload

systemd-analyze calendar 'Mon *-*-* 09:00:00 Australia/Sydney'
sudo systemctl enable --now nem-suite-refresh.timer
systemctl list-timers nem-suite-refresh.timer --all
```

After the first automatic run:

```bash
systemctl status nem-suite-refresh.timer --no-pager
systemctl status nem-suite-refresh.service --no-pager
journalctl -u nem-suite-refresh.service --since '24 hours ago' --no-pager
```

For every service and timer:

1. run the unified command manually as `thibault` first;
2. use the project virtual environment and working directory;
3. set `Persistent=true` so a missed boot-time run is caught up;
4. set the Australia/Sydney timezone explicitly and validate with `systemd-analyze calendar`;
5. send stdout and stderr to the journal;
6. confirm `systemctl list-timers` shows the next Monday 09:00 Australia/Sydney run; and
7. inspect `journalctl -u <service>` plus the application's refresh record after the first automatic run.

Do not call a scheduler active merely because unit files exist. It becomes active only after the timer is enabled, its next run is visible, and one automatic execution has succeeded.

# 5. Rollback and recovery

## 5.1 Code-only rollback

Identify the previous verified tag. Do not use `git reset --hard` as the routine production rollback because it destroys local state and obscures which release is running.

```bash
sudo -u thibault git -C /home/thibault/accidental-scientist-portfolio fetch --tags
sudo -u thibault git -C /home/thibault/accidental-scientist-portfolio switch --detach v2.7.3
sudo -u thibault /home/thibault/accidental-scientist-portfolio/venv/bin/pip install -r /home/thibault/accidental-scientist-portfolio/requirements.txt
sudo chown -R thibault:www-data /var/www/accidental-site/staticfiles
sudo -u thibault bash -c 'cd /home/thibault/accidental-scientist-portfolio && venv/bin/python manage.py collectstatic --noinput'
sudo systemctl restart gunicorn
```

Replace the tag with the verified rollback target and repeat the smoke tests. The next normal deployment returns the checkout to `main`.

## 5.2 Migration or data rollback

Do not automatically run `migrate` after checking out older code. A code rollback is safe only when the existing schema remains compatible. If the failed release changed schema or transformed data:

1. stop writes if continued use could worsen the damage;
2. identify the exact migration and whether it is reversible;
3. prefer restoring the pre-release database snapshot when data were transformed;
4. reverse a migration only after reviewing its operations against the current data; and
5. verify application, dataset, and media consistency before reopening.

Bulk data refreshes are normally idempotent. Repair by re-running the reviewed date or source where possible; restore backup only when the operation deleted or irreversibly transformed data.

# 6. Recurring problems

- **Static collection permission denied:** restore `thibault:www-data` ownership on `/var/www/accidental-site/staticfiles`, then rerun `collectstatic`.
- **Wrong server directory:** only `/home/thibault/accidental-scientist-portfolio` is served.
- **Git dubious ownership:** configure the exact served repository as a safe directory once; do not use a broad wildcard.
- **Version mismatch:** production must resolve to the intended tag and the rendered version must match it.
- **Stale analytical page:** inspect the project refresh record, command journal, source availability, and public currency label before changing data manually.
- **Failed current-window gas refresh:** run coverage first; use archive or reviewed `--file` recovery if the retained source window has elapsed.
- **ChargeTrace partial day:** retain visible warnings, inspect source receipts and registry expectations, and do not clip or invent missing storage observations.

# 7. Local development and database access

## 7.1 The local copy

The Windows development copy lives in `C:\thibault\code\accidental-scientist-portfolio` with a Python 3.12 virtual environment in `venv\` (`py -3.12 -m venv venv`, then `venv\Scripts\python.exe -m pip install -r requirements.txt`, plus `requirements-ml.txt` to run the Price Lab tree-model tests). Its gitignored `.env` holds a generated `SECRET_KEY`, `DEBUG=True`, `ALLOWED_HOSTS=localhost,127.0.0.1` and the local database settings `DB_NAME=accidental_local`, `DB_USER=postgres`, `DB_PASSWORD=<local postgres password>`, `DB_HOST=localhost`, `DB_PORT=5432`. Never copy the production `.env` here.

To refresh the local database from production: on the server, `pg_dump -Fc -h localhost -U thibault -d AccidentalScientist -f ~/accidental.dump` (reading the password from `.env` as in §2.1, never typing it into history) and `chmod 600` it; on Windows, `scp` it to `C:\thibault\code\accidental.dump`, then `dropdb -U postgres accidental_local`, `createdb -U postgres accidental_local` and `pg_restore -U postgres -d accidental_local --no-owner --no-privileges C:\thibault\code\accidental.dump`. Delete the dump on the server straight away and locally when finished: it contains user accounts and contact messages. Media is not in the dump, so local pages show missing images unless `media/` is copied too.

If PowerShell refuses `venv\Scripts\Activate.ps1`, run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once, or skip activation and call `venv\Scripts\python.exe` directly. Stop a running `runserver` before upgrading packages: its auto-reloader can restart halfway through an install and fail with `No module named 'django.utils'`.

## 7.2 pgAdmin: the local database

pgAdmin 4 is installed with PostgreSQL 18 (Start menu: *pgAdmin 4*). The bundled *PostgreSQL 18* server entry usually already points at the local instance; if not, right-click *Servers* → *Register* → *Server…*:

| Tab | Field | Value |
|---|---|---|
| General | Name | `Local (accidental_local)` |
| Connection | Host name/address | `localhost` |
| Connection | Port | `5432` |
| Connection | Maintenance database | `postgres` |
| Connection | Username | `postgres` |
| Connection | Password | the local postgres password (the one in the local `.env`) |

Expand *Databases → accidental_local → Schemas → public → Tables*. Table names are `app_model`, for example `life_compass_season`, `stillpoint_stillpointsession`, `nem_price_lab_regionprice`. Right-click a table → *View/Edit Data → First 100 Rows*, or open *Tools → Query Tool* for SQL. Anything can be tried locally: a fresh restore puts it back.

## 7.3 pgAdmin: the production database, through SSH

Production PostgreSQL listens only on the server itself, so pgAdmin reaches it through an SSH tunnel; no database port is opened to the internet. Register a second server:

| Tab | Field | Value |
|---|---|---|
| General | Name | `PRODUCTION (read with care)` |
| General | Background | a red colour, so the production tree can never be mistaken for the local one |
| Connection | Host name/address | `localhost` (as seen from the server) |
| Connection | Port | `5432` |
| Connection | Maintenance database | `AccidentalScientist` |
| Connection | Username | `thibault` |
| Connection | Password | `DB_PASSWORD` from the server `.env`; leave *Save password* off |
| SSH Tunnel | Use SSH tunneling | on |
| SSH Tunnel | Tunnel host | `accidentalscientist.net` |
| SSH Tunnel | Tunnel port | `22` |
| SSH Tunnel | Username | `thibault` |
| SSH Tunnel | Authentication | Password (the SSH login password), or Identity file if a key is set up later |

To read the database password without printing the whole `.env`, run on the server `grep '^DB_PASSWORD=' /home/thibault/accidental-scientist-portfolio/.env | cut -d= -f2-` and copy it straight into pgAdmin; do not paste it into chats, notes or screenshots.

Treat this connection as read-only. Every production change goes through the application, the Django admin, a management command or a migration, so that it is tested and recorded. If a manual correction is ever unavoidable, take a dump first (§2.3), write the statement in the Query Tool inside `BEGIN; … ;` and check the row count before `COMMIT;`. Never run `DELETE` or `UPDATE` without a `WHERE`, and never edit the `django_migrations` table.