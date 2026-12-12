import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export const RELEASE_REPOSITORY = 'leobrqz/argos'
export const RELEASE_OWNER = 'leobrqz'
export const RELEASE_PROJECT = 'argos'
export const RELEASES_URL = `https://github.com/${RELEASE_REPOSITORY}/releases`
export const LATEST_RELEASE_URL = `https://api.github.com/repos/${RELEASE_REPOSITORY}/releases/latest`
export const RELEASE_MANIFEST = 'argos-release.json'
export const RELEASE_CHECKSUMS = 'SHA256SUMS.txt'
export const RELEASE_FORMAT = 'argos-release'
export const WINDOWS_ASSET = 'Argos-Windows-x64.zip'
export const LINUX_ASSET = 'Argos-Linux-x64.tar.gz'
export const MAX_RELEASE_NOTES = 16000
export const MAX_MANIFEST_BYTES = 2 * 1024 * 1024
export const MAX_PACKAGE_BYTES = 400 * 1024 * 1024

const STABLE_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const SHA256 = /^[a-f0-9]{64}$/
const ASSET_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
])

export class UpdateError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'UpdateError'
    this.code = code
  }
}

export function parseStableVersion(value) {
  const text = String(value ?? '').trim().replace(/^v/i, '')
  const match = STABLE_VERSION.exec(text)
  if (!match) return null
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

export function compareVersions(left, right) {
  const first = parseStableVersion(left)
  const second = parseStableVersion(right)
  if (!first || !second) return null
  for (let position = 0; position < 3; position += 1) {
    if (first[position] !== second[position]) return first[position] > second[position] ? 1 : -1
  }
  return 0
}

export function isNewerVersion(candidate, current) {
  return compareVersions(candidate, current) === 1
}

export function platformKey(platform = process.platform, arch = process.arch) {
  if (platform === 'win32' && arch === 'x64') return 'win32-x64'
  if (platform === 'linux' && arch === 'x64') return 'linux-x64'
  return null
}

export function platformAssetName(key) {
  if (key === 'win32-x64') return WINDOWS_ASSET
  if (key === 'linux-x64') return LINUX_ASSET
  return null
}

export function releaseUrl(version) {
  return `${RELEASES_URL}/tag/v${version}`
}

function resolveExistingPath(target) {
  let current = path.resolve(target)
  const missing = []
  while (true) {
    try {
      const real = fs.realpathSync.native ? fs.realpathSync.native(current) : fs.realpathSync(current)
      return path.resolve(real, ...missing.reverse())
    } catch {
      const parent = path.dirname(current)
      if (parent === current) return path.resolve(target)
      missing.push(path.basename(current))
      current = parent
    }
  }
}

export function isPathInside(parent, child) {
  const windows = process.platform === 'win32'
  const base = resolveExistingPath(parent)
  const target = resolveExistingPath(child)
  const relative = windows
    ? path.relative(base.toLowerCase(), target.toLowerCase())
    : path.relative(base, target)
  if (relative === '') return true
  return !relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative)
}

function invalidMetadata(message = 'Os dados da atualização são inválidos.') {
  return new UpdateError('invalid_metadata', message)
}

function validAssetUrl(value, name, version, allowLocalAssets = false) {
  let url
  try {
    url = new URL(String(value))
  } catch {
    throw invalidMetadata(`O endereço do arquivo ${name} é inválido.`)
  }
  const expectedPath = `/${RELEASE_REPOSITORY}/releases/download/v${version}/${name}`
  const local = allowLocalAssets && url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname)
  if (!local && (url.protocol !== 'https:' || !ASSET_HOSTS.has(url.hostname) || url.pathname !== expectedPath)) {
    throw invalidMetadata(`O endereço do arquivo ${name} não aponta para a release oficial do Argos.`)
  }
  return url.toString()
}

function readAsset(asset, name, version, allowLocalAssets = false) {
  if (!asset || typeof asset !== 'object') return null
  if (asset.name !== name) return null
  const size = Number(asset.size)
  if (!Number.isSafeInteger(size) || size <= 0) {
    throw invalidMetadata(`O arquivo ${name} está vazio ou tem tamanho inválido.`)
  }
  return {
    name,
    size,
    url: validAssetUrl(asset.browser_download_url, name, version, allowLocalAssets),
  }
}

