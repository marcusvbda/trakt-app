# ADR 0001: Laravel for Go

| | |
| --- | --- |
| Status | Accepted for development. The deploy gate is still open |
| Date | 2026-12-30 |
| Framework | `go.laravel.com` v0.7.0, the latest published version |

## Context

The framework is in beta. Before building on it, its riskiest parts were exercised in a throwaway project outside this repository, against PostgreSQL 17 with Go 1.27.4.

## Results

| Gate | Result | Evidence |
| --- | --- | --- |
| Login | Passed | Sessions in PostgreSQL survived a server restart. The session cookie changed on login. Wrong passwords answered `422`, then `429` |
| Queue | Passed, with a condition | After `kill -9`, a job with `Tries: 3` was reclaimed about 60 seconds later and finished. A job with the default single attempt was marked failed without running again |
| Long wait | Passed | A 10 minute sleep and a wait for a resume survived `kill -9` of every process. The sleeper woke on time and no completed step ran twice |
| WebSocket | Passed | On `reverb:start`, only the channel's owner received events and another user was refused with `403`. The browser reconnected and received events after the server was killed and restarted |
| Deploy | **Not run** | It needs a hosting account and a chosen target |

## Decision

Build on Laravel for Go v0.7.0. Do not release to production until the deploy gate passes, including a production WebSocket server.

## Rules that follow

- **Every job that must survive a crash sets `Tries` to at least 2.** The interrupted run counts as an attempt.
- **The production worker runs with `--sleep=1`.** A queued broadcast arrived in about 2.3 seconds with the default of 3, and about 0.3 seconds with 1.
- **A CSRF failure answers `403`**, not `419`, with `{"message":"CSRF token mismatch."}`. The client must tell it apart from other `403` responses by the body.
- **`auth.LogoutCurrentDevice` followed by `inertia.ClearHistory`** marks the next page to discard encrypted history.
- `laravel new <name> --go` generates the project. Options such as `--database` and `--npm` are refused for Go.

## Open

- Deploy target. The production WebSocket server was decided in [ADR 0004](0004-reverb-in-production.md).
