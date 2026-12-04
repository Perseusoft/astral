import { createRouter, createWebHistory } from "vue-router";

export function makeRouter(history = createWebHistory("/admin/")) {
  return createRouter({
    history,
    routes: [
      { path: "/", name: "overview", component: () => import("./pages/OverviewPage.vue"), meta: { title: "Overview" } },
      { path: "/downloads", name: "downloads", component: () => import("./pages/DownloadsPage.vue"), meta: { title: "Downloads" } },
      { path: "/errors", name: "errors", component: () => import("./pages/ErrorsPage.vue"), meta: { title: "Errors" } },
      { path: "/installs", name: "installs", component: () => import("./pages/InstallsPage.vue"), meta: { title: "Installs" } },
      { path: "/services", name: "services", component: () => import("./pages/ServicesPage.vue"), meta: { title: "Services" } },
      { path: "/:pathMatch(.*)*", redirect: "/" },
    ],
  });
}
