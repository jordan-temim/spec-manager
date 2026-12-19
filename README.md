# Spec Manager

<p align="center">
  <a href="https://github.com/jordan-temim/spec-manager/actions/workflows/check.yml"><img src="https://github.com/jordan-temim/spec-manager/actions/workflows/check.yml/badge.svg" alt="Check" /></a>
  <a href="https://github.com/jordan-temim/spec-manager/tags"><img src="https://img.shields.io/github/v/tag/jordan-temim/spec-manager?sort=semver&label=version" alt="Latest version" /></a>
  <a href="https://github.com/jordan-temim/spec-manager/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="License" /></a>
</p>
<p align="center">
  <a href="https://code.claude.com/docs/en/plugins"><img src="https://img.shields.io/badge/Claude%20Code-2.1.309%2B-d97757" alt="Claude Code 2.1.309+" /></a>
  <a href="https://github.com/Fission-AI/OpenSpec"><img src="https://img.shields.io/badge/for-OpenSpec-6b9b74" alt="For OpenSpec" /></a>
  <a href="#how-it-works"><img src="https://img.shields.io/badge/network-none-brightgreen" alt="No network" /></a>
</p>

**A live [OpenSpec](https://github.com/Fission-AI/OpenSpec) pane for Claude Code**, in the desktop Code tab and the terminal.

> **Claude Code only.** Spec Manager is a pane drawn by Claude Code (desktop Code tab and terminal). Added from claude.ai or Cowork, it shows nothing there.
While you work with Claude on OpenSpec changes, it answers at a glance:

- **Where is each change in its cycle?** A stepper over OpenSpec's own steps: `proposal › specs › design › tasks › apply › archive`.
- **Who does the next step?** An `AI` or `YOU` tag on each of your changes, and how many of each at the top (`2 [YOU]  1 [AI]`): `AI` when the AI builds something (writes the plan, codes the tasks), `YOU` when the step is yours (review the plan, check before archiving).
- **How far along is it?** Task progress per change and per `tasks.md` section.

It only reads your files and runs `openspec` locally, never `git`: no network request, no telemetry (see [What it runs, reads and sends](#what-it-runs-reads-and-sends)).

## Install

```bash
claude plugin marketplace add jordan-temim/spec-manager
claude plugin install spec-manager@spec-manager --scope user
```

or, inside a terminal Claude Code session, `/plugin install spec-manager --marketplace jordan-temim/spec-manager`. A plugin installed at user scope also loads in the desktop Code tab.

Then start a session in a project with an `openspec/` folder, in the session's folder or a folder above it up to the repository top: the pane opens by itself. Elsewhere, a module deeper in the tree (`packages/x/openspec/`) included, the session start lists only those folders and then runs nothing; `/spec-manager` opens the pane and looks for the modules. It needs Claude Code 2.1.309 or later and the `openspec` CLI (see [Requirements](#requirements)).

## What it looks like

### In the desktop Code tab

With several modules, the session opened at the repository top shows an overview: the modules with changes in progress first, then those with nothing in progress.

<p align="center"><img src="https://github.com/jordan-temim/spec-manager/releases/download/v0.1.0/desktop-overview.png" alt="The overview in the desktop pane: five modules, three changes waiting on you, two on the AI" /></p>

`Open ›` on a module shows its changes: each one with its stepper, its task progress per `tasks.md` section, and the AI's next task. The section under way lists its tasks (✓ done, ◦ to do); `›` opens any other section, `⌄` closes it, for the rest of the session.

<p align="center"><img src="https://github.com/jordan-temim/spec-manager/releases/download/v0.1.0/desktop-module.png" alt="A module in the desktop pane: a change being implemented with its next task waiting on you, and a change the AI is planning" /></p>

### In the terminal

The same two views, drawn in text and docked to the right of the conversation (fullscreen renderer, `/tui fullscreen`).

<p align="center"><img src="https://github.com/jordan-temim/spec-manager/releases/download/v0.1.0/terminal-overview.png" alt="The overview in the terminal pane" /></p>

<p align="center"><img src="https://github.com/jordan-temim/spec-manager/releases/download/v0.1.0/terminal-module.png" alt="A module in the terminal pane" /></p>

Screenshots from a demo repository (a gym management app); the conversation, the sidebar and the project path are blurred.

`? Help`, left of the logo, opens a help page in the pane: the OpenSpec cycle step by step (each number in the colour of who takes the step), what each mark means, and the commands. `← Back` returns to the pane.

## Phases and who does the next step

`AI` builds, `YOU` act: the tag tells what the next step is, not what is happening right now. When the AI stops to ask you something in the conversation, the files do not change and the tag stays `AI`; the pane reads the files only.

| Phase | When | Next step by | Below the stepper |
| --- | --- | --- | --- |
| Planning | a planning document is missing | `AI` | the document to write next |
| Plan to review | every planning document written, no task checked (also while `/openspec-apply-change` works on its first task: the pane moves on once a task is checked) | `YOU` | the plan in a few lines: why, specs (requirements, scenarios), decisions, the open questions written out, task count; on the desktop, a ↗ beside each label (Why, a spec's name, Decisions, Tasks) opens the document it was read from in the Files tab. Under it, every section of `tasks.md`, closed, a line each: `›` opens one on its tasks (an apply whose agents work in parallel may check no box for a while) |
| Implementing | at least one task checked | `AI` | the task count, its Tasks ↗ opening `tasks.md` on the desktop; progress per section, the tasks of the current one, the AI's next task |
| Ready to archive | every task checked | `YOU` | the specs archiving will merge |

A plan to review sums up the change in a few lines before any code is written:

<p align="center"><img src="https://github.com/jordan-temim/spec-manager/releases/download/v0.1.0/desktop-review.png" alt="A plan to review in the desktop pane: why, specs, decisions, two open questions, task count" /></p>

A planning document a change skips (`skip_specs: true` in its `.openspec.yaml`, for a change that modifies no spec) counts as written and reads `– specs` in the stepper.

The tag is inferred from OpenSpec's files alone, with no convention of the pane's own in them: OpenSpec says nothing of who does a task, so while tasks are checked the AI builds. OpenSpec does not record reviews: a checked box means the task was checked, not that someone reviewed it. `/openspec-explore` writes no file, so exploring shows nothing until a change exists.

`SPECS` lists the main specs (`openspec/specs/`) with their requirement count; `ARCHIVED` the three most recent archived changes. Both start closed, their heading and count only: `›` opens one, `⌄` closes it, for the rest of the session.

## Several modules in one repository

A module is any folder holding an `openspec/`, up to 5 levels below the repository top (the nearest `.git` upward), skipping hidden folders, `node_modules`, `dist`, `build`, `target` and `vendor`.

- **Session opened inside a module:** the pane shows that module, with `‹ All modules` to go up.
- **Session opened at the top:** the overview above, one card per module with a line per active change (its name, the stepper as six dots lined up in a column, then its tag). The ones waiting on you on top. `Open ›` opens a module.
- **A single module:** shown directly.

From the prompt:

```
/spec-manager                 # reopens the pane, looking for modules afresh
/spec-manager paiement        # opens a module: folder name, end of its path, or part of it
/spec-manager all             # back to the overview
```

The last module you picked is remembered per repository, across sessions.

## Every change counts as yours

Spec Manager does not run `git`, and so does not tell who made a change: every change of the repository gets a `YOU` / `AI` tag and counts in the totals, yours or a teammate's. OpenSpec records no author, and the pane reads nothing of the history.

## Colours

Each colour means one thing everywhere in the pane, on light and dark themes alike, and the same in [live-review](https://github.com/jordan-temim/live-review): terracotta is Claude at work, blue is you.

| Colour | Means | Where |
| --- | --- | --- |
| Terracotta `#d97757` (Claude's) | the AI | `AI` tag, `▶ AI next`, its task ids and `◦` marks, the current step while the AI holds it |
| Blue `#378ADD` | you | `YOU` tag, `● Waiting on you`, open questions, the current step while you hold it |
| Meadow green `#5fa83a` | the spec: progress against it | filled bars; a card's frame under the pointer; *spec* in the logo (in live-review, a drift from the spec) |
| Grey `#8f8d86` | done | done steps, frames |
| Outlined pale grey | to come | upcoming steps |
| See-through grey `#88878010` | a block | behind frames and module cards, on the desktop |

The logo tells the same story: a step done in grey, one the AI took in terracotta, the one waiting on you in blue, then *spec* in the spec's green.

On the desktop each `YOU` and `AI` tag is a bead in its colour, as the logo's steps are, with the word inside, and a loader runs clockwise round it from noon: its head goes round at a steady pace and draws a line; before the loop closes the tail sets off, gathers speed and wipes the line where it meets the head, which draws the next one from there, so the start creeps round. Each change has its own rhythm. The move waits on that side. Under reduced motion it stays still.

Only the current step is coloured, and a slow light band sweeps across it (off when the system asks for reduced motion).

## Requirements

- Claude Code 2.1.309 or later: the hooks module is split in several files, which older versions do not follow. On an older version, `claude plugin list` shows the plugin as `failed to load` (before 2.1.293, `Hook load failed: … "hooks" … expected record`; up to 2.1.308, `$ is followed only into a function declared in this same file`): run `claude update`.
- The `openspec` CLI on the `PATH` of the process running Claude Code (the pane runs `openspec list` and `openspec status --json`).
  The pane names OpenSpec's skills, the commands `openspec init` installs (`/openspec-propose`, `/openspec-apply-change`…), the only ones OpenSpec 2 installs. A project set up with OpenSpec 1 has them too, next to the older `/opsx:propose`, `/opsx:apply`…, which do the same.
  Installed with a Node version manager (mise, nvm…)? It sets the `PATH` in your interactive shell only, which the desktop app does not load: the pane then says `openspec` was not found. A small wrapper in `~/.local/bin/openspec` (a folder Claude Code's own install puts on the `PATH`) fixes that.

  With [mise](https://mise.jdx.dev), once OpenSpec is a mise tool (`"npm:@fission-ai/openspec" = "latest"` under `[tools]` in `~/.config/mise/config.toml`, then `mise install`):

  ```bash
  #!/usr/bin/env bash
  exec "$HOME/.local/bin/mise" exec -- openspec "$@"
  ```

  With nvm:

  ```bash
  #!/usr/bin/env bash
  for dir in $(ls -d "$HOME"/.nvm/versions/node/*/bin 2>/dev/null | sort -rV); do
    [ -x "$dir/openspec" ] && exec "$dir/node" "$dir/openspec" "$@"
  done
  echo "openspec not found in ~/.nvm" >&2; exit 127
  ```

  Make it executable (`chmod +x ~/.local/bin/openspec`) and restart the session.

## Update and remove

To update to a newer release:

```bash
claude plugin marketplace update spec-manager
claude plugin update spec-manager@spec-manager
```

then start a new session (or restart the app and reopen the conversation): `/reload-plugins` does not always swap a running pane.

To remove it:

```bash
claude plugin uninstall spec-manager@spec-manager
claude plugin marketplace remove spec-manager
```

## Known limits

- **Terminal layout:** the pane docks to the right of the conversation in the fullscreen renderer (from 110 columns wide); in the classic one it sits above the prompt, with less room. Switch with `/tui fullscreen`.
- **Desktop clicks:** while the prompt has the focus, the first click on the pane only gives it the focus; the next one presses.
- **Shared repositories:** the pane reads your working copy, so other people's changes appear once merged and pulled, and count as yours: it does not tell who made a change. "Last activity" comes from file modification times, which a `git pull` resets.

## What it runs, reads and sends

Spec Manager makes **no network request** and sends **nothing** anywhere: no telemetry, no analytics, no remote server. Everything stays on your machine.

**Programs it runs**, in the folder of each OpenSpec module, to read the state of your changes:

| Command | Why |
| --- | --- |
| `openspec list --json` | the active changes and their task counts |
| `openspec status --all --json` | which planning documents each change has |
| `openspec list --specs --sort name --json` | the main specs, for the SPECS block |
| `openspec list --archived --json` | the archived changes, for the ARCHIVED block |

Each `openspec` command runs with `OPENSPEC_TELEMETRY=0` and `DO_NOT_TRACK=1`, which turn off OpenSpec's telemetry and its check for a newer version, so nothing goes out through it either. Each is stopped if it still runs after 15 seconds. It runs nothing else: no `git`, no shell.

> **Check it on your machine.** These variables are added to the environment Claude Code gives the command, and normally that is enough. But what actually runs depends on each computer: a wrapper script or a version manager between Claude Code and OpenSpec (an `openspec` in `~/.local/bin`, `mise exec`, an `[env]` in a mise config…) can set the environment again, and a later OpenSpec could read other settings. It is up to each user to check theirs; turning telemetry off in OpenSpec's own config as well (`openspec config set telemetry.enabled false`) covers the commands you run yourself too.

What `openspec` itself does when it runs is up to the OpenSpec CLI.

**What it reads**, only once `/spec-manager` has been run, and never through a symbolic link: the files under each `openspec/` folder (`tasks.md`, `proposal.md`, `design.md`, the change's specs: their headings and task lines, the first sentence of the proposal's Why, and the open questions listed in design.md), and the folder names and modification times. No name or email: it runs no `git` and reads nothing of the history. The plugin itself does not store or send what it reads, nor write it into the conversation; how Claude Code handles what it displays is covered by [Anthropic's privacy policy](https://www.anthropic.com/legal/privacy).

**What it watches in the session:** nothing from the conversation. Three checks keep it so on every push: `.github/privacy-check.py` fails if the plugin hooks or calls anything beyond its list (no prompts, answers, tool calls, model or network); `.github/commands-check.py` fails if the code runs a command not written out in full in the source or not in the table above, an `openspec` without its telemetry off, or a command without a timeout; and `hooks/privacy.test.tsx` runs a whole session and fails if the plugin reads a file other than an OpenSpec document or runs anything but read-only `openspec`. It reads neither your messages, nor Claude's answers, nor the tool calls Claude makes. Of the session it asks only its folder, to find the repository, and its id, to keep each session's state apart. A `session.end` hook hands the pane's state on across a `/clear` or a resume, and drops it when the session exits. A `session.start` hook only registers the `/spec-manager` command: nothing in the repository is listed, read or run until that command opens the pane, which it does anywhere, and picks a module.

**What it keeps:** the last module you picked in each repository, in Claude Code's plugin storage on your machine.

The same, as a privacy policy: [Privacy](PRIVACY.md).

## How it works

- Finds the modules every 5 minutes; while it has found none, it looks every 15 seconds only where `openspec init` is run (the session's folder and the repository top). Every 15 seconds it fingerprints each module's `openspec/` folder (names and modification times, down to a change's `specs/<capability>/spec.md`; the archive by its folder alone) and runs `openspec` only in a module whose files changed, or that failed; at most 4 modules, and 4 changes in each, at a time. A module whose `openspec` fails shows the error on its own card and view; the others still read. The footer says when it last looked and counts down to the next look, while the pane is shown.
- Stays inside the repository: it follows no symbolic link, neither when looking for modules nor when fingerprinting or reading their files. A module whose `openspec/` or `openspec/changes/` is a symbolic link is neither run nor read, and a change folder that is one is shown from `openspec list` alone. The only files it reads are a change's `proposal.md`, `design.md`, `tasks.md` and `specs/<capability>/spec.md`, found as plain files in the change's own folder: the paths `openspec status` answers are never read.
- The selected module is read in full (`openspec list`, `status`, `list --specs`, `list --archived`); the others light (`list`, `status`), enough for their cards.
- Reads `tasks.md`, `proposal.md`, `design.md` and the change's specs by their structure: headings (`## 1. Section`, `### D1.`, `### Requirement:`, `#### Scenario:`), task lines (`- [ ]`), the first sentence under `## Why`, and the bullets under `## Open Questions`.
- Bars, steppers and dots are SVG on the desktop (exact pixel widths, a light band animated on the current step), and so are the `YOU` / `AI` beads with their loader; the terminal gets a text fallback.

## Development

Versions follow semantic versioning: the last number for fixes (0.3.1), the middle one for new features (0.4.0).

```bash
claude plugin validate .
claude plugin test .
```

A GitHub workflow (`.github/workflows/check.yml`) runs both on every push and pull request, fails when the plugin code changes without a higher `version` in `plugin.json` (`claude plugin update` would skip such a release), tags each released version (`v0.1.0`, …) and publishes a GitHub release for it, titled and described by the release commit.

The mod lives under `hooks/`, one concern per file:

| File | What it holds |
| --- | --- |
| `register.tsx` | the hooks: session start and end, `/spec-manager`, the pane |
| `config.ts` | the pane's id, its timings, the limits of the search |
| `session.ts` | what each session keeps between its hooks |
| `files.ts` | listing folders without following a symbolic link |
| `discover.ts` | finding the modules, fingerprinting their files |
| `openspec.ts` | the `openspec` commands, their JSON answers checked into typed values |
| `read.ts` | reading one module: openspec's answers, then each change's documents |
| `refresh.ts` | keeping the view up to date: the module shown, what is read again, the clock |
| `documents.ts` | parsing `tasks.md`, `proposal.md`, `design.md` and the specs (no `$`) |
| `model.ts` | the rules: phase, steps, who takes the next step, module names, what may be read (no `$`) |
| `format.ts` | times, the footer, text cut to a width, Markdown kept as plain text (no `$`) |
| `pool.ts` | running work a few items at a time |
| `svg.ts`, `loader.ts` | the palette and the SVG drawings; the `YOU` / `AI` beads and their loader |
| `pane.tsx` | reads the state and picks the page |
| `help.tsx`, `overview.tsx`, `module.tsx`, `change.tsx` | the help, the overview, a module, one change of a module |
| `kit.tsx` | what the pages share: the surface's elements, the logo, the tags, frames and headings |

`types/index.d.ts` declares the state the pane keeps. Two rules of the validator shape the split: a function given `$` in another file is a `function` declaration, so the scan follows it there (and the privacy check sees its calls); a file that reads or writes state declares the atom in its own consts.

`hooks/model.test.ts` covers the parsing and the rules (who does the next step, module lookup, what may be read), `svg.test.ts`, `loader.test.ts` and `format.test.ts` the drawings' and words' small parts; the `*.test.tsx` files draw the pane on the terminal and the desktop against fake repositories, built with `hooks/fake-repo.test.helpers.ts`, and click through it.

## Security

Report a vulnerability privately, from the repository's **Security** tab: see [SECURITY.md](SECURITY.md). Dependabot keeps the CI's actions up to date, and GitHub's code scanning (CodeQL) and secret scanning watch the repository.

## License

[MIT](LICENSE)

Spec Manager is an independent project, not affiliated with or endorsed by the [OpenSpec](https://github.com/Fission-AI/OpenSpec) project or Anthropic. It only reads OpenSpec's file format and runs the `openspec` command you installed; it bundles none of OpenSpec's code.
