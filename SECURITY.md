# Security policy

## Reporting a vulnerability

Please report it privately through GitHub: open the repository's **Security** tab, choose **Report a vulnerability**, and describe the problem. Please don't open a public issue for it.

Include what you found, the package and version, and steps to reproduce it. This is a personal open-source project, so I can't promise a response time, but I will read every report and say what I plan to do.

## What's in scope

- The three published packages: `@ashiato/core`, `@ashiato/elements` and `@ashiato/webmcp`.
- Bugs that let an agent do what the rules forbid: confirm an action, lower a site's risk setting, or hide a change from the review panel.

The code in `examples/` is demo code and is out of scope. So are the packages that aren't published (`remote`, `mcp-app`, `history`, `verify`, `verify-sr`).

## Supported versions

Only the latest 0.x release gets fixes.

## What Ashiato does not do

Ashiato's ledger runs in the page. Script running in that page can fake anything on the client. A site that needs a real gate for an irreversible action must check the proof on its own server before it carries the action out. Ashiato doesn't provide that check.
