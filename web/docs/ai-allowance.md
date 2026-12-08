# AI allowance

Behavior and acceptance criteria for LitraLib's weekly AI allowance.

## Context

The Requests mode counts accepted requests. The Token cost mode uses provider-reported tokens from the same usage receipts, weighted by the configured source or model rate.

The administrator can keep request counting or opt into weighted token cost. A new installation starts in Requests mode. An existing installation upgrades with the same default and retains its request limits until an administrator edits them.

## Behavior

1. An administrator can choose **Requests** or **Token cost** in **User management → Pi usage**. Requests is the migration default. It keeps the existing role limits of 50 for Admin and Editor Pro, 5 for Editor, and 10 for User Pro until edited. Token mode has a regular budget and a grace budget per role, both initially zero. Set the intended budgets before enabling token cost.
2. Source and exact model rules control admission in both modes. A disabled source blocks all its models. A disabled model blocks that model. In token mode the exact model rate, when set, replaces the source rate. The default rate is 100 cost units per 100 tokens. The cost is the provider's total reported tokens multiplied by the rate and rounded up. These units are internal to LitraLib.
3. Before accepting work, the server checks permissions, source and model rules, and the weekly allowance. Token mode reserves an estimate based on the upper end of recent measured runs for that feature, source and model. A documented feature estimate covers models without history. The reservation can use available grace. New requests are refused when available regular and grace amounts cannot cover the reservation.
4. An admitted single task keeps its model, rate and admission week. A batch or Research run reserves all planned calls together and transfers each slot to its task receipt as it starts. Unused slots are released. Saved policy changes apply to new admissions. Existing account or paper access checks still apply.
5. Once actual token use is reported, it replaces the reservation in the settled receipt, even after a cancellation or failure. A task cancelled before the model call releases the token reservation. A call that started without a usable provider count keeps its estimated cost for that week and shows it as estimated. An actual overrun is retained in the ledger. It can exhaust grace for subsequent admissions without interrupting work already accepted.
6. Usage displays the active unit, settled cost, reservations and grace. Batch confirmation shows its planned cost and any expected grace use. Costs stay in the week that began Monday 00:00 Asia/Taipei and contains the admission. Mode changes use the same week's history. Legacy measured tokens use the default rate. Admin connection tests and scheduled Weekly Papers keep their separate tracking and allowance behavior.

## Cost and reservation

- **Actual cost** is `ceil(total reported tokens × configured units per 100 tokens ÷ 100)`. The token total is the count reported by Pi's provider integration, including cached tokens where it reports them. The default rate of 100 means one cost unit per token. Prices and invoices remain with each provider.
- **Estimated reservation** is the rounded-up 90th percentile of the most recent 40 completed, measured calls for the same feature, source and exact model, with 10% headroom. The estimate uses all available samples up to 40 and displays the sample size. Calls with no history use feature defaults. Suggested initial estimates are 32,000 tokens for Insights, slides and long-form paper notes, 24,000 for paper questions and Research map calls, and 64,000 for Writer. These amounts are reservations pending usage reporting.
- **Regular and grace** are separate visible balances. A new task uses available regular units first, then available grace. The confirmation shows the amount expected to use grace. A model or source blocked by policy is refused before a reservation is created, even when the account has a positive balance.
- **Example**. A model with a rate of 150 and 8,000 reported tokens costs 12,000 units. If the task reserved 15,000 units, settlement releases 3,000. If it used 16,000 units, settlement records the 1,000-unit overrun and reduces the balance for later admissions.
- **Unknown usage**. A task reaching the provider call keeps the estimate if it ends without a count. The audit log labels it as estimated. Calls cancelled before dispatch and unused batch slots release their token reservation. Completed batches may have a mixture of measured, estimated and skipped items.

## Admin and member interfaces

**User management → Pi usage → Allowance policy** contains the mode selector, a role budget table and model rules. The role table has one row for Admin, Editor Pro, Editor and User Pro. Requests mode shows weekly request limits. Token mode shows weekly regular and grace units. Switching the form between modes preserves the values entered for both modes. An explicit **Save allowance policy** applies the whole policy to new admissions.

Each model rule can target a whole source or an exact model under that source. A row displays the source, model, availability and cost units per 100 tokens. The model list comes from the installed catalog. The source rule is the fallback rate. An exact model can set a different rate. The admin log shows which unit and rate applied to a task when it was admitted.

The personal LLM service screen shows the current accounting mode, settled usage, reservations and available grace. The batch form presents its estimated reservation and the grace it would use before confirmation. Site administrators can see balances for each account. Individual members can see their own balances and receipts.

## API and storage

- `GET /api/admin/pi/allowance` returns the saved policy and the installed source and model catalog. `PATCH` accepts the full policy and validates role budgets, rule sources, and rates. Both are Admin-only.
- `POST /api/pi/allowance/preview` takes a batch model choice and planned call count. It returns a read-only estimate and its projected grace use. Admission repeats the check with fresh state.
- `piUsage` stores the policy and outstanding group reservations beside existing task receipts. It saves policy, reservations and receipts through the same serialized atomic write. Each task receipt stores its accepted estimate, rate and call-start marker. Restore keeps the active server policy and merges existing receipts. Startup clears abandoned group reservations and records interrupted tasks.
- A preview includes the mode, unit, number of planned calls, estimated cost, projected grace required, and whether it fits the current balance. Admission uses `403` for blocked sources or models and `429` for exhausted allowance. A refusal does not create a task receipt.
- An allowance policy save and any simultaneous reservations are ordered by the usage store. Storage failures revert the attempted change. The model dropdown keeps its current role checks. The redesign's Project Agent can use the same reservation and settlement path for its own task type.

## Acceptance

- An existing installation starts in Requests mode with its existing quota and role behavior. A non-Admin cannot read or change the policy.
- Concurrent admissions can use a balance only once. A rejected admission leaves quota and the task log untouched. A source or model blocked after admission cannot block the remaining slots in that admitted group.
- With regular and grace budgets totaling 1,000 units, overlapping estimates that exceed 1,000 cannot both be accepted. If an admitted task eventually costs more, its receipt shows actual cost and the next admission sees the overrun.
- Settling a completed or partially measured cancelled call, cancelling before dispatch, crossing a weekly reset, and reloading after an interruption produce consistent balances. Mode or rate changes preserve admission snapshots.
- Admin can configure both modes from desktop and mobile. The batch form updates cost and grace previews when its selected model or paper count changes.
- A request that exactly fills the regular budget does not use grace. Two concurrent requests cannot each spend the same grace balance. A mode switch, source block or rate change while an admitted batch is running leaves its existing reservations and model snapshot intact.
