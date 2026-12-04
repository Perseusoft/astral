<script setup lang="ts">
import Button from "primevue/button";
import Message from "primevue/message";
import type { ApiError } from "../api";

const props = defineProps<{ error: ApiError | null }>();
defineEmits<{ retry: [] }>();
const reloadPage = () => window.location.reload();
</script>

<template>
  <Message v-if="props.error" severity="error" role="alert" class="banner">
    <div class="row">
      <span>{{ props.error.message }}</span>
      <Button
        v-if="props.error.kind === 'session'"
        label="Reload page"
        icon="pi pi-refresh"
        size="small"
        @click="reloadPage"
      />
      <Button
        v-else-if="props.error.kind === 'other'"
        label="Retry"
        icon="pi pi-refresh"
        size="small"
        @click="$emit('retry')"
      />
    </div>
  </Message>
</template>

<style scoped>
.banner { margin-bottom: 1rem; }
.row { display: flex; gap: 1rem; align-items: center; flex-wrap: wrap; }
</style>
