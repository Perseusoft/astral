<script setup lang="ts">
import ConfirmDialog from "primevue/confirmdialog";
import Toast from "primevue/toast";
</script>

<template>
  <div class="layout">
    <nav class="nav" aria-label="Sections">
      <span class="brand">Astral admin</span>
      <RouterLink to="/">Overview</RouterLink>
      <RouterLink to="/downloads">Downloads</RouterLink>
      <RouterLink to="/errors">Errors</RouterLink>
      <RouterLink to="/installs">Installs</RouterLink>
      <RouterLink to="/services">Services</RouterLink>
    </nav>
    <main><RouterView /></main>
    <ConfirmDialog />
    <Toast />
  </div>
</template>
