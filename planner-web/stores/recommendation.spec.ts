import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import api from "../utils/api";
import { useRecommendationStore } from "./recommendation";

vi.mock("../utils/api", () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

const mockApiGet = api.get as unknown as ReturnType<typeof vi.fn>;
const mockApiPost = api.post as unknown as ReturnType<typeof vi.fn>;

async function advancePoll(ms = 2000) {
  await vi.advanceTimersByTimeAsync(ms);
}

beforeEach(() => {
  setActivePinia(createPinia());
  vi.clearAllMocks();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("recommendation store regeneration", () => {
  it("polls until a new generatedAt arrives and then updates the recommendation", async () => {
    const store = useRecommendationStore();
    store.recommendation = {
      generatedAt: "old",
      analysis: null,
      recommendations: null,
      tasks: [],
    };
    mockApiPost.mockResolvedValue({ data: {} });
    mockApiGet
      .mockResolvedValueOnce({ data: { generatedAt: "old" } })
      .mockResolvedValueOnce({
        data: { generatedAt: "new", analysis: "A", recommendations: "R", tasks: [] },
      });

    const pending = store.regenerateRecommendation();
    await flushPromises();
    expect(store.generating).toBe(true);
    await advancePoll();
    expect(store.recommendation.generatedAt).toBe("old");
    await advancePoll();
    const result = await pending;

    expect(result).toEqual({});
    expect(store.recommendation.generatedAt).toBe("new");
    expect(store.regenerationError).toBe("");
    expect(store.generating).toBe(false);
  });

  it("reports a timeout after the maximum attempts and exposes it as an error", async () => {
    const store = useRecommendationStore();
    store.recommendation = {
      generatedAt: "old",
      analysis: null,
      recommendations: null,
      tasks: [],
    };
    mockApiPost.mockResolvedValue({ data: {} });
    mockApiGet.mockResolvedValue({ data: { generatedAt: "old" } });

    const pending = store.regenerateRecommendation();
    await flushPromises();
    for (let attempt = 0; attempt < 60; attempt++) {
      await advancePoll();
    }
    const result = await pending;

    expect(result.error).toContain("could not be regenerated in time");
    expect(store.regenerationError).toContain(
      "could not be regenerated in time",
    );
    expect(store.generating).toBe(false);
  });

  it("captures the server error when regeneration cannot start", async () => {
    const store = useRecommendationStore();
    mockApiPost.mockRejectedValue({ response: { data: { error: "llm down" } } });

    const result = await store.regenerateRecommendation();

    expect(result).toEqual({ error: "llm down" });
    expect(store.regenerationError).toBe("llm down");
    expect(store.generating).toBe(false);
  });

  it("cancels an in-flight regeneration without leaving a stale error", async () => {
    const store = useRecommendationStore();
    store.recommendation = {
      generatedAt: "old",
      analysis: null,
      recommendations: null,
      tasks: [],
    };
    mockApiPost.mockResolvedValue({ data: {} });
    mockApiGet.mockResolvedValue({ data: { generatedAt: "old" } });

    const pending = store.regenerateRecommendation();
    await flushPromises();
    await advancePoll();
    expect(store.generating).toBe(true);

    store.cancelRegeneration();
    const result = await pending;

    expect(result).toEqual({});
    expect(store.generating).toBe(false);
    expect(store.regenerationError).toBe("");
    await advancePoll(4000);
    expect(mockApiGet).toHaveBeenCalledTimes(1);
  });

  it("dismisses the regeneration error banner", () => {
    const store = useRecommendationStore();
    store.regenerationError = "nope";
    store.dismissRegenerationError();
    expect(store.regenerationError).toBe("");
  });
});

async function flushPromises() {
  await Promise.resolve();
  await Promise.resolve();
}
