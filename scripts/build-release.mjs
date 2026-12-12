import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import {
  DIST_DIR,
  RELEASE_FORMAT,
  ROOT,
  extractTarXz,
  findCsc,
  formatBytes,
  linuxNodeRuntime,
  linuxPortableWrapper,
  nodeRuntime,
  officialSha256,
  parseStableSemver,
  releaseContext,
  run,
  runNpm,
  runPowerShell,
  sha256File,
  tarGzipDirectory,
  writeChecksums,
  zipDirectory,
} from './release-common.mjs'

const args = new Set(process.argv.slice(2))
const validateOnly = args.has('--validate-only')
const skipChecks = args.has('--skip-checks')
const noSmoke = args.has('--no-smoke')
const keepStaging = args.has('--keep-staging')
const help = args.has('--help') || args.has('-h')
const outputIndex = process.argv.indexOf('--output-dir')
if (outputIndex >= 0 && (!process.argv[outputIndex + 1] || process.argv[outputIndex + 1].startsWith('--'))) {
  throw new Error('--output-dir exige o caminho da pasta de artefatos.')
}
const outputDir = path.resolve(outputIndex >= 0 ? process.argv[outputIndex + 1] : DIST_DIR)

function log(message = '') {
  process.stdout.write(`${message}\n`)
}

function copyTree(source, destination, filter) {
  if (!fs.existsSync(source)) throw new Error(`Arquivo obrigatório ausente: ${source}`)
  fs.cpSync(source, destination, {
    recursive: true,
    dereference: true,
    filter: filter ? (sourcePath) => filter(sourcePath) : undefined,
  })
}

function writePortableReadme(portableRoot) {
  const text = [
    'Argos — pacote portátil Windows x64',
    '',
    '1. Extraia esta pasta em um local com permissão de escrita.',
    '2. Abra Argos.exe. Ele inicia o servidor local e abre o painel no navegador.',
    '3. Use o ícone do Argos na bandeja para abrir o painel, a pasta de dados, o log ou sair.',
    '',
    'Na primeira vez, use "Instalar navegadores (Playwright)" no menu da bandeja',
    'para baixar Firefox e Chromium usados nas verificações.',
    'As verificações usam a sessão do Firefox ou Chrome deste computador, ou uma sessão manual.',
    'Os dados ficam em data\\ dentro desta pasta (ou em ARGOS_DATA_DIR, se definido).',
    'Os comandos argos.cmd e argos-server.cmd continuam disponíveis para uso avançado.',
    'Para instalar no menu Iniciar/Path, use Argos-Setup-x64.exe.',
    '',
  ].join('\r\n')
  fs.writeFileSync(path.join(portableRoot, 'LEIA-ME.txt'), text, 'utf8')
}

function buildPortableLauncher(portableRoot, staging, csc, version) {
  const source = path.join(ROOT, 'desktop', 'launcher', 'Argos.cs')
  if (!fs.existsSync(source)) throw new Error(`Launcher Windows ausente: ${source}`)
  const iconPng = path.join(DIST_DIR, 'icon-192.png')
  if (!fs.existsSync(iconPng)) throw new Error(`Ícone do launcher ausente: ${iconPng}`)
  const icon = path.join(staging, 'argos-launcher.ico')
  runPowerShell([
    'Add-Type -AssemblyName System.Drawing',
    '$source = [System.Drawing.Image]::FromFile($env:ARGOS_ICON_PNG)',
    '$bitmap = New-Object System.Drawing.Bitmap 64, 64',
    '$graphics = [System.Drawing.Graphics]::FromImage($bitmap)',
    '$graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic',
    '$graphics.DrawImage($source, 0, 0, 64, 64)',
    '$graphics.Dispose()',
    '$source.Dispose()',
    '$icon = [System.Drawing.Icon]::FromHandle($bitmap.GetHicon())',
    '$stream = [System.IO.File]::Create($env:ARGOS_ICON_ICO)',
    '$icon.Save($stream)',
    '$stream.Close()',
    '$icon.Dispose()',
    '$bitmap.Dispose()',
  ].join('\r\n'), { ARGOS_ICON_PNG: iconPng, ARGOS_ICON_ICO: icon })
  const numericVersion = `${version}.0`
  const assembly = path.join(staging, 'AssemblyInfo.Launcher.cs')
  fs.writeFileSync(assembly, [
    'using System.Reflection;',
    '[assembly: AssemblyTitle("Argos")]',
    '[assembly: AssemblyDescription("Inicializador portátil do Argos")]',
    '[assembly: AssemblyProduct("Argos")]',
    '[assembly: AssemblyCompany("Argos")]',
    `[assembly: AssemblyVersion("${numericVersion}")]`,
    `[assembly: AssemblyFileVersion("${numericVersion}")]`,
    `[assembly: AssemblyInformationalVersion("${version}")]`,
    '',
  ].join('\n'), 'utf8')
  const launcher = path.join(portableRoot, 'Argos.exe')
  const launcherArgs = [
    '/nologo',
    '/target:winexe',
    '/platform:x64',
    '/optimize+',
    '/codepage:65001',
    `/win32icon:${icon}`,
    `/out:${launcher}`,
  ]
  for (const reference of csc.references) launcherArgs.push(`/reference:${reference}`)
  launcherArgs.push(assembly, source)
  run(csc.csc, launcherArgs)
  if (!fs.existsSync(launcher)) throw new Error(`Launcher Windows não foi gerado: ${launcher}`)
}

