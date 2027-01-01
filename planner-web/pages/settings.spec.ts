// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, onMounted, ref, watch } from "vue";

import SettingsPage from "./settings.vue";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }));
const fakeService = vi.hoisted(() => ({ capabilities: vi.fn() }));

vi.mock("../utils/api", () => ({ default: api }));
vi.mock("../utils/loginCodes", () => ({
  createPlannerLoginCodeService: () => fakeService,
}));

vi.stubGlobal("ref", ref);
vi.stubGlobal("computed", computed);
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("watch", watch);

const pushToast = vi.fn();
vi.stubGlobal("useToasts", () => ({ pushToast }));

const authStore = {
  isAuthenticated: true,
  isAdmin: false,
  currentUser: { name: "Ann" },
  logout: vi.fn(),
};
const notificationsStore = {
  supported: false,
  loading: false,
  serverEnabled: false,
  active: false,
  digest: false,
  dictation: false,
  lastError: "",
  permission: "default",
  init: vi.fn(),
  enable: vi.fn(),
  disable: vi.fn(),
  setDigest: vi.fn(),
  setDictation: vi.fn(),
};
const recommendationStore = {
  isDictationEnabled: false,
  dictationApplyActions: false,
  dictationLanguages: [],
  dictationTranslationLanguages: [],
  dictationAudioRetentionDays: 0,
  dictationAudioKeepMaxMb: 0,
  fetchConfig: vi.fn(),
};
const dictationStore = {
  keepAudio: false,
  language: "auto",
  targetLanguage: "",
  setLanguage: vi.fn(),
  setKeepAudio: vi.fn(),
  setTargetLanguage: vi.fn(),
  fetchPreferences: vi.fn().mockResolvedValue(undefined),
};
const projectsStore = { fetchAll: vi.fn().mockResolvedValue(undefined) };
const router = { replace: vi.fn(), push: vi.fn() };
const route = { path: "/settings", query: {} };
const theme = ref("light");
const isDark = computed(() => theme.value === "dark");
const toggleTheme = vi.fn();
vi.mock("@devopsplaybook.io/common-web/composables/useTheme", () => ({
  useTheme: () => ({ preference: theme, isDark, toggleTheme }),
}));

vi.stubGlobal("useAuthStore", () => authStore);
vi.stubGlobal("useNotificationsStore", () => notificationsStore);
vi.stubGlobal("useRecommendationStore", () => recommendationStore);
vi.stubGlobal("useDictationStore", () => dictationStore);
vi.stubGlobal("useProjectsStore", () => projectsStore);
vi.stubGlobal("useRouter", () => router);
vi.stubGlobal("useRoute", () => route);

const AuthorizeDeviceCardStub = defineComponent({
  name: "AuthorizeDeviceCard",
  props: {
    service: { type: Object, default: null },
    variant: { type: String, default: "card" },
    headingLevel: { type: Number, default: 2 },
  },
  render() {
    return h("div", { class: "authorize-device-stub" });
  },
});

const NullStub = defineComponent({ render: () => null });

const ConfirmDialogStub = defineComponent({
  name: "ConfirmDialog",
  props: {
    open: { type: Boolean, default: false },
    title: { type: String, default: "" },
    message: { type: String, default: "" },
    confirmLabel: { type: String, default: "Confirm" },
    busy: { type: Boolean, default: false },
  },
  emits: ["confirm", "cancel"],
  setup(props, { emit }) {
    return () =>
      props.open
        ? h("div", { class: "confirm-stub" }, [
            h("p", { class: "confirm-title" }, props.title),
            h("p", { class: "confirm-message" }, props.message),
            h(
              "button",
              {
                class: "confirm-cancel",
                onClick: () => emit("cancel"),
              },
              "Cancel",
            ),
            h(
              "button",
              {
                class: "confirm-ok",
                disabled: props.busy,
                onClick: () => emit("confirm"),
              },
              props.confirmLabel,
            ),
          ])
        : null;
  },
});

function mountSettings() {
  return mount(SettingsPage, {
    global: {
      components: {
        AdminUsersTab: NullStub,
        AdminProjectsTab: NullStub,
        AdminStatusesTab: NullStub,
        AdminCleanupTab: NullStub,
      },
      stubs: {
        AuthorizeDeviceCard: AuthorizeDeviceCardStub,
        ConfirmDialog: ConfirmDialogStub,
      },
    },
  });
}

