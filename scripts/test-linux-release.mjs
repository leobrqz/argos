import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const releaseArg = args.indexOf('--release-dir')
const releaseDir = path.resolve(releaseArg >= 0 ? args[releaseArg + 1] : path.join(ROOT, 'dist'))
const artifactName = 'Argos-Linux-x64.tar.gz'

function fail(message) { throw new Error(message) }

function run(command, commandArgs, options = {}) {
  const result = spawnSync(command, commandArgs, { encoding: 'utf8', ...options })
  if (result.error || result.status !== 0) fail(`${command} falhou: ${result.error?.message ?? result.stderr ?? result.stdout}`)
  return result.stdout.trim()
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port
      server.close(() => resolve(port))
    })
  })
}

async function waitForHealth(port, processRef) {
  const until = Date.now() + 30000
  while (Date.now() < until) {
    if (processRef.exitCode !== null) fail(`API encerrou antes do health check (exit ${processRef.exitCode}).`)
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1000) })
      if (response.ok) return
    } catch { /* aguarda inicialização */ }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  fail('API Linux não respondeu em 30 segundos.')
}

async function main() {
  if (process.platform !== 'linux' || process.arch !== 'x64') fail('Execute este smoke em Linux x86-64 real.')
  const archive = path.join(releaseDir, artifactName)
  const manifest = JSON.parse(fs.readFileSync(path.join(releaseDir, 'argos-release.json'), 'utf8'))
  const sums = fs.readFileSync(path.join(releaseDir, 'SHA256SUMS.txt'), 'utf8')
  const match = new RegExp(`^([a-f0-9]{64})  ${artifactName.replaceAll('.', '\\.')}\\s*$`, 'm').exec(sums)
  if (!match || crypto.createHash('sha256').update(fs.readFileSync(archive)).digest('hex') !== match[1]) fail('SHA-256 do tarball Linux não confere.')
  const artifact = manifest.artifacts?.find((entry) => entry.name === artifactName)
  if (!artifact || artifact.platform !== 'linux-x64' || artifact.sha256 !== match[1]) fail('Manifesto Linux não corresponde ao tarball.')

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'argos-linux-smoke-'))
  let server
  try {
    const portable = path.join(temp, 'portable')
    fs.mkdirSync(portable)
    run('tar', ['-xzf', archive, '-C', portable])
    for (const relative of ['argos', 'argos-server', 'app/cli/argos.mjs', 'app/server/index.mjs', 'app/runtime/node', 'app/runtime/LICENSE', 'app/dist/index.html']) {
      if (!fs.existsSync(path.join(portable, relative))) fail(`Pacote Linux incompleto: ${relative}.`)
    }
    if (fs.existsSync(path.join(portable, 'data'))) fail('Tarball contém diretório data do usuário.')
    const node = path.join(portable, 'app/runtime/node')
    if (run(node, ['--version']) !== manifest.runtimes?.linux) fail('Runtime Linux diverge do manifesto.')
    if (!run(path.join(portable, 'argos'), ['--version']).includes(manifest.version)) fail('CLI Linux não devolveu a versão esperada.')

    const port = await freePort()
    server = spawn(path.join(portable, 'argos-server'), [], {
      cwd: portable,
      env: { ...process.env, HOME: temp, XDG_DATA_HOME: path.join(temp, 'xdg'), PORT: String(port), HOST: '127.0.0.1', ARGOS_DISABLE_UPDATE: '1' },
      stdio: 'ignore',
    })
    await waitForHealth(port, server)
    const base = `http://127.0.0.1:${port}`
    const page = await fetch(base)
    if (!page.ok || !(await page.text()).includes('<div id="root">')) fail('Interface local não foi servida pelo pacote.')
    const connection = await (await fetch(`${base}/api/connection`)).json()
    if (connection.connected) fail('O modo ao vivo informou sessão conectada sem um perfil de navegador.')
    const imported = await fetch(`${base}/api/archive/snapshots`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ handle: 'smokelinux', followers: ['alice', 'bob'], following: ['carol'], sourceFiles: ['smoke descartável'] }),
    })
    if (imported.status !== 201) fail(`Importação sintética falhou: HTTP ${imported.status} ${await imported.text()}.`)
    const history = await fetch(`${base}/api/history/smokelinux`)
    const historyBody = await history.json()
    if (!history.ok || historyBody.handle !== 'smokelinux' || historyBody.series?.length !== 1 || historyBody.series[0].followers !== 2) fail('Histórico não refletiu a importação sintética.')
    const scan = await fetch(`${base}/api/scan`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'smokelinux' }) })
    const scanBody = await scan.json().catch(() => null)
    if (scan.status !== 401 || scanBody?.error?.code !== 'no_session') {
      fail(`O modo ao vivo não pediu uma sessão do navegador: HTTP ${scan.status} ${JSON.stringify(scanBody)}.`)
    }
    if (!fs.existsSync(path.join(temp, 'xdg', 'argos', 'data', 'argos.db'))) fail('O servidor não gravou dados no caminho XDG padrão fora do pacote.')
    console.log(JSON.stringify({ ok: true, version: manifest.version, platform: 'linux-x64', checks: ['CLI', 'UI', 'API health', 'importação sintética', 'histórico', 'scan exige sessão'] }, null, 2))
  } finally {
    if (server?.pid && server.exitCode === null) {
      const exited = new Promise((resolve) => server.once('exit', resolve))
      server.kill('SIGTERM')
      await exited
    }
    fs.rmSync(temp, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(`Smoke Linux falhou: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
})
