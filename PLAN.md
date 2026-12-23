# Plan

## Architecture

```
src/
  app/            page, providers, /api/report route
  components/     report UI, no server imports
  cli/            discover, snapshot
  lib/
    config/       Zod schema, loader, env, redaction
    time/         local calendar weeks (Temporal)
    mcp/          gateway (the only MCP client), argument and response schemas
    history/      energy and runtime readers, built on the gateway
    analysis/     pure functions: baselines, spikes, ranking, notes
    llm/          facts, prompt, provider, validation, YAML checks, template
    store/        snapshots, report cache, daily call counter
    report/       service that ties it together, shared types
    demo/         fixed-clock fixtures and the fixture model
```

## Data flow

1. The API route resolves the week and calls the report service.
2. The service reads hourly `change` statistics (one call per week, up to 25 IDs) for energy devices, and state history for runtime devices.
3. Completed runtime weeks go to the local store. Baselines for runtime devices come only from there.
4. Pure functions build the analysis: totals, coverage, baselines, spikes, rankings, notes.
5. A compact facts object goes to the model. The reply is validated. A second failure falls back to the template.
6. The page shows code-computed numbers in every table. Prose sits above them.

Attribute history is read one local day at a time. ha-mcp has an optional guardrail of 240 weighted entity-hours per history call, and a day with attributes and all changes weighs at most 200.

## Error handling

- Configuration errors name the field and stop the report.
- Connection errors stop the report with a redacted message and a retry button.
- A tool error for one device becomes a data-quality note, and the rest of the report still renders.
- Model errors never stop the report.

## Cost limits

- Cache key: hash of facts, provider, model and prompt version.
- The daily counter is incremented before each call, so failed calls count too. A retry is a second call.
- The SDK's own retries are off. Output tokens and time are capped by config.
- "So far" figures are not in the facts, so reopening a report mid-week stays free.

## Threat model

| Threat | Mitigation |
| --- | --- |
| The app changes something in the home | Hard-coded tool allowlist in one gateway, no apply path, ha-mcp Read Only Mode as a second layer |
| The secret MCP URL leaks | Env only, redaction of URL, path and token at the gateway and the API, redirects refused |
| A device label carries a prompt injection | Labels are delimited data, the model has no tools, output is schema, number and YAML checked |
| The model invents numbers | Every number must match a fact, tables never use model numbers |
| Harmful suggested YAML | Parsed, action domains allowlisted, only known placeholders, shown as text only |
| Another site drives the local API | Loopback bind, host and origin checks |
| Runaway cost | Daily cap, cache, token and time limits |
| Private data reaches the public repo | Ignored files, privacy test, invented fixtures |