export function normalizeRelease(payload, { currentVersion, platform = process.platform, arch = process.arch, allowLocalAssets = false } = {}) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw invalidMetadata('A resposta da release não é um objeto válido.')
  }
  if (payload.draft === true || payload.prerelease === true) {
    throw invalidMetadata('A release mais recente ainda não é estável.')
  }
  const tag = typeof payload.tag_name === 'string' ? payload.tag_name.trim() : ''
  const version = tag.startsWith('v') ? tag.slice(1) : ''
  if (!parseStableVersion(version)) {
    throw invalidMetadata('A release não informou uma versão estável válida.')
  }
  const expectedUrl = releaseUrl(version)
  if (payload.html_url !== expectedUrl) {
    throw invalidMetadata('O endereço da release não corresponde ao repositório oficial do Argos.')
  }
  if (!isNewerVersion(version, currentVersion)) return null

  const key = platformKey(platform, arch)
  const packageName = platformAssetName(key)
  if (!key || !packageName) {
    throw new UpdateError('unsupported_platform', 'Esta plataforma não tem pacote de atualização publicado.')
  }

  const assets = Array.isArray(payload.assets) ? payload.assets : []
  const packageAsset = assets.map((asset) => readAsset(asset, packageName, version, allowLocalAssets)).find(Boolean)
  if (!packageAsset) {
    throw new UpdateError('missing_asset', `A release não contém o arquivo ${packageName}.`)
  }
  if (packageAsset.size > MAX_PACKAGE_BYTES) {
    throw invalidMetadata('O pacote de atualização excede o tamanho máximo permitido.')
  }
  const manifestAsset = assets.map((asset) => readAsset(asset, RELEASE_MANIFEST, version, allowLocalAssets)).find(Boolean) ?? null
  const checksumsAsset = assets.map((asset) => readAsset(asset, RELEASE_CHECKSUMS, version, allowLocalAssets)).find(Boolean) ?? null
  if (!manifestAsset && !checksumsAsset) {
    throw new UpdateError('missing_asset', 'A release não contém o manifesto nem os checksums de integridade.')
  }
  if (manifestAsset && manifestAsset.size > MAX_MANIFEST_BYTES) {
    throw invalidMetadata('O manifesto da release é grande demais.')
  }
  if (checksumsAsset && checksumsAsset.size > MAX_MANIFEST_BYTES) {
    throw invalidMetadata('O arquivo de checksums da release é grande demais.')
  }

  const notes = typeof payload.body === 'string' ? payload.body.slice(0, MAX_RELEASE_NOTES) : ''
  return {
    version,
    tag: `v${version}`,
    releaseUrl: expectedUrl,
    notes,
    publishedAt: typeof payload.published_at === 'string' ? payload.published_at : null,
    platform: key,
    package: packageAsset,
    manifest: manifestAsset,
    checksums: checksumsAsset,
  }
}

export function validateManifest(text, { version, platform, packageName }) {
  let payload
  try {
    payload = JSON.parse(String(text))
  } catch {
    throw invalidMetadata('O manifesto da release não é um JSON válido.')
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw invalidMetadata('O manifesto da release não é um objeto válido.')
  }
  if (payload.format !== RELEASE_FORMAT || payload.name !== RELEASE_PROJECT) {
    throw invalidMetadata('O manifesto não pertence ao Argos.')
  }
  if (payload.version !== version) {
    throw invalidMetadata('A versão do manifesto não corresponde à release.')
  }
  const artifacts = Array.isArray(payload.artifacts) ? payload.artifacts : []
  const artifact = artifacts.find((entry) => entry && entry.name === packageName && (entry.platform === undefined || entry.platform === platform))
  if (!artifact) {
    throw new UpdateError('missing_asset', 'O manifesto não lista o pacote desta plataforma.')
  }
  const bytes = Number(artifact.bytes)
  const sha256 = String(artifact.sha256 ?? '').toLowerCase()
  if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > MAX_PACKAGE_BYTES || !SHA256.test(sha256)) {
    throw invalidMetadata('O manifesto tem tamanho ou checksum inválido para o pacote.')
  }
  return { name: packageName, bytes, sha256 }
}

export function parseChecksums(text, packageName) {
  const lines = String(text).split(/\r?\n/)
  for (const line of lines) {
    const match = /^([a-f0-9]{64}) {2}(.+)$/i.exec(line.trim())
    if (!match) continue
    if (match[2] === packageName) return { name: packageName, sha256: match[1].toLowerCase() }
  }
  return null
}

