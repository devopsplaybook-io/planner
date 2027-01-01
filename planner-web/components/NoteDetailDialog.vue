<template>
  <dialog ref="dialogEl" @close="handleClose">
    <article class="note-detail-dialog">
      <header class="dialog-header">
        <h3>Note Details</h3>
        <div class="dialog-actions">
          <button
            v-if="!editing"
            class="secondary icon-btn"
            aria-label="Edit"
            @click="startEdit"
          >
            <i class="bi bi-pencil" />
          </button>
          <template v-if="editing">
            <button
              class="icon-btn"
              :aria-busy="saving"
              aria-label="Save"
              @click="saveEdit"
            >
              <i class="bi bi-check" />
            </button>
            <button
              class="secondary icon-btn"
              aria-label="Cancel"
              @click="cancelEdit"
            >
              <i class="bi bi-arrow-counterclockwise" />
            </button>
          </template>
          <details v-if="note" ref="advancedMenuEl" class="advanced-menu">
            <summary class="secondary" role="button" aria-label="Advanced">
              <i class="bi bi-three-dots" />
            </summary>
            <ul>
              <li>
                <a
                  href="#"
                  class="danger-item"
                  @click.prevent="openDeleteConfirm"
                >
                  <i class="bi bi-trash" /> Delete Note
                </a>
              </li>
            </ul>
          </details>
          <button class="close-btn" aria-label="Close" @click="handleClose">
            ×
          </button>
        </div>
      </header>

      <div v-if="dialogError" class="dialog-error" role="alert">
        <span>{{ dialogError }}</span>
        <button
          class="dialog-error-dismiss"
          aria-label="Dismiss error"
          @click="dismissDialogError"
        >
          ×
        </button>
      </div>

      <Loading v-if="loading" />

      <template v-else-if="note">
        <!-- Editable Fields -->
        <section class="edit-section">
          <label>
            Title
            <span v-if="editing" class="with-dictation">
              <input
                ref="editTitleInput"
                v-model="editForm.title"
                type="text"
                required
              >
              <InlineDictationButton
                :target="editTitleInput"
                :project-id="note.projectId"
                aria-label="Dictate note title"
              />
            </span>
            <h2 v-else>{{ note.title }}</h2>
          </label>
          <DescriptionEditor
            v-model="editForm.description"
            :editing="editing"
            :project-id="note.projectId"
            dictation
            dictation-aria-label="Dictate note content"
            content-id="note-description-body"
            :content-key="noteId"
          />
        </section>

        <!-- Meta Info -->
        <section class="meta-section">
          <div class="meta-field">
            <strong>Project</strong>
            <ProjectSelect v-if="editing" v-model="editForm.projectId" />
            <span v-else>{{ projectName || note.projectId }}</span>
          </div>
          <div
            v-if="editing || (note.labels && note.labels.length)"
            class="meta-field"
          >
            <strong>Labels</strong>
            <LabelMultiSelect
              v-if="editing"
              v-model="editForm.labels"
              :suggestions="labelsStore.labels"
              :exclude-prefixes="MACHINE_LABEL_PREFIXES"
            />
            <div v-else class="tag-list">
              <span v-for="l in note.labels" :key="l" class="tag">{{
                l
              }}</span>
            </div>
          </div>
        </section>

        <!-- Attachments -->
        <AttachmentList
          ref="attachmentList"
          :attachments="note.attachments"
          :preview-urls="attachmentUrls"
          :deleting-id="deletingAttachmentId"
          :uploading="uploading"
          :show-audio="false"
          :show-preview-status="false"
          :open="isSectionOpen('attachments', hasAttachments)"
          @toggle="onSectionToggle('attachments', $event, hasAttachments)"
          @preview="fullscreenAttachment = $event"
          @download="downloadAttachment"
          @delete="deleteAttachment"
          @upload="uploadAttachment"
        />

        <!-- Comments -->
        <details
          class="compact-section"
          :open="isSectionOpen('comments', hasComments)"
          @toggle="onSectionToggle('comments', $event, hasComments)"
        >
          <summary>
            Comments
            <span v-if="hasComments" class="count-badge">
              {{ note.comments.length }}
            </span>
          </summary>
          <CommentThread
            :comments="note.comments || []"
            :draft-scope="`note.${note.id}`"
            :can-manage-comment="canModifyComment"
            :submitting="submitting"
            :saving="savingComment"
            :deleting-id="deletingCommentId"
            @add="addComment"
            @save-edit="saveEditComment"
            @delete="handleDeleteComment"
          />
        </details>
      </template>

      <!-- Fullscreen attachment viewer (image / pdf via the shared component) -->
      <AttachmentFullscreenViewer
        :attachment="fullscreenAttachment"
        @close="fullscreenAttachment = null"
      />

      <!-- Delete Confirmation -->
      <dialog
        ref="deleteDialogEl"
        class="inner-dialog"
        @close="showDeleteConfirm = false"
      >
        <article>
          <header><h3>Delete Note</h3></header>
          <p>Are you sure you want to delete "{{ note?.title }}"?</p>
          <footer class="dialog-footer">
            <button class="secondary" @click="showDeleteConfirm = false">
              Cancel
            </button>
            <button class="contrast" :aria-busy="deleting" @click="deleteNote">
              Delete
            </button>
          </footer>
        </article>
      </dialog>

      <!-- Delete Comment Confirmation -->
      <dialog
        ref="deleteCommentDialogEl"
        class="inner-dialog"
        @close="showDeleteCommentConfirm = false"
      >
        <article>
          <header><h3>Delete Comment</h3></header>
          <p>Are you sure you want to delete this comment?</p>
          <footer class="dialog-footer">
            <button
              class="secondary"
              @click="showDeleteCommentConfirm = false"
            >
              Cancel
            </button>
            <button
              class="contrast"
              :aria-busy="!!deletingCommentId"
              @click="deleteComment"
            >
              Delete
            </button>
          </footer>
        </article>
      </dialog>
    </article>
  </dialog>
