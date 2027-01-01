<template>
  <button
    v-if="truncate && hiddenCommentsCount > 0"
    class="expand-btn show-earlier-btn"
    :aria-expanded="showAllComments"
    aria-controls="comments-list"
    @click="showAllComments = true"
  >
    Show {{ hiddenCommentsCount }} earlier comments
  </button>
  <div id="comments-list" class="comments">
    <p v-if="!comments.length" class="text-muted text-sm comments-empty">
      No comments yet.
    </p>
    <div
      v-for="comment in visibleComments"
      :id="`comment-${comment.id}`"
      :key="comment.id"
      class="comment"
      :class="{ 'comment-highlight': highlightId === comment.id }"
    >
      <header>
        <div class="comment-meta">
          <strong>{{ comment.userName || comment.userId }}</strong>
          <small :title="formatCommentDate(comment.dateCreated)">{{
            formatRelativeTime(comment.dateCreated)
          }}</small>
          <small
            v-if="
              comment.dateUpdated &&
              comment.dateUpdated !== comment.dateCreated
            "
            class="comment-edited"
            >(edited)</small
          >
        </div>
        <div class="comment-actions">
          <button
            v-if="
              truncate &&
              overflowingComments.has(comment.id) &&
              editingCommentId !== comment.id
            "
            class="comment-action-btn"
            :aria-expanded="expandedComments.has(comment.id)"
            :aria-controls="`comment-body-${comment.id}`"
            :aria-label="
              expandedComments.has(comment.id)
                ? 'Collapse comment'
                : 'Expand comment'
            "
            @click="toggleCommentExpand(comment.id)"
          >
            <i
              :class="
                expandedComments.has(comment.id)
                  ? 'bi bi-chevron-up'
                  : 'bi bi-chevron-down'
              "
            />
          </button>
          <button
            v-if="showLinkCopy"
            class="comment-action-btn"
            aria-label="Copy link to comment"
            @click="$emit('copy-link', comment.id)"
          >
            <i class="bi bi-link-45deg" />
          </button>
          <template v-if="canManageComment(comment)">
            <button
              class="comment-action-btn"
              aria-label="Edit comment"
              @click="startEditComment(comment)"
            >
              <i class="bi bi-pencil" />
            </button>
            <button
              class="comment-action-btn danger"
              aria-label="Delete comment"
              :aria-busy="deletingId === comment.id"
              @click="$emit('delete', comment.id)"
            >
              <i class="bi bi-trash" />
            </button>
          </template>
        </div>
      </header>
      <template v-if="editingCommentId === comment.id">
        <div class="comment-edit-form">
          <CommentComposer
            v-model="editingCommentText"
            :draft-key="editCommentDraftKey(comment.id)"
            :busy="saving"
            placeholder="Edit comment... (Markdown supported)"
            @submit="saveEditComment(comment.id)"
          />
          <div class="comment-edit-actions">
            <button class="secondary small-btn" @click="cancelEditComment">
              Cancel
            </button>
            <button
              class="small-btn"
              :aria-busy="saving"
              @click="saveEditComment(comment.id)"
            >
              Save
            </button>
          </div>
        </div>
      </template>
      <template v-else-if="truncate">
        <div
          :id="`comment-body-${comment.id}`"
          class="comment-body markdown-body"
          :class="{ 'is-truncated': !expandedComments.has(comment.id) }"
        >
          <!-- eslint-disable-next-line vue/no-v-html -- sanitized markdown output -->
          <div :ref="(el) => setCommentBodyRef(comment.id, el)" class="comment-body-content" v-html="renderMarkdown(comment.text)" />
        </div>
        <button
          v-if="overflowingComments.has(comment.id)"
          class="expand-btn"
          :aria-expanded="expandedComments.has(comment.id)"
          :aria-controls="`comment-body-${comment.id}`"
          @click="toggleCommentExpand(comment.id)"
        >
          {{ expandedComments.has(comment.id) ? "Show less" : "Show more" }}
        </button>
      </template>
      <!-- eslint-disable-next-line vue/no-v-html -- sanitized markdown output -->
      <div v-else class="comment-body markdown-body" v-html="renderMarkdown(comment.text)" />
    </div>
  </div>
  <form class="add-comment" @submit.prevent="addComment">
    <CommentComposer
      v-model="newComment"
      :draft-key="addCommentDraftKey"
      :busy="submitting"
      :allow-voice="allowVoice"
      :task-id="taskId"
      @submit="addComment"
    />
    <div class="add-comment-actions">
      <button
        v-if="newComment.trim()"
        type="button"
        class="secondary small-btn"
        @click="discardAddComment"
      >
        Discard
      </button>
      <button type="submit" :aria-busy="submitting">Send</button>
    </div>
  </form>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { renderMarkdown } from "../composables/useMarkdown";
import { formatRelativeTime } from "../utils/relativeTime";
import {
  loadCommentDraft,
  clearCommentDraft,
} from "../composables/useCommentDraft";

