import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { seedFirstRun } from './firstRun.js'

const root = process.cwd()

function makeDir(t: TestContext): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'ogb-first-run-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('first run seeds exactly one Launch Bot and the Team intro', (t) => {
  const dir = makeDir(t)
  const teamFile = path.join(dir, 'team.json')
  const dataDir = path.join(dir, 'data')

  assert.equal(seedFirstRun(teamFile, dataDir, root), true)

  const raw = readFileSync(teamFile, 'utf8')
  assert.doesNotMatch(raw, /khaled|fortune\s*code|mahmoud/i)

  const team = JSON.parse(raw) as { agents: { id: string; name: string; personality: string }[] }
  assert.equal(team.agents.length, 1)
  assert.equal(team.agents[0]?.id, 'bot')
  assert.equal(team.agents[0]?.name, 'Launch Bot')
  assert.match(team.agents[0]?.personality ?? '', /provider and a model connected/)

  const groupFile = path.join(dataDir, 'conversations', 'group.json')
  assert.ok(existsSync(groupFile))
  const group = JSON.parse(readFileSync(groupFile, 'utf8')) as {
    name: string
    memberIds: string[]
    messages: { authorId: string; status: string; text: string }[]
  }
  assert.equal(group.name, 'Team')
  assert.deepEqual(group.memberIds, ['user', 'bot'])
  assert.equal(group.messages.length, 1)
  assert.equal(group.messages[0]?.authorId, 'bot')
  assert.equal(group.messages[0]?.status, 'done')
  assert.match(group.messages[0]?.text ?? '', /I'm Launch Bot/)
  assert.match(group.messages[0]?.text ?? '', /Settings → Providers/)
  assert.match(group.messages[0]?.text ?? '', /which Employee should I create first/)
})

test('an existing team.json is never overwritten on startup', (t) => {
  const dir = makeDir(t)
  const teamFile = path.join(dir, 'team.json')
  const dataDir = path.join(dir, 'data')
  const original = '{"company":"Existing office"}\n'
  writeFileSync(teamFile, original)

  assert.equal(seedFirstRun(teamFile, dataDir, root), false)

  assert.equal(readFileSync(teamFile, 'utf8'), original)
  assert.ok(!existsSync(path.join(dataDir, 'conversations', 'group.json')))
})

test('the default server path no longer copies team.example.json', () => {
  const index = readFileSync(path.join(root, 'server', 'index.ts'), 'utf8')
  assert.doesNotMatch(index, /copyFileSync/)
  assert.match(index, /seedFirstRun\(teamFile, dataDir, root\)/)

  const firstRun = readFileSync(path.join(root, 'server', 'firstRun.ts'), 'utf8')
  assert.match(firstRun, /seedDefaultOffice\(teamFile, dataDir, name\)/)
})
