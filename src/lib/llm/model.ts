import { createAnthropic, type AnthropicLanguageModelOptions } from "@ai-sdk/anthropic";
import { createGoogle, type GoogleLanguageModelOptions } from "@ai-sdk/google";
import { generateText, NoObjectGeneratedError, NoOutputGeneratedError, Output, type LanguageModel } from "ai";
import type { Env } from "@/lib/config/env";
import { replySchema } from "./narrative";

type Request = { system: string; prompt: string; maxOutputTokens: number; timeoutMs: number };
type Response = { output: unknown; inputTokens: number; outputTokens: number };
type ProviderOptions = NonNullable<Parameters<typeof generateText>[0]["providerOptions"]>;

/** Text in, JSON out. There is no way to hand it a tool. */
export type TextModel = { id: string; generate(request: Request): Promise<Response> };

/** The model answered, but the answer cannot be used. Its tokens still count. */
export class ModelError extends Error {
  constructor(
    readonly reason: "invalid" | "cut-short",
    readonly inputTokens = 0,
    readonly outputTokens = 0,
  ) {
    super(`The model reply was ${reason}.`);
  }
}

export function sdkTextModel(id: string, model: LanguageModel, providerOptions?: ProviderOptions): TextModel {
  return {
    id,
    async generate({ system, prompt, maxOutputTokens, timeoutMs }) {
      let finish: string | undefined;
      let tokens = { input: 0, output: 0 };
      try {
        const result = await generateText({
          model,
          instructions: system,
          prompt,
          output: Output.object({ schema: replySchema }),
          maxOutputTokens,
          maxRetries: 0,
          abortSignal: AbortSignal.timeout(timeoutMs),
          ...(providerOptions && { providerOptions }),
        });
        finish = result.finishReason;
        tokens = { input: result.usage.inputTokens ?? 0, output: result.usage.outputTokens ?? 0 };
        return { output: result.output, inputTokens: tokens.input, outputTokens: tokens.output };
      } catch (error) {
        if (NoObjectGeneratedError.isInstance(error)) {
          finish = error.finishReason;
          tokens = { input: error.usage?.inputTokens ?? 0, output: error.usage?.outputTokens ?? 0 };
        } else if (!NoOutputGeneratedError.isInstance(error)) throw error;
        throw new ModelError(finish === "length" ? "cut-short" : "invalid", tokens.input, tokens.output);
      }
    },
  };
}

export function createTextModel({ provider, modelId, apiKey }: Pick<Env, "provider" | "modelId" | "apiKey">): TextModel | null {
  if (!apiKey) return null;
  // Thinking counts towards the output cap, so keep it low. Older Gemini models do not know the setting.
  if (provider === "gemini") {
    const id = modelId ?? "gemini-3.8-flash";
    const options = { thinkingConfig: { thinkingLevel: "low" } } satisfies GoogleLanguageModelOptions;
    return sdkTextModel(`gemini:${id}`, createGoogle({ apiKey })(id), /^gemini-[3-9]/.test(id) ? { google: options } : undefined);
  }
  const id = modelId ?? "claude-opus-5-6";
  const options = { effort: "low" } satisfies AnthropicLanguageModelOptions;
  return sdkTextModel(`anthropic:${id}`, createAnthropic({ apiKey })(id), { anthropic: options });
}