const props = defineProps({
  comments: { type: Array, default: () => [] },
  draftScope: { type: String, default: null },
  canManageComment: { type: Function, default: () => false },
  truncate: { type: Boolean, default: false },
  visibleLimit: { type: Number, default: 20 },
  highlightId: { type: String, default: "" },
  showLinkCopy: { type: Boolean, default: false },
  submitting: { type: Boolean, default: false },
  saving: { type: Boolean, default: false },
  deletingId: { type: String, default: "" },
  allowVoice: { type: Boolean, default: false },
  taskId: { type: String, default: null },
});

const emit = defineEmits([
  "add",
  "save-edit",
  "delete",
  "copy-link",
  "cancel-edit",
]);

const addCommentDraftKey = computed(() =>
  props.draftScope ? `planner.commentDraft.${props.draftScope}` : null,
);

function editCommentDraftKey(commentId) {
  return props.draftScope
    ? `planner.commentDraft.${props.draftScope}.edit.${commentId}`
    : null;
}

const newComment = ref(loadCommentDraft(addCommentDraftKey.value));
const showAllComments = ref(false);
const editingCommentId = ref("");
const editingCommentText = ref("");
const expandedComments = ref(new Set());
const overflowingComments = ref(new Set());

const visibleComments = computed(() => {
  const comments = props.comments || [];
  if (
    !props.truncate ||
    showAllComments.value ||
    comments.length <= props.visibleLimit
  ) {
    return comments;
  }
  return comments.slice(-props.visibleLimit);
});

const hiddenCommentsCount = computed(() => {
  const comments = props.comments || [];
  if (
    !props.truncate ||
    showAllComments.value ||
    comments.length <= props.visibleLimit
  ) {
    return 0;
  }
  return comments.length - props.visibleLimit;
});

watch(
  () => props.draftScope,
  () => {
    showAllComments.value = false;
    editingCommentId.value = "";
    editingCommentText.value = "";
    newComment.value = loadCommentDraft(addCommentDraftKey.value);
  },
);

watch(
  () => props.highlightId,
  (commentId) => {
    if (commentId) showAllComments.value = true;
  },
  { immediate: true },
);

const commentBodyEls = new Map();
const commentResizeObserver = props.truncate
  ? new ResizeObserver(measureComments)
  : null;

function setCommentBodyRef(commentId, el) {
  if (!commentResizeObserver) return;
  if (el) {
    commentBodyEls.set(commentId, el);
    commentResizeObserver.observe(el);
  } else {
    const prev = commentBodyEls.get(commentId);
    if (prev) commentResizeObserver.unobserve(prev);
    commentBodyEls.delete(commentId);
  }
}

function measureComments() {
  if (!commentResizeObserver) return;
  const overflowing = new Set();
  for (const [commentId, el] of commentBodyEls) {
    const style = getComputedStyle(el);
    const fontSize = parseFloat(style.fontSize) || 14;
    let lineHeight = parseFloat(style.lineHeight);
    if (!lineHeight || lineHeight < fontSize) {
      lineHeight = fontSize * 1.5;
    }
    if (el.scrollHeight > lineHeight * 2 + 1) {
      overflowing.add(commentId);
    }
  }
  const current = overflowingComments.value;
  if (
    current.size !== overflowing.size ||
    [...overflowing].some((id) => !current.has(id))
  ) {
    overflowingComments.value = overflowing;
  }
}

watch(
  () => props.comments,
  async () => {
    await nextTick();
    measureComments();
  },
);

onBeforeUnmount(() => {
  if (commentResizeObserver) commentResizeObserver.disconnect();
});

function toggleCommentExpand(commentId) {
  const next = new Set(expandedComments.value);
  if (next.has(commentId)) {
    next.delete(commentId);
  } else {
    next.add(commentId);
  }
  expandedComments.value = next;
}

function formatCommentDate(value) {
  if (!value) return "";
  return new Date(value).toLocaleString();
}

function addComment() {
  const text = newComment.value;
  if (!text.trim() || props.submitting) return;
  emit("add", text, () => {
    clearCommentDraft(addCommentDraftKey.value);
    newComment.value = "";
  });
}

function discardAddComment() {
  clearCommentDraft(addCommentDraftKey.value);
  newComment.value = "";
}

function startEditComment(comment) {
  // A stored draft (if any) wins over the comment's current text
  editingCommentText.value =
    loadCommentDraft(editCommentDraftKey(comment.id)) || comment.text;
  editingCommentId.value = comment.id;
}

function cancelEditComment() {
  clearCommentDraft(editCommentDraftKey(editingCommentId.value));
  emit("cancel-edit", editingCommentId.value);
  editingCommentId.value = "";
  editingCommentText.value = "";
}

