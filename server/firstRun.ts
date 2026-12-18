import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

interface OfficeSeed {
  seedDefaultOffice: (teamFile: string, dataDir: string, name?: string) => boolean
}

/**
 * First run of the default office: reuse the same clean starterTeam + seedIntro
 * as createOffice, so the office opens with one Launch Bot instead of the demo
 * team from team.example.json. An existing team.json is never touched.
 */
export function seedFirstRun(teamFile: string, dataDir: string, installRoot: string, name?: string): boolean {
  if (existsSync(teamFile)) return false
  // shared/offices.cjs stays CommonJS so the CLI, Electron and node:test share it without a build step.
  const require = createRequire(import.meta.url)
  const offices = require(path.join(installRoot, 'shared', 'offices.cjs')) as OfficeSeed
  return offices.seedDefaultOffice(teamFile, dataDir, name)
}
