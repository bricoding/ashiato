<script setup lang="ts">
// The grocery story in Vue. The ashi-* elements are plain tags (vite.config.ts marks them as custom
// elements): attributes as attributes, events with @. No component wraps them.
import { computed, ref } from "vue";
import { cart } from "./cart.ts";
import { CATALOG, createPasskey, money } from "@ashiato/example-shared/site";

const props = defineProps<{ run: () => Promise<unknown> }>();
const heard = ref<string[]>([]);
const code = ref("");
const status = ref("Create a passkey to confirm orders. The code is printed in the dev server's terminal.");
const ran = ref(false);

// Framework-only state: it re-renders every line without touching the ledger.
const unitPrices = ref(false);
const total = computed(() => cart.lines.reduce((t, l) => t + CATALOG[l.sku]!.price * l.qty, 0));
const product = (sku: string) => CATALOG[sku]!;

function start() {
  if (ran.value) return;
  ran.value = true;
  void props.run();
}

async function enrol() {
  status.value = "Creating a passkey…";
  status.value = await createPasskey(code.value.trim());
}
</script>

<template>
  <main>
    <h1>Fresh Market · Vue</h1>
    <!-- aria-disabled, not disabled: a disabled button would drop the person's focus to the body. -->
    <p><button id="run" type="button" :aria-disabled="ran" @click="start">Run the agent</button></p>
    <ashi-presence scope="your cart"></ashi-presence>

    <section aria-labelledby="cart-heading">
      <h2 id="cart-heading">Your cart</h2>
      <p>
        <label><input v-model="unitPrices" type="checkbox" /> Show unit prices</label>
      </p>
      <ul id="cart-list">
        <li v-if="cart.lines.length === 0" class="empty">Your cart is empty.</li>
        <li v-for="l in cart.lines" :key="l.sku">
          <ashi-mark :target="`line-${l.sku}`">
            <div class="line">
              <span class="line-name">{{ product(l.sku).name }}</span>
              <span class="line-meta"
                >{{ l.qty }} × {{ product(l.sku).unit
                }}<template v-if="unitPrices"> · {{ money(product(l.sku).price) }} each</template></span
              >
              <span class="line-price">{{ money(product(l.sku).price * l.qty) }}</span>
            </div>
          </ashi-mark>
        </li>
      </ul>
      <p>Total <span id="cart-total">{{ money(total) }}</span></p>
    </section>

    <ashi-review surface="site" confirm="gate"></ashi-review>

    <section aria-labelledby="passkey-heading">
      <h2 id="passkey-heading">Checkout</h2>
      <p>
        <label>Enrolment code <input v-model="code" autocomplete="off" spellcheck="false" size="10" /></label>
        {{ " " }}<button type="button" @click="enrol">Create a passkey</button> {{ " "
        }}<span id="passkey-status">{{ status }}</span>
      </p>
      <ashi-confirm id="gate"></ashi-confirm>
    </section>

    <section aria-labelledby="sr-heading">
      <h2 id="sr-heading">What a screen reader heard</h2>
      <ol id="sr-log">
        <li v-for="(h, i) in heard" :key="i">“{{ h }}”</li>
      </ol>
    </section>
    <ashi-announcer @ashi-announce="(e: CustomEvent<string>) => heard.push(e.detail)"></ashi-announcer>
  </main>
</template>