function saveEditComment(commentId) {
  const text = editingCommentText.value;
  if (!text.trim() || props.saving) return;
  emit("save-edit", commentId, text, () => {
    clearCommentDraft(editCommentDraftKey(commentId));
    editingCommentId.value = "";
    editingCommentText.value = "";
  });
}
</script>

<style scoped>
.comments {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: start;
  gap: var(--space-sm);
  margin-bottom: var(--space-sm);
}

.comments-empty {
  margin: 0;
}

/* Comment items are plain divs on purpose: bare <article> is the design
   language's Card component and its "article > header" bleeds outside the
   card with negative margins, overlapping the section summary (base.css). */
.comment {
  padding: var(--space-xs) var(--space-sm);
  background: var(--color-surface);
  border-radius: var(--radius-sm);
}

/* Deep-link highlight: brief fade from the accent back to the surface */
.comment-highlight {
  animation: comment-highlight-fade 2s ease-out;
}

@keyframes comment-highlight-fade {
  0%,
  40% {
    background: var(--color-primary-soft);
  }
  100% {
    background: var(--color-surface);
  }
}

.show-earlier-btn {
  margin: var(--space-xs) 0 0;
}

.comment-body,
.comment-edit-form {
  margin-left: var(--space-sm);
  border-left: 3px solid var(--color-border);
  padding-left: var(--space-sm);
}

.comment header {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: baseline;
  gap: var(--space-sm);
  margin-bottom: var(--space-xs);
}

.comment header strong {
  font-size: var(--text-md);
}

.comment-meta {
  display: flex;
  align-items: baseline;
  gap: var(--space-2xs);
  min-width: 0;
}

.comment-edited {
  color: var(--color-text-muted);
  font-style: italic;
}

.comment-actions {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: max-content;
  gap: var(--space-2xs);
  margin-left: auto;
}

.comment-action-btn {
  background: none;
  border: none;
  color: var(--color-text-muted);
  font-size: var(--text-sm);
  padding: 0 var(--space-2xs);
  cursor: pointer;
  line-height: 1;
  opacity: 0;
  transition:
    opacity var(--transition-fast),
    color var(--transition-fast);
}

.comment:hover .comment-action-btn,
.comment:focus-within .comment-action-btn {
  opacity: 1;
}

/* Touch devices have no hover: keep the comment actions always visible */
@media (hover: none) {
  .comment-action-btn {
    opacity: 1;
  }
}

.comment-action-btn:hover {
  color: var(--color-primary-text);
}

.comment-action-btn.danger:hover {
  color: var(--color-danger);
}

.comment-edit-form {
  margin-top: var(--space-xs);
}

.comment-edit-form textarea {
  width: 100%;
  min-height: 60px;
  margin-bottom: var(--space-xs);
}

.comment-edit-actions {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: max-content;
  gap: var(--space-xs);
  justify-content: end;
}

/* Flatten heading sizes inside comment markdown so titles don't dominate */
.comment-body.markdown-body h1,
.comment-body.markdown-body h2,
.comment-body.markdown-body h3,
.comment-body.markdown-body h4,
.comment-body.markdown-body h5,
.comment-body.markdown-body h6 {
  margin-top: var(--space-sm);
  margin-bottom: var(--space-xs);
}

.comment-body.markdown-body h1 {
  font-size: 1.15em;
}
.comment-body.markdown-body h2 {
  font-size: 1.08em;
}
.comment-body.markdown-body h3 {
  font-size: 1.02em;
}
.comment-body.markdown-body h4 {
  font-size: 1em;
}

.comment-body {
  /* flow-root keeps child margins from collapsing out of the container,
     which previously bled into the comment header and expand button */
  display: flow-root;
  font-size: var(--text-md);
  line-height: 1.5;
  overflow-wrap: break-word;
  min-width: 0;
}

/* Deterministic 2-line clip: exactly 2 lines at line-height 1.5.
   -webkit-line-clamp is unreliable when the element contains block
   children (lists, pre, headings) — it mis-measures and lets content
   overlap neighboring elements. */
.comment-body.is-truncated {
  max-height: 3em;
  overflow: hidden;
}

/* The measured content lives one level deeper than .markdown-body's
   direct-child rules, so re-apply the tight first/last spacing here.
   line-height and flow-root are pinned on the content element itself so
   the expand-button threshold always matches the visible 2-line clip. */
.comment-body-content {
  display: flow-root;
  line-height: 1.5;
}

.comment-body-content > :first-child {
  margin-top: 0;
}

.comment-body-content > :last-child {
  margin-bottom: 0;
}

.comment-body > :first-child {
  margin-top: 0;
}

.comment-body > :last-child {
  margin-bottom: 0;
}

/* The comment form stacks: composer (tabs + textarea) with the action row
   below it, GitHub-style */
.add-comment {
  display: grid;
  grid-template-columns: 1fr;
  gap: var(--space-xs);
}

.add-comment-actions {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: max-content;
  justify-content: end;
  align-items: center;
  gap: var(--space-xs);
}
</style>
