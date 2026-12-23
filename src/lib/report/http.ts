import { z } from "zod";
import type { Redactor } from "@/lib/config/redact";
import { ConfigError } from "@/lib/config/schema";
import { HaError } from "@/lib/mcp/gateway";
import { BadWeekError } from "./service";
import type { ApiError } from "./types";

export type HttpDeps = {
  /** Called per request, so a corrected config is picked up without a restart. */
  service: () => { report(args: { week?: string; force?: boolean }): Promise<unknown> };
  redact: Redactor;
  allowedHosts: string | undefined;
  log: (message: string) => void;
};

const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];
const body = z.strictObject({ week: z.string().optional() });

const hostname = (host: string) => (URL.canParse(`http://${host}`) ? new URL(`http://${host}`).hostname : "");

/** Blocks other websites, including ones that point their own host name at this computer. */
function isLocalRequest(request: Request, allowedHosts: string | undefined) {
  const host = request.headers.get("host") ?? new URL(request.url).host;
  const allowed = [...LOOPBACK, ...(allowedHosts ?? "").split(",").map((h) => h.trim()).filter(Boolean)];
  if (!allowed.includes(hostname(host))) return false;
  const origin = request.headers.get("origin");
  if (origin !== null && (!URL.canParse(origin) || new URL(origin).host !== host)) return false;
  return request.headers.get("sec-fetch-site") !== "cross-site";
}

export async function handleReport(request: Request, { service, redact, allowedHosts, log }: HttpDeps): Promise<Response> {
  // Redacting every string on the way out covers each field, wherever a secret might have come from.
  const send = (status: number, value: unknown) =>
    new Response(JSON.stringify(value, (_key, v: unknown) => (typeof v === "string" ? redact(v) : v)), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  const fail = (status: number, code: ApiError["error"]["code"], message: string) => send(status, { error: { code, message } } satisfies ApiError);

  if (!isLocalRequest(request, allowedHosts)) return fail(403, "forbidden", "HomeWatt only answers requests from this computer.");
  try {
    const force = request.method === "POST";
    let week = new URL(request.url).searchParams.get("week") ?? undefined;
    if (force) {
      const parsed = body.safeParse(await request.json().catch(() => null));
      if (!parsed.success) return fail(400, "bad-week", "The request was not understood.");
      week = parsed.data.week;
    }
    return send(200, await service().report({ week, force }));
  } catch (error) {
    if (error instanceof BadWeekError) return fail(400, "bad-week", error.message);
    if (error instanceof ConfigError) return fail(500, "config", error.message);
    if (error instanceof HaError) return fail(502, "connection", error.message);
    log(redact(error instanceof Error ? (error.stack ?? error.message) : "Unknown error"));
    return fail(500, "internal", "Something went wrong. The terminal running HomeWatt has the details.");
  }
}
