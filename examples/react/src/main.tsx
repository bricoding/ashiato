import "@ashiato/elements/tokens.css";
import "./style.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { store } from "./cart.ts";
import { startSite } from "@ashiato/example-shared/site";

// connect() runs once, at startup, before React renders anything.
const site = startSite(store);

window.ashiatoExample = {
  run: site.run,
  records: () => site.ledger.export(),
  call: site.call,
};

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App run={site.run} />
  </StrictMode>,
);
