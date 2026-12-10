/**
 * "Show pieces": a demo aid for this example only. NOT part of Ashiato.
 * Adds a checkbox (and `?annotate`) that toggles `data-annotate` on <html>; src/annotate.css does the rest.
 * main.ts knows nothing about it: remove the <link> and <script> in index.html and it's gone.
 */
const bar = document.querySelector(".demo-bar");
const demo = document.getElementById("demo");

if (bar && demo) {
  const label = document.createElement("label");
  label.className = "toggle";
  label.innerHTML = `<input type="checkbox"> Show pieces`;
  const box = label.querySelector("input")!;
  bar.append(label);

  const key = document.createElement("p");
  key.className = "anno-key";
  key.setAttribute("aria-hidden", "true");
  key.innerHTML = `<span class="pkg">from the packages</span><span class="sim">simulated (a scripted agent, no model behind it)</span>`;
  demo.before(key);

  const set = (on: boolean) => {
    document.documentElement.toggleAttribute("data-annotate", on);
    box.checked = on;
  };

  box.addEventListener("change", () => set(box.checked));
  set(new URLSearchParams(location.search).has("annotate"));
}
