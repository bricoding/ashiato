/** Sets a custom state through `ElementInternals.states` and mirrors it as a `data-state-<name>` attribute. */
export function setState(internals: ElementInternals, el: Element, name: string, on: boolean): void {
  try {
    if (on) internals.states.add(name);
    else internals.states.delete(name);
  } catch {
    // Browsers without CustomStateSet still get the attribute.
  }

  el.toggleAttribute(`data-state-${name}`, on);
}
