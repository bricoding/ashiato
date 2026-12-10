import { defineConfig } from "vite";
import { webauthn } from "./server/webauthn.ts";

// The passkey gate's server side runs as dev-server middleware (see server/webauthn.ts).
export default defineConfig({
  plugins: [webauthn()],
});
