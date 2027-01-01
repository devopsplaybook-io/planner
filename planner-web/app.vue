<template>
  <div id="page-layout">
    <header>
      <VitePwaManifest />
      <Navigation />
    </header>
    <OfflineBanner />
    <main>
      <NuxtPage />
    </main>

    <!-- App-level detail dialogs controlled by URL query params -->
    <TaskDetailDialog
      :task-id="route.query.taskId || null"
      :comment-id="route.query.commentId || null"
      @close="closeDialog('taskId', 'commentId')"
      @updated="onDialogUpdated"
      @cloned="onTaskCloned"
    />
    <NoteDetailDialog
      :note-id="route.query.noteId || null"
      @close="closeDialog('noteId')"
      @updated="onDialogUpdated"
    />
    <ProjectDetailDialog
      :project-id="route.query.projectId || null"
      @close="closeDialog('projectId')"
      @updated="onDialogUpdated"
    />
    <!-- Global dictation menu (dictate, capture, import, inbox), opened from the navigation -->
    <DictationDialog
      :open="dictationStore.dialogOpen"
      @close="dictationStore.closeDialog()"
    />
    <!-- Global command palette, opened with Ctrl/Cmd+K or the nav search button -->
    <CommandPalette
      @new-task="showTaskCreate = true"
      @new-note="showNoteCreate = true"
    />
    <!-- Global create dialogs, opened from the command palette -->
    <TaskCreateDialog
      :open="showTaskCreate"
      @close="showTaskCreate = false"
      @created="onTaskCreated"
    />
    <NoteCreateDialog
      :open="showNoteCreate"
      @close="showNoteCreate = false"
      @created="onNoteCreated"
    />
    <!-- In-app notifications (also fed by service-worker push messages) -->
    <AppToast />
    <!-- Shared PWA update prompt: a new build is applied only on user action -->
    <AppUpdatePrompt />
  </div>
</template>

<script setup>
import { sanitizeAppPath } from "./utils/appLink";
import OfflineBanner from "@devopsplaybook.io/common-web/components/OfflineBanner.vue";
import { useTheme } from "@devopsplaybook.io/common-web/composables/useTheme";
import { useAppHeight } from "@devopsplaybook.io/common-web/composables/useAppHeight";
import { migrateLegacyThemePreference } from "./utils/themeMigration";

// Migrate any legacy localStorage theme preference before the shared theme
// composable reads UI_THEME, then adopt shared theme/app-height management.
migrateLegacyThemePreference();
useTheme();
useAppHeight();

const route = useRoute();
const router = useRouter();
const dictationStore = useDictationStore();
const inboxStore = useInboxStore();
const authStore = useAuthStore();
const recommendationStore = useRecommendationStore();
const { pushToast } = useToasts();
const offlineQueue = useOfflineDictationQueue();

const showTaskCreate = ref(false);
const showNoteCreate = ref(false);

/**
 * The service worker forwards displayed pushes to the page so the user gets
 * an in-app toast and the inbox badge refreshes without a reload. The
 * payload is content-free (a generic status title/body and a URL).
 */
function onServiceWorkerMessage(event) {
  const data = event.data;
  if (!data || data.type !== "push") {
    return;
  }
  const url = sanitizeAppPath(data.url) || undefined;
  pushToast({
    kind: "info",
    title: data.title || "Planner",
    message: data.body || "",
    url,
  });
  if (data.kind === "dictation" || String(url || "").startsWith("/inbox")) {
    inboxStore.fetchBadge().catch(() => undefined);
  }
}

/**
 * Point the open task dialog at the freshly created task.
 */
async function onTaskCreated(taskId) {
  showTaskCreate.value = false;
  router.replace({ path: route.path, query: { ...route.query, taskId } });
}

/**
 * Point the open note dialog at the freshly created note.
 */
async function onNoteCreated(noteId) {
  showNoteCreate.value = false;
  router.replace({ path: route.path, query: { ...route.query, noteId } });
}

/**
 * Close a detail dialog by removing its query params from the URL.
 */
