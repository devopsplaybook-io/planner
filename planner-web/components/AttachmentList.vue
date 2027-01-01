<template>
  <details
    class="compact-section"
    :open="open"
    @toggle="$emit('toggle', $event)"
  >
    <summary>
      Attachments
      <span v-if="hasAttachments" class="count-badge">
        {{ attachments.length }}
      </span>
    </summary>
    <p v-if="showPreviewHint && hasAttachments" class="attachment-preview-hint">
      Previews load on demand, up to {{ previewMaxMb }} MB per file; larger
      files download instead.
    </p>
    <div v-if="hasAttachments" class="attachments">
      <div
        v-for="att in attachments"
        :key="att.id"
        :ref="(el) => setRowRef && setRowRef(att.id, el)"
        class="attachment-item"
      >
        <div class="attachment-info">
          <template
            v-if="isImageFile(att.fileName) && previewUrls[att.id]"
          >
            <img
              :src="previewUrls[att.id]"
              :alt="att.fileName"
              class="attachment-preview"
              @click="
                $emit('preview', {
                  fileName: att.fileName,
                  url: previewUrls[att.id],
                })
              "
            >
          </template>
          <audio
            v-else-if="
              showAudio &&
              isAudioFile(att.fileName) &&
              previewUrls[att.id]
            "
            controls
            preload="none"
            :src="previewUrls[att.id]"
            class="attachment-audio"
          />
          <a
            v-if="isPdfFile(att.fileName) && previewUrls[att.id]"
            href="#"
            class="attachment-link"
            @click.prevent="
              $emit('preview', {
                fileName: att.fileName,
                url: previewUrls[att.id],
              })
            "
          >
            <i class="bi bi-file-earmark-pdf" /> {{ att.fileName }}
          </a>
          <a
            v-else
            href="#"
            rel="noopener"
            class="attachment-link"
            @click.prevent="$emit('download', att)"
          >
            <i class="bi bi-paperclip" /> {{ att.fileName }}
          </a>
          <template v-if="showPreviewStatus">
            <p
              v-if="previewStates[att.id] === 'loading'"
              class="attachment-preview-status"
            >
              Loading preview…
            </p>
            <p
              v-else-if="previewStates[att.id] === 'too-large'"
              class="attachment-preview-status"
            >
              Preview unavailable (over {{ previewMaxMb }} MB) — download to
              open
            </p>
            <p
              v-else-if="previewStates[att.id] === 'error'"
              class="attachment-preview-status"
            >
              Preview unavailable — download to open
            </p>
          </template>
        </div>
        <button
          class="secondary small-btn"
          :aria-busy="deletingId === att.id"
          @click="$emit('delete', att.id)"
        >
          <i class="bi bi-x" />
        </button>
      </div>
    </div>
    <p v-else-if="emptyText" class="text-muted text-sm">{{ emptyText }}</p>
    <form class="add-attachment" @submit.prevent="onUpload">
      <input ref="fileInput" type="file" class="file-input" >
      <button type="submit" :aria-busy="uploading">Upload</button>
    </form>
  </details>
</template>

<script setup>
import { computed, ref } from "vue";
import {
  isAudioFile,
  isImageFile,
  isPdfFile,
  PREVIEW_MAX_BYTES,
} from "../utils/attachments";

const props = defineProps({
  attachments: { type: Array, default: () => [] },
  previewUrls: { type: Object, default: () => ({}) },
  previewStates: { type: Object, default: () => ({}) },
  deletingId: { type: String, default: "" },
  uploading: { type: Boolean, default: false },
  open: { type: Boolean, default: false },
  showAudio: { type: Boolean, default: true },
  showPreviewStatus: { type: Boolean, default: true },
  showPreviewHint: { type: Boolean, default: false },
  emptyText: { type: String, default: "" },
  setRowRef: { type: Function, default: null },
});

const emit = defineEmits([
  "toggle",
  "preview",
  "download",
  "delete",
  "upload",
]);

const fileInput = ref(null);
const hasAttachments = computed(() => props.attachments.length > 0);
const previewMaxMb = PREVIEW_MAX_BYTES / (1024 * 1024);

function onUpload() {
  const input = fileInput.value;
  const file = input?.files?.[0];
  if (!file) return;
  emit("upload", file);
}

function resetUploadInput() {
  if (fileInput.value) fileInput.value.value = "";
}

defineExpose({ resetUploadInput });
</script>

<style scoped>
.attachments {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-xs);
}

.attachment-item {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--space-sm);
  padding: var(--space-xs) var(--space-sm);
  background: var(--color-surface);
  border-radius: var(--radius-sm);
}

.attachment-preview-hint,
.attachment-preview-status {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-text-muted);
}

.attachment-preview-hint {
  margin-bottom: var(--space-xs);
}

.attachment-link {
  display: inline-grid;
  grid-auto-flow: column;
  grid-template-columns: auto auto;
  align-items: center;
  gap: var(--space-xs);
  text-decoration: none;
}

.attachment-link:hover {
  text-decoration: underline;
}

.attachment-info {
  display: flex;
  align-items: center;
  gap: var(--space-sm);
  min-width: 0;
}

.attachment-preview {
  max-width: 60px;
  max-height: 60px;
  object-fit: cover;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.attachment-audio {
  height: 2rem;
  max-width: min(100%, 280px);
}

.add-attachment {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: var(--space-sm);
  align-items: center;
}
</style>
