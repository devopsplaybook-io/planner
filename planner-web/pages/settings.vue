<template>
  <div class="settings">
    <h1><i class="bi bi-gear" /> Settings</h1>

    <div class="settings-tabs" role="tablist">
      <button
        v-for="tab in tabs"
        :key="tab.id"
        class="settings-tab"
        :class="{ active: activeTab === tab.id }"
        role="tab"
        :aria-selected="activeTab === tab.id"
        @click="activeTab = tab.id"
      >
        {{ tab.label }}
      </button>
    </div>

    <div v-if="activeTab === 'profile'" class="profile-panel">
      <section>
        <h2>Appearance</h2>
        <div class="setting-row">
          <span class="setting-label"><i class="bi bi-palette" /> Theme</span>
          <div class="theme-controls">
            <span class="theme-name">{{ themeLabel }}</span>
            <button class="btn-theme" @click="toggleTheme()">
              <i :class="getThemeIcon()" />
              {{
                themeLabel === "System"
                  ? "Follow system"
                  : themeLabel === "Dark"
                    ? "Switch to light"
                    : "Switch to dark"
              }}
            </button>
          </div>
        </div>
      </section>

      <section v-if="authStore.isAuthenticated && recommendationStore.isDictationEnabled">
        <h2>Dictation</h2>
        <label>
          Dictation language
          <select v-model="dictationLanguage">
            <option
              v-for="lang in dictationLanguages"
              :key="lang"
              :value="lang"
            >
              {{ dictationLanguageLabel(lang) }}
            </option>
          </select>
        </label>
        <p class="setting-hint">
          <i class="bi bi-info-circle" />
          Picking the language explicitly is recommended: short clips can be
          misdetected when the language is set to automatic detection. Applies
          to the dictation dialog and to every microphone button next to a task,
          note or comment field.
        </p>
        <label>
          Translate to
          <select v-model="translateTo">
            <option value="">No translation</option>
            <option
              v-for="lang in translationLanguages"
              :key="lang"
              :value="lang"
            >
              {{ dictationLanguageLabel(lang) }}
            </option>
          </select>
        </label>
        <p class="setting-hint">
          <i class="bi bi-translate" />
          Optionally write the dictation in another language than the one
          spoken. Names, jargon and mixed-language terms are preserved.
        </p>
        <p
          v-if="translationError"
          class="notification-status notification-status--error"
        >
          {{ translationError }}
        </p>

        <div class="setting-row">
          <span class="setting-label"
            ><i class="bi bi-hdd" /> Keep audio</span
          >
          <button
            class="btn-theme"
            :disabled="keepAudioSaving"
            @click="toggleKeepAudio"
          >
            <i
              :class="
                dictationStore.keepAudio
                  ? 'bi bi-toggle-on'
                  : 'bi bi-toggle-off'
              "
            />
            {{ dictationStore.keepAudio ? "On" : "Off" }}
          </button>
        </div>
        <p class="setting-hint">
          <i class="bi bi-shield-lock" />
          Off by default: audio is deleted right after transcription. When on,
          imported meeting and quick-capture audio is kept for
          {{ audioRetentionDays }} days, up to {{ audioKeepMaxMb }} MB per user.
          Applies to every signed-in device.
        </p>
        <p
          v-if="audioPreferenceError"
          class="notification-status notification-status--error"
        >
          {{ audioPreferenceError }}
        </p>

        <h3 class="setting-subtitle">Custom vocabulary</h3>
        <p class="setting-hint">
          <i class="bi bi-info-circle" />
          Names and jargon improve transcription accuracy. Terms of the project
          being dictated into are applied before personal terms. Vocabulary and
          prompts are never logged.
        </p>
        <DictationVocabularyEditor />

        <template v-if="recommendationStore.dictationApplyActions">
          <h3 class="setting-subtitle">Custom command phrases</h3>
          <p class="setting-hint">
            <i class="bi bi-mic" />
            A phrase such as “new bug report” maps to one project or template.
            It is matched before the AI, and the rest of the dictation becomes
            the task title and description.
          </p>
          <DictationPhrasesEditor />
        </template>

        <p class="setting-hint retention-hint">
          <i class="bi bi-shield-lock" />
          Kept audio (when enabled above) is removed automatically after the
          retention period. Voice-comment audio is kept as a task attachment
          and can be deleted with it.
        </p>
      </section>

      <section v-if="authStore.isAuthenticated && notificationsStore.supported">
        <h2>Notifications</h2>
        <div class="setting-row">
          <span class="setting-label"
            ><i class="bi bi-bell" /> Task reminders</span
          >
          <button
            class="btn-theme"
            :disabled="
              notificationsStore.loading || !notificationsStore.serverEnabled
            "
            @click="toggleNotifications"
          >
            <i
              :class="
                notificationsStore.active ? 'bi bi-bell-slash' : 'bi bi-bell'
              "
            />
            {{ notificationsStore.active ? "Disable" : "Enable" }}
          </button>
        </div>
        <div class="setting-row">
          <span class="setting-label"
            ><i class="bi bi-calendar2-week" /> Daily digest</span
          >
          <button
            class="btn-theme"
            :disabled="!notificationsStore.serverEnabled"
            @click="toggleDigest"
          >
            <i
              :class="
                notificationsStore.digest
                  ? 'bi bi-toggle-on'
                  : 'bi bi-toggle-off'
              "
            />
            {{ notificationsStore.digest ? "On" : "Off" }}
          </button>
        </div>
        <div class="setting-row">
          <span class="setting-label"
            ><i class="bi bi-mic" /> Dictation ready</span
          >
          <button
            class="btn-theme"
            :disabled="!notificationsStore.serverEnabled"
            @click="toggleDictationNotifications"
          >
            <i
              :class="
                notificationsStore.dictation
                  ? 'bi bi-toggle-on'
                  : 'bi bi-toggle-off'
              "
            />
            {{ notificationsStore.dictation ? "On" : "Off" }}
          </button>
        </div>
        <p class="setting-hint">
          <i class="bi bi-info-circle" />
          Group the day's task reminders into a single daily notification
          instead of one notification per task. Applies to every signed-in
          device. "Dictation ready" pushes a content-free notice when a
          dictation or meeting finishes; the transcript itself is never sent
          in a notification.
        </p>
        <p
          class="notification-status"
          :class="{ 'notification-status--error': notificationsStore.lastError }"
        >
          {{ notificationStatus }}
        </p>
      </section>

      <section v-if="authStore.isAuthenticated">
        <h2>Account</h2>
        <p class="user-info" v-if="authStore.currentUser">
          Signed in as <strong>{{ authStore.currentUser.name }}</strong>
        </p>
        <button class="btn-logout" @click="handleLogout">
          <i class="bi bi-box-arrow-right" /> Logout
        </button>
      </section>

      <section v-if="authStore.isAuthenticated">
        <h2>Authorize a device</h2>
        <p class="setting-hint">
          <i class="bi bi-info-circle" />
          Approve a sign-in started on another device by entering the code it
          shows. Only approve a code you are expecting.
        </p>
        <AuthorizeDeviceCard
          :service="loginCodeService"
          variant="plain"
          :heading-level="3"
        />
      </section>

      <section v-if="authStore.isAuthenticated">
        <h2>API Key</h2>
        <p class="api-key-info">
          Use an API key to authenticate API calls. The key has the same
          permissions as your user account.
        </p>
        <div v-if="apiKey" class="api-key-display">
          <label>
            Your API key (masked)
            <div class="api-key-input-row">
              <!-- Only the masked prefix is stored server-side; the full key
                   exists only in the one-time "New API key" block below -->
              <input
                :value="apiKey.key"
                type="text"
                readonly
                class="api-key-input"
              />
            </div>
          </label>
          <small class="api-key-date"
            >Created {{ formatDate(apiKey.dateCreated) }}</small
          >
          <div class="api-key-actions">
            <button class="secondary" :aria-busy="regenerating" @click="requestRegenerateApiKey">
              <i class="bi bi-arrow-clockwise" /> Regenerate
            </button>
            <button class="contrast" :aria-busy="deletingKey" @click="requestDeleteApiKey">
              <i class="bi bi-trash" /> Delete
            </button>
          </div>
        </div>
        <div v-else class="api-key-generate">
          <p>No API key yet.</p>
          <button :aria-busy="generating" @click="generateApiKey">
            <i class="bi bi-key" /> Generate API Key
          </button>
        </div>
        <div v-if="newlyGeneratedKey" class="api-key-new">
          <label>
            <strong>New API key</strong> — copy it now, it won't be shown again:
            <div class="api-key-input-row">
              <input
                :value="newlyGeneratedKey"
                type="text"
                readonly
                class="api-key-input"
              />
              <button class="btn-copy" @click="copyNewKey">
                <i class="bi bi-clipboard" /> Copy
              </button>
            </div>
          </label>
        </div>
      </section>

      <section v-if="authStore.isAuthenticated">
        <h2>Calendar Feed</h2>
        <p class="api-key-info">
          Subscribe to your task due dates from Google Calendar, Apple
          Calendar or Outlook. Only tasks you can see are included, and tasks
          completed more than 30 days ago drop out of the feed.
        </p>
        <div v-if="newlyGeneratedKey" class="calendar-feed-urls">
          <label>
            <strong>Subscribe URL (https)</strong> — copy it now, it won't be
            shown again:
            <div class="api-key-input-row">
              <input
                :value="calendarFeedUrls.https"
                type="text"
                readonly
                class="api-key-input"
              />
              <button
                class="btn-copy"
                @click="copyCalendarUrl(calendarFeedUrls.https)"
              >
                <i class="bi bi-clipboard" /> Copy
              </button>
            </div>
          </label>
          <label>
            <strong>Subscribe URL (webcal)</strong>
            <div class="api-key-input-row">
              <input
                :value="calendarFeedUrls.webcal"
                type="text"
                readonly
                class="api-key-input"
              />
              <button
                class="btn-copy"
                @click="copyCalendarUrl(calendarFeedUrls.webcal)"
              >
                <i class="bi bi-clipboard" /> Copy
              </button>
            </div>
          </label>
          <p class="setting-hint">
            <i class="bi bi-info-circle" />
            The feed URL contains your API key — treat it like a password.
            Regenerating the key invalidates calendars subscribed with the
            previous URL.
          </p>
        </div>
        <div v-else-if="apiKey" class="api-key-display">
          <label>
            Subscription URL (key masked)
            <div class="api-key-input-row">
              <input
                :value="calendarFeedMaskedUrl"
                type="text"
                readonly
                class="api-key-input"
              />
            </div>
          </label>
          <p class="setting-hint">
            <i class="bi bi-info-circle" />
            Regenerate your API key to get a copyable subscription URL.
          </p>
          <div class="api-key-actions">
            <button
              class="secondary"
              :aria-busy="regenerating"
              @click="requestRegenerateApiKey"
            >
              <i class="bi bi-arrow-clockwise" /> Regenerate
            </button>
          </div>
        </div>
        <div v-else class="api-key-generate">
          <p>No API key yet — generate one to get a calendar feed URL.</p>
          <button :aria-busy="generating" @click="generateApiKey">
            <i class="bi bi-key" /> Generate API Key
          </button>
        </div>
      </section>
    </div>
    <AdminUsersTab v-else-if="activeTab === 'users' && authStore.isAdmin" />
    <AdminProjectsTab
      v-else-if="activeTab === 'projects' && authStore.isAdmin"
    />
    <AdminStatusesTab
      v-else-if="activeTab === 'statuses' && authStore.isAdmin"
    />
    <TaskTemplatesTab v-else-if="activeTab === 'task-templates'" />
    <AdminCleanupTab
      v-else-if="activeTab === 'cleanup' && authStore.isAdmin"
    />

    <ConfirmDialog
      :open="!!apiKeyConfirmAction"
      :title="apiKeyConfirmTitle"
      :message="apiKeyConfirmMessage"
      :confirm-label="apiKeyConfirmLabel"
      :busy="regenerating || deletingKey"
      @confirm="confirmApiKeyAction"
      @cancel="cancelApiKeyConfirm"
    />
  </div>
