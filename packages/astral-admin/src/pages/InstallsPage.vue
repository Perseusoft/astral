<script setup lang="ts">
import Button from "primevue/button";
import Column from "primevue/column";
import DataTable from "primevue/datatable";
import SelectButton from "primevue/selectbutton";
import { useConfirm } from "primevue/useconfirm";
import { useToast } from "primevue/usetoast";
import { onMounted, ref, watch } from "vue";
import { ApiError, api, type InstallItem, type InstallStatus } from "../api";
import ErrorBanner from "../components/ErrorBanner.vue";
import KpiCard from "../components/KpiCard.vue";
import { formatNumber, formatTs } from "../format";
import { useLoad } from "../useLoad";

const confirm = useConfirm();
const toast = useToast();
const summary = useLoad(() => api.installsSummary());

const status = ref<InstallStatus>("active");
const items = ref<InstallItem[]>([]);
const cursor = ref<string | null>(null);
const error = ref<ApiError | null>(null);
const loading = ref(false);

async function fetchPage(reset: boolean) {
  loading.value = true;
  try {
    const page = await api.installs(status.value, 50, reset ? null : cursor.value);
    items.value = reset ? page.items : [...items.value, ...page.items];
    cursor.value = page.next_cursor;
    error.value = null;
  } catch (e) {
    error.value = e instanceof ApiError ? e : new ApiError(String(e), "other", 0);
  } finally {
    loading.value = false;
  }
}
onMounted(() => void fetchPage(true));
watch(status, () => void fetchPage(true));

function fail(e: unknown) {
  toast.add({ severity: "error", summary: e instanceof Error ? e.message : String(e), life: 6000 });
}
function revoke(i: InstallItem) {
  confirm.require({
    header: "Revoke install",
    message: `Revoke ${i.install_id}? It loses the free tier and cannot enrol again with the same key.`,
    icon: "pi pi-exclamation-triangle",
    acceptLabel: "Revoke",
    rejectLabel: "Cancel",
    acceptProps: { severity: "danger" },
    accept: async () => {
      try {
        await api.revokeInstall(i.install_id, "revoked from the admin panel");
        await Promise.all([fetchPage(true), summary.reload()]);
      } catch (e) {
        fail(e);
      }
    },
  });
}
async function restore(i: InstallItem) {
  try {
    await api.restoreInstall(i.install_id);
    await Promise.all([fetchPage(true), summary.reload()]);
  } catch (e) {
    fail(e);
  }
}
const options = [
  { label: "Active", value: "active" },
  { label: "Revoked", value: "revoked" },
  { label: "All", value: "all" },
];
</script>

<template>
  <h1>Installs</h1>
  <ErrorBanner :error="summary.error.value" @retry="summary.reload" />
  <div v-if="summary.data.value" class="grid">
    <KpiCard label="Total" :value="formatNumber(summary.data.value.total)" />
    <KpiCard label="Active, 7 days" :value="formatNumber(summary.data.value.active_7d)" />
    <KpiCard label="Active, 30 days" :value="formatNumber(summary.data.value.active_30d)" />
    <KpiCard label="Revoked" :value="formatNumber(summary.data.value.revoked)" />
  </div>
  <div v-if="summary.data.value" class="two">
    <DataTable :value="summary.data.value.by_version" size="small" striped-rows>
      <Column field="version" header="App version" />
      <Column field="active_30d" header="Active, 30 days" />
    </DataTable>
    <DataTable :value="summary.data.value.by_os" size="small" striped-rows>
      <Column field="os" header="OS" />
      <Column field="active_30d" header="Active, 30 days" />
    </DataTable>
  </div>

  <h2>Installs</h2>
  <div class="toolbar">
    <SelectButton v-model="status" :options="options" option-label="label" option-value="value" :allow-empty="false" aria-label="Status filter" />
  </div>
  <ErrorBanner :error="error" @retry="() => fetchPage(true)" />
  <DataTable :value="items" :loading="loading" size="small" striped-rows data-key="install_id">
    <Column field="install_id" header="Install" />
    <Column field="app_version" header="Version" />
    <Column field="os" header="OS" />
    <Column header="Created"><template #body="{ data }">{{ formatTs(data.created_at) }}</template></Column>
    <Column header="Last seen"><template #body="{ data }">{{ formatTs(data.last_seen_at) }}</template></Column>
    <Column header="Status"><template #body="{ data }">{{ data.revoked ? "revoked" : "active" }}</template></Column>
    <Column header="Action">
      <template #body="{ data }">
        <Button v-if="data.revoked" label="Restore" size="small" severity="secondary" :aria-label="`Restore ${data.install_id}`" @click="restore(data)" />
        <Button v-else label="Revoke" size="small" severity="danger" :aria-label="`Revoke ${data.install_id}`" @click="revoke(data)" />
      </template>
    </Column>
    <template #empty>No installs for this filter.</template>
  </DataTable>
  <div class="toolbar" style="margin-top: 1rem">
    <Button v-if="cursor" label="Load more" severity="secondary" :loading="loading" @click="fetchPage(false)" />
  </div>
</template>
