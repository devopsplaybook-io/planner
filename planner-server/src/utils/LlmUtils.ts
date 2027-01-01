import axios from "axios";
import {
  HttpRetry,
  HttpRetryOptions,
} from "@devopsplaybook.io/common-utils/http-retry";

const logger = console;

export const LLM_DEFAULT_TIMEOUT_MS = 60000;
export const LLM_DEFAULT_RETRY: HttpRetryOptions = {
  maxAttempts: 3,
  baseDelayMs: 1000,
  maxDelayMs: 10000,
};

export interface LlmConfig {
  LLM_API_KEY: string;
  LLM_API_URL: string;
  LLM_MODEL: string;
}

export interface LlmCompleteRequest {
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  retry?: HttpRetryOptions;
  logPrefix?: string;
}

/**
 * Single LLM completion adapter built on the shared {@link HttpRetry}. The
 * shared `LLMClient` only accepts `jsonMode`/`model`/`timeoutMs`, so it cannot
 * send the `temperature`/`max_tokens` used by the Planner call sites; the
 * request body stays local to keep payloads unchanged while retries, jitter
 * and error classification come from common-utils.
 */
export async function LlmComplete(
  config: LlmConfig,
  request: LlmCompleteRequest,
): Promise<string> {
  const timeoutMs = request.timeoutMs ?? LLM_DEFAULT_TIMEOUT_MS;
  const retry = request.retry ?? LLM_DEFAULT_RETRY;
  const logPrefix = request.logPrefix ?? "[LLM]";
  const response = await HttpRetry(
    () =>
      axios.post(
        config.LLM_API_URL,
        {
          model: config.LLM_MODEL,
          ...(request.temperature !== undefined && {
            temperature: request.temperature,
          }),
          ...(request.maxTokens !== undefined && {
            max_tokens: request.maxTokens,
          }),
          messages: [
            { role: "system", content: request.systemPrompt },
            { role: "user", content: request.userPrompt },
          ],
        },
        {
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${config.LLM_API_KEY}`,
          },
          timeout: timeoutMs,
        },
      ),
    retry,
    (attempt, delayMs, error) => {
      const status = (error as { response?: { status?: number } })?.response
        ?.status;
      const message = error instanceof Error ? error.message : String(error);
      logger.warn(
        `${logPrefix} LLM API attempt ${attempt} failed (status=${status}), retrying in ${delayMs}ms: ${message}`,
      );
    },
  );
  return response.data?.choices?.[0]?.message?.content || "";
}
