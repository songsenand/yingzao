# User documentation (English)

[中文](../../user/README.md) | English

This is the English entry point for 0.2.2-preview.1. It covers the complete user surface: install, scope, limits, workflow, verification, configuration, troubleshooting and advanced usage. The Agent reference is [docs/llm/](../../llm/README.md).

## Read in this order

0. [0.2.2-preview.1 release notes](preview.md) — what this release does and what it does not.
1. [Install and first run](install.md) — install the plugin, prepare OpenSCAD, start a session.
2. [What it is, and what it is not](what-is-yingzao.md) — set the right expectation.
3. [From description to delivery](workflow.md) — the full loop and the decisions you own.
4. [Panel and viewport](panel.md) — the current right-hand panel, its entries and viewport tools.
5. [Verification](verification.md) — what each of the five layers answers, and how to read the reports.
6. [Limits](limits.md) — what it cannot do, and why.
7. [Configuration](configuration.md) — the common environment variables.
8. [Troubleshooting](troubleshooting.md) — common symptoms.
9. [Advanced usage](advanced.md) — extra Python packages, GLB sidecar, import, multi-project.

## What this does not cover

- **No tool lists in the main flow.** Tools are the agent's choice, not yours; you choose outcomes. Release notes, the standard-parts entry and operations that need exact reproduction may cite the necessary tool names and fields.
- **Examples are Chinese-only.** The prompt examples in `docs/user/examples/` are maintained in Chinese; they are not mirrored because examples age quickly. Links from this guide label them "(Chinese)".
- **No engine internals and no JSON dumps.** Field and JSON details live in `docs/llm/` and `dsh-cad-harness/docs/TOOL-CONTRACTS.md`; when needed, show only a minimal snippet in an operation example.
- **No “certified” promise.** Tools give numbers and counterexamples; the acceptance judgement stays with you.

## The three words

- **Version**: every generation or edit is an immutable version; browse, compare, pin.
- **Panel**: the 3D viewport on the right; orbit, measure, mark problems, replay motion. For the current entries, see [Panel and viewport](panel.md).
- **Report**: the result of one check. It can say “excluded”, “difficult”, “not excluded”, or “not evaluated” — **not evaluated is not a pass**.