</template>

<script setup>
import api from "../utils/api";
import { buildCalendarFeedUrls } from "../utils/calendarFeed";
import { getSettingsTabs, normalizeSettingsTab } from "../utils/settingsTabs";
import AuthorizeDeviceCard from "@devopsplaybook.io/common-web/components/AuthorizeDeviceCard.vue";
import { createPlannerLoginCodeService } from "../utils/loginCodes";

const authStore = useAuthStore();
const notificationsStore = useNotificationsStore();
const recommendationStore = useRecommendationStore();
const dictationStore = useDictationStore();
const projectsStore = useProjectsStore();
const loginCodeService = createPlannerLoginCodeService();
const router = useRouter();
const route = useRoute();
const { pushToast } = useToasts();
const toggleTheme = inject("toggleTheme");
const theme = inject("theme");

const tabs = computed(() => getSettingsTabs(authStore.isAdmin));
const activeTab = ref(normalizeSettingsTab(route.query.tab, authStore.isAdmin));

// Keep the selected tab in the URL so a refresh or returning to the page
// via browser navigation restores it
watch(activeTab, (tab) => {
  router.replace({ path: route.path, query: { ...route.query, tab } });
});

// Follow URL changes to ?tab= (browser back/forward, shared links)
watch(
  () => route.query.tab,
  (tab) => {
    const normalized = normalizeSettingsTab(tab, authStore.isAdmin);
    if (normalized !== activeTab.value) {
      activeTab.value = normalized;
    }
  },
);

