<template>
  <label v-if="label !== null">
    {{ label }}
    <span v-if="editing" class="with-dictation">
      <textarea
        ref="textareaEl"
        :value="modelValue"
        :rows="rows"
        :placeholder="placeholder"
        :disabled="disabled"
        @input="$emit('update:modelValue', $event.target.value)"
      />
      <InlineDictationButton
        v-if="dictation"
        :target="textareaEl"
        :project-id="projectId"
        :aria-label="dictationAriaLabel"
      />
    </span>
    <div
      v-else
      :id="contentId"
      class="markdown-collapse"
      :class="{
        'is-truncated': !expanded,
        'is-overflowing': overflowing,
      }"
    >
      <!-- eslint-disable-next-line vue/no-v-html -- sanitized markdown output -->
      <div :ref="setContentEl" class="markdown-collapse-content markdown-body" v-html="renderedDescription" />
    </div>
  </label>
  <template v-else>
    <span v-if="editing" class="with-dictation">
      <textarea
        ref="textareaEl"
        :value="modelValue"
        :rows="rows"
        :placeholder="placeholder"
        :disabled="disabled"
        @input="$emit('update:modelValue', $event.target.value)"
      />
      <InlineDictationButton
        v-if="dictation"
        :target="textareaEl"
        :project-id="projectId"
        :aria-label="dictationAriaLabel"
      />
    </span>
    <div
      v-else
      :id="contentId"
      class="markdown-collapse"
      :class="{
        'is-truncated': !expanded,
        'is-overflowing': overflowing,
      }"
    >
      <!-- eslint-disable-next-line vue/no-v-html -- sanitized markdown output -->
      <div :ref="setContentEl" class="markdown-collapse-content markdown-body" v-html="renderedDescription" />
    </div>
  </template>
  <!-- Outside the <label>: a <button> is a labelable element, so leaving it
       inside would forward clicks on the description text to the toggle. -->
  <button
    v-if="!editing && overflowing"
    class="expand-btn"
    :aria-expanded="expanded"
    :aria-controls="contentId"
    @click="toggle"
  >
    {{ expanded ? "Show less" : "Show more" }}
  </button>
</template>

<script setup>
import { computed, nextTick, ref, watch } from "vue";
import { renderMarkdown } from "../composables/useMarkdown";

const props = defineProps({
  modelValue: { type: String, default: "" },
  editing: { type: Boolean, default: false },
  label: { type: String, default: "Description" },
  rows: { type: [Number, String], default: 3 },
  placeholder: { type: String, default: undefined },
  disabled: { type: Boolean, default: false },
  dictation: { type: Boolean, default: false },
  projectId: { type: String, default: null },
  dictationAriaLabel: { type: String, default: "Dictate description" },
  contentId: { type: String, default: undefined },
  contentKey: { type: [String, Number], default: null },
  emptyText: { type: String, default: "No description" },
});

defineEmits(["update:modelValue"]);

const textareaEl = ref(null);
const { expanded, overflowing, setContentEl, toggle, reset } =
  useOverflowCollapse();

const renderedDescription = computed(
  () => renderMarkdown(props.modelValue) || props.emptyText,
);

// Re-collapse when the record or edit mode changes; the ResizeObserver
// re-measures overflow once the new content has rendered.
watch(
  () => [props.contentKey, props.editing, props.modelValue],
  async () => {
    await nextTick();
    reset();
  },
);
</script>
