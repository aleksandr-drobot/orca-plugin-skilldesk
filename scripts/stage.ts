// Copies what Orca runs into out/skilldesk, for `orca plugin install out/skilldesk`.
// Orca takes a folder's every file as the plugin's content: node_modules (with its links), the
// typings, the docs with this machine's data and the tests do not belong there.
import { cp, rm } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'

const root = join(import.meta.dirname, '..')
const out = join(root, 'out', 'skilldesk')

const TOP = ['orca-plugin.json', 'package.json', 'README.md', 'THIRD-PARTY.md', 'LICENSE', 'src']
const SKIP = [/\.test\.tsx?$/, /\.check\.tsx?$/, /^src\/fixtures(\/|$)/, /^src\/core\/testkit\.ts$/]

await rm(out, { recursive: true, force: true })
for (const name of TOP) {
  await cp(join(root, name), join(out, name), {
    recursive: true,
    filter: (from) => {
      const rel = relative(root, from).split(sep).join('/')
      return !SKIP.some((re) => re.test(rel))
    }
  }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
  })
}
console.log(`staged ${relative(root, out)}`)
