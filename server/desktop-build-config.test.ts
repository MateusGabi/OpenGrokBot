import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as {
  author?: string
  main?: string
  scripts?: Record<string, string>
  build?: { appId?: string; productName?: string; files?: string[]; win?: { target?: string; icon?: string } }
  devDependencies?: Record<string, string>
}
const gitignore = readFileSync(path.join(root, '.gitignore'), 'utf8')
const buildWrapper = readFileSync(path.join(root, 'desktop/build.cjs'), 'utf8')

test('package.json declares an author', () => {
  assert.ok(pkg.author, 'electron-builder warns and package metadata is incomplete without author')
  assert.match(pkg.author!, /<[^>]+@[^>]+>/, 'author must include an email')
})

test('desktop build never publishes by itself', () => {
  assert.match(buildWrapper, /publish:\s*'never'/, 'electron-builder must not auto-publish on CI; the workflow owns the release')
})

test('Windows installer is code-signed when a certificate is available', () => {
  assert.match(buildWrapper, /WIN_CSC_LINK/, 'certificate must come from the environment, not from the repo')
  assert.match(buildWrapper, /CSC_KEY_PASSWORD/, 'certificate password must come from the environment')
  assert.match(buildWrapper, /win:\s*windowsSigningConfig\(\)/, 'signing options must reach the Windows target')
  assert.match(buildWrapper, /signAndEditExecutable:\s*true/, 'installer and uninstaller must both be signed')
  assert.match(buildWrapper, /signingHashAlgorithms:\s*\['sha256'\]/, 'SHA-1 is no longer accepted for signing')
  assert.match(buildWrapper, /forceCodeSigning:\s*hasCertificate/, 'a broken certificate must fail the build, not ship unsigned')
})

test('package is configured to build a Windows installer', () => {
  assert.equal(pkg.main, 'desktop/main.cjs')
  assert.match(pkg.scripts?.['build:desktop'] ?? '', /node desktop\/build\.cjs/)
  assert.ok(existsSync(path.join(root, 'desktop/build.cjs')), 'staged build wrapper must exist')
  assert.equal(pkg.build?.appId, 'com.opengrokbot.desktop')
  assert.equal(pkg.build?.productName, 'OpenGrokBot')
  assert.equal(pkg.build?.win?.target, 'nsis')
  assert.equal(pkg.build?.win?.icon, 'build/icon.png')
  assert.ok(pkg.build?.files?.includes('dist/**/*'), 'built client/server must be packaged')
  assert.ok(pkg.build?.files?.includes('team.example.json'), 'first-run seed must be at package root')
  assert.match(pkg.devDependencies?.['electron-builder'] ?? '', /^\^?26/)
  assert.match(gitignore, /^release\/$/m)
})

test('offices manager is packaged with the desktop app', () => {
  assert.ok(pkg.build?.files?.includes('shared/offices.cjs'), 'registry must be inside app.asar')
  assert.ok(pkg.build?.files?.includes('scripts/office.cjs'), 'CLI must be inside the package')
  assert.ok(pkg.build?.files?.includes('desktop/**/*'), 'desktop shell + preload must be inside app.asar')
  assert.equal(pkg.scripts?.office, 'node scripts/office.cjs')
})

test('desktop command builds the app before launching Electron', () => {
  assert.match(pkg.scripts?.desktop ?? '', /^npm run build && node desktop\/launch\.cjs$/)
})
