import fs from 'node:fs'
import { spawn } from 'node:child_process'
import { CliError } from './client.mjs'
import { PACKAGE_ROOT } from './package.mjs'

export async function runForeground(script, args = [], env = {}) {
  if (!fs.existsSync(script)) throw new CliError(`Arquivo não encontrado no pacote: ${script}`, { code: 'missing_package_file' })
  const child = spawn(process.execPath, [script, ...args], {
    cwd: PACKAGE_ROOT,
    stdio: 'inherit',
    env: { ...process.env, ...env },
  })
  const forward = () => {
    try { child.kill() } catch { /* o processo já pode ter saído */ }
  }
  process.once('SIGINT', forward)
  process.once('SIGTERM', forward)
  const code = await new Promise((resolve) => {
    child.on('exit', (exitCode, signal) => resolve(signal ? 0 : exitCode ?? 1))
    child.on('error', () => resolve(1))
  })
  process.removeListener('SIGINT', forward)
  process.removeListener('SIGTERM', forward)
  if (code !== 0) process.exitCode = code
  return code
}
