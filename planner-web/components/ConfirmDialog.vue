<template>
  <dialog ref="dialogEl" class="inner-dialog confirm-dialog" @close="onClose">
    <article>
      <header><h3>{{ title }}</h3></header>
      <p>{{ message }}</p>
      <footer class="dialog-footer">
        <button type="button" class="secondary" @click="cancel">
          Cancel
        </button>
        <button
          type="button"
          class="contrast"
          :aria-busy="busy"
          :disabled="busy"
          @click="confirm"
        >
          {{ confirmLabel }}
        </button>
      </footer>
    </article>
  </dialog>
</template>

<script setup>
const props = defineProps({
  open: { type: Boolean, default: false },
  title: { type: String, default: "" },
  message: { type: String, default: "" },
  confirmLabel: { type: String, default: "Confirm" },
  busy: { type: Boolean, default: false },
});
const emit = defineEmits(["confirm", "cancel"]);

const dialogEl = useModalDialog(() => props.open);

function cancel() {
  emit("cancel");
}

function confirm() {
  if (props.busy) return;
  emit("confirm");
}

// Native close (Escape, backdrop): only propagate when the parent has not
// already closed the dialog through cancel().
function onClose() {
  if (props.open) {
    emit("cancel");
  }
}
</script>
