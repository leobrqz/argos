import fs from 'node:fs'
import path from 'node:path'
import { ROOT, readChecksums, readJson, releaseContext, run, sha256File } from './release-common.mjs'

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const noLatest = args.includes('--no-latest')
const notesIndex = args.indexOf('--notes-file')
const notesArg = notesIndex >= 0 ? args[notesIndex + 1] : ''
const titleIndex = args.indexOf('--title')
const titleArg = titleIndex >= 0 ? args[titleIndex + 1] : ''
const context = releaseContext()

function fail(message) {
  throw new Error(message)
}

function git(gitArgs) {
  return run('git', ['-C', ROOT, ...gitArgs], { quiet: true }).trim()
}

function gh(ghArgs, { quiet = true } = {}) {
  const command = process.platform === 'win32' ? 'gh.exe' : 'gh'
  return run(command, ghArgs, { cwd: ROOT, quiet })
}

function requireArtifact(file) {
  if (!fs.existsSync(file)) fail(`Artefato ausente: ${file}. Rode npm run release:build.`)
}

function assertNotesOutsideRepo(file) {
  const resolved = path.resolve(file)
  const relative = path.relative(ROOT, resolved)
  if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) {
    fail('As notas de release precisam ficar fora do repositório.')
  }
  if (!fs.existsSync(resolved)) fail(`Arquivo de notas não encontrado: ${resolved}`)
  return resolved
}

try {
  const status = git(['status', '--porcelain'])
  if (status) fail('A árvore de trabalho precisa estar limpa antes de publicar uma release.')
  const branch = git(['branch', '--show-current'])
  if (branch !== 'main') fail(`A release precisa sair de main; branch atual: ${branch || '(detached)'}.`)

  git(['fetch', 'origin', 'main'])
  const head = git(['rev-parse', 'HEAD'])
  const origin = git(['rev-parse', 'origin/main'])
  if (head !== origin) fail('Envie o commit atual para origin/main antes de criar a tag.')

  const assets = [context.portablePath, context.installerPath, context.linuxPortablePath, context.manifestPath, context.checksumsPath]
  for (const asset of assets) requireArtifact(asset)
  const manifest = readJson(context.manifestPath)
  if (manifest.version !== context.version) fail(`O manifesto é da versão ${manifest.version}, mas package.json está em ${context.version}. Regenere os artefatos.`)
  const checksums = readChecksums(context.checksumsPath)
  for (const artifact of manifest.artifacts ?? []) {
    const expected = checksums.get(artifact.name)
    if (!expected) fail(`SHA-256 ausente no inventário para ${artifact.name}.`)
    if (sha256File(path.join(path.dirname(context.manifestPath), artifact.name)) !== expected) {
      fail(`SHA-256 divergente para ${artifact.name}. Regenere os artefatos.`)
    }
  }

  const notesFile = notesArg ? assertNotesOutsideRepo(notesArg) : ''
  const title = titleArg || `Argos ${context.tag}`

  const localTag = git(['tag', '--list', context.tag])
  if (localTag) {
    if (git(['cat-file', '-t', context.tag]) !== 'tag') fail(`A tag local ${context.tag} não é anotada.`)
    if (git(['rev-list', '-n', '1', context.tag]) !== head) fail(`A tag ${context.tag} aponta para outro commit. Tags são imutáveis.`)
  }

  const remoteTag = git(['ls-remote', '--tags', 'origin', `refs/tags/${context.tag}`, `refs/tags/${context.tag}^{}`])
  if (remoteTag) {
    const peeled = remoteTag.split(/\r?\n/).find((line) => line.includes(`${context.tag}^{}`))
    if (!peeled) fail(`A tag remota ${context.tag} não é anotada.`)
    if (peeled.split(/\s+/)[0] !== head) fail(`A tag remota ${context.tag} aponta para outro commit.`)
  }

  console.log(`Release ${context.tag}`)
  console.log(`Artefatos: ${assets.map((asset) => path.basename(asset)).join(', ')}`)
  console.log(`Notas: ${notesFile || 'geradas pelo GitHub CLI'}`)
  if (dryRun) {
    if (!localTag) console.log(`Plano: criar tag anotada ${context.tag}.`)
    if (!remoteTag) console.log(`Plano: enviar ${context.tag} para origin.`)
    console.log('Plano: criar/retomar draft, enviar os cinco ativos, verificar e publicar.')
    console.log('Dry-run: nada foi alterado.')
    process.exit(0)
  }

  try {
    gh(['auth', 'status'], { quiet: true })
  } catch {
    fail('GitHub CLI não autenticado. Rode gh auth login antes de publicar.')
  }

  if (!localTag) git(['tag', '-a', context.tag, '-m', `Argos ${context.tag}`])
  if (!remoteTag) git(['push', 'origin', context.tag])

  const releases = JSON.parse(gh(['release', 'list', '--limit', '1000', '--json', 'tagName,isDraft']) || '[]')
  const existing = Array.isArray(releases) ? releases.find((release) => release.tagName === context.tag) : null
  const assetNames = assets.map((asset) => path.basename(asset))

  if (existing) {
    const release = JSON.parse(gh(['release', 'view', context.tag, '--json', 'isDraft,assets']))
    if (!release.isDraft) fail(`A release ${context.tag} já foi publicada e é imutável.`)
    const unexpected = (release.assets ?? []).map((asset) => asset.name).filter((name) => !assetNames.includes(name))
    if (unexpected.length) fail(`O draft existente tem ativos inesperados: ${unexpected.join(', ')}.`)
  } else {
    const createArgs = ['release', 'create', context.tag, '--draft', '--verify-tag', '--title', title]
    if (notesFile) createArgs.push('--notes-file', notesFile)
    else createArgs.push('--generate-notes')
    run(process.platform === 'win32' ? 'gh.exe' : 'gh', createArgs, { cwd: ROOT })
  }

  for (const asset of assets) {
    run(process.platform === 'win32' ? 'gh.exe' : 'gh', ['release', 'upload', context.tag, asset, '--clobber'], { cwd: ROOT })
  }

  const editArgs = ['release', 'edit', context.tag, '--draft=false']
  if (!noLatest) editArgs.push('--latest')
  run(process.platform === 'win32' ? 'gh.exe' : 'gh', editArgs, { cwd: ROOT })

  const published = JSON.parse(gh(['release', 'view', context.tag, '--json', 'url,isDraft,assets']))
  if (published.isDraft) fail(`A release ${context.tag} continua como rascunho.`)
  const names = (published.assets ?? []).map((asset) => asset.name)
  for (const name of assetNames) {
    if (!names.includes(name)) fail(`O ativo ${name} não está na release publicada.`)
  }
  console.log(`Release publicada: ${published.url}`)
} catch (error) {
  console.error(`Release não publicada: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
}
