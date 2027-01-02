# Spec Manager

<p align="center">
  <a href="https://github.com/jordan-temim/spec-manager/actions/workflows/check.yml"><img src="https://github.com/jordan-temim/spec-manager/actions/workflows/check.yml/badge.svg" alt="Check" /></a>
  <a href="https://github.com/jordan-temim/spec-manager/tags"><img src="https://img.shields.io/github/v/tag/jordan-temim/spec-manager?sort=semver&label=version" alt="Latest version" /></a>
  <a href="https://github.com/jordan-temim/spec-manager/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="License" /></a>
</p>
<p align="center">
  <a href="https://code.claude.com/docs/en/plugins"><img src="https://img.shields.io/badge/tested%20on%20Claude%20Code-2.1.353-d97757" alt="Tested on Claude Code 2.1.353" /></a>
  <a href="https://github.com/Fission-AI/OpenSpec"><img src="https://img.shields.io/badge/for-OpenSpec-6b9b74" alt="For OpenSpec" /></a>
  <a href="#what-it-runs-reads-and-sends"><img src="https://img.shields.io/badge/telemetry-none-brightgreen" alt="No telemetry" /></a>
</p>

**A live [OpenSpec](https://github.com/Fission-AI/OpenSpec) pane for Claude Code**, in the desktop Code tab and the terminal.

While you work with Claude on OpenSpec changes, it answers at a glance:

- **Where is each change in its cycle?** A stepper over OpenSpec's own steps: `proposal › specs › design › tasks › apply › archive`.
- **Who does the next step?** An `AI` or `YOU` tag on each change, and how many of each at the top (`2 [YOU]  3 [AI]`).
- **How far along is it?** Task progress per change and per `tasks.md` section.

It only reads your files and runs `openspec` locally: the plugin makes no network request and sends no telemetry (see [What it runs, reads and sends](#what-it-runs-reads-and-sends)).

## Install

```bash
claude plugin marketplace add jordan-temim/spec-manager
claude plugin install spec-manager@spec-manager --scope user
```

Installed at user scope, it also loads in the desktop Code tab. Then run `/spec-manager` in a session: it opens the pane and looks for the repository's OpenSpec modules. The pane never opens by itself: until you run it, nothing in the repository is listed, read or run. It needs the `openspec` CLI (see [Requirements](#requirements)).

## What it looks like

### In the desktop Code tab

With several modules, `/spec-manager` run at the repository top shows an overview (or the module you picked there last): the modules with changes in progress first, then the others.

<p align="center"><img src="https://github.com/jordan-temim/spec-manager/releases/download/v1.0.0/shop-desktop-overview.png" alt="The overview in the desktop pane: five modules, two changes waiting on you, three on the AI" /></p>

`Open ›` on a module shows its changes, each with its stepper and what its phase calls for. `›` opens a section of tasks, `⌄` closes it.

<p align="center"><img src="https://github.com/jordan-temim/spec-manager/releases/download/v1.0.0/shop-desktop-module.png" alt="A module in the desktop pane: a change the AI is implementing, with its next task, and a plan waiting on your review" /></p>

### In the terminal

The same views, drawn in text.

<p align="center"><img src="https://github.com/jordan-temim/spec-manager/releases/download/v1.0.0/shop-terminal-overview.png" alt="The overview in the terminal pane" /></p>

<p align="center"><img src="https://github.com/jordan-temim/spec-manager/releases/download/v1.0.0/shop-terminal-module.png" alt="A plan to review in the terminal pane" /></p>

Screenshots from a demo repository (an online shop selling outdoor gear); everything left of the pane is blurred.

`? Help` opens a help page in the pane: the OpenSpec cycle step by step, what each mark means, and the commands.

## Phases and who does the next step

The tag tells who takes the next step, not what is happening right now: when the AI stops to ask you something in the conversation, the files do not change and the tag stays `AI`.

| Phase | When | Next step by | Below the stepper |
| --- | --- | --- | --- |
| Planning | a planning document is missing | `AI` | the document to write next |
| Plan to review | every planning document written, no task checked | `YOU` | the plan in a few lines: why, specs, decisions, open questions, then each section of `tasks.md` |
| Implementing | at least one task checked | `AI` | progress per section, the tasks of the current one, the AI's next task |
| Ready to archive | every task checked | `YOU` | the specs archiving will merge |

On the desktop, a ↗ beside a label opens the document it was read from in the Files tab.

A plan to review sums up the change before any code is written:

<p align="center"><img src="https://github.com/jordan-temim/spec-manager/releases/download/v1.0.0/shop-desktop-review.png" alt="A plan to review in the desktop pane: why, specs, decisions, two open questions, tasks per section" /></p>

The tag comes from OpenSpec's files alone. OpenSpec does not say who does a task, so while tasks are checked the AI builds; it records no review either. While `/openspec-apply-change` works on the first task, the change still reads as a plan to review, its `apply` step outlined: it moves on once a task is checked. A change that skips its specs (`skip_specs: true` in its `.openspec.yaml`) reads `– specs` in the stepper.

`SPECS` lists the module's main specs with their requirement count, `ARCHIVED` the three changes archived last. Here, below a change ready to archive, both are closed:

<p align="center"><img src="https://github.com/jordan-temim/spec-manager/releases/download/v1.0.0/shop-desktop-archive.png" alt="A change ready to archive in the desktop pane, with SPECS and ARCHIVED closed below it" /></p>

## Several modules in one repository

A module is any folder with an `openspec/` that OpenSpec reads as its own, up to 5 levels below the repository top (the nearest `.git` upward). The search skips hidden folders, `node_modules`, `dist`, `build`, `target`, `vendor` and repositories nested in yours. It never searches a home folder or a whole disk whole, nor a folder every user may write in (`/tmp`…).

- **From inside a module:** that module, with `‹ All modules` to go up.
- **From the repository top:** the overview, modules with a change waiting on you first, or the module you picked there last.
- **A single module:** shown directly.

From the prompt:

```
/spec-manager          # reopens the pane, looking for modules afresh
/spec-manager cart     # opens a module: folder name, end of its path, or part of it
                       # (several modules answer to it: it lists them)
/spec-manager all      # back to the overview
```

The last module you picked is remembered per repository, across sessions.

## Colours

Each colour means one thing everywhere in the pane, on light and dark themes alike.

| Colour | Means | Where |
| --- | --- | --- |
| Terracotta `#d97757` (Claude's) | the AI | `AI` tag, `▶ AI next`, its task ids and `◦` marks, the current step while the AI holds it, filled |
| Blue `#378ADD` | you | `YOU` tag, `● Waiting on you`, open questions, `⚠ Not shown here`, the current step while it waits for you, outlined |
| Meadow green `#5fa83a` | the spec: progress against it | filled bars; a card's frame under the pointer; *spec* in the logo |
| Grey `#8f8d86` | done | done steps, frames |
| Outlined pale grey | to come | upcoming steps |
| See-through grey `#88878010` | a block | behind frames and module cards, on the desktop |

Only the current step is coloured: filled while the AI holds it, outlined while it waits on you. On the desktop a light band sweeps across a filled step and a loader runs round each `YOU` / `AI` tag; both stop when the system asks for reduced motion.

## Requirements

- Claude Code, tested on version 2.1.353. On an older version, run `claude update`.
- The `openspec` CLI on the `PATH` of the process running Claude Code, tested with OpenSpec 2.4.1. The four commands the pane runs were also compared on 1.17.0 and 2.5.0: same answers. Earlier 1.x versions are not tested. The pane names OpenSpec's skills (`/openspec-propose`, `/openspec-apply-change`…). On OpenSpec 1.x, a project may have the `/opsx:*` commands instead (`/opsx:propose`, `/opsx:apply`…), which do the same; [OpenSpec 2.0 removed them](https://openspec.dev/docs/upgrade-to-2).

  Installed with nvm or another version manager? The desktop app does not load your shell's `PATH`, so the pane says `openspec` was not found. Put a small `openspec` script in `~/.local/bin` that runs the installed `openspec` with its own `node`, not through the version manager, which could apply the configuration of the repository you opened.

## Update and remove

To update to a newer release, whether you use the terminal or the desktop app, run these two commands:

```bash
claude plugin marketplace update spec-manager
claude plugin update spec-manager@spec-manager
```

then start a new session: `/reload-plugins` does not always swap a running pane.

To remove it:

```bash
claude plugin uninstall spec-manager@spec-manager
claude plugin marketplace remove spec-manager
```

## Known limits

- **Shared repositories:** the pane reads your working copy, so teammates' changes appear once pulled, and count as yours: neither the pane nor OpenSpec knows who made a change. The time on each card (`6m ago`) comes from file modification times, which a `git pull` resets.
- **Counts as OpenSpec 2.4 reads them:** requirements are the `### Requirement:` headings, scenarios the `#### Scenario:` ones.
- **A change folder that is a symbolic link** is not shown: OpenSpec does not list it either.
- **A change's specs are listed from its `specs/<capability>/spec.md`**, capabilities nested up to 3 levels. What else OpenSpec may take for its specs is counted, never named, in `⚠ Not shown here`, under the plan's specs and above the archive command: a folder nested deeper, or whose name holds control, text-direction or invisible characters, or starts or ends with a blank; a symbolic link; another `.md` file; any file the schema names, as `openspec status` lists them (when it gives no answer, every other file). Review the change's folder then.
- **What a plan leaves out** is said under its sections, for you to go and see: tasks in no numbered section of `tasks.md`, a document that cannot be read, or not whole (too long, or a heading or question of `design.md` too long), documents of the schema the stepper does not draw, `openspec status` failing, for the module or for that change. A change whose own name could disguise the pane is counted, never named, in `⚠ Not shown here` under `CHANGES`.
- **A schema of your own:** the pane reads `proposal.md`, `design.md`, `tasks.md` and `specs/` only. Where the repository's schema has the plan written to other files, the AI works from those: review the change's folder before `/openspec-apply-change`.
- **A module whose `openspec/config.yaml` declares a `store:`** (a planning folder outside the repository) is shown from `openspec`'s answers alone, its documents unread: the pane stays inside the repository. Its plans say `⚠ Not read here` in place of their specs; `openspec status --change <name>` names the folder to review.
- **A relative folder in your `PATH`** (`node_modules/.bin`, `bin`) is searched from each module's folder when the pane runs `openspec`: a repository could put a program named `openspec` or `node` there.
- **A folder every user may write in is known by its name only:** one under another name (a shared `/scratch`) is treated as any other. Give your project its own `.git`.
- **Windows:** written for it but not tested on it.
- **Very large repositories:** the search for modules stops after 2000 folders, and only the first 50 modules found are kept, always with the one your session sits in. The footer says so. To see a module left out, start a session in its folder.
- **Very large modules:** the pane is drawn again every second, so what it keeps and draws is limited, and `+ N more` says what is left out. Of a module, the 50 changes edited last (the others still count in the headings, their documents unread) and 600 main specs; of a change, 100 sections, 100 tasks in each, 100 specs, decisions and questions; of a text, its first 600 characters. The changes of a module take at most 1.25 million characters together, and their lists 1250 rows of a drawing, `SPECS` once opened included: a section or a long task counts for two, and on the terminal each step of a change past the sixth for one. Past a total, only the longest changes are cut. The overview draws 600 change lines.
- **More than 2000 folders under one `openspec/`:** the periodic check looks no further, so an edit in one of the others may go unseen while the pane says it is up to date. Type `/spec-manager` to read everything again, above all before you approve a plan you just pulled.
- **A page too long to be drawn:** the pane limits how many rows it draws, not how many characters, and Claude Code draws only the first 100,000 characters of a pane. Changes full of very long questions or names may hide what comes after them, notices included.
- **Very many specs:** at most 100 spec folders are listed per change, nested ones included, and 2000 per module, spent in the order its changes are shown. The pane counts what it leaves out.
- **The pane stays in the repository where you typed `/spec-manager`:** when the session's folder moves into another one (a `cd`, a clone, another worktree), none of its files is read and nothing is run there until you type the command again. Where your project has no `.git` of its own, every other folder counts as another repository. Two rare cases are not told apart: another repository cloned into the very folder where you typed the command, and a session whose folder could not be read when you typed it and that left and came back unseen.
- **Several sessions in one repository** each poll and run `openspec` on their own.

## What it runs, reads and sends

The plugin makes **no network request** and sends **nothing** anywhere: no telemetry, no analytics, no remote server.

> **One download comes from OpenSpec, not from the plugin.** A repository whose `openspec/config.yaml` links presets (`presets:`) has every `openspec` command download those not yet on your machine, with `git`. Typing `/spec-manager` there starts that download as `openspec list` would: for every module, or with `/spec-manager <module>` for that one (not when the name you type could mean another module too: type its path, or the bare command). Run it only in a repository whose presets you trust.
>
> The pane never downloads by itself: at each check, after a reload or behind `Open ›`, it runs `openspec` with `git` blocked. If a pulled branch links new presets, the module asks you to run `/spec-manager`: check `openspec/config.yaml` first.

**Programs it runs**, in each module's folder:

| Command | Why |
| --- | --- |
| `openspec list --json` | the active changes and their task counts |
| `openspec status --all --json` | which planning documents each change has, and the files of its specs, to count those not shown |
| `openspec list --specs --sort name --json` | the main specs, for the SPECS block |
| `openspec list --archived --json` | the archived changes, for the ARCHIVED block |

Each runs with `OPENSPEC_TELEMETRY=0` and `DO_NOT_TRACK=1`, which turn off OpenSpec's telemetry and its check for a newer version, and is stopped after 15 seconds. `GIT_CONFIG_COUNT` and `GIT_CONFIG_PARAMETERS` are set to a value `git` refuses, except for the one `openspec list` that downloads presets when you type `/spec-manager`, which has two minutes. The plugin runs nothing else: no `git`, no shell. A wrapper or a version manager between Claude Code and OpenSpec can set the environment again: to be sure, also run `openspec config set telemetry.enabled false`.

**What it reads**, once `/spec-manager` has run, staying inside the repository and following no symbolic link: the files under each `openspec/` folder (`tasks.md`, `proposal.md`, `design.md`, the change's specs), folder names and modification times. Nothing from the conversation: neither your messages, nor Claude's answers, nor the tool calls Claude makes. Of the session it asks only its folder and its id. What `/spec-manager` answers is shown to you and never sent to the model (on Claude Code 2.1.353).

**What it keeps:** the last module you picked in each repository, in Claude Code's plugin storage on your machine (the repository's path and the module's). While a session runs, what the pane shows and the folders the session started in and you typed `/spec-manager` in are held in memory, where Claude Code lets your other plugins read it.

Its hooks register `/spec-manager` and draw the pane. At a session's start they also resume the polling of a pane still open (after a reload); at its end they carry the pane's state across a `/clear` or a resume. Closing the pane stops the polling. Three checks run on every push and fail if the plugin hooks, calls, runs or reads anything beyond this page: `.github/privacy-check.py`, `.github/commands-check.py` and `hooks/privacy.test.tsx`. They catch mistakes, not code written to fool them: each pull request is still read before it is merged.

The same, as a privacy policy: [Privacy](PRIVACY.md).

## How it works

- Every 30 seconds it fingerprints each module's `openspec/` folder (names and modification times) and runs `openspec` only where files changed. It looks for modules again every 5 minutes. Closing the pane stops it all; an `openspec` already running ends on its own, within 15 seconds (two minutes if it is downloading presets).
- The module shown is read in full (`list`, `status`, `list --specs`, `list --archived`); the others only enough for their cards (`list`, `status`).
- Documents are read by their structure: headings, task lines as OpenSpec counts them, the first sentence under `## Why`, the bullets under `## Open Questions`. Only the first 256 Ki characters of each are gone through, so a file written to slow the reading cannot hold the pane.
- Bars, steppers and tags are SVG on the desktop; the terminal gets a text fallback.

## Development

Versions follow semantic versioning: the last number for fixes (1.0.1), the middle one for new features (1.1.0).

```bash
claude plugin validate .
claude plugin test .
```

A GitHub workflow (`.github/workflows/check.yml`) runs both on every push and pull request, fails when the plugin code changes without a higher `version` in `plugin.json` (and the same in `hooks/config.ts`, which the pane's footer shows), and tags and publishes each released version.

The mod lives under `hooks/`, one concern per file:

| File | What it holds |
| --- | --- |
| `register.tsx` | the hooks: session start and end, `/spec-manager`, the pane drawn and closed |
| `config.ts` | the pane's id, its timings, the limits of what is searched, kept and drawn |
| `session.ts` | what each session keeps between its hooks |
| `files.ts` | listing folders without following a symbolic link |
| `discover.ts` | finding the modules, fingerprinting their files |
| `openspec.ts` | the `openspec` commands, their JSON answers checked into typed values |
| `read.ts` | reading one module: openspec's answers, then each change's documents |
| `refresh.ts` | keeping the view up to date: the polling while the pane is up, the module shown, what is read again, the clock |
| `documents.ts` | parsing `tasks.md`, `proposal.md`, `design.md` and the specs (no `$`) |
| `model.ts` | the rules: phase, steps, who takes the next step, module names, what may be read, how much is kept (no `$`) |
| `format.ts` | times, the footer, text cut to a width, Markdown kept as plain text, repository text made safe to draw (no `$`) |
| `pool.ts` | running work a few items at a time |
| `svg.ts`, `loader.ts` | the palette and the SVG drawings; the `YOU` / `AI` beads and their loader |
| `pane.tsx` | reads the state and picks the page |
| `help.tsx`, `overview.tsx`, `module.tsx`, `change.tsx` | the help, the overview, a module, one change of a module |
| `kit.tsx` | what the pages share: the surface's elements, the logo, the tags, frames and headings |

`types/index.d.ts` declares the state the pane keeps. Two rules of the validator shape the split: a function given `$` in another file is a `function` declaration, so the scan follows it there; a file that reads or writes state declares the atom in its own consts.

Tests sit next to the code: the `*.test.ts` files cover the parsing, the rules, the search and the refresh; the `*.test.tsx` files draw the pane on the terminal and the desktop against fake repositories (`hooks/fake-repo.test.helpers.ts`) and click through it.

## Security

Report a vulnerability privately, from the repository's **Security** tab: see [SECURITY.md](SECURITY.md). Dependabot keeps the CI's actions up to date, and GitHub's code scanning (CodeQL) and secret scanning watch the repository.

## License

[MIT](LICENSE)

Spec Manager is an independent project, not affiliated with or endorsed by the [OpenSpec](https://github.com/Fission-AI/OpenSpec) project or Anthropic. It only reads OpenSpec's file format and runs the `openspec` command you installed; it bundles none of OpenSpec's code.
