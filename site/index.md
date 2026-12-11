---
layout: home
hero:
  name: Ashiato
  text: Undo and provenance for what an AI agent did on your site.
  tagline: Every change an agent makes is recorded with who made it and how to take it back. The person sees the changes marked in place, reviews them in one panel and undoes any of them. What can't be undone waits for them.
  actions:
    - theme: brand
      text: Get started
      link: /getting-started
    - theme: alt
      text: Try the demo
      link: /demo/
      target: _self
    - theme: alt
      text: Core API
      link: /reference/api
    - theme: alt
      text: Examples
      link: /examples
features:
  - title: Reversible changes never prompt
    details: The agent applies them at once and the person can undo them. Asking about everything teaches people to stop reading the questions.
  - title: No before means not reversible
    details: If your site can't say what the state was before, the change is held for the person instead of applied.
  - title: Agents can't confirm
    details: Held actions wait as pending. Confirming needs a proof your server accepts, and the agent is never given one. Your site sets each action's risk, and a call can't lower it.
  - title: Three elements for your page
    details: ashi-mark marks a change in place, ashi-review lists the run with Undo, and ashi-announcer speaks one summary. They are framework-free, read only --ashi-* tokens and show provenance by shape and text, never colour alone.
---

<div class="demo-video">

## See it in 30 seconds

<video src="/demo.webm" poster="/demo-poster.png" controls muted loop playsinline preload="metadata" aria-describedby="demo-video-text" style="width:100%;max-width:960px;border:1px solid var(--vp-c-divider);border-radius:10px"></video>

<p id="demo-video-text">A person asks their assistant to tidy a small CRM's pipeline. Every change is marked in place, the follow-up email waits for the person, and any change can be undone from one panel. Then the same run without Ashiato: everything changes and the emails go out at once. <a href="/ashiato/demo/" target="_self">Try it yourself</a>.</p>

</div>