export function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

export function safePowerShellString(value) {
  return `'${String(value).replaceAll("'", "''")}'`
}

export function renderWindowsApplyScript() {
  return String.raw`param(
  [Parameter(Mandatory = $true)][string]$ConfigPath
)
$ErrorActionPreference = 'Stop'
$config = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json
$ParentPid = [int]$config.parentPid
$InstallRoot = [string]$config.installRoot
$StagedApp = [string]$config.stagedApp
$StagedRoot = [string]$config.stagedRoot
$ReplaceRoot = [bool]$config.replaceRoot
$LauncherPid = 0
if ($null -ne $config.launcherPid) { $LauncherPid = [int]$config.launcherPid }
$Version = [string]$config.version
$RestartPath = [string]$config.restartPath
$HealthUrl = [string]$config.healthUrl
$WorkDir = [string]$config.workDir
$LogPath = [string]$config.logPath

foreach ($entry in $config.environment.PSObject.Properties) {
  Set-Item -Path ('Env:' + $entry.Name) -Value ([string]$entry.Value)
}

function Write-Log([string]$Message) {
  try {
    $line = '[' + (Get-Date -Format 'yyyy-MM-ddTHH:mm:ss') + '] ' + $Message
    Add-Content -LiteralPath $LogPath -Value $line
  } catch { }
}

function Test-Health {
  try {
    $response = Invoke-WebRequest -UseBasicParsing -Uri $HealthUrl -TimeoutSec 2 -ErrorAction Stop
    $body = [string]$response.Content
    return $response.StatusCode -eq 200 -and $body.Contains('"app":"argos"') -and $body.Contains('"version":"' + $Version + '"')
  } catch {
    return $false
  }
}

function Start-Argos {
  if ([System.IO.Path]::GetExtension($RestartPath) -ieq '.exe') {
    return Start-Process -FilePath $RestartPath -WorkingDirectory $InstallRoot -WindowStyle Hidden -PassThru
  }
  $shell = $env:ComSpec
  if (-not $shell) { $shell = 'cmd.exe' }
  $arguments = '/d /s /c ""' + $RestartPath + '""'
  return Start-Process -FilePath $shell -ArgumentList $arguments -WorkingDirectory $InstallRoot -WindowStyle Hidden -PassThru
}

$app = Join-Path $InstallRoot 'app'
$stamp = Get-Date -Format 'yyyyMMddHHmmss'
$old = Join-Path $InstallRoot ('app.old-' + $Version + '-' + $stamp)
$rootBackup = Join-Path $InstallRoot ('root.old-' + $Version + '-' + $stamp)
$rootCopied = New-Object System.Collections.ArrayList
$rootSwapped = $false
$appSwapped = $false
$parentStopped = $false
$restarted = $null

function Restore-Root {
  if (-not $rootSwapped) { return }
  foreach ($name in $rootCopied) {
    $target = Join-Path $InstallRoot ([string]$name)
    if (Test-Path -LiteralPath $target) {
      Remove-Item -LiteralPath $target -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
  if (Test-Path -LiteralPath $rootBackup) {
    foreach ($item in Get-ChildItem -LiteralPath $rootBackup -Force) {
      Move-Item -LiteralPath $item.FullName -Destination (Join-Path $InstallRoot $item.Name) -Force
    }
    Remove-Item -LiteralPath $rootBackup -Recurse -Force -ErrorAction SilentlyContinue
  }
}

function Restore-App {
  if (-not $appSwapped) { return }
  if (Test-Path -LiteralPath $app) {
    Move-Item -LiteralPath $app -Destination ($app + '.failed-' + $stamp) -ErrorAction SilentlyContinue
  }
  if (Test-Path -LiteralPath $old) {
    Move-Item -LiteralPath $old -Destination $app -Force
  }
}

try {
  Write-Log ('Aguardando o Argos encerrar (PID ' + $ParentPid + ').')
  $deadline = (Get-Date).AddSeconds(90)
  while ((Get-Process -Id $ParentPid -ErrorAction SilentlyContinue) -and ((Get-Date) -lt $deadline)) {
    Start-Sleep -Milliseconds 500
  }
  if (Get-Process -Id $ParentPid -ErrorAction SilentlyContinue) {
    throw 'O Argos não encerrou dentro do tempo esperado; a atualização foi cancelada.'
  }
  $parentStopped = $true
  Start-Sleep -Seconds 1

  if ($LauncherPid -gt 0) {
    $launcher = Get-Process -Id $LauncherPid -ErrorAction SilentlyContinue
    if ($launcher) {
      $matchesLauncher = $false
      try {
        $expected = Join-Path $InstallRoot 'Argos.exe'
        $matchesLauncher = [string]::Equals(
          [System.IO.Path]::GetFullPath($launcher.Path),
          [System.IO.Path]::GetFullPath($expected),
          [System.StringComparison]::OrdinalIgnoreCase)
      } catch { }
      if ($matchesLauncher) {
        Write-Log ('Encerrando o launcher para liberar Argos.exe (PID ' + $LauncherPid + ').')
        Stop-Process -Id $LauncherPid -Force -ErrorAction SilentlyContinue
        $launcherDeadline = (Get-Date).AddSeconds(10)
        while ((Get-Process -Id $LauncherPid -ErrorAction SilentlyContinue) -and ((Get-Date) -lt $launcherDeadline)) {
          Start-Sleep -Milliseconds 250
        }
        if (Get-Process -Id $LauncherPid -ErrorAction SilentlyContinue) {
          throw 'O launcher não encerrou; não é possível substituir Argos.exe.'
        }
      } else {
        Write-Log ('PID do launcher não corresponde a ' + (Join-Path $InstallRoot 'Argos.exe') + '; seguindo sem encerrá-lo.')
      }
    }
  }

  if ($ReplaceRoot -and -not (Test-Path -LiteralPath $StagedRoot)) {
    throw 'O pacote não tem a raiz portátil esperada; a atualização foi cancelada.'
  }

  Write-Log ('Trocando ' + $app + ' por ' + $StagedApp + '.')
  Move-Item -LiteralPath $app -Destination $old
  try {
    Move-Item -LiteralPath $StagedApp -Destination $app
    $appSwapped = $true
  } catch {
    if (Test-Path -LiteralPath $app) { Remove-Item -LiteralPath $app -Recurse -Force -ErrorAction SilentlyContinue }
    Move-Item -LiteralPath $old -Destination $app
    throw
  }

  if ($ReplaceRoot) {
    New-Item -ItemType Directory -Path $rootBackup -Force | Out-Null
    $rootSwapped = $true
    foreach ($item in Get-ChildItem -LiteralPath $StagedRoot -Force) {
      if ($item.Name -in @('app', 'data', '.updates')) { continue }
      if ($item.Name -like 'root.old-*' -or $item.Name -like 'root.failed-*') { continue }
      $target = Join-Path $InstallRoot $item.Name
      if (Test-Path -LiteralPath $target) {
        Move-Item -LiteralPath $target -Destination (Join-Path $rootBackup $item.Name) -Force
      }
      [void]$rootCopied.Add($item.Name)
      Copy-Item -LiteralPath $item.FullName -Destination $target -Recurse -Force
    }
    $rootSwapped = $true
    Write-Log 'Arquivos da raiz portátil atualizados (inclui Argos.exe).'
  }

  Write-Log 'Iniciando o Argos atualizado.'
  $restarted = Start-Argos
  $healthy = $false
  $healthDeadline = (Get-Date).AddSeconds(60)
  while ((Get-Date) -lt $healthDeadline) {
    if (Test-Health) { $healthy = $true; break }
    Start-Sleep -Seconds 1
  }

  if (-not $healthy) {
    throw 'A nova versão não respondeu ao teste de saúde.'
  }

  Write-Log 'Atualização aplicada com sucesso.'
  Remove-Item -LiteralPath $old -Recurse -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $rootBackup -Recurse -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $WorkDir -Recurse -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $ConfigPath -Force -ErrorAction SilentlyContinue
  if ($config.launcherPath) { Remove-Item -LiteralPath ([string]$config.launcherPath) -Force -ErrorAction SilentlyContinue }
  exit 0
} catch {
  Write-Log ('Falha na atualização: ' + $_.Exception.Message)
  if ($restarted -and -not $restarted.HasExited) {
    & taskkill.exe /PID $restarted.Id /T /F | Out-Null
  }
  if ($parentStopped) {
    Start-Sleep -Seconds 1
    Restore-Root
    Restore-App
    Write-Log 'Restaurando a versão anterior.'
    try { Start-Argos | Out-Null } catch { Write-Log ('Não consegui reiniciar a versão anterior: ' + $_.Exception.Message) }
  }
  exit 1
}
`
}

