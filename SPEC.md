# HomeWatt specification

HomeWatt reads Home Assistant energy history through the community `ha-mcp` server, in read-only mode, and turns it into a plain-English weekly report. Numbers come from code. Words come from a model, or from a template when no model is available.

Each criterion below is covered by at least one test whose title carries its ID. `tests/ac-coverage.test.ts` enforces that.

## Configuration and privacy

- **AC-1** `.gitignore` covers `homewatt.config.local.json`, `.env*` (except `.env.example`) and `/.data`.
- **AC-2** A test fails if any entity ID, label or note from `homewatt.config.local.json` appears in a tracked file. It skips when that file is absent.
- **AC-3** The home config is validated with Zod. Errors name the bad field. The example config is valid and the committed JSON Schema matches the Zod schema.
- **AC-4** The config path is `HOMEWATT_CONFIG`, else `homewatt.config.local.json`, else `homewatt.config.example.json`. Dry run always uses the example.
- **AC-5** A config that would count the same energy twice is rejected: one statistic used by two devices, or two period variants ("today", "this month") of one meter.
- **AC-6** `HA_MCP_URL` (including its path) and `HA_MCP_TOKEN` never appear in logs, errors, API responses or the UI. No `NEXT_PUBLIC_` name is used.
- **AC-7** `npm run discover` only reads. It prints a starter config, or writes the ignored local file, and refuses to write a tracked file.

## MCP gateway

- **AC-8** Only `ha_get_history`, `ha_get_state` and `ha_search` can be called. Anything else throws before any network activity. The list is not configurable.
- **AC-9** Arguments are validated per tool with Zod. Unknown keys are rejected before any network activity.
- **AC-10** Only the gateway module may import an MCP client. ESLint enforces it.
- **AC-11** Every MCP response is validated with Zod. Malformed or failed responses become typed errors.

## Reading energy and runtime

- **AC-12** `Wh`, `kWh` and `MWh` are normalized to kWh. An unknown unit is reported, never guessed.
- **AC-13** Totals are sums of `change`, so a monthly reset never yields a negative or inflated total.
- **AC-14** History under `previous` statistic IDs is merged at `until`, and overlapping rows are counted once.
- **AC-15** A new sensor's first row with `change: 0` is missing history, not zero use.
- **AC-16** A flat meter is reported as possible missing data, not as zero use.
- **AC-17** State-based runtime comes from `summary.states.<state>.duration_s`.
- **AC-18** Attribute-based runtime is integrated from paged rows, one entity at a time.
- **AC-19** `unavailable` and `unknown` count as unknown time. Coverage is shown, and a week under 90% is incomplete.
- **AC-20** Each completed week's runtime is saved locally, and survives Home Assistant's purge. A better snapshot is never replaced by a worse one.
- **AC-21** Until there are enough saved weeks the report says "building baseline, week N of M".

## Weeks

- **AC-22** Weeks are local calendar weeks in the Home Assistant timezone, including DST weeks of 167 and 169 hours.
- **AC-23** The report covers the last complete week. The current week is shown as "so far" and never tested for spikes.
- **AC-24** Earlier weeks can be picked. A week that is not a valid, complete week is rejected.

## Analysis

- **AC-25** The top N kWh devices are ranked together, with `hours × watts` devices labelled as estimates. Devices without `watts` are ranked by hours in a separate list.
- **AC-26** The baseline is the median of the previous complete weeks, skipping weeks that touch a gap or are incomplete.
- **AC-27** A spike needs both the ratio and the minimum difference. Below `minBaselineWeeks` nothing is flagged and the report says there is not enough history.
- **AC-28** Costs appear only when `pricePerKwh` is set.
- **AC-29** The report says how many devices are covered and never calls their total whole-home usage.

## Words

- **AC-30** The model is never given tools.
- **AC-31** The model receives labels and numbers only: no entity IDs, URLs or raw history. Labels are delimited as untrusted data.
- **AC-32** Model output is Zod-validated and every number in its prose must match a supplied fact after rounding. One retry, then the template report.
- **AC-33** The report renders with no API key.
- **AC-34** Suggested YAML uses `<device>` placeholders filled locally after parsing. Anything that is not a valid-looking automation, or not tied to a fact, is rejected.
- **AC-35** Suggestions are display-only, with a "Copy YAML" button. No code path applies them.
- **AC-36** Reports are cached by facts, model and prompt version, so reopening one makes no model call. `maxCallsPerDay` is enforced and tokens used are shown.

## Interface

- **AC-37** One page: header with week picker, coverage line, top consumers, spikes ("this week vs usual"), runtime list, data-quality notes, suggestions and Regenerate.
- **AC-38** Loading, empty, partial-data and error states exist. Dry run is clearly labelled.
- **AC-39** Everything works by keyboard with visible focus, in light and dark themes.
- **AC-40** The server binds to `127.0.0.1` by default, and the API refuses requests for other host names or from other origins.

## Dry run, tests and delivery

- **AC-41** `npm run dev -- --dry-run` or `DRY_RUN=1` works from a fresh clone with no env file and no network. Fixtures use a fixed clock and show a spike, a normal week, a replaced sensor, a gap, a flat meter, a runtime-only device, a device still building its baseline and a Wh sensor with a monthly reset.
- **AC-42** Unit tests and the e2e fail if anything attempts a connection outside localhost.
- **AC-43** README, `.env.example`, MIT LICENSE and a CI workflow (lint, typecheck, tests, build, dry-run e2e, no secrets) exist.
- **AC-44** Every criterion here has a test that names it.
