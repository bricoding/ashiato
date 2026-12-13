// The fixture page: no Ledger here. Every element binds to the server's ledger for this session.
import { connect } from "@ashiato/elements";
import { remoteLedger } from "../src/client.js";
import type { RemoteLedger } from "../src/client.js";

declare global {
  interface Window {
    fixture: { remote: RemoteLedger; ready: Promise<void> };
  }
}

// Start (or keep) this browser's session first: the cookie picks the server ledger.
const session = fetch("/fixture/session", { method: "POST", credentials: "same-origin" });

const ready = session.then(async () => {
  const remote = remoteLedger("/ashiato");
  connect(remote);
  window.fixture.remote = remote;
  await remote.ready;
});

window.fixture = { remote: null!, ready };