function closeDialog(...params) {
  const keys = new Set(params);
  const newQuery = Object.fromEntries(
    Object.entries(route.query).filter(([key]) => !keys.has(key)),
  );
  router.replace({ path: route.path, query: newQuery });
}

/**
 * When a dialog emits 'updated', the store is already mutated.
 * List pages react to store changes automatically via computed props.
 * No further action needed.
 */
function onDialogUpdated() {
  // no-op: stores are updated by the dialog itself;
  // list pages reactively update via computed properties.
}

/**
 * Point the open task dialog at the freshly created clone. A comment deep
 * link from the source task cannot resolve on the clone, so drop it.
 */
function onTaskCloned(newTaskId) {
  const query = { ...route.query, taskId: newTaskId };
  delete query.commentId;
  router.replace({ path: route.path, query });
}

/**
 * Ctrl/Cmd+Shift+D opens quick capture from anywhere (the inline dictation
 * shortcut Ctrl/Cmd+Alt+D stays scoped to the focused field).
 */
function onGlobalKeydown(event) {
  if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.altKey) {
    return;
  }
  if (String(event.key).toLowerCase() !== "d") {
    return;
  }
  if (
    !authStore.isAuthenticated ||
    !recommendationStore.isDictationEnabled ||
    !recommendationStore.isDictationSttConfigured
  ) {
    return;
  }
  event.preventDefault();
  dictationStore.openDialog("capture");
}

onMounted(() => {
  offlineQueue.init();
  window.addEventListener("keydown", onGlobalKeydown);
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("message", onServiceWorkerMessage);
  }
});

// After login, retry the recordings queued while signed out or offline
watch(
  () => authStore.isAuthenticated,
  (authenticated) => {
    if (authenticated) {
      offlineQueue.init();
    }
  },
);

onUnmounted(() => {
  window.removeEventListener("keydown", onGlobalKeydown);
  navigator.serviceWorker?.removeEventListener(
    "message",
    onServiceWorkerMessage,
  );
});
</script>

<style>
#page-layout {
  display: grid;
  grid-template-columns: 1fr;
  grid-template-rows: auto auto 1fr;
  width: 100vw;
  height: var(--app-height, 100dvh);
  overflow: hidden !important;
}

/* Layout — banner rules are scoped to the app banner so page
   headers (e.g. .page-header) keep their natural height */

#page-layout > header {
  grid-row: 1;
  padding: calc(var(--space-xs) / 2) var(--space-sm);
}

#page-layout > .offline-banner {
  grid-row: 2;
}

main {
  padding: var(--space-sm);
}

main {
  grid-column: 1;
  grid-row: 3;
  overflow-x: hidden;
  overflow-y: auto;
  width: 100%;
  height: 100%;
}

/* Common Component */

.actions i {
  color: var(--color-text);
  font-size: var(--text-xl);
  cursor: pointer;
  margin-left: var(--space-sm);
  margin-right: var(--space-sm);
}

.fab-button {
  position: fixed;
  bottom: var(--space-xl);
  right: var(--space-xl);
  z-index: var(--z-modal);
  opacity: 0.3;
  color: var(--color-on-primary);
  border: none;
  border-radius: var(--radius-full);
  padding: var(--space-sm) var(--space-lg);
  font-size: var(--text-default);
  box-shadow: var(--shadow-sm);
  cursor: pointer;
  background: var(--color-primary);
  transition:
    background var(--transition-normal),
    opacity var(--transition-normal);
}
.fab-button:hover {
  background: var(--color-primary);
  opacity: 0.9;
}

/* Dialog styling lives in assets/css/base.css */

/* Animations */

.fade-in-slow {
  animation: fadeIn 2s;
}
.fade-in-fast {
  animation: fadeIn var(--transition-normal);
}
@keyframes fadeIn {
  0% {
    opacity: 0;
  }
  100% {
    opacity: 1;
  }
}

.blink {
  transition: all var(--transition-normal);
  animation: blink normal 3s infinite ease-in-out;
}
@keyframes blink {
  0% {
    color: inherit;
  }
  50% {
    color: var(--color-primary);
  }
  100% {
    color: inherit;
  }
}

</style>