async function downloadLinuxNode(destination) {
  const runtime = linuxNodeRuntime()
  log(`Baixando runtime oficial ${runtime.version} para Linux x64...`)
  const [archiveResponse, sumsResponse] = await Promise.all([
    fetch(runtime.url),
    fetch(`https://nodejs.org/dist/${runtime.version}/SHASUMS256.txt`),
  ])
  if (!archiveResponse.ok) throw new Error(`Download do runtime Linux falhou: HTTP ${archiveResponse.status} (${runtime.url}).`)
  if (!sumsResponse.ok) throw new Error(`SHA-256 oficial do runtime Linux indisponível: HTTP ${sumsResponse.status}.`)
  const bytes = Buffer.from(await archiveResponse.arrayBuffer())
  const filename = path.basename(runtime.url)
  const expected = officialSha256(await sumsResponse.text(), filename)
  if (!expected || sha256FileBytes(bytes) !== expected) throw new Error('SHA-256 do runtime Linux não confere com o arquivo oficial SHASUMS256.txt.')
  fs.writeFileSync(destination, bytes)
  return runtime
}

function sha256FileBytes(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex')
}

async function buildLinuxPortable(staging, appRoot) {
  const portableRoot = path.join(staging, 'linux-portable')
  const linuxApp = path.join(portableRoot, 'app')
  fs.mkdirSync(linuxApp, { recursive: true })
  for (const entry of ['bin', 'cli', 'server']) {
    copyTree(path.join(ROOT, entry), path.join(linuxApp, entry), (sourcePath) => !/\.test\.[cm]?js$/i.test(sourcePath))
  }
  copyTree(path.join(appRoot, 'dist'), path.join(linuxApp, 'dist'))
  copyTree(path.join(appRoot, 'node_modules'), path.join(linuxApp, 'node_modules'))
  fs.mkdirSync(path.join(linuxApp, 'scripts'), { recursive: true })
  fs.copyFileSync(path.join(ROOT, 'scripts', 'agent-webhook-receiver.mjs'), path.join(linuxApp, 'scripts', 'agent-webhook-receiver.mjs'))
  for (const file of ['package.json', 'CLI.md', 'README.md', 'LICENSE']) {
    fs.copyFileSync(path.join(ROOT, file), path.join(linuxApp, file))
  }
  fs.copyFileSync(path.join(ROOT, 'LICENSE'), path.join(portableRoot, 'LICENSE'))

  const runtimeDir = path.join(linuxApp, 'runtime')
  fs.mkdirSync(runtimeDir, { recursive: true })
  const archive = path.join(staging, 'node-linux-x64.tar.xz')
  await downloadLinuxNode(archive)
  const extracted = path.join(staging, 'node-linux')
  extractTarXz(archive, extracted)
  fs.copyFileSync(path.join(extracted, 'bin', 'node'), path.join(runtimeDir, 'node'))
  fs.copyFileSync(path.join(extracted, 'LICENSE'), path.join(runtimeDir, 'LICENSE'))
  fs.chmodSync(path.join(runtimeDir, 'node'), 0o755)

  fs.writeFileSync(path.join(portableRoot, 'argos'), linuxPortableWrapper('cli/argos.mjs'), 'utf8')
  fs.writeFileSync(path.join(portableRoot, 'argos-server'), linuxPortableWrapper('server/index.mjs'), 'utf8')
  fs.chmodSync(path.join(portableRoot, 'argos'), 0o755)
  fs.chmodSync(path.join(portableRoot, 'argos-server'), 0o755)
  fs.writeFileSync(path.join(portableRoot, 'LEIA-ME.txt'), [
    'Argos — pacote portátil Linux x86-64', '',
    'Extraia o arquivo e rode ./argos setup uma vez para baixar Firefox e Chromium do Playwright.',
    'No Linux, ./argos setup --with-deps instala também as bibliotecas de sistema (pode pedir sudo).',
    'Depois rode ./argos serve e, em outro terminal, ./argos open.',
    'As verificações ao vivo usam a sessão do Firefox ou Chrome deste computador, ou uma sessão manual no painel.',
    'Os dados ficam em XDG_DATA_HOME/argos/data ou ~/.local/share/argos/data (ou em ARGOS_DATA_DIR, se definido).',
    'O pacote inclui o runtime Node.js 24 x64.', '',
  ].join('\n'), 'utf8')
  return portableRoot
}

