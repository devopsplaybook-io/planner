import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import api from "../utils/api";
import { useDictationPhrasesStore } from "./dictationPhrases";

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
const mockApiPut = api.put as unknown as ReturnType<typeof vi.fn>;
const mockApiDelete = api.delete as unknown as ReturnType<typeof vi.fn>;

const phrase = {
  id: "ph1",
  phrase: "new task",
  projectId: "p1",
  templateId: null,
  labels: ["inbox"],
  dateCreated: "2027-01-01T10:00:00.000Z",
};
const input = {
  phrase: "new task",
  projectId: "p1",
  templateId: null,
  labels: ["inbox"],
};

beforeEach(() => {
  setActivePinia(createPinia());
  vi.clearAllMocks();
});

describe("dictationPhrases store", () => {
  it("fetches phrases and tracks loading state", async () => {
    const store = useDictationPhrasesStore();
    mockApiGet.mockResolvedValue({ data: { phrases: [phrase] } });
    const result = await store.fetchAll();
    expect(mockApiGet).toHaveBeenCalledWith("/dictation/phrases");
    expect(result).toEqual({});
    expect(store.phrases).toEqual([phrase]);
    expect(store.count).toBe(1);
    expect(store.loading).toBe(false);
    expect(store.error).toBeNull();
  });

  it("returns server and fallback errors from fetchAll", async () => {
    const store = useDictationPhrasesStore();
    mockApiGet.mockRejectedValue({ response: { data: { error: "Nope" } } });
    expect(await store.fetchAll()).toEqual({ error: "Nope" });
    expect(store.error).toBe("Nope");

    mockApiGet.mockRejectedValue(new Error("network"));
    expect(await store.fetchAll()).toEqual({
      error: "The phrases could not be loaded.",
    });
    expect(store.error).toBe("The phrases could not be loaded.");
  });

  it("adds, updates and removes phrases", async () => {
    const store = useDictationPhrasesStore();
    store.phrases = [phrase];

    const added = { ...phrase, id: "ph2", phrase: "second" };
    mockApiPost.mockResolvedValue({ data: { phrase: added } });
    expect(await store.add({ ...input, phrase: "second" })).toEqual({
      phrase: added,
    });
    expect(mockApiPost).toHaveBeenCalledWith("/dictation/phrases", {
      ...input,
      phrase: "second",
    });
    expect(store.phrases.map((p) => p.id)).toEqual(["ph1", "ph2"]);

    mockApiPost.mockResolvedValue({ data: {} });
    expect(await store.add(input)).toEqual({ phrase: undefined });
    expect(store.phrases).toHaveLength(2);

    const updated = { ...phrase, phrase: "renamed" };
    mockApiPut.mockResolvedValue({ data: { phrase: updated } });
    expect(await store.update("ph1", { ...input, phrase: "renamed" })).toEqual({
      phrase: updated,
    });
    expect(mockApiPut).toHaveBeenCalledWith("/dictation/phrases/ph1", {
      ...input,
      phrase: "renamed",
    });
    expect(store.phrases[0]!.phrase).toBe("renamed");

    mockApiDelete.mockResolvedValue({});
    expect(await store.remove("ph2")).toEqual({});
    expect(mockApiDelete).toHaveBeenCalledWith("/dictation/phrases/ph2");
    expect(store.phrases.map((p) => p.id)).toEqual(["ph1"]);
  });

  it("returns errors from add, update and remove", async () => {
    const store = useDictationPhrasesStore();
    mockApiPost.mockRejectedValue({ response: { data: { error: "bad" } } });
    expect(await store.add(input)).toEqual({ error: "bad" });

    mockApiPut.mockRejectedValue(new Error("offline"));
    expect(await store.update("ph1", input)).toEqual({
      error: "The phrase could not be updated.",
    });

    mockApiDelete.mockRejectedValue(new Error("offline"));
    expect(await store.remove("ph1")).toEqual({
      error: "The phrase could not be removed.",
    });
  });
});
