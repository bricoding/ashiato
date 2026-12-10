import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";
// The grocery example's passkey server, reused as is (ASHIATO_GROCERY_ENROL_CODE fixes its enrolment code for tests).
import { webauthn } from "@ashiato/example-grocery/passkey";

export default defineConfig({
  plugins: [
    // The one piece of framework config: ashi-* tags are native custom elements, not Vue components.
    vue({ template: { compilerOptions: { isCustomElement: (tag) => tag.startsWith("ashi-") } } }),
    webauthn(),
  ],
  server: { port: Number(process.env.ASHIATO_VUE_PORT ?? 4187) },
});
