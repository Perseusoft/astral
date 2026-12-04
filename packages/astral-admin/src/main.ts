import Aura from "@primeuix/themes/aura";
import "primeicons/primeicons.css";
import PrimeVue from "primevue/config";
import ConfirmationService from "primevue/confirmationservice";
import ToastService from "primevue/toastservice";
import { createApp } from "vue";
import App from "./App.vue";
import { makeRouter } from "./router";
import "./style.css";

createApp(App)
  .use(PrimeVue, { theme: { preset: Aura, options: { darkModeSelector: "system" } } })
  .use(ConfirmationService)
  .use(ToastService)
  .use(makeRouter())
  .mount("#app");
