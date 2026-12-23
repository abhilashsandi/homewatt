# HomeWatt

HomeWatt reads your Home Assistant energy history and writes a short weekly report in plain English: what used the most, what was unusual, where data is missing, and which automations might help. It only reads. It cannot change anything in your home.

![HomeWatt report with demo data](docs/screenshot.png)

- **Numbers come from code.** Totals, baselines and spikes are computed and tested. The model only writes the sentences, and every number it uses is checked against the computed facts.
- **Works without an API key.** You then get the same report with template sentences.
- **Useful with two or three meters.** It says how many devices it covers and never calls their total whole-home usage.

## Try the demo

You need Node.js 22 or newer. The demo uses invented data and makes no network connections.

```sh
npm install
npm run dev -- --dry-run
```

Open <http://127.0.0.1:3000>. `DRY_RUN=1` does the same thing.

## Use it with your home

1. **Install [ha-mcp](https://github.com/homeassistant-ai/ha-mcp)**, the community MCP server for Home Assistant, and copy its URL. With the ha-mcp app it looks like `http://<host>:9583/<secret-path>`.
2. **Create `.env.local`** from `.env.example` and set `HA_MCP_URL`. The path is the credential, so treat the whole URL as a password.
3. **Create your config:** `npm run discover -- --write` finds your energy sensors and writes `homewatt.config.local.json`, which git ignores. Without `--write` it only prints. It never replaces an existing file.
4. **Edit the config.** Rename devices, remove overlapping meters and add runtime devices.
5. **Add an API key** (optional): `GOOGLE_GENERATIVE_AI_API_KEY`, or `PROVIDER=anthropic` with `ANTHROPIC_API_KEY`. `MODEL_ID` picks another model.
6. **Start it:** `npm run build`, then `npm run start`.

HomeWatt never talks to Home Assistant directly, so there is no Home Assistant URL or token to set. Home Assistant's own built-in MCP server is not a substitute, unless it exposes history and statistics.

> [!WARNING]
> HomeWatt has no login. It listens on `127.0.0.1` only. Do not expose it to the internet. If you change the host with `-H`, put your own login in front and list the host name in `HOMEWATT_ALLOWED_HOSTS`.

## Config guide

`homewatt.config.example.json` shows every kind of device, and `homewatt.config.schema.json` gives autocomplete in your editor.

| Setting | Meaning |
| --- | --- |
| `timezone` | `null` uses the timezone Home Assistant reports |
| `weekStartsOn` | First day of your week |
| `pricePerKwh`, `currency` | `null` price hides all costs |
| `topN` | How many devices to rank |
| `spike.ratio`, `minDeltaKwh`, `minDeltaHours` | A spike must pass the ratio **and** the minimum difference |
| `spike.baselineWeeks`, `minBaselineWeeks` | How many earlier weeks to compare with, and how many must be usable |
| `llm` | Output, time and daily call limits |

Devices come in two kinds:

- **`energy`**: a cumulative Wh, kWh or MWh sensor. Use `previous` for older statistic IDs of the same device. Each one counts up to its `until`, so nothing is counted twice.
- **`runtime`**: hours in one of the `activeStates`. Set `attribute` to read an attribute such as `hvac_action`. Set `watts` to turn hours into an estimated kWh figure.

Both accept `gaps` for known missing data. Those weeks are left out of the baseline. Dates are inclusive.

**Do not count the same energy twice.** Use one sensor per appliance, not "today" and "this month" together, and not a main meter plus the devices behind it. HomeWatt rejects the first case. It cannot detect the second.

### Runtime history

Home Assistant deletes state history after 10 days by default, so HomeWatt saves each finished week in `.data/`. Open the report, or run `npm run snapshot`, within three days of the end of each week. You can schedule that command. Until enough weeks are saved the report says "building baseline, week 2 of 4".

## Read-only by design

- One module can call ha-mcp, and only three read tools are allowed: `ha_get_history`, `ha_get_state` and `ha_search`. The list is not configurable.
- The model gets no tools at all.
- Suggested automations are text with a "Copy YAML" button. Nothing applies them.

For a second layer, turn on ha-mcp's own **Read Only Mode**. It is server-wide, so it affects every client of that server.

## What leaves your network

- **With an API key:** device labels, the short device `id` values from your config, rounded weekly numbers and the kinds of data problems go to your chosen provider. Entity IDs, URLs, raw history and your gap notes do not.
- **Without an API key:** no report data.
- **Development server only:** `npm run dev` lets Next.js look up its latest version. `npm run start` does not. The dry run blocks both.

## Limitations

- The number check looks at value and unit, not at which device a sentence is about. Trust the tables over the prose.
- A quiet meter and a dead integration can look alike. HomeWatt points it out and leaves the judgement to you.
- `watts` is a fixed estimate. Real use varies.
- Energy that was never recorded cannot be recovered.

## How it works

```mermaid
flowchart LR
  HA[Home Assistant] --> MCP[ha-mcp]
  MCP -->|3 read tools| GW[Gateway<br>allowlist, validation, redaction]
  GW --> AN[Analysis<br>totals, baselines, spikes]
  ST[(.data<br>weekly snapshots, cache)] <--> AN
  AN -->|labels and numbers| LLM[Model]
  LLM -->|text| CH[Checks<br>schema, numbers, YAML]
  AN --> TP[Template]
  CH --> UI[Report page]
  CH -.->|failed twice| TP
  TP --> UI
  AN --> UI
```

[SPEC.md](SPEC.md) lists the tested criteria, [PLAN.md](PLAN.md) the architecture and threat model, and [DECISIONS.md](DECISIONS.md) the choices made along the way.

## Development

```sh
npm run lint
npm run typecheck
npm test
npm run build
npm run e2e
```

The first e2e run needs a browser: `npx playwright install chromium`. Tests never touch a real home, and fail if anything tries to connect outside localhost.

## License

[MIT](LICENSE)
