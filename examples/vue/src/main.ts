import "@ashiato/elements/tokens.css";
import "./style.css";
import { createApp } from "vue";
import App from "./App.vue";
import { store } from "./cart.ts";
import { startSite } from "@ashiato/example-shared/site";

// connect() runs once, at startup, before Vue mounts anything.
const site = startSite(store);

window.ashiatoExample = {
  run: site.run,
  records: () => site.ledger.export(),
  call: site.call,
};

createApp(App, { run: site.run }).mount("#app");
