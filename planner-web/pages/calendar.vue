<template>
  <div class="calendar-page">
    <header class="page-header">
      <hgroup>
        <h1>Calendar</h1>
        <p>Tasks by due date</p>
      </hgroup>
      <div class="header-controls">
        <ProjectSelect
          :model-value="projectsStore.selectedProjectFilter"
          all-label="All projects"
          @update:model-value="onFilterChange"
        />
        <button class="fab-button" @click="showCreateDialog = true">
          <i class="bi bi-plus-lg" />
        </button>
      </div>
    </header>

    <Loading v-if="loading" />

    <template v-else>
      <div class="month-nav">
        <button
          type="button"
          aria-label="Previous month"
          title="Previous month"
          @click="prevMonth"
        >
          <i class="bi bi-chevron-left" />
        </button>
        <h2 aria-live="polite">{{ currentMonthName }} {{ currentYear }}</h2>
        <button
          type="button"
          aria-label="Next month"
          title="Next month"
          @click="nextMonth"
        >
          <i class="bi bi-chevron-right" />
        </button>
      </div>

      <div class="calendar-grid">
        <div class="calendar-header">
          <div v-for="day in dayNames" :key="day" class="calendar-day-header">
            {{ day }}
          </div>
        </div>
        <div class="calendar-body">
          <div
            v-for="(day, idx) in calendarDays"
            :key="idx"
            class="calendar-day"
            :class="{
              'other-month': !day.isCurrentMonth,
              today: day.isToday,
              'drag-over': dragOverDate === day.dateStr,
            }"
            @dragover.prevent="onDragOver(day.dateStr)"
            @dragleave="onDragLeave(day.dateStr)"
            @drop="onDrop(day.dateStr)"
          >
            <span class="day-number">{{ day.day }}</span>
            <div class="day-tasks">
              <div
                v-for="task in day.tasks"
                :key="task.id"
                class="day-task"
                :class="{ dragging: draggingTask?.id === task.id }"
                :style="dayTaskStyle(task)"
                :title="task.title"
                draggable="true"
                @dragstart="onDragStart($event, task)"
                @click="openTask(task)"
              >
                {{ task.title }}
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>
  </div>

  <TaskCreateDialog
    :open="showCreateDialog"
    @close="showCreateDialog = false"
    @created="onTaskCreated"
  />
</template>

<script setup>
import Loading from "@devopsplaybook.io/common-web/components/Loading.vue";
import { readableTextColor } from "../utils/statusColor";
import { formatLocalDate } from "../utils/date";
import { groupTasksByDate } from "../utils/taskGrouping";

const tasksStore = useTasksStore();
const projectsStore = useProjectsStore();
const statusesStore = useStatusesStore();
const { pushToast } = useToasts();
const router = useRouter();
const route = useRoute();

const loading = ref(true);
const showCreateDialog = ref(false);
const currentDate = ref(new Date());
const draggingTask = ref(null);
const dragOverDate = ref(null);

const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const monthNames = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const currentMonthName = computed(
  () => monthNames[currentDate.value.getMonth()],
);
const currentYear = computed(() => currentDate.value.getFullYear());

const EMPTY_TASKS = [];

// Precompute a date-keyed bucket map once per task-list change instead of
// filtering the full task list for each of the 42 day cells
const tasksByDate = computed(() => groupTasksByDate(tasksStore.tasks));

const calendarDays = computed(() => {
  const year = currentDate.value.getFullYear();
  const month = currentDate.value.getMonth();

  const firstDay = new Date(year, month, 1);
  const lastDay = new Date(year, month + 1, 0);

  const startPad = firstDay.getDay();
  const daysInMonth = lastDay.getDate();
  const daysInPrevMonth = new Date(year, month, 0).getDate();

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const days = [];

  // Previous month padding
  for (let i = startPad - 1; i >= 0; i--) {
    const day = daysInPrevMonth - i;
    const date = new Date(year, month - 1, day);
    days.push({
      day,
      date,
      dateStr: formatLocalDate(date),
      isCurrentMonth: false,
      isToday: date.getTime() === today.getTime(),
      tasks: tasksByDate.value.get(formatLocalDate(date)) ?? EMPTY_TASKS,
    });
  }

  // Current month
  for (let day = 1; day <= daysInMonth; day++) {
    const date = new Date(year, month, day);
    days.push({
      day,
      date,
      dateStr: formatLocalDate(date),
      isCurrentMonth: true,
      isToday: date.getTime() === today.getTime(),
      tasks: tasksByDate.value.get(formatLocalDate(date)) ?? EMPTY_TASKS,
    });
  }

  // Next month padding (to fill 7-column grid)
  const remaining = 7 - (days.length % 7);
  if (remaining < 7) {
    for (let day = 1; day <= remaining; day++) {
      const date = new Date(year, month + 1, day);
      days.push({
        day,
        date,
        dateStr: formatLocalDate(date),
        isCurrentMonth: false,
        isToday: date.getTime() === today.getTime(),
        tasks: tasksByDate.value.get(formatLocalDate(date)) ?? EMPTY_TASKS,
      });
    }
  }

  return days;
});

function dayTaskStyle(task) {
  const color = statusesStore.colorFor(task.status);
  return { background: color, color: readableTextColor(color) };
}

function prevMonth() {
  currentDate.value = new Date(
    currentDate.value.getFullYear(),
    currentDate.value.getMonth() - 1,
    1,
  );
}