async function build() {
  const context = releaseContext(undefined, outputDir)
  parseStableSemver(context.version)
  const runtime = nodeRuntime()
  const csc = findCsc()

  log(`Argos ${context.version} (${context.tag})`)
  log(`Node: ${runtime.version} (${runtime.path})`)
  log(`csc: ${csc.csc}`)
  if (validateOnly) {
    log('Pré-requisitos de release válidos. Nenhum artefato foi gerado.')
    return
  }

  if (!skipChecks) {
    log('\n[1/5] Testes')
    runNpm(['test'])
    log('\n[2/5] Build da interface')
    runNpm(['run', 'build'])
  } else {
    log('\n[1/5] Verificações puladas (-skip-checks).')
    log('[2/5] Usando dist existente.')
  }

  const indexFile = path.join(DIST_DIR, 'index.html')
  if (!fs.existsSync(indexFile)) throw new Error('dist/index.html não existe. Rode npm run build antes.')

  fs.mkdirSync(outputDir, { recursive: true })
  fs.rmSync(path.join(outputDir, 'release-staging'), { recursive: true, force: true })
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'argos-release-'))
  log(`Staging: ${staging}`)

  try {
    const portableRoot = path.join(staging, 'portable')
    const appRoot = path.join(portableRoot, 'app')
    fs.mkdirSync(appRoot, { recursive: true })

    log('\n[3/5] Montando pacote portátil')
    for (const entry of ['bin', 'cli', 'server']) {
      copyTree(path.join(ROOT, entry), path.join(appRoot, entry), (sourcePath) => !/\.test\.[cm]?js$/i.test(sourcePath))
    }
    const releaseNames = new Set([
      path.basename(context.portablePath),
      path.basename(context.installerPath),
      path.basename(context.manifestPath),
      path.basename(context.checksumsPath),
      'release-staging',
    ])
    copyTree(path.join(ROOT, 'dist'), path.join(appRoot, 'dist'), (sourcePath) => {
      const relative = path.relative(DIST_DIR, sourcePath).split(path.sep)
      if (relative.length > 0 && releaseNames.has(relative[0])) return false
      return !/\.test\.[cm]?js$/i.test(sourcePath)
    })
    fs.mkdirSync(path.join(appRoot, 'scripts'), { recursive: true })
    fs.copyFileSync(path.join(ROOT, 'scripts', 'agent-webhook-receiver.mjs'), path.join(appRoot, 'scripts', 'agent-webhook-receiver.mjs'))
    for (const file of ['package.json', 'CLI.md', 'README.md', 'LICENSE']) {
      fs.copyFileSync(path.join(ROOT, file), path.join(appRoot, file))
    }
    fs.copyFileSync(path.join(ROOT, 'LICENSE'), path.join(portableRoot, 'LICENSE'))
    fs.copyFileSync(path.join(ROOT, 'installer', 'uninstall.ps1'), path.join(portableRoot, 'uninstall.ps1'))

    const npmStage = path.join(staging, 'npm')
    fs.mkdirSync(npmStage, { recursive: true })
    for (const file of ['package.json', 'package-lock.json']) {
      fs.copyFileSync(path.join(ROOT, file), path.join(npmStage, file))
    }
    log('Instalando dependências de produção em staging...')
    runNpm(['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: npmStage })
    copyTree(path.join(npmStage, 'node_modules'), path.join(appRoot, 'node_modules'))
    fs.rmSync(npmStage, { recursive: true, force: true })

    fs.mkdirSync(path.join(appRoot, 'runtime'), { recursive: true })
    fs.copyFileSync(runtime.path, path.join(appRoot, 'runtime', 'node.exe'))
    if (!fs.existsSync(path.join(appRoot, 'node_modules', 'playwright', 'cli.js'))) {
      throw new Error('Playwright não foi incluído no pacote de produção.')
    }

    const wrapper = (entry) => [
      '@echo off',
      'setlocal',
      'set "ARGOS_HOME=%~dp0"',
      'if not defined ARGOS_DATA_DIR set "ARGOS_DATA_DIR=%ARGOS_HOME%data"',
      'if not exist "%ARGOS_HOME%app\\runtime\\node.exe" (',
      '  echo Pacote do Argos incompleto. Baixe a release novamente. 1>&2',
      '  exit /b 6',
      ')',
      `"%ARGOS_HOME%app\\runtime\\node.exe" "%ARGOS_HOME%app\\${entry}" %*`,
      'exit /b %ERRORLEVEL%',
      '',
    ].join('\r\n')
    fs.writeFileSync(path.join(portableRoot, 'argos.cmd'), wrapper('cli\\argos.mjs'), 'utf8')
    fs.writeFileSync(path.join(portableRoot, 'argos-server.cmd'), wrapper('server\\index.mjs'), 'utf8')
    writePortableReadme(portableRoot)
    buildPortableLauncher(portableRoot, staging, csc, context.version)

    log('\n[4/5] Gerando pacotes portáteis e instalador')
    const linuxPortable = await buildLinuxPortable(staging, appRoot)
    zipDirectory(portableRoot, context.portablePath)
    fs.rmSync(context.linuxPortablePath, { force: true })
    tarGzipDirectory(linuxPortable, context.linuxPortablePath, ['argos', 'argos-server', 'app/runtime/node'])

    const assemblyInfo = path.join(staging, 'AssemblyInfo.g.cs')
    const numericVersion = `${context.major}.${context.minor}.${context.patch}.0`
    fs.writeFileSync(assemblyInfo, [
      'using System.Reflection;',
      '[assembly: AssemblyTitle("Argos Setup")]',
      '[assembly: AssemblyProduct("Argos")]',
      '[assembly: AssemblyCompany("Argos")]',
      `[assembly: AssemblyVersion("${numericVersion}")]`,
      `[assembly: AssemblyFileVersion("${numericVersion}")]`,
      `[assembly: AssemblyInformationalVersion("${context.version}")]`,
      '',
    ].join('\n'), 'utf8')

    fs.rmSync(context.installerPath, { force: true })
    const cscArgs = ['/nologo', '/target:winexe', '/platform:x64', '/optimize+', `/out:${context.installerPath}`]
    for (const reference of csc.references) cscArgs.push(`/reference:${reference}`)
    cscArgs.push(`/resource:${context.portablePath},ArgosPayload.zip`)
    cscArgs.push(path.join(ROOT, 'installer', 'ArgosSetup.cs'), assemblyInfo)
    run(csc.csc, cscArgs)

    log('\n[5/5] Manifesto, checksums e smoke')
    const manifest = {
      format: RELEASE_FORMAT,
      name: 'argos',
      version: context.version,
      tag: context.tag,
      builtAt: new Date().toISOString(),
      platform: 'win32-x64',
      platforms: ['win32-x64', 'linux-x64'],
      node: runtime.version,
      runtimes: { windows: runtime.version, linux: linuxNodeRuntime().version },
      artifacts: [
        { file: context.portablePath, platform: 'win32-x64' },
        { file: context.installerPath, platform: 'win32-x64' },
        { file: context.linuxPortablePath, platform: 'linux-x64' },
      ].map(({ file, platform }) => ({
        platform,
        name: path.basename(file),
        bytes: fs.statSync(file).size,
        sha256: sha256File(file),
      })),
    }
    fs.writeFileSync(context.manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
    const checksums = writeChecksums([context.portablePath, context.installerPath, context.linuxPortablePath, context.manifestPath], context.checksumsPath)

    if (!noSmoke) {
      run(process.execPath, [path.join(ROOT, 'scripts', 'test-release-package.mjs'), '--release-dir', outputDir])
      run(process.execPath, [path.join(ROOT, 'scripts', 'test-portable-update.mjs'), '--release-dir', outputDir])
    }

    log('')
    log(`Portátil:   ${context.portablePath} (${formatBytes(fs.statSync(context.portablePath).size)})`)
    log(`Linux:      ${context.linuxPortablePath} (${formatBytes(fs.statSync(context.linuxPortablePath).size)})`)
    log(`Instalador: ${context.installerPath} (${formatBytes(fs.statSync(context.installerPath).size)})`)
    log(`Manifesto:  ${context.manifestPath}`)
    log(`Checksums:  ${context.checksumsPath}`)
    for (const entry of checksums) log(`  ${entry}`)
  } finally {
    if (!keepStaging) {
      fs.rmSync(staging, { recursive: true, force: true })
    } else {
      log(`Staging preservado em ${staging}`)
    }
  }
}

if (help) {
  log('Uso: node scripts/build-release.mjs [--validate-only] [--skip-checks] [--no-smoke] [--keep-staging] [--output-dir <pasta>]')
  process.exit(0)
}

try {
  await build()
} catch (error) {
  log(`\nFalha no release: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
}
