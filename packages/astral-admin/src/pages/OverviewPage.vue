<script setup lang="ts">
import { computed } from "vue";
import { api } from "../api";
import ErrorBanner from "../components/ErrorBanner.vue";
import KpiCard from "../components/KpiCard.vue";
import { daysAgo, formatNumber } from "../format";
import { useLoad } from "../useLoad";

const stats = useLoad(() => api.stats(daysAgo(29)));
const groups = useLoad(() => api.reportGroups(daysAgo(7)));
const summary = useLoad(() => api.installsSummary());
const health = useLoad(() => api.health());

const sum = (kind: string, since: string) =>
  stats.data.value
    ? formatNumber(stats.data.value.by_day.filter((r) => r.kind === kind && r.day >= since).reduce((a, r) => a + r.hits, 0))
    : null;
const down7 = computed(() => sum("download", daysAgo(6)));
const down30 = computed(() => sum("download", daysAgo(29)));
const checks30 = computed(() => sum("check", daysAgo(29)));
const active = computed(() => (summary.data.value ? formatNumber(summary.data.value.active_30d) : null));
const openGroups = computed(() =>
  groups.data.value ? `${groups.data.value.groups.length}${groups.data.value.truncated ? "+" : ""}` : null,
);
const services = computed(() => {
  const c = health.data.value?.checks;
  return c ? `${c.filter((x) => x.ok).length} up / ${c.filter((x) => !x.ok).length} down` : null;
});
const errors = computed(() => [stats, groups, summary, health].map((l) => l.error.value).filter((e) => e !== null));
function retryAll() {
  void Promise.all([stats.reload(), groups.reload(), summary.reload(), health.reload()]);
}
</script>

<template>
  <h1>Overview</h1>
  <ErrorBanner :error="errors[0] ?? null" @retry="retryAll" />
  <div class="grid">
    <KpiCard label="Downloads, last 7 days" :value="down7" />
    <KpiCard label="Downloads, last 30 days" :value="down30" />
    <KpiCard label="Update checks, last 30 days" :value="checks30" />
    <KpiCard label="Active installs, 30 days" :value="active" />
    <KpiCard label="Error groups, last 7 days" :value="openGroups" />
    <KpiCard label="Services" :value="services" />
  </div>
</template>
