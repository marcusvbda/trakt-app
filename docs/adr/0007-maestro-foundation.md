# ADR 0007: The foundation of the maestro

| | |
| --- | --- |
| Status | Accepted |
| Date | 2027-01-02 |

## Context

The maestro talks with people, plans, and will do more. Every use of it needs the same things: a provider, limits, a record of what it cost, and a way to keep what people write from becoming an order. The framework's `go.laravel.com/ai` gives the calls. What surrounds them is decided here.

## Decision

`go.laravel.com/ai` is the only client. No provider SDK and no other AI dependency.

| Package | Offers |
| --- | --- |
| `aiwork` | The one way to ask: model and limits of each kind of work, the check of the domain, and one second try |
| `prompts` | The instructions, in layers with versions, and `Data`, which delimits what people wrote |
| `aiusage` | A row for every call, its cost, and the monthly cap |
| `aiscript` | A provider that answers by script, in local and testing only |
| `deadlines` | Working days, the order of the work, the critical path, and slack. It is pure, and knows nothing of AI |

The agent of a use case lives in the domain it serves, and not in a package of agents.

### Instructions in three layers

Base (safety, format, brevity), maestro (tone and autonomy), and use case, in this order. Each has a version, and a test fails when its text changes and its version does not. They are written in English and ask for answers in pt-BR.

Goals, answers, positions, responsibilities, and the names of the maestro and the workspace are **data**. They go in the message, each inside `prompts.Data`, and never in the instructions.

### State in the domain

The SDK's stored conversations belong to a user and have no tenant, so they are not used. What was said is kept in the tables of the domain, and each call builds its message from them. That also makes going back to an earlier answer a change of data.

### What the model may do

- Tools read or compute. Each is bound on the server to the workspace and the person. None writes, and approving is a button.
- Every answer is structured, and then checked by the domain. An answer that fails is asked for once more, with the reason. If it fails again, the person sees an error and keeps what they wrote.
- The model estimates durations and dependencies. Dates, working days, and slack are computed by `deadlines`.

### A queue of its own

The maestro's answers run on the queue `ai`, with a worker only for it. One slow answer would otherwise hold back emails and live updates.

Two calls run inside the request instead, each with a short time limit: understanding a message of the home, and turning speech into text. The person waits for both with nothing else to see, and the audio is not stored anywhere a job could read it from.

The browser gets small events of our own: that it started, pieces of speech gathered every 150 ms, and the identifier of what is ready. The SDK's `stream.Broadcast` would send text nobody has checked, the model's name, and the tokens.

### Usage and cost

Listeners on the SDK's own events write the row, so a call cannot be left out, and a test fails when code outside `aiwork` reaches a provider.

Costs are in millionths of a dollar, from `aiusage/prices.json` and `AI_PRICES`. A model without a price has a **null** cost and a warning in the log, never zero.

The cap and the screen that shows the usage, at `/settings/usage` for who runs the workspace, read the same sum, `aiusage.Ledger.Month`. Nothing else counts what was used. The screen gets the share of the cap and never an amount of money, not even in its props: what the AI costs is internal.

Every page of who runs the workspace receives that share, for the bar and for what the maestro says of it in the home. After a call with a known cost, `aiusage.Changed` tells the open pages to read it again. What it was for comes in the kinds of `aiwork.KindOf`, which add up to the whole: a new kind of work needs its kind there.

Neither prompts nor answers are ever logged.

## Consequences

- **The monthly cap only sees known costs.** With a model that has no price, the cap does not hold. The application does not refuse to start for that, because production may run before it has a provider: watch for `ai call without a known cost`.
- **Calls that run together can pass the cap** by what they cost, since a cost is known at the end.
- **An answer cut in the middle is undercounted.** The SDK does not report the tokens of a step that did not finish. The row is there, with its result.
- **The SDK repairs the structure of an answer once by itself**, before the domain's check. One answer can therefore take more than one call to the provider. All of them are in its row.
- A kind of work changes model through the environment, without a build.