const dictationLanguage = computed({
  get: () => dictationStore.language,
  set: (value) => dictationStore.setLanguage(value),
});

// The server owns the supported language list (DICTATION_LANGUAGES); "auto"
// is always offered first by the config.
const dictationLanguages = computed(
  () => recommendationStore.dictationLanguages,
);

const translationLanguages = computed(
  () => recommendationStore.dictationTranslationLanguages,
);

const translationError = ref("");
const audioPreferenceError = ref("");
const audioRetentionDays = computed(
  () => recommendationStore.dictationAudioRetentionDays,
);
const audioKeepMaxMb = computed(
  () => recommendationStore.dictationAudioKeepMaxMb,
);
const keepAudioSaving = ref(false);

async function toggleKeepAudio() {
  audioPreferenceError.value = "";
  keepAudioSaving.value = true;
  const res = await dictationStore.setKeepAudio(!dictationStore.keepAudio);
  keepAudioSaving.value = false;
  if (res?.error) {
    audioPreferenceError.value = res.error;
  }
}
const translateTo = computed({
  get: () => dictationStore.targetLanguage || "",
  set: async (value) => {
    translationError.value = "";
    const res = await dictationStore.setTargetLanguage(value || null);
    if (res?.error) {
      translationError.value = res.error;
    }
  },
});

