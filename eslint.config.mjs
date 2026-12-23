import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

const mcpClients = {
  group: ["@ai-sdk/mcp", "@ai-sdk/mcp/*", "@modelcontextprotocol/*"],
  message: "Only src/lib/mcp/gateway.ts may use an MCP client. Go through the gateway.",
};
const serverOnly = {
  group: ["@/lib/mcp/*", "@/lib/llm/*", "@/lib/store/*", "@/lib/config/*", "@/lib/history/*", "@/lib/demo/*", "@/lib/report/service"],
  message: "Components run in the browser. Import shared types from @/lib/report/types instead.",
};

export default defineConfig([
  ...nextVitals,
  ...nextTypescript,
  {
    rules: {
      "no-restricted-imports": ["error", { patterns: [mcpClients] }],
      "no-restricted-syntax": [
        "error",
        {
          selector: "ImportExpression[source.value=/^(@ai-sdk\\u002Fmcp|@modelcontextprotocol)/]",
          message: mcpClients.message,
        },
      ],
    },
  },
  {
    files: ["src/components/**"],
    rules: { "no-restricted-imports": ["error", { patterns: [mcpClients, serverOnly] }] },
  },
  {
    files: ["src/lib/mcp/gateway.ts"],
    rules: { "no-restricted-imports": "off" },
  },
  { files: ["**/*.cjs"], rules: { "@typescript-eslint/no-require-imports": "off" } },
  globalIgnores([".next/**", "out/**", "next-env.d.ts", "test-results/**", "playwright-report/**"]),
]);
