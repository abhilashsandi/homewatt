import { handleReport } from "@/lib/report/http";
import { redactorFor, serviceFromEnv } from "@/lib/report/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handle = (request: Request) =>
  handleReport(request, {
    service: () => serviceFromEnv(process.env, process.cwd()),
    redact: redactorFor(process.env),
    allowedHosts: process.env.HOMEWATT_ALLOWED_HOSTS,
    log: console.error,
  });

export { handle as GET, handle as POST };
