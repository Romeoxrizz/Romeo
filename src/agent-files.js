import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
export function installAgentFiles(directory) {
  const dir = resolve(directory)
  mkdirSync(dir, { recursive: true })
  const skillDir = join(dir, '.agents', 'skills', 'romeo')
  mkdirSync(skillDir, { recursive: true })
  const files = [
    [join(skillDir, 'SKILL.md'), readFileSync(join(root, 'skills/romeo/SKILL.md'), 'utf8')],
    [join(dir, 'AGENTS.md'), '# Romeo project\n\nUse the Romeo skill in .agents/skills/romeo/SKILL.md.\nRun `romeo agent context project .` for project files, dependencies and workflow; use `romeo agent context syntax` for language guidance. Run `romeo agent verify main.romeo` to compile and test.\n'],
    [join(dir, 'CLAUDE.md'), '@AGENTS.md\n'],
  ]
  const created = [], preserved = []
  for (const [path, contents] of files) {
    try { writeFileSync(path, contents, { flag: 'wx' }); created.push(path) }
    catch (error) { if (error.code === 'EEXIST' && existsSync(path)) preserved.push(path); else throw error }
  }
  return { created, preserved }
}