const DICTATION_LANGUAGE_LABELS = {
  auto: "Automatic detection",
  en: "English",
  fr: "French",
  de: "German",
  es: "Spanish",
  it: "Italian",
  pt: "Portuguese",
  nl: "Dutch",
};

function dictationLanguageLabel(code) {
  return DICTATION_LANGUAGE_LABELS[code] || code.toUpperCase();
}

const notificationStatus = computed(() => {
  if (!notificationsStore.serverEnabled) {
    return "Notifications are not available on this server.";
  }
  if (notificationsStore.permission === "denied") {
    return "Notifications are blocked by the browser. Allow them in the browser's site settings.";
  }
  if (notificationsStore.lastError) {
    return `Notifications could not be enabled: ${notificationsStore.lastError}`;
  }
  if (notificationsStore.active) {
    return "You will be notified the day before, on the day, and daily while a task is overdue.";
  }
  return "Get notified the day before, on the day, and daily while a task is overdue.";
});

// API Key management

async function toggleNotifications() {
  if (notificationsStore.active) {
    await notificationsStore.disable();
  } else {
    await notificationsStore.enable();
  }
}

async function toggleDigest() {
  await notificationsStore.setDigest(!notificationsStore.digest);
}

async function toggleDictationNotifications() {
  await notificationsStore.setDictation(!notificationsStore.dictation);
}

const themeLabel = computed(() => {
  if (!theme?.value) return "System";
  return theme.value.charAt(0).toUpperCase() + theme.value.slice(1);
});

function getThemeIcon() {
  const current = theme?.value;
  if (current === "system") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "bi bi-moon"
      : "bi bi-sun";
  }
  return current === "dark" ? "bi bi-moon" : "bi bi-sun";
}

function handleLogout() {
  authStore.logout();
  router.push("/login");
}