beforeEach(() => {
  api.get.mockReset();
  api.post.mockReset();
  api.delete.mockReset();
  pushToast.mockReset();
  router.replace.mockReset();
  router.push.mockReset();
  authStore.isAuthenticated = true;
  api.get.mockResolvedValue({ data: null });
});

describe("settings - authorize a device", () => {
  it("renders the shared card with the app login-code service", async () => {
    const wrapper = mountSettings();
    await flushPromises();

    expect(wrapper.text()).toContain("Authorize a device");
    const card = wrapper.findComponent(AuthorizeDeviceCardStub);
    expect(card.exists()).toBe(true);
    expect(card.props("service")).toBe(fakeService);
  });

  it("embeds the card plainly under the section heading without nested chrome", async () => {
    const wrapper = mountSettings();
    await flushPromises();

    const card = wrapper.findComponent(AuthorizeDeviceCardStub);
    expect(card.props("variant")).toBe("plain");
    expect(card.props("headingLevel")).toBe(3);

    // The section's own <h2> is present and the hint paragraph is kept.
    expect(
      wrapper.findAll("h2").some((h) => h.text() === "Authorize a device"),
    ).toBe(true);
    expect(wrapper.text()).toContain(
      "Approve a sign-in started on another device by entering the code it shows.",
    );
  });

  it("places the section between Account and API Key", async () => {
    const wrapper = mountSettings();
    await flushPromises();

    const headings = wrapper
      .findAll("h2")
      .map((heading) => heading.text());
    expect(headings.indexOf("Authorize a device")).toBeGreaterThan(
      headings.indexOf("Account"),
    );
    expect(headings.indexOf("Authorize a device")).toBeLessThan(
      headings.indexOf("API Key"),
    );
  });
});

describe("settings - API key confirmations", () => {
  beforeEach(() => {
    api.get.mockImplementation((url: string) =>
      url === "/users/api-key"
        ? Promise.resolve({
            data: { key: "plk_12345678", dateCreated: "2026-01-01T00:00:00Z" },
          })
        : Promise.resolve({ data: null }),
    );
    api.post.mockResolvedValue({ data: { key: "plk_newkey" } });
    api.delete.mockResolvedValue({ data: null });
  });

  async function clickButton(wrapper: ReturnType<typeof mount>, label: string) {
    const button = wrapper
      .findAll("button")
      .find((candidate) => candidate.text().trim() === label);
    expect(button, `button ${label}`).toBeTruthy();
    await button!.trigger("click");
    await flushPromises();
  }

  it("asks for confirmation in the in-app dialog before regenerating a key", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
    const wrapper = mountSettings();
    await flushPromises();

    await clickButton(wrapper, "Regenerate");
    expect(wrapper.find(".confirm-stub").exists()).toBe(true);
    expect(wrapper.find(".confirm-title").text()).toBe("Regenerate API key");
    expect(api.post).not.toHaveBeenCalled();

    await wrapper.find(".confirm-cancel").trigger("click");
    await flushPromises();
    expect(wrapper.find(".confirm-stub").exists()).toBe(false);
    expect(api.post).not.toHaveBeenCalled();

    await clickButton(wrapper, "Regenerate");
    await wrapper.find(".confirm-ok").trigger("click");
    await flushPromises();
    expect(api.post).toHaveBeenCalledWith("/users/api-key");
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it("asks for confirmation in the in-app dialog before deleting a key", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    const wrapper = mountSettings();
    await flushPromises();

    await clickButton(wrapper, "Delete");
    expect(wrapper.find(".confirm-message").text()).toBe(
      "Delete your API key? This cannot be undone.",
    );
    expect(api.delete).not.toHaveBeenCalled();

    await wrapper.find(".confirm-ok").trigger("click");
    await flushPromises();
    expect(api.delete).toHaveBeenCalledWith("/users/api-key");
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  it("reports API key errors through a toast instead of alert", async () => {
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
    api.delete.mockRejectedValue({ response: { data: { error: "nope" } } });
    const wrapper = mountSettings();
    await flushPromises();

    await clickButton(wrapper, "Delete");
    await wrapper.find(".confirm-ok").trigger("click");
    await flushPromises();

    expect(pushToast).toHaveBeenCalledWith({
      kind: "error",
      title: "Failed to delete API key",
      message: "nope",
    });
    expect(alertSpy).not.toHaveBeenCalled();
  });
});
