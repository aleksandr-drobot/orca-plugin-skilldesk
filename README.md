# SkillDesk

An Orca plugin that shows which agent skills each coding agent really loads, for Claude Code, Codex,
Pi, OpenCode, Gemini CLI and Antigravity CLI, and why: which folders an agent reads, which copy wins,
what it shadows, and what is broken. It changes no skill or settings file; the one thing it does
besides showing is type the skills you picked into an agent's input.

Status: v0.2.0, a sidebar panel in Orca that also tracks which skills agents load, and the same inventory from a terminal.

## The panel

- **Overview**: how many skills each agent loads, and the problems grouped by kind (broken links,
  agents loading different versions, a skill listed twice, a winner picked at random…). Press one to
  open its skill. Informational items stay folded.
- **Skills**: every skill name with the agents that load it, as short codes: `Cl` Claude Code,
  `Cx` Codex, `Pi`, `Oc` OpenCode, `Ge` Gemini CLI, `Ag` Antigravity CLI. `²` means the agent lists two
  copies, `?` a copy picked at random, `ᵐ` only when called by name, `⊘` turned off in the agent's
  settings (Codex `[[skills.config]]`, OpenCode `permission.skill`), `✕` a broken link, `≠` agents
  load different content. Search, Global / Project / All, one agent, problems only.
- **Skill**: its problems (each can be hidden until the copies it is about change, or marked intended
  so updates of those copies keep it hidden while a copy coming or going shows it again), how often and
  when each agent loaded it, what each agent does with it and the folders it reads in order, every
  copy on disk with its link chain, hash, date and files, and the file itself: `SKILL.md` as
  Markdown, other files as code.
- **Loads**: for agents running in Orca tabs, SkillDesk records each skill load from Orca's
  `agent.tool.after` hook, the way that agent loads: Claude Code, OpenCode and Gemini CLI call a tool
  with the skill's name, Codex and Pi read its `SKILL.md`. A read is tied to the copy it read and
  marked when it is not the copy SkillDesk expected. Overview shows how many skills each agent used
  in the last 30 days (a number and a bar of its share), the most loaded skills and the latest loads;
  Skills marks an agent's recent loads with `•`, filters by them and sorts by the number of loads or
  the last load. It keeps the skill, agent, project folder, time and copy, never the conversation, and the
  history can be cleared.

It follows the focused workspace and rescans when a skill folder changes; ⟳ forces a rescan. For a
workspace on another host only global skills are shown. English or Russian, after Orca's language.
- **Insert into an agent**: select rows in Skills to pick skills; SkillDesk lists them under the
  table with a button per agent that waits for a message in this workspace. The button types one line
  into that agent's input, `Use these skills for this task: name (path to SKILL.md), …`, with the
  copy that agent loads, and does not press Enter: add the task and send it yourself. An agent that
  is working or asking something is never typed into.

It needs four permissions: its own storage (hidden problems, the load history), reading the list
of workspaces, reading the agents open in a workspace, and sending text to a terminal (only for the
insert button). The tool-call hook needs none, but it keeps the worker running while the plugin is on.

## Inventory from a terminal

Needs Node 22.18 or later (it runs the TypeScript sources directly).

```sh
node src/cli.ts scan                      # global skills
node src/cli.ts scan --project <dir>      # plus the skills an agent started in <dir> would see
node src/cli.ts scan --matrix --all       # skill × agent matrix, every problem in full
node src/cli.ts scan --json               # the whole inventory as JSON
node scripts/verify-agents.ts --project <dir>   # compare with `codex debug prompt-input` and `opencode debug skill`
```

The folders and rules per agent are in [docs/agent-skill-dirs.md](docs/agent-skill-dirs.md), each marked
with how it was verified.

## Layout

- `src/core/` — the inventory, with no Orca dependency: `agents/` (one data adapter per agent),
  `scan.ts` (folders, links, front matter, hashes), `resolve.ts` (what each agent loads),
  `problems.ts`, `inventory.ts`.
- `src/core/usage.ts` — which tool calls are skill loads, per agent, and the load history.
- `src/core/view.ts`, `files.ts`, `hide.ts`, `text.ts` — what the panel gets: a compact snapshot, the
  detail of one skill, a file of a skill (never outside it), keys for hidden problems.
- `src/worker.ts` — scans, caches, watches the skill folders, answers the panel (`src/protocol.ts`).
- `src/panel.tsx`, `src/ui/`, `src/i18n.ts` — the panel and its strings.
- `src/cli.ts`, `scripts/verify-agents.ts` — terminal entry points over the same core.

## Develop

```sh
npm install
npx tsc -p .               # type-check against the typings `orca plugin types .` writes to .orca/types/
orca plugin test .         # core and panel tests (Node, orca/testing)
orca plugin check .        # renders the panel in each src/panel.check.ts scenario
orca plugin validate .
orca plugin dev watch .    # loads this folder into Orca, reloads on save; Ctrl-C unloads it
```

To install a fixed copy rather than the development folder:

```sh
node scripts/stage.ts                    # copies what Orca runs into out/skilldesk
orca plugin install "$PWD/out/skilldesk" # prints what it grants and the --approve fingerprint
```

Orca treats every file in a plugin folder as its content and refuses links, so the project folder
itself (with `node_modules`) does not install; `out/skilldesk` holds the manifest, `src/` without
tests and fixtures, and the README.

Core tests build their skill folders in a temporary directory (`src/core/testkit.ts`), so they do not
depend on the machine they run on. Panel tests and check scenarios use `src/fixtures/demo.ts`, the
core's real output for that same synthetic home: after changing the core, rebuild it with
`node scripts/make-fixtures.ts`.

Code adapted from [erom/orca-plugin-agent-skills](https://github.com/eRom/orca-plugin-agent-skills)
is listed in [THIRD-PARTY.md](THIRD-PARTY.md).

## License

MIT, see [LICENSE](LICENSE).
