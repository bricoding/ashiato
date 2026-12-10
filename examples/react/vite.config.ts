import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
// The grocery example's passkey server, reused as is (ASHIATO_GROCERY_ENROL_CODE fixes its enrolment code for tests).
import { webauthn } from "@ashiato/example-grocery/passkey";

export default defineConfig({
  plugins: [react(), webauthn()],
  server: { port: Number(process.env.ASHIATO_REACT_PORT ?? 4186) },
});