export function renderWindowsApplyLauncher() {
  return String.raw`param(
  [Parameter(Mandatory = $true)][string]$ConfigPath,
  [Parameter(Mandatory = $true)][string]$ApplyScript,
  [Parameter(Mandatory = $true)][string]$LogPath
)
$ErrorActionPreference = 'Stop'

function Write-LaunchLog([string]$Message) {
  try {
    $line = '[' + (Get-Date -Format 'yyyy-MM-ddTHH:mm:ss') + '] ' + $Message
    Add-Content -LiteralPath $LogPath -Value $line
  } catch { }
}

function Quote([string]$value) {
  return '"' + $value.Replace('"', '\"') + '"'
}

$command = 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File ' + (Quote $ApplyScript) + ' -ConfigPath ' + (Quote $ConfigPath)
if (Get-Command Invoke-CimMethod -ErrorAction SilentlyContinue) {
  try {
    $result = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $command }
    if ($result.ReturnValue -eq 0) { exit 0 }
    Write-LaunchLog ('A CIM recusou o aplicador (código ' + $result.ReturnValue + '); tentando um processo destacado.')
  } catch {
    Write-LaunchLog ('A CIM falhou: ' + $_.Exception.Message + '; tentando um processo destacado.')
  }
}

Write-LaunchLog 'Usando um processo destacado para o aplicador.'
$arguments = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File ' + (Quote $ApplyScript) + ' -ConfigPath ' + (Quote $ConfigPath)
$child = Start-Process -FilePath 'powershell.exe' -ArgumentList $arguments -WindowStyle Hidden -PassThru
if (-not $child) { exit 1 }
exit 0
`
}

