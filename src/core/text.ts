// Display helpers with no Node imports, so the panel (a sandbox without Node) can use them too.

/** Shows a path with `~` for the home folder. */
export function tildify(home: string, path: string): string {
  if (path === home) return '~'
  return path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path
}

/** The first 8 characters of a content hash, or a dash. */
export function shortHash(hash: string | null): string {
  return hash ? hash.slice(0, 8) : '—'
}

/** `SKILL.md` text without its front matter block. */
export function stripFrontmatter(text: string): string {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/)
  if (lines[0]?.trimEnd() !== '---') return text
  const end = lines.findIndex((line, index) => index > 0 && line.trimEnd() === '---')
  return end === -1 ? text : lines.slice(end + 1).join('\n').replace(/^\s*\n/, '')
}

/** A syntax name Orca's CodeView knows, from a file name. */
export function languageOf(file: string): string | undefined {
  const ext = file.toLowerCase().split('.').pop() ?? ''
  const map: Record<string, string> = {
    md: 'markdown',
    py: 'python',
    sh: 'shell',
    bash: 'shell',
    ts: 'typescript',
    tsx: 'typescript',
    js: 'javascript',
    mjs: 'javascript',
    json: 'json',
    yaml: 'yaml',
    yml: 'yaml',
    toml: 'toml',
    html: 'html',
    css: 'css',
    xml: 'xml'
  }
  return map[ext]
}
