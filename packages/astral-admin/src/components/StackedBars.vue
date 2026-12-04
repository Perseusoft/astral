<script setup lang="ts">
import { computed } from "vue";

/** Daily stacked bars in plain CSS: one bar per day, one segment per series. */
const props = defineProps<{
  days: { day: string; parts: Record<string, number> }[];
  series: { key: string; label: string; color: string }[];
}>();

const max = computed(() => Math.max(1, ...props.days.map((d) => Object.values(d.parts).reduce((a, b) => a + b, 0))));
const title = (d: { day: string; parts: Record<string, number> }) =>
  `${d.day}: ` + props.series.map((s) => `${s.label} ${d.parts[s.key] ?? 0}`).join(", ");
</script>

<template>
  <div>
    <div class="legend">
      <span v-for="s in props.series" :key="s.key"><i :style="{ background: s.color }" />{{ s.label }}</span>
    </div>
    <div class="bars" role="img" :aria-label="`Daily chart, ${props.days.length} days`">
      <div v-for="d in props.days" :key="d.day" class="col" :title="title(d)">
        <div class="stack">
          <div
            v-for="s in props.series"
            :key="s.key"
            :style="{ height: `${((d.parts[s.key] ?? 0) / max) * 100}%`, background: s.color }"
          />
        </div>
        <span class="day">{{ d.day.slice(5) }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.legend { display: flex; gap: 1rem; flex-wrap: wrap; font-size: 0.85rem; margin-bottom: 0.5rem; }
.legend i { display: inline-block; width: 0.7rem; height: 0.7rem; margin-right: 0.3rem; border-radius: 2px; }
.bars { display: flex; align-items: flex-end; gap: 2px; height: 200px; overflow-x: auto; }
.col { flex: 1 0 14px; height: 100%; display: flex; flex-direction: column; justify-content: flex-end; }
.stack { flex: 1; display: flex; flex-direction: column-reverse; }
.day { font-size: 0.6rem; text-align: center; opacity: 0.6; writing-mode: vertical-rl; height: 2.2rem; align-self: center; }
</style>
