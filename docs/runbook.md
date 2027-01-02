# Runbook

How to run the application outside a developer's machine. The deploy target is not decided yet, so this describes what any host must provide.

## Processes

| Process | Command | Notes |
| --- | --- | --- |
| Web | `./app serve` | `/up` for liveness, `/ready` also checks the database |
| Worker | `./app queue:work --queue=broadcasts,mail,default --sleep=1` | Restart it on every release. Without it no email leaves and no live update is sent |
| Maestro's worker | `./app queue:work --queue=ai --sleep=1` | Answers people in conversation with the maestro. Give it 11 minutes to stop, so that a release does not cut an answer |
| WebSocket | `./app reverb:start` | One process only. See [Live updates](#live-updates) |

Build with `npm run build`, then `go build -o app .`. Ship the binary with the `public/` directory. Or run them all as [containers](#containers).

## Containers

`compose.production.yaml` runs every process from one image: `migrate`, which finishes before the others start, `web`, `worker`, `worker-ai`, and `reverb`. The database is not in it: `DATABASE_URL` names one that is backed up.

1. Write `.env.production` beside it, from the table in [Environment](#environment). Git ignores the file.
2. Start:

```sh
docker compose -f compose.production.yaml --env-file .env.production up -d --build --wait
```

- The ports are published on `127.0.0.1` only: `8000` for the application and `8080` for the WebSocket server. A [proxy](#proxy) on the host faces the internet.
- Leave `REVERB_HOST`, `REVERB_PORT`, and `REVERB_SCHEME` out of `.env.production`, although `.env.example` has them. Without them the application publishes to the `reverb` container, inside the network.
- Uploads live in the `storage` volume, which `web` and `worker` share. Back it up with the database.
- Never scale `reverb`.

## Release

1. Run `npm run check:release`. **It has to pass.** It lists what is on the screen and does not work yet, and fails while there is anything. CI does not run it.
2. Back up the database.
3. Build.
4. Run `./app migrate --force`. Migrations are forward-only and only add, so the previous build keeps working.
5. Replace the web process, then the workers, then the WebSocket server. Browsers reconnect by themselves.
6. Check `/ready`, sign in, and request a password link to an address you own.

With containers, the command that starts them does steps 3 to 5.

To roll back, redeploy the previous build. Do not undo migrations.

## Environment

Start from `.env.example`. In production these differ:

| Variable | Value |
| --- | --- |
| `APP_ENV` | `production` |
| `APP_DEBUG` | `false` |
| `APP_KEY` | From `key:generate`, kept in the host's secrets. Changing it signs everyone out |
| `APP_URL` | The public `https` address. Email links are built from it |
| `SESSION_SECURE_COOKIE` | `true` |
| `REGISTRATION_ENABLED` | Leave unset or `false` to keep public sign-up closed. `true` opens it, and takes effect on restart |
| `SESSION_COOKIE` | A fixed name, so renaming the application does not sign everyone out |
| `MAIL_MAILER` | `resend` |
| `MAIL_FROM_ADDRESS`, `MAIL_REPLY_TO` | Addresses on the verified domain |
| `RESEND_API_KEY` | A sending-only key of this environment |
| `AI_*`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` | See [The maestro](#the-maestro) |
| `BROADCAST_CONNECTION` | `reverb`, or `log` to run without live updates |
| `REVERB_APP_ID`, `REVERB_APP_KEY`, `REVERB_APP_SECRET` | Values of your own, long and random. The secret signs every subscription |
| `REVERB_HOST`, `REVERB_PORT`, `REVERB_SCHEME` | Where the application publishes. Without containers, `127.0.0.1`, `8080`, and `http` |
| `REVERB_APP_ALLOWED_ORIGINS` | The application's host name, such as `app.example.com`, without `https://` |
| `REVERB_APP_ACCEPT_CLIENT_EVENTS_FROM` | `none`: no browser publishes. The containers already set it |
| `VITE_REVERB_HOST`, `VITE_REVERB_PORT`, `VITE_REVERB_SCHEME` | Where browsers connect, read **at build time**: the application's host name, `443`, and `https` |
| `VITE_REVERB_APP_KEY` | The same as `REVERB_APP_KEY`, at build time. The containers copy it |

`SEED_*` values do not belong in production.

Once the host is chosen, list its proxy in `m.TrustedProxies` in `bootstrap/app.go`. Without it, the rate limits count the proxy as every visitor and links may be built with `http`.

## Proxy

A proxy in front of the application must do what the framework does not:

- **HTTPS**, redirecting HTTP. Add HSTS for every host once all of them serve HTTPS.
- **Compression** of HTML, JavaScript, CSS, JSON, and SVG. It is required: without it the first page is three times larger and misses its budget.
- **Masked access logs.** `/email/verify/{token}`, `/reset-password/{token}`, and `/invitations/{token}` carry a secret, and the reset link also carries the address in its query. Never log them as typed.

With Caddy, for example:

```caddyfile
app.example.com {
	encode zstd gzip
	log {
		format filter {
			request>uri regexp `(/email/verify/|/reset-password/|/invitations/)[^?]+(\?.*)?` `${1}[token]`
			request>headers delete
		}
	}
	# Browsers' sockets. The publishing API, /apps, stays inside.
	handle /app/* {
		reverse_proxy 127.0.0.1:8080
	}
	handle {
		reverse_proxy 127.0.0.1:8000
	}
}
```

Request a reset link and open it, then read the proxy's log and confirm that neither the token nor the address is there.

## Live updates

The WebSocket server is the framework's own, `reverb:start`. [ADR 0004](adr/0004-reverb-in-production.md) says why, and what a single process means.

Browsers reach it through the proxy, on the application's own host name, at `/app/*`. The addresses they use are written into the bundle, so changing a `VITE_REVERB_*` value takes a new build. The application secret never gets a `VITE_` name.

To check it, open a screen of the settings and look for a `101` answer to `wss://<host>/app/<key>`. `http://127.0.0.1:8080/up` answers while the process runs.

If it stops being enough, take another service that speaks the Pusher protocol: set `REVERB_*` and `VITE_REVERB_*` to it, build, and stop `reverb`. No code changes.

Without the server the application still works: the screen that follows a new workspace moves on by itself after ten seconds, and reloading a page shows the current state. Someone removed from a team is refused by the server at once either way; only their open screen waits for the next click.

## The maestro

[ADR 0007](adr/0007-maestro-foundation.md) says how it works. It needs two providers, because **Anthropic does not transcribe**:

| Variable | Value |
| --- | --- |
| `AI_PROVIDER` | Who answers, such as `anthropic`. Unset, it is Laravel Cloud's gateway |
| `ANTHROPIC_API_KEY` | The key of that provider, of this environment only |
| `AI_TRANSCRIPTION_PROVIDER` | Who turns speech into text: `openai` by default |
| `OPENAI_API_KEY` | The key of that provider |
| `AI_UNDERSTAND_MODEL`, `AI_MEETING_MODEL`, `AI_PLAN_MODEL` | `cheapest`, `balanced`, `smartest`, or a model's name. The defaults are `cheapest`, `balanced`, and `balanced` |
| `AI_UNDERSTAND_EFFORT`, `AI_MEETING_EFFORT`, `AI_PLAN_EFFORT` | `none`, `minimal`, `low`, `medium`, `high`, or `max`. The defaults are `none`, `low`, and `high` |
| `AI_<WORK>_MAX_OUTPUT_TOKENS`, `_MAX_STEPS`, `_TIMEOUT_SECONDS` | The limits of one answer. The longest time is 300 seconds |
| `AI_MEETING_QUESTIONS` | How many questions a meeting may have, from 1 to 30. 10 by default, and an open meeting keeps the number it started with |
| `AI_PERSON_PER_MINUTE`, `AI_WORKSPACE_PER_HOUR` | How many calls a person and a workspace may cause. 20 and 300 by default |
| `AI_WORKSPACE_MONTHLY_USD` | What a workspace may cost in a month of UTC, in dollars. 20 by default, and `0` is no cap |
| `AI_PRICES` | Prices missing from `aiusage/prices.json`, in the same format |

A value that makes no sense stops the application, which names the variable. So does the provider `script` outside local and testing: it gives ready answers.

What each workspace spent this month, with the calls of unknown cost apart:

```sql
select workspace_id, sum(cost_micros) / 1e6 as dollars, count(*) as calls,
       count(*) filter (where cost_micros is null) as unknown_cost
from ai_usage
where created_at >= date_trunc('month', now() at time zone 'utc') at time zone 'utc'
group by workspace_id
order by dollars desc nulls last;
```

After a change to a prompt or a model, play whole meetings with the real provider, up to their plan, and read them:

```bash
QUEUE_CONNECTION=sync laravel maestro:rehearse --workspace=1
```

It runs in local only, prints every turn, the plan, and the cost, and deletes the meetings. **It spends real money**, which stays in `ai_usage`. `--case` plays a single one.

Look for `ai call without a known cost` in the log: that model needs a price, and the monthly cap does not count it meanwhile. Prices change, so compare `aiusage/prices.json` with the provider's page when you change models.

## Workspaces and people

- A person can own one workspace. The limit is `workspaces.MaxOwned`: raising it takes a new build and no migration. The database does not hold the limit.
- A person can belong to any number of other people's workspaces, and changes between them in the bar above every page.
- A workspace has an owner, administrators, and operators. An administrator configures the workspace and its team as the owner does. Only the owner invites, promotes, demotes, or removes an administrator, and nobody reaches the owner. [ADR 0006](adr/0006-permission-and-operation.md) says why what a person may do is apart from what they do.
- Everyone in a workspace is given work, the owner included. Whoever runs the workspace can leave its operation with a switch in their account, and only administers from then on. It changes no permission.
- The owner removes anyone in the settings of the team, and an administrator removes operators. It ends their place in that workspace only: the account and their other workspaces stay. To bring them back, invite them again.
- An invitation is not sent again: revoke it and invite the person once more.

Every removal is in the audit trail, as are promotions (`member.promoted`) and demotions (`member.demoted`):

```sql
select created_at, actor_user_id, subject_user_id, ip
from audit_events
where workspace_id = <id> and action = 'member.removed'
order by created_at desc, id desc;
```

## Email

Before the first real message:

1. Add a dedicated subdomain in Resend, such as `mail.<domain>`.
2. Create the DKIM and SPF records exactly as Resend shows them, without a proxy.
3. Wait for "verified". It usually takes minutes and may take 72 hours.
4. Add DMARC with `p=none` and a report address. Tighten to `quarantine` and later `reject` after clean reports.
5. Turn off open and click tracking, which would rewrite links that carry tokens.
6. Create one sending-only key per environment.
7. Send to Gmail and Outlook and confirm that SPF, DKIM, and DMARC pass.

A message that fails every retry stays in `failed_jobs`. Fix the cause, then run `./app queue:retry`.

## Backup and restore

```sh
pg_dump -Fc -f trakt.dump "$DATABASE_URL"
pg_restore --exit-on-error --no-owner -d <empty database url> trakt.dump
```

After a restore, compare row counts and confirm that `audit_events` still refuses an update.

| Drill | Result |
| --- | --- |
| 2026-12-30, local PostgreSQL 17, end-to-end test data | Row counts matched and the audit trail stayed append-only |

The production schedule, retention, and off-site copy are decided with the host. A production backup counts only once it has been restored.
