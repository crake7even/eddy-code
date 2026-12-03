---
'eddy-code': patch
---

Make the TUI resilient to render failures. Every screen region is now clipped to the terminal width, so no component can overflow a narrow terminal. If a render still fails, the error is written to the log and the UI restarts instead of freezing silently; if renders keep failing, Eddy Code restores the terminal and exits with a hint to continue the session with `eddy -C`. Approval requests and their outcomes are now logged too.
