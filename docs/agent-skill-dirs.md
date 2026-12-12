# Skill folders read by coding agents

Reference for SkillDesk's agent adapters. Re-check every row before each release: agents change their
folders and precedence rules often.

Legend for **Verified**: `run` = observed on a real install with the agent's own listing command,
`code` = read in the installed agent's source, `docs` = official documentation only.

Checked on 2026-12-12, Linux.

## Summary

| Agent | Version | Verified | User roots | Project roots |
|---|---|---|---|---|
| Claude Code | 2.1.346 | docs, binary strings | `$CLAUDE_CONFIG_DIR/skills` (default `~/.claude/skills`), including `synced/<bucket>/<skill>`; plugin skills; managed | `.claude/skills` from cwd up to the repo root; nested `.claude/skills` loaded lazily |
| Codex | 0.175.0 | run (`codex debug prompt-input`) | `$CODEX_HOME/skills` (default `~/.codex/skills`), `~/.agents/skills` including `synced/<bucket>/<skill>`, `$CODEX_HOME/skills/.system`, plugin skills under `$CODEX_HOME/plugins/cache/**/skills`, `/etc/codex/skills` | `.agents/skills` from cwd up to the repo root |
| OpenCode | 1.18.35 | run (`opencode debug skill`) | `$OPENCODE_CONFIG_DIR/skills` (default `~/.config/opencode/skills`), `~/.claude/skills`, `~/.agents/skills`, config `skills` entries | `.opencode/skills`, `.claude/skills`, `.agents/skills` from cwd up to the filesystem root |
| Pi | 1.4.0 | code (`dist/core/skills.js`, `config.js`, `package-manager.js`) | `$PI_CODING_AGENT_DIR/skills` (default `~/.pi/agent/skills`), `~/.agents/skills`, settings `skills`, `--skill <path>` | `.pi/skills` in cwd, `.agents/skills` from cwd upwards |
| Gemini CLI | 0.65.0 | docs | `~/.gemini/skills`, `~/.agents/skills` | `.gemini/skills`, `.agents/skills` |
| Antigravity CLI | — | docs | `~/.gemini/antigravity-cli/skills`, `~/.gemini/skills` (CLI only), `~/.gemini/config/skills` (shared with the App) | `.agents/skills`, legacy `.agent/skills`, `_agents`, `_agent`, up to the repo root |

## Resolution rules

| Agent | Nested folders | Hidden folders (`.trash`, …) | Same real path twice | Same name, different files |
|---|---|---|---|---|
| Claude Code | `synced/<bucket>/` (claude.ai sync) | not checked | loaded once (docs) | enterprise > personal > project; plugin skills are namespaced |
| Codex | yes (`synced/<bucket>/`) | **skipped** | listed once (run) | **both listed**, not merged |
| OpenCode | yes, up to 6 levels | **loaded** (a skill in `~/.agents/skills/.trash/<id>/<skill>` is active) | one entry | across folders the one registered later wins; **inside one folder the winner changes from one start to the next** (run, 6 starts, 3 different winners); the resolved list has unique names |
| Pi | yes, recursive | skipped (also `node_modules`) | **skipped silently**, no diagnostic | first found wins, `collision` diagnostic |
| Gemini CLI | not checked | not checked | not checked | built-in < extension < user < workspace; `.agents` beats `.gemini` |
| Antigravity CLI | no (one level) | not checked | not checked | CLI folders > personal-in-repo > workspace > `~/.gemini/config` > built-in |

## Disabling one skill for one agent

SkillDesk reads two of these switches and shows a copy they turn off as not loaded (`⊘` in the
panel), with the file that does it: Codex `[[skills.config]]` in `$CODEX_HOME/config.toml` (project and
system config layers are not read), and OpenCode `permission.skill` merged from its global config files
(`config.json`, `opencode.json`, `opencode.jsonc`), `OPENCODE_CONFIG`, the project's `opencode.json(c)`
and `.opencode/` from the top down, and `OPENCODE_CONFIG_DIR` (rules set for one agent are not read).

| Agent | Native switch | Verified |
|---|---|---|
| Claude Code | setting `skillOverrides` (`on`, `name-only`, `user-invocable-only`, `off`); permission deny `Skill(name)` | setting present in the 2.1.346 binary ("Turned off in settings (skillOverrides)"); values from docs |
| Codex | `[[skills.config]]` with `path` or `name` (not both) and `enabled = false` in `config.toml` | run (0.175.0): a `path` entry pointing at a `SKILL.md` reached through a link drops that copy from `codex debug prompt-input`; binary strings for the selector rules |
| OpenCode | `"permission": { "skill": { "<name or pattern>": "deny" } }` in any config file it merges | binary 1.18.35: the skill list keeps a skill unless the last rule matching `skill` and its name says `deny` (default `ask`); `opencode debug agent build` shows the rule after the `*` allow |
| Pi | none per skill; `disable-model-invocation: true` only hides it from the prompt; `pi config` toggles package resources | code (hiding), CLI help (`pi config`) |
| Gemini CLI | `/skills disable <name>` | docs |
| Antigravity CLI | none found; `exclude` in `skills.json` (not for the CLI-only folders) | docs |

