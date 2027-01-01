<template>
  <div
    class="item-card task-card"
    :class="[
      `priority-${task.priority}`,
      { 'is-done': task.status === 'Done', 'is-dragging': isDragging },
    ]"
    :draggable="draggable"
    @click.stop="$emit('click', task)"
    @dragstart="onDragStart"
    @dragend="onDragEnd"
  >
    <div class="card-accent" />
    <div class="card-body">
      <header>
        <div class="card-title-row">
          <span class="item-icon task-icon"><i class="bi bi-kanban" /></span>
          <span class="item-title task-title">{{ task.title }}</span>
        </div>
        <div class="card-status-row">
          <span
            class="status-badge"
            :style="statusBadgeStyle"
            :title="task.status"
            >{{ task.status }}</span
          >
          <span v-if="projectName" class="project-name" :title="projectName">{{
            projectName
          }}</span>
        </div>
        <div class="card-meta">
          <small
            v-if="task.dueDate"
            class="due-date"
            :title="'Due: ' + task.dueDate"
          >
            <i class="bi bi-calendar3" /> {{ task.dueDate }}
          </small>
          <small
            v-if="task.assignees && task.assignees.length"
            class="assignee-count"
          >
            <i class="bi bi-people-fill" /> {{ task.assignees.length }}
          </small>
          <small
            v-if="task.checklist && task.checklist.length"
            class="checklist-progress"
          >
            <i class="bi bi-list-check" />
            {{ task.checklist.filter((c) => c.done).length }}/{{
              task.checklist.length
            }}
          </small>
        </div>
      </header>
      <footer v-if="task.labels && task.labels.length">
        <span v-for="l in task.labels" :key="l" class="label-tag">{{ l }}</span>
      </footer>
    </div>
  </div>
</template>

<script setup>
import { readableTextColor } from "../utils/statusColor";
import { displayName } from "../utils/projectHierarchy";

const props = defineProps({
  task: { type: Object, required: true },
  draggable: { type: Boolean, default: false },
});

const emit = defineEmits(["click", "dragstart", "dragend"]);

const statusesStore = useStatusesStore();
const projectsStore = useProjectsStore();

const isDragging = ref(false);

const statusBadgeStyle = computed(() => {
  const color = statusesStore.colorFor(props.task.status);
  return { background: color, color: readableTextColor(color) };
});

const projectName = computed(() => {
  const project = projectsStore.projects.find(
    (p) => p.id === props.task.projectId,
  );
  return project ? displayName(project.name) : "";
});

function onDragStart(event) {
  isDragging.value = true;
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("text/plain", props.task.id);
  emit("dragstart", event, props.task);
}

function onDragEnd(event) {
  isDragging.value = false;
  emit("dragend", event, props.task);
}
</script>

<style scoped>
/* Task-specific overrides on top of the shared .item-card pattern */
.task-card:hover {
  box-shadow: var(--shadow-md);
  transform: translateY(-2px);
}

.task-card.is-dragging {
  opacity: 0.4;
  box-shadow: 0 0 0 2px var(--color-primary);
}

.task-card.is-done {
  opacity: 0.6;
}

.priority-high .card-accent {
  background: var(--color-danger);
}
.priority-medium .card-accent {
  background: var(--color-primary);
}
.priority-low .card-accent {
  background: var(--color-text-muted);
}

.task-card .card-body header {
  flex-direction: column;
  align-items: stretch;
  gap: var(--space-xs);
}

.task-card .card-title-row {
  align-items: flex-start;
}

.task-icon {
  /* Matches the first title line box so the icon stays on that line */
  line-height: var(--leading-compact);
}

/* The task name is the card's primary information: it wraps onto as many
   lines as it needs instead of truncating to one ellipsized line */
.task-card .task-title {
  white-space: normal;
  overflow: visible;
  text-overflow: clip;
  overflow-wrap: break-word;
}

/* Status badge and project name share one line; both truncate with an
   ellipsis when they don't fit together (full text on hover via title) */
.card-status-row {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: var(--space-2xs);
  min-width: 0;
}

.project-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--text-xs);
  color: var(--color-text-muted);
}

.card-meta {
  display: flex;
  gap: var(--space-sm);
  flex-wrap: wrap;
  font-size: var(--text-sm);
  color: var(--color-text-muted);
}

.due-date,
.assignee-count,
.checklist-progress {
  display: flex;
  align-items: center;
  gap: var(--space-2xs);
  color: inherit;
}

.task-card .label-tag {
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  padding: var(--pad-tag);
  border-radius: var(--radius-full);
  background: var(--color-primary);
  color: var(--color-on-primary);
  white-space: nowrap;
}
</style>
