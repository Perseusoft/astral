<script setup lang="ts">
import Column from "primevue/column";
import DataTable from "primevue/datatable";
import DatePicker from "primevue/datepicker";
import { computed, ref, watch } from "vue";
import { api, type StatKind } from "../api";
import ErrorBanner from "../components/ErrorBanner.vue";
import StackedBars from "../components/StackedBars.vue";
import { daysAgo, formatNumber, isoDay } from "../format";
import { useLoad } from "../useLoad";

const KINDS: StatKind[] = ["download", "update", "check", "manifest"];
const COLORS: Record<StatKind, string> = { download: "#3b82f6", update: "#10b981", check: "#f59e0b", manifest: "#a855f7" };
const series = KINDS.map((k) => ({ key: k, label: k, color: COLORS[k] }));

const toLocal = (iso: string) => new Date(`${iso}T12:00:00`);
const range = ref<(Date | null)[]>([toLocal(daysAgo(29)), toLocal(daysAgo(0))]);
const localDay = (d: Date) => isoDay(new Date(d.getTime() - d.getTimezoneOffset() * 60_000));

const load = useLoad(() => {
  const [a, b] = range.value;
  return api.stats(a ? localDay(a) : undefined, b ? localDay(b) : a ? localDay(a) : undefined);
});
// Reload once both ends of the range are picked.
watch(range, (r) => {
  if (r[0] && r[1]) void load.reload();
});

function pivot<T extends { kind: StatKind; hits: number }>(rows: T[], key: (r: T) => string) {
  const m = new Map<string, Record<string, number>>();
  for (const r of rows) {
    const k = key(r);
    m.set(k, { ...(m.get(k) ?? {}), [r.kind]: (m.get(k)?.[r.kind] ?? 0) + r.hits });
  }
  return [...m.entries()].map(([name, parts]) => ({ name, ...parts, total: Object.values(parts).reduce((a, b) => a + b, 0) }));
}
const platforms = computed(() => pivot(load.data.value?.by_platform ?? [], (r) => r.platform).sort((a, b) => b.total - a.total));
const versions = computed(() => pivot(load.data.value?.by_version ?? [], (r) => r.version)); // already semver-sorted by the server
const days = computed(() =>
  pivot(load.data.value?.by_day ?? [], (r) => r.day)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((d) => ({ day: d.name, parts: d as unknown as Record<string, number> })),
);
const n = (v: unknown) => formatNumber(typeof v === "number" ? v : 0);
</script>

<template>
  <h1>Downloads</h1>
  <div class="toolbar">
    <label for="range">Date range</label>
    <DatePicker v-model="range" input-id="range" selection-mode="range" date-format="yy-mm-dd" show-icon :max-date="new Date()" />
  </div>
  <ErrorBanner :error="load.error.value" @retry="load.reload" />

  <h2>Per day</h2>
  <StackedBars :days="days" :series="series" />

  <div class="two">
    <div>
      <h2>By platform</h2>
      <DataTable :value="platforms" :loading="load.loading.value" size="small" striped-rows>
        <Column field="name" header="Platform" />
        <Column v-for="k in KINDS" :key="k" :field="k" :header="k"><template #body="{ data }">{{ n(data[k]) }}</template></Column>
      </DataTable>
    </div>
    <div>
      <h2>By version</h2>
      <DataTable :value="versions" :loading="load.loading.value" size="small" striped-rows>
        <Column field="name" header="Version" />
        <Column v-for="k in KINDS" :key="k" :field="k" :header="k"><template #body="{ data }">{{ n(data[k]) }}</template></Column>
      </DataTable>
    </div>
  </div>
</template>
