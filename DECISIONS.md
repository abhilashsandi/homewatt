# Decisions

## Tooling

- **TypeScript 6.0 and ESLint 9**, not the newest majors: `eslint-config-next` 16.5 and `typescript-eslint` 8 require TypeScript below 6.1, and the bundled plugins are only proven on ESLint 9.
- **`temporal-polyfill`** for calendar maths, so DST weeks are correct on every supported Node version.
- **System fonts and system theme.** No font download, no theme toggle: light and dark follow the operating system.

## Data

- **Baseline window.** The baseline looks at the previous `baselineWeeks` calendar weeks and skips bad ones. It does not reach further back to replace them, so "usual" stays recent.
- **Gap dates are inclusive** at both ends, in local time.
- **An incomplete report week is not tested for spikes.** Its total is still shown, labelled partial.
- **Hourly statistics everywhere.** They allow an exact merge at `until`, coverage by hour and flat-meter detection.
- **Flat meters.** A week with no movement at all has its total withheld. A shorter flat stretch (48 hours or more, and over twice the device's normal quiet stretch) keeps the total but adds a note.
- **A missing attribute while the entity is `off`** counts as known, inactive time. In any other state it is unknown time.
- **Snapshot identity.** A saved week is tied to the entity, attribute and active states it was measured with. Changing those starts a new baseline. Changing `watts` does not.
- **Spikes for runtime devices with `watts`** are tested in kWh. Those without are tested in hours.

## Words

- **Default models** are `gemini-3.8-flash` and `claude-opus-5-6`, both at low thinking effort because thinking counts towards the output cap. `MODEL_ID` overrides them.
- **Number words count as numbers** in the prose check, so "three" must match a fact as "3" would.
- **A fallback caused by rejected output is cached**; one caused by a connection failure is not. Regenerate always tries again.

## Dry run and privacy

- **Dry run always uses the example config** and an in-memory store, because its fixtures only exist for the demo devices.
- **The privacy test matches labels as whole words in any case.** Demo appliances are therefore deliberately a little unusual. If a common label collides with documentation wording, change the wording.

- **Dry run blocks the network at process level.** The launcher preloads `scripts/netguard.cjs`, which also stops the Next.js dev server's own version lookup. In a normal run that lookup to the npm registry still happens under `npm run dev`, but not under `npm run start`.
- **`agentRules` and `agentUpgrade` are off** in `next.config.ts`, so `next dev` does not write an `AGENTS.md` into the repository.
- **Playwright is pinned** to an exact version so its browser build stays predictable.

## Security

- **The API checks host and origin**, because a web page can try to reach a local server. `HOMEWATT_ALLOWED_HOSTS` adds host names for people who put a login in front of it.
- **Suggested actions come from a short list** (notifications and simple device actions). Anything else is rejected, even though it is only text.
- **Copied YAML is written for YAML 1.1**, which Home Assistant uses, so `on` and `10:00:00` stay text.
- **The number check does not know which device a number belongs to.** It checks value and unit. The tables always show the computed numbers.

## Test corrections

- `e2e/report.spec.ts` (keyboard): the list moves focus just after the arrow key, so the test now waits for the option to be focused before pressing Enter.

- `tests/words.test.ts` (literal entities in YAML): the first version put a `{{ ... }}` template at the start of an unquoted value, which is invalid YAML and never reached the entity check. The expression now sits inside the sentence, and the expectation is unchanged.
