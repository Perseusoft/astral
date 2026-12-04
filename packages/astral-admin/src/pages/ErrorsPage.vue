<script setup lang="ts">
import Button from "primevue/button";
import Column from "primevue/column";
import DataTable from "primevue/datatable";
import Drawer from "primevue/drawer";
import Select from "primevue/select";
import { computed, ref, watch } from "vue";
import { api, type ReportGroup } from "../api";
import ErrorBanner from "../components/ErrorBanner.vue";
import { daysAgo, formatTs } from "../format";
import { newIssueUrl, searchIssuesUrl } from "../issue";
import { useLoad } from "../useLoad";

const kinds = ["all", "crash", "abnormal_exit", "error", "mcp", "manual"];
const kind = ref("all");
const sinceOptions = [
  { label: "Last 7 days", days: 7 },
  { label: "Last 30 days", days: 30 },
  { label: "Last 90 days", days: 90 },
];
const days = ref(30);

const load = useLoad(() => api.reportGroups(daysAgo(days.value), kind.value === "all" ? undefined : kind.value, 200));
watch([kind, days], () => void load.reload());

const open = ref(false);
const current = ref<ReportGroup | null>(null);
const detail = useLoad(() => api.report(current.value?.sample_id ?? ""), false);
function show(g: ReportGroup) {
  current.value = g;
  open.value = true;
  void detail.reload();
}
const scalars = computed(() =>
  Object.entries(detail.data.value ?? {}).filter(([, v]) => v === null || typeof v !== "object"),
);
const json = computed(() => JSON.stringify(detail.data.value, null, 2));
const versions = (g: ReportGroup) => g.versions.map((v) => `${v.version} (${v.count})`).join(", ");
const systems = (g: ReportGroup) => g.os.map((o) => `${o.os} (${o.count})`).join(", ");
</script>

<template>
  <h1>Errors</h1>
  <div class="toolbar">
    <label for="kind">Kind</label>
    <Select v-model="kind" input-id="kind" :options="kinds" />
    <label for="since">Period</label>
    <Select v-model="days" input-id="since" :options="sinceOptions" option-label="label" option-value="days" />
    <Button label="Refresh" icon="pi pi-refresh" severity="secondary" size="small" @click="load.reload" />
  </div>
  <ErrorBanner :error="load.error.value" @retry="load.reload" />
  <p v-if="load.data.value?.truncated" role="status">The list was truncated: narrow the period or the kind.</p>

  <DataTable
    :value="load.data.value?.groups ?? []" :loading="load.loading.value" size="small" striped-rows
    selection-mode="single" data-key="fingerprint" @row-click="show($event.data)"
  >
    <Column field="kind" header="Kind" sortable />
    <Column field="title" header="Title" />
    <Column field="count" header="Reports" sortable />
    <Column field="installs" header="Installs" sortable />
    <Column header="Versions"><template #body="{ data }">{{ versions(data) }}</template></Column>
    <Column header="OS"><template #body="{ data }">{{ systems(data) }}</template></Column>
    <Column field="last_ts" header="Last seen" sortable><template #body="{ data }">{{ formatTs(data.last_ts) }}</template></Column>
    <template #empty>No error groups for this filter.</template>
  </DataTable>

  <Drawer v-model:visible="open" position="right" header="Error group" style="width: min(42rem, 100vw)">
    <template v-if="current">
      <p><strong>{{ current.title }}</strong></p>
      <p>
        <code>{{ current.fingerprint }}</code><br />
        {{ current.count }} reports, {{ current.installs }} installs, first {{ formatTs(current.first_ts) }}, last {{ formatTs(current.last_ts) }}
      </p>
      <div class="toolbar">
        <a :href="newIssueUrl(current)" target="_blank" rel="noopener noreferrer">
          <Button label="Create GitHub issue" icon="pi pi-github" as="span" />
        </a>
        <a :href="searchIssuesUrl(current.fingerprint)" target="_blank" rel="noopener noreferrer">
          <Button label="Search issues" icon="pi pi-search" severity="secondary" as="span" />
        </a>
      </div>
      <h2>Sample report</h2>
      <ErrorBanner :error="detail.error.value" @retry="detail.reload" />
      <table v-if="detail.data.value" aria-label="Report fields">
        <tr v-for="[k, v] in scalars" :key="k"><th scope="row">{{ k }}</th><td>{{ v === null ? "null" : v }}</td></tr>
      </table>
      <pre v-if="detail.data.value" aria-label="Report JSON">{{ json }}</pre>
    </template>
  </Drawer>
</template>

<style scoped>
th { text-align: left; padding-right: 1rem; font-weight: 600; vertical-align: top; }
a { text-decoration: none; }
</style>