export function renderPosixApplyScript() {
  return String.raw`#!/bin/sh
set -u
parent_pid="$1"
install_root="$2"
staged_app="$3"
version="$4"
restart_path="$5"
health_url="$6"
work_dir="$7"
log_path="$8"

exec >>"$log_path" 2>&1
echo "[$(date '+%Y-%m-%dT%H:%M:%S')] Aguardando o Argos encerrar (PID $parent_pid)."

deadline=$(( $(date +%s) + 90 ))
while kill -0 "$parent_pid" 2>/dev/null; do
  if [ "$(date +%s)" -ge "$deadline" ]; then
    echo "[$(date '+%Y-%m-%dT%H:%M:%S')] O Argos não encerrou a tempo."
    exit 1
  fi
  sleep 1
done
sleep 1

app="$install_root/app"
old="$install_root/app.old-$version-$$"

echo "[$(date '+%Y-%m-%dT%H:%M:%S')] Trocando $app por $staged_app."
if ! mv "$app" "$old"; then
  echo "[$(date '+%Y-%m-%dT%H:%M:%S')] Não consegui mover a versão atual."
  exit 1
fi
if ! mv "$staged_app" "$app"; then
  rm -rf "$app"
  mv "$old" "$app"
  echo "[$(date '+%Y-%m-%dT%H:%M:%S')] Não consegui instalar a nova versão."
  exit 1
fi

echo "[$(date '+%Y-%m-%dT%H:%M:%S')] Iniciando o Argos atualizado."
nohup "$restart_path" >/dev/null 2>&1 &
server_pid=$!

healthy=0
deadline=$(( $(date +%s) + 60 ))
while [ "$(date +%s)" -lt "$deadline" ]; do
  if "$app/runtime/node" -e 'fetch(process.argv[1]).then((response) => process.exit(response.ok ? 0 : 1)).catch(() => process.exit(1))' "$health_url" >/dev/null 2>&1; then
    healthy=1
    break
  fi
  sleep 1
done

if [ "$healthy" -ne 1 ]; then
  echo "[$(date '+%Y-%m-%dT%H:%M:%S')] A nova versão não respondeu; restaurando a versão anterior."
  kill "$server_pid" 2>/dev/null
  rm -rf "$app"
  mv "$old" "$app"
  nohup "$restart_path" >/dev/null 2>&1 &
  exit 1
fi

echo "[$(date '+%Y-%m-%dT%H:%M:%S')] Atualização aplicada com sucesso."
rm -rf "$old" "$work_dir"
exit 0
`
}
