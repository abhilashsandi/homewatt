import { parseDocument, stringify } from "yaml";

const TOP_LEVEL = new Set(["id", "alias", "description", "mode", "max", "triggers", "trigger", "conditions", "condition", "actions", "action"]);
const ACTIONS = /^(persistent_notification\.create|notify\.notify|homeassistant\.turn_(on|off)|(switch|light|fan|climate|media_player|input_boolean|humidifier|water_heater)\.[a-z_]+)$/;
const ENTITY = /\b(sensor|binary_sensor|switch|light|fan|climate|media_player|lock|cover|camera|person|device_tracker|automation|script|scene|group|zone|alarm_control_panel|vacuum|water_heater|humidifier|weather|input_\w+)\.[a-z0-9_]+/;
const PLACEHOLDER = /<([^<>]*)>/g;
const BANNED_KEYS = new Set(["device_id", "area_id", "floor_id", "label_id", "webhook_id", "url"]);

type Node = Record<string, unknown>;
const isNode = (value: unknown): value is Node => value !== null && typeof value === "object" && !Array.isArray(value);
const asList = (value: unknown): unknown[] => (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]);

function parseYaml(yaml: string): unknown {
  const doc = parseDocument(yaml);
  // A warning here is an unknown tag such as !secret or !include.
  if (doc.errors.length || doc.warnings.length) throw new Error("invalid");
  return doc.toJS({ maxAliasCount: 0 });
}

/** Returns why the YAML is not acceptable, or null when it is. */
export function checkYaml(yaml: string, devices: ReadonlySet<string>): string | null {
  let root: unknown;
  try {
    root = parseYaml(yaml);
  } catch {
    return "The YAML does not parse.";
  }
  if (!isNode(root)) return "The YAML is not a single automation.";
  const stray = Object.keys(root).find((k) => !TOP_LEVEL.has(k));
  if (stray) return `"${stray}" does not belong in an automation.`;
  const triggers = asList(root.triggers ?? root.trigger);
  if (!triggers.length || !triggers.every((t) => isNode(t) && typeof (t.trigger ?? t.platform) === "string")) return "It has no valid trigger.";
  const actions = asList(root.actions ?? root.action);
  if (!actions.length || !actions.every(isNode)) return "It has no valid action.";

  let calls = 0;
  const visit = (value: unknown, key: string): string | null => {
    if (Array.isArray(value)) return firstProblem(value.map((v) => () => visit(v, key)));
    if (isNode(value)) return firstProblem(Object.entries(value).map(([k, v]) => () => (BANNED_KEYS.has(k) ? `"${k}" is not allowed.` : visit(v, k))));
    if (typeof value !== "string") return null;
    if (key === "action" || key === "service") {
      calls++;
      return ACTIONS.test(value) ? null : `The action "${value}" is not allowed.`;
    }
    for (const [, name = ""] of value.matchAll(PLACEHOLDER)) if (!devices.has(name)) return `<${name}> is not a known placeholder.`;
    if (ENTITY.test(value) || (key === "entity_id" && !/^<[^<>]*>$/.test(value))) return "Entities must be written as placeholders.";
    return null;
  };
  const problem = visit({ ...root, triggers, trigger: undefined, actions, action: undefined }, "");
  return problem ?? (calls ? null : "It has no valid action.");
}

function firstProblem(checks: (() => string | null)[]): string | null {
  for (const check of checks) {
    const problem = check();
    if (problem) return problem;
  }
  return null;
}

/** Home Assistant reads YAML 1.1, where a bare `on` is a boolean, so the output is written for 1.1.
 * Puts real entity IDs in place of placeholders. Works on parsed values, so an ID cannot change the structure. */
export function fillYaml(yaml: string, entities: ReadonlyMap<string, string>): string {
  const fill = (value: unknown): unknown => {
    if (typeof value === "string") return value.replace(PLACEHOLDER, (whole, name: string) => entities.get(name) ?? whole);
    if (Array.isArray(value)) return value.map(fill);
    if (isNode(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v)]));
    return value;
  };
  return stringify(fill(parseYaml(yaml)), { lineWidth: 0, version: "1.1" });
}