</template>

<script setup>
import Loading from "@devopsplaybook.io/common-web/components/Loading.vue";
import AttachmentList from "./AttachmentList.vue";
import CommentThread from "./CommentThread.vue";
import DescriptionEditor from "./DescriptionEditor.vue";
import { MACHINE_LABEL_PREFIXES } from "../utils/labels";
import {
  downloadAttachment as downloadAttachmentFile,
  fetchAttachmentObjectUrl,
  getAttachmentViewerKind,
} from "../utils/attachments";
import { displayName } from "../utils/projectHierarchy";

const props = defineProps({
  noteId: { type: String, default: null },
});
const emit = defineEmits(["close", "updated"]);

// Modal dialog wiring: backdrop, focus trap, Escape to close
const dialogEl = useModalDialog(() => !!props.noteId);

const notesStore = useNotesStore();
const projectsStore = useProjectsStore();
const labelsStore = useLabelsStore();
const authStore = useAuthStore();

const note = computed(() => notesStore.currentNote);
const loading = ref(false);
const submitting = ref(false);
const showDeleteConfirm = ref(false);
const deleteDialogEl = useModalDialog(() => showDeleteConfirm.value);
const deleting = ref(false);
const uploading = ref(false);
const deletingAttachmentId = ref("");
const editing = ref(false);
const saving = ref(false);
const advancedMenuEl = ref(null);
const editTitleInput = ref(null);
const attachmentList = ref(null);
const editForm = ref({ title: "", description: "", labels: [], projectId: "" });
const fullscreenAttachment = ref(null);
// att.id -> blob object URL for inline previews (image / pdf). Attachments
// are fetched with the Bearer header; the JWT never appears in an attachment
// URL.
const attachmentUrls = ref({});
// Comment delete state
const deletingCommentId = ref("");
const savingComment = ref(false);
// Inline dismissible error banner state (replaces browser alert())
const dialogError = ref("");
const showDeleteCommentConfirm = ref(false);
const deleteCommentDialogEl = useModalDialog(
  () => showDeleteCommentConfirm.value,
);
const pendingDeleteCommentId = ref("");

