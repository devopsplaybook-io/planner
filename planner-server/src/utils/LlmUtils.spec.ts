import axios from "axios";
import { LlmComplete } from "./LlmUtils";

jest.mock("axios");

const mockAxios = axios as jest.Mocked<typeof axios>;

const config = {
  LLM_API_KEY: "test-key",
  LLM_API_URL: "https://api.test.com/chat",
  LLM_MODEL: "test-model",
};

const okResponse = (content: string) => ({
  data: { choices: [{ message: { content } }] },
});

function axiosError(status: number, message = "upstream"): Error {
  return Object.assign(new Error(message), {
    isAxiosError: true,
    response: { status },
  });
}

function networkError(message = "socket hang up"): Error {
  return Object.assign(new Error(message), {
    isAxiosError: true,
    code: "ECONNRESET",
  });
}

describe("LlmComplete", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
    mockAxios.isAxiosError.mockImplementation(
      (error: unknown) =>
        Boolean((error as { isAxiosError?: boolean })?.isAxiosError),
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it("should send the request body, headers and timeout and return the content", async () => {
    mockAxios.post.mockResolvedValue(
      okResponse('{"answer":"ok"}') as never,
    );

    const result = await LlmComplete(config, {
      systemPrompt: "system prompt",
      userPrompt: "user prompt",
      temperature: 0.3,
      maxTokens: 500,
      timeoutMs: 1234,
      logPrefix: "[Test]",
    });

    expect(result).toBe('{"answer":"ok"}');
    expect(mockAxios.post).toHaveBeenCalledWith(
      "https://api.test.com/chat",
      {
        model: "test-model",
        temperature: 0.3,
        max_tokens: 500,
        messages: [
          { role: "system", content: "system prompt" },
          { role: "user", content: "user prompt" },
        ],
      },
      {
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer test-key",
        },
        timeout: 1234,
      },
    );
  });

  it("should omit temperature and max_tokens when not set and default the timeout", async () => {
    mockAxios.post.mockResolvedValue(okResponse("content") as never);

    await LlmComplete(config, {
      systemPrompt: "sys",
      userPrompt: "user",
    });

    const body = mockAxios.post.mock.calls[0][1] as Record<string, unknown>;
    expect(body).not.toHaveProperty("temperature");
    expect(body).not.toHaveProperty("max_tokens");
    const options = mockAxios.post.mock.calls[0][2] as { timeout: number };
    expect(options.timeout).toBe(60000);
  });

  it("should return an empty string when the response has no content", async () => {
    mockAxios.post.mockResolvedValue({ data: {} } as never);
    expect(
      await LlmComplete(config, { systemPrompt: "s", userPrompt: "u" }),
    ).toBe("");

    mockAxios.post.mockResolvedValue({
      data: { choices: [{ message: {} }] },
    } as never);
    expect(
      await LlmComplete(config, { systemPrompt: "s", userPrompt: "u" }),
    ).toBe("");
  });

  it("should retry a 503 Axios error and resolve with the successful response", async () => {
    jest.useFakeTimers();
    jest.spyOn(Math, "random").mockReturnValue(1);
    mockAxios.post
      .mockRejectedValueOnce(axiosError(503) as never)
      .mockResolvedValueOnce(okResponse("recovered") as never);

    const pending = LlmComplete(config, {
      systemPrompt: "s",
      userPrompt: "u",
      retry: { maxAttempts: 2, baseDelayMs: 100, maxDelayMs: 1000 },
    });
    await jest.advanceTimersByTimeAsync(0);
    expect(mockAxios.post).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(99);
    expect(mockAxios.post).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toBe("recovered");
    expect(mockAxios.post).toHaveBeenCalledTimes(2);
  });

  it("should retry a 429 Axios error", async () => {
    jest.useFakeTimers();
    jest.spyOn(Math, "random").mockReturnValue(0);
    mockAxios.post
      .mockRejectedValueOnce(axiosError(429) as never)
      .mockResolvedValueOnce(okResponse("ok") as never);

    const pending = LlmComplete(config, {
      systemPrompt: "s",
      userPrompt: "u",
      retry: { maxAttempts: 2, baseDelayMs: 100, maxDelayMs: 1000 },
    });
    await jest.advanceTimersByTimeAsync(0);
    await expect(pending).resolves.toBe("ok");
    expect(mockAxios.post).toHaveBeenCalledTimes(2);
  });

  it("should retry Axios network errors", async () => {
    jest.useFakeTimers();
    jest.spyOn(Math, "random").mockReturnValue(0);
    mockAxios.post
      .mockRejectedValueOnce(networkError() as never)
      .mockResolvedValueOnce(okResponse("ok") as never);

    const pending = LlmComplete(config, {
      systemPrompt: "s",
      userPrompt: "u",
      retry: { maxAttempts: 2, baseDelayMs: 100, maxDelayMs: 1000 },
    });
    await jest.advanceTimersByTimeAsync(0);
    await expect(pending).resolves.toBe("ok");
    expect(mockAxios.post).toHaveBeenCalledTimes(2);
  });

  it("should cap the retry delay at maxDelayMs", async () => {
    jest.useFakeTimers();
    jest.spyOn(Math, "random").mockReturnValue(1);
    mockAxios.post
      .mockRejectedValueOnce(axiosError(503) as never)
      .mockRejectedValueOnce(axiosError(503) as never)
      .mockResolvedValueOnce(okResponse("ok") as never);

    const pending = LlmComplete(config, {
      systemPrompt: "s",
      userPrompt: "u",
      retry: { maxAttempts: 3, baseDelayMs: 1000, maxDelayMs: 2000 },
    });
    await jest.advanceTimersByTimeAsync(0);
    expect(mockAxios.post).toHaveBeenCalledTimes(1);
    // First delay is capped at maxDelayMs even though 1000 * 2^0 = 1000
    await jest.advanceTimersByTimeAsync(1000);
    expect(mockAxios.post).toHaveBeenCalledTimes(2);
    // Second delay would be 2000 (base 1000 * 2^1) and is capped at 2000
    await jest.advanceTimersByTimeAsync(1999);
    expect(mockAxios.post).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toBe("ok");
  });

  it("should stop after maxAttempts and propagate the last error", async () => {
    jest.useFakeTimers();
    jest.spyOn(Math, "random").mockReturnValue(0);
    mockAxios.post.mockRejectedValue(axiosError(503, "still down"));

    const pending = LlmComplete(config, {
      systemPrompt: "s",
      userPrompt: "u",
      retry: { maxAttempts: 2, baseDelayMs: 10, maxDelayMs: 100 },
    });
    const rejection = expect(pending).rejects.toThrow("still down");
    await jest.advanceTimersByTimeAsync(100);
    await rejection;
    expect(mockAxios.post).toHaveBeenCalledTimes(2);
  });

  it("should use the default 3 attempts", async () => {
    jest.useFakeTimers();
    jest.spyOn(Math, "random").mockReturnValue(0);
    mockAxios.post.mockRejectedValue(axiosError(503));

    const pending = LlmComplete(config, {
      systemPrompt: "s",
      userPrompt: "u",
    });
    const rejection = expect(pending).rejects.toThrow("upstream");
    await jest.advanceTimersByTimeAsync(10000);
    await rejection;
    expect(mockAxios.post).toHaveBeenCalledTimes(3);
  });

  it("should not retry an HTTP 400 error", async () => {
    mockAxios.post.mockRejectedValue(axiosError(400, "bad request"));

    await expect(
      LlmComplete(config, { systemPrompt: "s", userPrompt: "u" }),
    ).rejects.toThrow("bad request");
    expect(mockAxios.post).toHaveBeenCalledTimes(1);
  });

  it("should not retry a plain non-Axios error", async () => {
    mockAxios.post.mockRejectedValue(new Error("boom"));

    await expect(
      LlmComplete(config, { systemPrompt: "s", userPrompt: "u" }),
    ).rejects.toThrow("boom");
    expect(mockAxios.post).toHaveBeenCalledTimes(1);
  });

  it("should make a single attempt when maxAttempts is 1", async () => {
    jest.useFakeTimers();
    mockAxios.post.mockRejectedValue(axiosError(503));

    await expect(
      LlmComplete(config, {
        systemPrompt: "s",
        userPrompt: "u",
        retry: { maxAttempts: 1 },
      }),
    ).rejects.toThrow("upstream");
    expect(mockAxios.post).toHaveBeenCalledTimes(1);
  });

  it("should log a warning with prefix, status and delay before retrying", async () => {
    jest.useFakeTimers();
    jest.spyOn(Math, "random").mockReturnValue(1);
    const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
    mockAxios.post
      .mockRejectedValueOnce(axiosError(503, "upstream down") as never)
      .mockResolvedValueOnce(okResponse("ok") as never);

    const pending = LlmComplete(config, {
      systemPrompt: "s",
      userPrompt: "u",
      retry: { maxAttempts: 2, baseDelayMs: 100, maxDelayMs: 1000 },
      logPrefix: "[Test]",
    });
    await jest.advanceTimersByTimeAsync(0);
    await jest.advanceTimersByTimeAsync(100);
    await expect(pending).resolves.toBe("ok");
    expect(warnSpy).toHaveBeenCalledWith(
      "[Test] LLM API attempt 1 failed (status=503), retrying in 100ms: upstream down",
    );
  });
});