// API Key management
const apiKey = ref(null);
const newlyGeneratedKey = ref("");
const generating = ref(false);
const regenerating = ref(false);
const deletingKey = ref(false);

onMounted(async () => {
  if (authStore.isAuthenticated) {
    notificationsStore.init();
    recommendationStore.fetchConfig();
    dictationStore.fetchPreferences().catch(() => undefined);
    projectsStore.fetchAll().catch(() => undefined);
    await fetchApiKey();
  }
});

async function fetchApiKey() {
  try {
    const res = await api.get("/users/api-key");
    apiKey.value = res.data;
  } catch {
    apiKey.value = null;
  }
}

function showApiKeyError(title, e) {
  pushToast({
    kind: "error",
    title,
    message: e?.response?.data?.error || "An unexpected error occurred.",
  });
}

async function generateApiKey() {
  generating.value = true;
  try {
    const res = await api.post("/users/api-key");
    newlyGeneratedKey.value = res.data.key;
    await fetchApiKey();
  } catch (e) {
    showApiKeyError("Failed to generate API key", e);
  } finally {
    generating.value = false;
  }
}

// Destructive key actions ask through the in-app ConfirmDialog, never the
// browser confirm() dialog.
const apiKeyConfirmAction = ref("");
const apiKeyConfirmTitle = computed(() =>
  apiKeyConfirmAction.value === "delete"
    ? "Delete API key"
    : "Regenerate API key",
);
const apiKeyConfirmMessage = computed(() =>
  apiKeyConfirmAction.value === "delete"
    ? "Delete your API key? This cannot be undone."
    : "Regenerating will invalidate the current key. Continue?",
);
const apiKeyConfirmLabel = computed(() =>
  apiKeyConfirmAction.value === "delete" ? "Delete" : "Regenerate",
);

function requestRegenerateApiKey() {
  apiKeyConfirmAction.value = "regenerate";
}

function requestDeleteApiKey() {
  apiKeyConfirmAction.value = "delete";
}

function cancelApiKeyConfirm() {
  apiKeyConfirmAction.value = "";
}

async function confirmApiKeyAction() {
  const action = apiKeyConfirmAction.value;
  apiKeyConfirmAction.value = "";
  if (action === "delete") {
    await deleteApiKey();
  } else if (action === "regenerate") {
    await regenerateApiKey();
  }
}

async function regenerateApiKey() {
  regenerating.value = true;
  try {
    const res = await api.post("/users/api-key");
    newlyGeneratedKey.value = res.data.key;
    await fetchApiKey();
  } catch (e) {
    showApiKeyError("Failed to regenerate API key", e);
  } finally {
    regenerating.value = false;
  }
}

async function deleteApiKey() {
  deletingKey.value = true;
  try {
    await api.delete("/users/api-key");
    apiKey.value = null;
    newlyGeneratedKey.value = "";
  } catch (e) {
    showApiKeyError("Failed to delete API key", e);
  } finally {
    deletingKey.value = false;
  }
}

function copyNewKey() {
  navigator.clipboard.writeText(newlyGeneratedKey.value);
}

// Calendar feed
const calendarFeedUrls = computed(() =>
  buildCalendarFeedUrls(window.location.origin, newlyGeneratedKey.value),
);

const calendarFeedMaskedUrl = computed(
  () =>
    `${window.location.origin}/api/users/calendar.ics?apiKey=${apiKey.value?.key || ""}`,
);

function copyCalendarUrl(url) {
  navigator.clipboard.writeText(url);
}

function formatDate(dateStr) {
  if (!dateStr) return "";
  return new Date(dateStr).toLocaleDateString();
}
</script>

<style scoped>
.settings h1 {
  font-size: var(--text-xl);
  margin-bottom: var(--space-lg);
  display: flex;
  align-items: center;
  gap: var(--space-xs);
}

/* Only the tab strip scrolls horizontally on narrow screens; the page
   content itself never scrolls sideways */
.settings-tabs {
  display: flex;
  flex-wrap: nowrap;
  gap: var(--space-2xs);
  border-bottom: 1px solid var(--color-border);
  margin-bottom: var(--space-lg);
  overflow-x: auto;
}

