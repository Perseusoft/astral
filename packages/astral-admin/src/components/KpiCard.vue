<script setup lang="ts">
import Card from "primevue/card";
defineProps<{ label: string; value: string | number | null; hint?: string }>();
</script>

<template>
  <Card class="kpi">
    <template #content>
      <div class="label">{{ label }}</div>
      <div class="value" :aria-label="`${label}: ${value ?? 'unavailable'}`">{{ value ?? "-" }}</div>
      <div v-if="hint" class="hint">{{ hint }}</div>
    </template>
  </Card>
</template>

<style scoped>
.label { font-size: 0.85rem; opacity: 0.7; }
.value { font-size: 1.9rem; font-weight: 600; line-height: 1.3; }
.hint { font-size: 0.8rem; opacity: 0.6; }
</style>
