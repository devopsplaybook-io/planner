import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import api from "../utils/api";
import {
  DEFAULT_STATUS_COLOR,
  useStatusesStore,
  type StatusCatalogEntry,
} from "./statuses";

vi.mock("../utils/api", () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

const mockApiGet = api.get as unknown as ReturnType<typeof vi.fn>;
const mockApiPut = api.put as unknown as ReturnType<typeof vi.fn>;

beforeEach(() => {
  setActivePinia(createPinia());
  vi.clearAllMocks();
});

describe("statuses store", () => {
  it("fetches the catalog and maps names and colors", async () => {
    const store = useStatusesStore();
    const catalog: StatusCatalogEntry[] = [
      { name: "To Do", color: "#6b7280" },
      { name: "Done", color: "#16a34a" },
    ];
    mockApiGet.mockResolvedValue({ data: { statuses: catalog } });
    const result = await store.fetchAll();
    expect(mockApiGet).toHaveBeenCalledWith("/statuses");
    expect(result).toEqual(catalog);
    expect(store.catalog).toEqual(catalog);
    expect(store.catalogNames).toEqual(["To Do", "Done"]);
    expect(store.colorFor("Done")).toBe("#16a34a");
    expect(store.colorFor("Missing")).toBe(DEFAULT_STATUS_COLOR);
    expect(store.colorFor("")).toBe(DEFAULT_STATUS_COLOR);
  });

  it("defaults to an empty catalog when the response omits statuses", async () => {
    const store = useStatusesStore();
    mockApiGet.mockResolvedValue({ data: {} });
    await store.fetchAll();
    expect(store.catalog).toEqual([]);
  });

  it("saves the catalog", async () => {
    const store = useStatusesStore();
    const saved: StatusCatalogEntry[] = [{ name: "Todo", color: "#123456" }];
    mockApiPut.mockResolvedValue({ data: { statuses: saved } });
    const result = await store.save(saved);
    expect(mockApiPut).toHaveBeenCalledWith("/statuses", { statuses: saved });
    expect(result).toEqual(saved);
    expect(store.catalog).toEqual(saved);
    expect(store.colorFor("Todo")).toBe("#123456");
  });
});