function nextMonth() {
  currentDate.value = new Date(
    currentDate.value.getFullYear(),
    currentDate.value.getMonth() + 1,
    1,
  );
}

// silent: refresh in place (no loading indicator) so the calendar stays
// mounted and the scroll position is preserved
async function fetchTasks({ silent = false } = {}) {
  if (!silent) {
    loading.value = true;
  }
  try {
    // A selected project filters its whole subtree (the project plus its
    // sub-projects); ids are expanded outside the select component
    const filterId = projectsStore.selectedProjectFilter;
    const projectIds = filterId
      ? projectsStore.subtreeProjectIds(filterId)
      : undefined;
    await tasksStore.fetchAll(undefined, { projectIds });
  } catch {
    // Handle error
  } finally {
    if (!silent) {
      loading.value = false;
    }
  }
}

function onFilterChange(projectId) {
  projectsStore.setProjectFilter(projectId);
  fetchTasks();
}

// Refresh the calendar when the task dialog closes: tasks may have moved
// between days
useDialogCloseRefresh("taskId", () => fetchTasks({ silent: true }));
// Regular in-place refresh: tasks may have been updated elsewhere; the silent
// refresh keeps the scroll position and re-reads the current filter
useRegularRefresh(() => fetchTasks({ silent: true }));

onMounted(async () => {
  try {
    await Promise.all([projectsStore.fetchAll(), statusesStore.fetchAll()]);
    await fetchTasks();
  } catch {
    // Handle error
  } finally {
    loading.value = false;
  }
});

function onDragStart(event, task) {
  draggingTask.value = task;
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("text/plain", task.id);
}

function openTask(task) {
  router.replace({
    path: route.path,
    query: { ...route.query, taskId: task.id },
  });
}

async function onTaskCreated(taskId) {
  // Open the task dialog on the freshly created task
  router.replace({
    path: route.path,
    query: { ...route.query, taskId },
  });
  await fetchTasks({ silent: true });
}

function onDragOver(dateStr) {
  dragOverDate.value = dateStr;
}

function onDragLeave(dateStr) {
  if (dragOverDate.value === dateStr) {
    dragOverDate.value = null;
  }
}

async function onDrop(dateStr) {
  dragOverDate.value = null;
  if (!draggingTask.value) return;
  const task = draggingTask.value;
  draggingTask.value = null;
  if (task.dueDate && task.dueDate.startsWith(dateStr)) return;
  try {
    await tasksStore.update(task.id, { dueDate: dateStr });
  } catch (e) {
    pushToast({
      kind: "error",
      title: "Failed to reschedule task",
      message: e?.response?.data?.error || "Please try again.",
    });
  }
}
</script>

<style scoped>
.calendar-page {
  display: grid;
  grid-template-rows: auto auto minmax(0, 1fr);
  grid-template-columns: minmax(0, 1fr);
  height: 100%;
  min-height: 0;
}

.month-nav {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-md);
  margin-bottom: var(--space-sm);
  flex-shrink: 0;
}

.month-nav h2 {
  margin: 0;
  min-width: 200px;
  text-align: center;
}

.month-nav button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 2.5em; /* ≈44px at --text-lg: 1.1em */
  height: 2.5em;
  padding: 0;
  background: none;
  border: none;
  color: var(--color-text);
  font-size: var(--text-lg);
  cursor: pointer;
  border-radius: var(--radius-sm);
}

.month-nav button:hover {
  background: var(--color-surface-hover);
}

.calendar-grid {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  min-height: 0;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  overflow: hidden;
}

.calendar-header {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  background: var(--color-surface);
}

.calendar-day-header {
  padding: var(--space-sm);
  text-align: center;
  font-weight: var(--weight-bold);
  font-size: var(--text-base);
  border-bottom: 1px solid var(--color-border);
}

.calendar-body {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  grid-auto-rows: 1fr;
  min-height: 0;
}

.calendar-day {
  min-height: 0;
  padding: var(--space-xs);
  border-right: 1px solid var(--color-border);
  border-bottom: 1px solid var(--color-border);
  font-size: var(--text-base);
  overflow: hidden;
}

.calendar-day.other-month {
  opacity: 0.3;
}

.calendar-day.drag-over {
  background: var(--color-primary-soft);
  outline: 2px dashed var(--color-primary);
  outline-offset: -2px;
}

.calendar-day.today .day-number {
  background: var(--color-primary);
  color: var(--color-on-primary);
  border-radius: 50%;
  width: 1.5em;
  height: 1.5em;
  display: flex;
  align-items: center;
  justify-content: center;
}

.day-number {
  display: inline-block;
  margin-bottom: var(--space-xs);
  flex-shrink: 0;
}

.day-tasks {
  display: flex;
  flex-direction: column;
  gap: 0.15em;
  min-width: 0;
}

.day-task {
  padding: 0.1em 0.3em;
  border-radius: var(--radius-sm);
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 100%;
  font-size: var(--text-base);
  background: var(--color-text-muted);
}

.day-task.dragging {
  opacity: 0.5;
}

.day-task:hover {
  opacity: 0.8;
}

@media (max-width: 767px) {
  .calendar-day-header span,
  .calendar-day-header {
    font-size: var(--text-sm);
    padding: var(--space-xs);
  }

  .calendar-day {
    font-size: var(--text-sm);
  }

  .day-task {
    font-size: var(--text-xs);
    padding: 0.05em 0.2em;
  }
}
</style>
