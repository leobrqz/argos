import fs from 'node:fs'
import { ROOT, releaseContext, run } from './release-common.mjs'

const args = new Set(process.argv.slice(2))
const dryRun = args.has('--dry-run')
const context = releaseContext()

function git(gitArgs, options = {}) {
  return run('git', ['-C', ROOT, ...gitArgs], options)
}

function gitOutput(gitArgs) {
  return git(gitArgs, { quiet: true }).trim()
}

function fail(message) {
  throw new Error(message)
}

try {
  const status = gitOutput(['status', '--porcelain'])
  if (status) fail('A árvore de trabalho precisa estar limpa antes de publicar uma release.')
  const branch = gitOutput(['branch', '--show-current'])
  if (branch !== 'main') fail(`A release precisa sair de main; branch atual: ${branch || '(detached)'}.`)

  git(['fetch', 'origin', 'main'])
  const head = gitOutput(['rev-parse', 'HEAD'])
  const origin = gitOutput(['rev-parse', 'origin/main'])
  if (head !== origin) fail('Envie o commit atual para origin/main antes de criar a tag.')

  const localTag = gitOutput(['tag', '--list', context.tag])
  if (localTag) {
    const type = gitOutput(['cat-file', '-t', context.tag])
    if (type !== 'tag') fail(`A tag local ${context.tag} não é anotada.`)
    if (gitOutput(['rev-list', '-n', '1', context.tag]) !== head) {
      fail(`A tag ${context.tag} já existe e aponta para outro commit. Tags são imutáveis.`)
    }
  }

  const remoteTag = gitOutput(['ls-remote', '--tags', 'origin', `refs/tags/${context.tag}`, `refs/tags/${context.tag}^{}`])
  if (remoteTag && !remoteTag.split(/\r?\n/).some((line) => line.includes(`${context.tag}^{}`))) {
    fail(`A tag remota ${context.tag} existe mas não é anotada.`)
  }
  if (remoteTag) {
    const peeled = remoteTag.split(/\r?\n/).find((line) => line.includes(`${context.tag}^{}`))
    const remoteCommit = peeled ? peeled.split(/\s+/)[0] : ''
    if (remoteCommit !== head) fail(`A tag remota ${context.tag} aponta para outro commit.`)
  }

  if (!localTag) {
    console.log(`Criando tag anotada ${context.tag}...`)
    if (!dryRun) git(['tag', '-a', context.tag, '-m', `Argos ${context.tag}`])
  }
  if (!remoteTag) {
    console.log(`Enviando ${context.tag} para origin...`)
    if (!dryRun) git(['push', 'origin', context.tag])
  } else {
    console.log(`A tag ${context.tag} já está no origin.`)
  }

  const manifestPath = context.manifestPath
  if (fs.existsSync(manifestPath)) {
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
      if (manifest.version === context.version) console.log(`Artefatos locais encontrados: ${context.version}.`)
      else console.log(`Aviso: os artefatos locais são da versão ${manifest.version}, não ${context.version}; o workflow vai reconstruir.`)
    } catch {
      console.log('Aviso: não consegui ler o manifesto local; o workflow vai reconstruir.')
    }
  } else {
    console.log('Nenhum artefato local; o workflow do GitHub vai construir a release.')
  }

  if (dryRun) {
    console.log(`Dry-run: nada foi criado ou enviado. Tag planejada: ${context.tag}.`)
  } else {
    console.log(`Tag ${context.tag} enviada. O workflow Release vai construir e publicar os artefatos.`)
    console.log('Acompanhe em https://github.com/leobrqz/argos/actions')
  }
} catch (error) {
  console.error(`Release não publicada: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
}