function setDialogError(e, fallback) {
  dialogError.value = e?.response?.data?.error || fallback;
}

function dismissDialogError() {
  dialogError.value = "";
}

// Remembered collapse state of the Attachments/Comments sections
const { isSectionOpen, onSectionToggle } = useSectionState(
  "planner.sectionState.noteDialog",
);

const hasAttachments = computed(() => !!note.value?.attachments?.length);
const hasComments = computed(() => !!note.value?.comments?.length);

const projectName = computed(() => {
  const project = projectsStore.projects.find(
    (p) => p.id === note.value?.projectId,
  );
  return project ? displayName(project.name) : "";
});

watch(
  () => props.noteId,
  async (newId) => {
    dialogError.value = "";
    // The dialogs stay mounted at app level: a stale fullscreen viewer would
    // otherwise resurface above the next opened note
    fullscreenAttachment.value = null;
    if (newId) {
      loading.value = true;
      editing.value = false;
      try {
        await notesStore.fetchById(newId);
      } catch {
        // Error fetching note
      } finally {
        loading.value = false;
      }
    } else {
      notesStore.currentNote = null;
    }
  },
  { immediate: true },
);

// Fetch image previews and PDF blobs whenever the attachment list changes
// (dialog open, upload, delete) and drop object URLs for gone attachments
watch(
  () => note.value?.attachments,
  async (attachments) => {
    const validIds = new Set((attachments || []).map((att) => att.id));
    const nextUrls = {};
    for (const [id, url] of Object.entries(attachmentUrls.value)) {
      if (validIds.has(id)) {
        nextUrls[id] = url;
      } else {
        URL.revokeObjectURL(url);
      }
    }
    attachmentUrls.value = nextUrls;
    for (const att of attachments || []) {
      const needsUrl = getAttachmentViewerKind(att.fileName) !== null;
      if (!needsUrl || attachmentUrls.value[att.id]) continue;
      try {
        attachmentUrls.value[att.id] = await fetchAttachmentObjectUrl(
          `/notes/${note.value.id}/attachments/${att.id}?inline=true`,
        );
      } catch {
        // No preview available (e.g. removed meanwhile); the file link remains
      }
    }
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  for (const url of Object.values(attachmentUrls.value)) {
    URL.revokeObjectURL(url);
  }
  attachmentUrls.value = {};
});

function handleClose() {
  emit("close");
}

function startEdit() {
  if (!note.value) return;
  editForm.value = {
    title: note.value.title,
    description: note.value.description,
    labels: [...(note.value.labels || [])],
    projectId: note.value.projectId,
  };
  editing.value = true;
  // Fetch projects for the project picker
  projectsStore.fetchAll();
  // Existing labels feed the autocomplete suggestions
  labelsStore.fetchAll().catch(() => {});
}

function cancelEdit() {
  editing.value = false;
}

async function saveEdit() {
  if (!note.value) return;
  dialogError.value = "";
  saving.value = true;
  try {
    await notesStore.update(props.noteId, {
      title: editForm.value.title,
      description: editForm.value.description,
      projectId: editForm.value.projectId,
    });
    // Replace the labels when the draft diverges
    const currentLabels = note.value.labels || [];
    const newLabels = editForm.value.labels;
    if (
      newLabels.length !== currentLabels.length ||
      newLabels.some((label, index) => label !== currentLabels[index])
    ) {
      await notesStore.setLabels(props.noteId, newLabels);
      // setLabels does not return the note: re-fetch so view mode shows it
      await notesStore.fetchById(props.noteId);
    }
    editing.value = false;
    emit("updated");
  } catch (e) {
    setDialogError(e, "Failed to update note");
  } finally {
    saving.value = false;
  }
}