## Skills kept out of the model's list

A skill can stay installed but be left out of the list the model sees; only an explicit call by name
(`/name`, `$name`) loads it.

| Agent | What hides a skill from the model | Verified |
|---|---|---|
| Claude Code | `disable-model-invocation: true` in the front matter | docs |
| Codex | `disable-model-invocation: true`, or `policy.allow_implicit_invocation: false` in the skill's `agents/openai.yaml` | run (missing from `codex debug prompt-input`) |
| Pi | `disable-model-invocation: true`, a YAML boolean only (`=== true`; a quoted `"true"` does not count) | code (`dist/core/skills.js`) |
| OpenCode | nothing: the key is ignored | run (listed by `opencode debug skill`), binary strings |
| Gemini CLI, Antigravity CLI | not checked | — |

## How a skill load shows up

| Agent | Signal | What SkillDesk counts (`src/core/usage.ts`) | Verified |
|---|---|---|---|
| Claude Code | tool `Skill`, input `{ skill }` | the `Skill` tool only; `Read`/`Bash` on a `SKILL.md` is someone working on the skill | run (Orca hook `agent.tool.after`, stage 0 and 3) |
| Codex | no skill tool: a shell read, tool `Bash`, input `{ command: "cat <absolute path>/SKILL.md" }` (also `sed -n …`) | shell commands that print a `SKILL.md` the inventory knows | run (stage 0 and 3) |
| OpenCode | tool `skill`, input `{ name }` | the `skill` tool | docs; hook payload pending |
| Gemini CLI | tool `activate_skill` | the `activate_skill` tool | docs |
| Pi | the model reads `SKILL.md` with the `read` tool (`formatSkillsForPrompt(skills, "read")`) | `read` of a skill file the inventory knows (also `<root>/<name>.md`), and shell reads | code; hook payload pending |
| Antigravity CLI | reads `SKILL.md`; no tool name documented | `activate_skill` and reads, until checked | docs |

Orca sends `agent.tool.after` only for agents running in its own terminals, not for agents started
elsewhere. A shell command that *writes* a `SKILL.md` also mentions the path: count only reads. The
classifier splits the command into words (quotes, `bash -lc "…"`, pipes, `&&`), drops heredoc bodies,
skips the target of `>`/`>>`, and counts a path only after a printing command (`cat`, `head`,
`tail`, `sed` without `-i`, `less`, `bat`, `nl`, `Get-Content`). A call whose output starts with an
error (`No such file or directory`, a non-zero exit code, `Unknown skill`) loads nothing.

## Inside Orca

Orca can start agents with relocated homes, so the folders above move with them:

- managed accounts set `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `OPENCODE_CONFIG_DIR` and the `XDG_*` folders
  through Orca's shell integration (`ORCA_CODEX_HOME`, `ORCA_OPENCODE_CONFIG_DIR`, …);
- Orca's Codex runtime home has its own `skills/` folder and its own copy of `config.toml`, while
  `plugins/` and `AGENTS.md` link back to `~/.codex`;
- `~/.agents/skills` does not move: it is resolved from `HOME`.

SkillDesk does not yet use the launch environment: it computes the folders from its worker's own
environment. The `agent.launch.before` hook (field `env`, only Orca's additions) is the way to learn
which folders a given agent session really uses, once a managed account is in use.

## Checking an adapter against the agent

`node scripts/verify-agents.ts [--project <dir>]` builds SkillDesk's inventory and compares it with what
`codex debug prompt-input` and `opencode debug skill` report, without calling a model. Plugin skills
and built-ins are left out on both sides. Two quirks: Codex's catalog leaves out skills hidden from the
model (see above), and `opencode debug skill` cuts its output short when stdout is a pipe, so the script
sends it to a file. Both agents start their MCP servers even for these commands, and some servers write
a `logs/` folder into the folder the agent runs in; the script removes it when it was not there before and
holds only MCP logs.

## Sources

- Claude Code: https://code.claude.com/docs/en/skills
- Codex: https://learn.chatgpt.com/docs/build-skills (was developers.openai.com/codex/skills)
- OpenCode: https://opencode.ai/docs/skills
- Pi: https://docs.pi.dev/latest/skills and the installed package `@earendil-works/pi-coding-agent`
- Gemini CLI: https://geminicli.com/docs/cli/skills
- Antigravity CLI: https://antigravity.google/docs/skills, https://antigravity.google/docs/customization-discovery?tab=cli,
  https://antigravity.google/docs/cli/gcli-migration
- Project folders of 40+ agents: `docs/agent-skill-dirs.md` in https://github.com/eRom/orca-plugin-agent-skills (MIT)
