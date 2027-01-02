# Privacy

Spec Manager runs on your machine. The plugin itself makes no network request and sends no data anywhere: no telemetry, no analytics, no remote server, no third party.

## What it reads

Nothing until you run `/spec-manager`: the pane never opens by itself, and a session start lists, reads and runs nothing in the repository, unless the pane is still open from before (after a reload, for instance): its polling then goes on. Once you run it, it reads as below, staying inside the repository and following no symbolic link.

- The files under each `openspec/` folder of the project you open in Claude Code: `tasks.md`, `proposal.md`, `design.md` and the change's specs: their headings and task lines, the first sentence of the proposal's Why, and the open questions listed in design.md, plus folder names and modification times.
- No personal data: it runs no `git`, so it reads no name or email, neither yours nor your teammates'.
- Nothing from the conversation: it reads neither your messages, nor Claude's answers, nor the tool calls Claude makes. Everything it shows comes from the files above. Of the session it asks only its folder, to find the repository, and its id, to keep each session's state apart; that a session ended (and why: exit, /clear, resume) is all it hears of its end.

The pane is part of Claude Code's interface, and how Claude Code handles what it displays is covered by [Anthropic's privacy policy](https://www.anthropic.com/legal/privacy).

## What it keeps

The last module you picked in each repository, in Claude Code's plugin storage on your machine: the repository's path, and the module's. Nothing prunes it, and removing the plugin may leave it there. The plugin stores nothing else.

While a session runs, what the pane shows (the modules found and what it read of them) and the folders the session started in and you typed `/spec-manager` in, with their repositories', are held in that session's plugin state, in memory. Claude Code lets other plugins you installed read that state; it is dropped when the session ends.

## What it sends

The plugin itself sends nothing. What `/spec-manager` answers is shown to you and never sent to the model, on Claude Code 2.1.353, the version it is tested on; some older versions send it to the model.

The `openspec` command the pane runs is the OpenSpec CLI you installed; what it does is up to OpenSpec. The pane runs it with `OPENSPEC_TELEMETRY=0` and `DO_NOT_TRACK=1`, which turn its telemetry off. A repository whose `openspec/config.yaml` links presets has `openspec` download them with `git` from where that file says, as it would for any `openspec` command you run there; the pane lets it do so only when you type `/spec-manager`, and otherwise runs it with `git` blocked. Turning telemetry off this way normally suffices for telemetry, but a wrapper or a version manager between Claude Code and OpenSpec can set the environment again: it is up to each user to check their machine, and to turn telemetry off in OpenSpec's own config too if they want it off for their own commands.

## Questions

Open an issue: https://github.com/jordan-temim/spec-manager/issues