async function addComment(text, onSuccess) {
  if (!text.trim()) return;
  dialogError.value = "";
  submitting.value = true;
  try {
    await notesStore.addComment(props.noteId, text);
    onSuccess?.();
  } catch (e) {
    setDialogError(e, "Failed to add comment");
  } finally {
    submitting.value = false;
  }
}

function canModifyComment(comment) {
  if (authStore.isAdmin) return true;
  return authStore.currentUser?.id === comment.userId;
}

function handleDeleteComment(commentId) {
  dialogError.value = "";
  pendingDeleteCommentId.value = commentId;
  showDeleteCommentConfirm.value = true;
}

async function deleteComment() {
  const commentId = pendingDeleteCommentId.value;
  if (!commentId || deletingCommentId.value) return;
  deletingCommentId.value = commentId;
  try {
    await notesStore.deleteComment(props.noteId, commentId);
    showDeleteCommentConfirm.value = false;
    pendingDeleteCommentId.value = "";
  } catch (e) {
    setDialogError(e, "Failed to delete comment");
  } finally {
    deletingCommentId.value = "";
  }
}

async function saveEditComment(commentId, text, onSuccess) {
  if (!text.trim()) return;
  dialogError.value = "";
  savingComment.value = true;
  try {
    await notesStore.updateComment(props.noteId, commentId, text);
    onSuccess?.();
  } catch (e) {
    setDialogError(e, "Failed to update comment");
  } finally {
    savingComment.value = false;
  }
}

function closeAdvancedMenu() {
  advancedMenuEl.value?.removeAttribute("open");
}

function openDeleteConfirm() {
  closeAdvancedMenu();
  showDeleteConfirm.value = true;
}

async function deleteNote() {
  dialogError.value = "";
  deleting.value = true;
  try {
    await notesStore.remove(props.noteId);
    showDeleteConfirm.value = false;
    emit("close");
  } catch (e) {
    setDialogError(e, "Failed to delete note");
  } finally {
    deleting.value = false;
  }
}

async function uploadAttachment(file) {
  if (!file) return;
  dialogError.value = "";
  uploading.value = true;
  try {
    await notesStore.uploadAttachment(props.noteId, file);
    attachmentList.value?.resetUploadInput();
  } catch (e) {
    setDialogError(e, "Failed to upload file");
  } finally {
    uploading.value = false;
  }
}

async function deleteAttachment(attachmentId) {
  dialogError.value = "";
  deletingAttachmentId.value = attachmentId;
  try {
    await notesStore.deleteAttachment(props.noteId, attachmentId);
  } catch (e) {
    setDialogError(e, "Failed to delete attachment");
  } finally {
    deletingAttachmentId.value = "";
  }
}

async function downloadAttachment(att) {
  try {
    await downloadAttachmentFile(
      `/notes/${note.value.id}/attachments/${att.id}`,
      att.fileName,
    );
  } catch {
    setDialogError(null, "Failed to download attachment");
  }
}
</script>

<style scoped>
.edit-section {
  margin-bottom: var(--space-md);
}

.edit-section label {
  display: block;
  margin-bottom: var(--space-sm);
}

.edit-section label h2 {
  margin: 0;
  font-size: var(--text-xl);
}

.edit-section textarea {
  min-height: 60px;
}


.meta-section {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
  gap: var(--space-sm);
  margin-bottom: var(--space-md);
  padding: var(--space-sm);
  background: var(--color-surface);
  border-radius: var(--radius-sm);
  /* The select dropdown overflows this section: without this, the global
     `dialog article section` scroll rule (base.css) clips it */
  overflow: visible;
  max-height: none;
}

.meta-field {
  display: flex;
  flex-direction: column;
  gap: var(--space-xs);
}

.meta-field select {
  margin: 0;
}

section {
  margin-bottom: var(--space-md);
}

section h4 {
  font-size: var(--text-default);
  margin-bottom: var(--space-sm);
}

.tag-list {
  display: flex;
  gap: var(--space-xs);
  flex-wrap: wrap;
}

.inner-dialog article footer {
  display: flex;
  gap: var(--space-sm);
  justify-content: flex-end;
}

</style>
