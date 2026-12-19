<template>
  <section v-if="allTags.length" class="label-filter">
    <h2><i class="bi bi-tags" /> Tags</h2>
    <div class="label-filter-list">
      <button
        v-for="tag in allTags"
        :key="tag.name"
        type="button"
        class="label-filter-tag"
        :class="{ 'is-active': isActive(tag.name) }"
        :aria-pressed="isActive(tag.name)"
        :title="tagTitle(tag)"
        @click="toggle(tag.name)"
      >
        <i class="bi bi-tag" />
        {{ tag.name }}
        <span v-if="tag.count !== undefined" class="label-filter-count">{{
          tag.count
        }}</span>
      </button>
    </div>
  </section>
</template>

<script setup>
// Reusable label filtering component shared by the Dashboard and Tasks
// views: every label is a compact toggle chip on a single horizontally
// scrolling line; selected labels stay visible even when they are not in
// the label list (e.g. a shared ?labels= URL) so they can be toggled off.
// Explicit imports so the component also mounts under plain vitest
// (without Nuxt's auto-imports) — see LabelFilter.spec.ts
import { computed } from "vue";

const props = defineProps({
  modelValue: { type: Array, default: () => [] },
  labels: { type: Array, default: () => [] },
});
const emit = defineEmits(["update:modelValue"]);

const allTags = computed(() => {
  const sorted = [...props.labels].sort(
    (a, b) => (b.count || 0) - (a.count || 0) || a.name.localeCompare(b.name),
  );
  const known = new Set(sorted.map((tag) => tag.name));
  const selectedOnly = props.modelValue
    .filter((name) => !known.has(name))
    .map((name) => ({ name }));
  return [...sorted, ...selectedOnly];
});

function isActive(name) {
  return props.modelValue.includes(name);
}

function tagTitle(tag) {
  const action = isActive(tag.name) ? "remove from" : "add to";
  if (tag.count === undefined) {
    return `Click to ${action} the filter`;
  }
  return `Used ${tag.count} time${tag.count === 1 ? "" : "s"} — click to ${action} the filter`;
}

function toggle(name) {
  emit(
    "update:modelValue",
    isActive(name)
      ? props.modelValue.filter((label) => label !== name)
      : [...props.modelValue, name],
  );
}
</script>

<style scoped>
.label-filter h2 {
  font-size: var(--text-lg);
  margin-bottom: var(--space-sm);
  display: flex;
  align-items: center;
  gap: var(--space-xs);
}

.label-filter-list {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: var(--space-xs);
  overflow-x: auto;
  padding-bottom: 2px;
}

.label-filter-tag {
  display: inline-flex;
  align-items: center;
  gap: 0.2em;
  flex-shrink: 0;
  padding: 0.1em 0.55em;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-surface);
  color: var(--color-primary-text);
  font-size: var(--text-base);
  line-height: var(--leading-normal);
  white-space: nowrap;
  cursor: pointer;
  transition:
    background var(--transition-fast),
    border-color var(--transition-fast);
}

.label-filter-tag:hover {
  background: var(--color-primary-soft);
  border-color: var(--color-primary);
}

.label-filter-tag.is-active {
  background: var(--color-primary);
  border-color: var(--color-primary);
  color: var(--color-on-primary);
}

.label-filter-count {
  font-size: var(--text-xs);
  font-weight: var(--weight-semibold);
  padding: 0 0.35em;
  border-radius: var(--radius-full);
  background: var(--color-primary-soft);
  color: var(--color-primary-text);
}

.label-filter-tag.is-active .label-filter-count {
  background: rgba(255, 255, 255, 0.2);
  color: inherit;
}
</style>