.settings-tab {
  background: none;
  border: none;
  border-bottom: 2px solid transparent;
  border-radius: 0;
  padding: var(--space-xs) var(--space-md);
  color: var(--color-text-muted);
  font-weight: var(--weight-medium);
  margin-bottom: -1px;
  flex-shrink: 0;
  white-space: nowrap;
}

.settings-tab:hover {
  color: var(--color-primary);
}

.settings-tab.active {
  color: var(--color-primary);
  border-bottom-color: var(--color-primary);
}

/* Direct children only: the login-code card is a child component whose root
   is also a <section>, so an unscoped descendant selector would re-add the
   card chrome that its "plain" variant removes. */
.profile-panel > section {
  margin-bottom: var(--space-lg);
  padding: var(--space-md);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
}

.profile-panel > section h2 {
  font-size: var(--text-default);
  margin-bottom: var(--space-sm);
  color: var(--color-text-muted);
  text-transform: uppercase;
  letter-spacing: var(--tracking-widest);
}

.setting-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: var(--space-md);
}

.setting-label {
  display: flex;
  align-items: center;
  gap: var(--space-xs);
  font-weight: var(--weight-medium);
}

.theme-controls {
  display: flex;
  align-items: center;
  gap: var(--space-sm);
}

.theme-name {
  font-size: var(--text-md);
  opacity: 0.7;
  min-width: 3em;
}

.btn-theme {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2xs);
  padding: 0.4em 0.8em;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--color-text);
  cursor: pointer;
  font-size: var(--text-md);
  font-family: inherit;
}

.btn-theme:hover {
  background: var(--color-primary);
  color: var(--color-on-primary);
}

.user-info {
  margin-bottom: var(--space-sm);
  font-size: var(--text-md);
}

.notification-status {
  margin-top: var(--space-sm);
  margin-bottom: 0;
  font-size: var(--text-sm);
  opacity: 0.7;
}

.setting-hint {
  margin-top: var(--space-2xs);
  margin-bottom: 0;
  font-size: var(--text-sm);
  opacity: 0.7;
}

.setting-subtitle {
  margin-top: var(--space-md);
  font-size: var(--text-md);
}

.retention-hint {
  margin-top: var(--space-md);
}

.notification-status--error {
  color: var(--color-danger);
  opacity: 1;
}

.btn-logout {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2xs);
  padding: 0.4em 0.8em;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--color-text);
  cursor: pointer;
  font-size: var(--text-md);
  font-family: inherit;
}

.btn-logout:hover {
  background: #d32f2f;
  color: #fff;
  border-color: #d32f2f;
}

.api-key-info {
  font-size: var(--text-md);
  color: var(--color-text-secondary);
  margin-bottom: var(--space-sm);
}

.api-key-display,
.api-key-generate,
.api-key-new {
  margin-top: var(--space-sm);
}

.api-key-input-row {
  display: flex;
  gap: var(--space-xs);
  align-items: center;
}

.api-key-input {
  flex: 1;
  font-family: monospace;
  font-size: var(--text-sm);
  background: var(--color-bg-secondary);
}

.btn-copy {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2xs);
  padding: 0.4em 0.8em;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--color-text);
  cursor: pointer;
  font-size: var(--text-md);
  font-family: inherit;
  white-space: nowrap;
}

.btn-copy:hover {
  background: var(--color-primary);
  color: var(--color-on-primary);
}

.api-key-date {
  display: block;
  margin-top: var(--space-xs);
  color: var(--color-text-muted);
  font-size: var(--text-sm);
}

.api-key-actions {
  display: flex;
  gap: var(--space-sm);
  margin-top: var(--space-sm);
}

.api-key-new {
  margin-top: var(--space-md);
  padding: var(--space-sm);
  background: var(--color-primary-light);
  border: 1px solid var(--color-primary);
  border-radius: var(--radius-md);
}

.api-key-new label strong {
  color: var(--color-primary-dark);
}

.calendar-feed-urls {
  display: grid;
  gap: var(--space-sm);
  margin-top: var(--space-md);
  padding: var(--space-sm);
  background: var(--color-primary-light);
  border: 1px solid var(--color-primary);
  border-radius: var(--radius-md);
}

.calendar-feed-urls label strong {
  color: var(--color-primary-dark);
}
</style>
