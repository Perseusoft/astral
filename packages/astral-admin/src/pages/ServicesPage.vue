<script setup lang="ts">
import Button from "primevue/button";
import Column from "primevue/column";
import DataTable from "primevue/datatable";
import Tag from "primevue/tag";
import { api } from "../api";
import ErrorBanner from "../components/ErrorBanner.vue";
import { formatTs } from "../format";
import { useLoad } from "../useLoad";

const load = useLoad(() => api.health());
</script>

<template>
  <h1>Services</h1>
  <div class="toolbar">
    <Button label="Refresh" icon="pi pi-refresh" size="small" :loading="load.loading.value" @click="load.reload" />
    <span v-if="load.data.value">Checked {{ formatTs(load.data.value.ts) }} UTC</span>
  </div>
  <ErrorBanner :error="load.error.value" @retry="load.reload" />
  <DataTable :value="load.data.value?.checks ?? []" :loading="load.loading.value" size="small" striped-rows>
    <Column field="name" header="Service" />
    <Column header="State"><template #body="{ data }"><Tag :severity="data.ok ? 'success' : 'danger'" :value="data.ok ? 'up' : 'down'" /></template></Column>
    <Column field="status" header="HTTP" />
    <Column header="Time"><template #body="{ data }">{{ data.ms }} ms</template></Column>
    <Column field="url" header="URL" />
    <Column field="detail" header="Detail" />
  </DataTable>
</template>
