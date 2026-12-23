import { writeFileSync } from "node:fs";
import { z } from "zod";
import { homeConfigSchema } from "../src/lib/config/schema";

writeFileSync("homewatt.config.schema.json", `${JSON.stringify(z.toJSONSchema(homeConfigSchema, { io: "input" }), null, 2)}\n`);
