---
"@ashiato/core": minor
"@ashiato/webmcp": minor
---

An undo can now refuse instead of overwriting a change the person made after the agent. A handler sets `current(record)`, the live value of the target in the shape of `record.after`; `revert` and `revertAll` refuse when it differs. `wrapTool` takes `current` too, and warns once when a reversible tool has neither `current` nor `canRevert`.
