<p align="center">
  <img src="public/argos-mark.svg" width="72" height="72" alt="Argos logo">
</p>

<h1 align="center">Argos</h1>

<p align="center">A local-first OSINT workspace for Instagram follower and following history, relationship graphs and investigations.</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-3C9827" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/Windows-x64-0078D4?logo=windows&amp;logoColor=white" alt="Windows x64">
  <img src="https://img.shields.io/badge/Linux-x64-FCC624?logo=linux&amp;logoColor=black" alt="Linux x64">
  <img src="https://img.shields.io/badge/macOS-source-000000?logo=apple&amp;logoColor=white" alt="macOS from source">
  <img src="https://img.shields.io/badge/Node.js-24%2B-339933?logo=node.js&amp;logoColor=white" alt="Node.js 24 or later">
  <a href="https://github.com/leobrqz/argos/releases/latest"><img src="https://img.shields.io/badge/Download-GitHub-24292f?style=for-the-badge&amp;logo=github&amp;logoColor=white" alt="Download the latest release" height="36"></a>
</p>

## What it does

Argos reads public Instagram followers and following lists using the session already open in Firefox or a Chrome-family browser. Every verification is stored in a local SQLite archive and compared with the previous one.

- Live scans with Firefox, Chrome, Chromium, Edge, Brave, Vivaldi or Opera, including Snap and Flatpak profiles on Linux.
- Manual `sessionid` fallback with Firefox or Chrome/Chromium as the scan engine.
- Activity feed, growth history, audience comparison, relationship graph and investigation dossiers.
- Favorites, archived profiles, alerts, radar handles, rules, cases and scheduled sweeps.
- `argos` CLI with `--json` output for automation and agents.
- Privacy mode that censors @ handles and avatar initials for screenshots; numbers stay visible.
- In-app updates with SHA-256 verification and explicit confirmation.

The archive stays on the machine. There is no cloud account, remote database or synchronization service. The scanner is read-only: it never follows, likes, publishes or sends messages. Update checks only read public release metadata from GitHub.

## Install

### Windows

Portable: download [`Argos-Windows-x64.zip`](https://github.com/leobrqz/argos/releases/latest/download/Argos-Windows-x64.zip), extract it to a writable folder and open `Argos.exe`. It starts the local server, opens the panel in the default browser and stays in the notification area. The tray menu opens the panel, the data folder and the log, installs the Playwright browsers, restarts the server or exits. Data stays in `data\` next to `Argos.exe` (or in `ARGOS_DATA_DIR`). Each extracted copy runs its own instance; opening the same copy again only brings up its panel. A server started from the CLI on the same data folder is detected through `data\server.json`, so only one server owns the database, on any port. `argos.cmd` and `argos-server.cmd` remain for CLI use.

Installer alternative: download [`Argos-Setup-x64.exe`](https://github.com/leobrqz/argos/releases/latest/download/Argos-Setup-x64.exe) and run it. It installs under `%LOCALAPPDATA%\Argos` without administrator rights, adds `argos` to the user Path and keeps data in `%LOCALAPPDATA%\Argos\data`.

```powershell
argos setup   # Firefox and Chromium for Playwright (or use the tray menu)
argos serve
# in another terminal
argos open
```

### Linux

```bash
mkdir argos && tar -xzf Argos-Linux-x64.tar.gz -C argos
cd argos
./argos setup          # Firefox and Chromium for Playwright
./argos serve
# in another terminal
./argos open
```

Live scans use a local Firefox or Chrome-family session, or a manual session saved in the panel. If Playwright reports missing system libraries, run `./argos setup --with-deps` (it may ask for sudo). Data goes to `$XDG_DATA_HOME/argos/data` or `~/.local/share/argos/data`.

### Docker

The image includes Firefox and Chromium and supports live scans with a manual session. See [`docs/docker.md`](docs/docker.md) for Compose, optional Linux profile mounts and archive-only mode.

### From source

Requires Node.js 24 or later.

```bash
npm ci
npm run setup   # Firefox and Chromium for Playwright
npm run dev
```

The API runs at `http://127.0.0.1:8787`; Vite serves the interface at `http://localhost:5173`.

## Sessions

Argos reads cookies locally and never uploads them. Firefox sessions use Playwright Firefox and `data/playwright-profile`. Chrome-family sessions use Playwright Chromium and `data/playwright-profile-chrome`. Manual sessions let you choose either engine in the connection dialog or with `argos connection manual --browser chrome`.

On Windows, Chrome cookies use DPAPI/AES-GCM; on macOS, the Keychain; on Linux, the keyring when available. If Chrome uses App-Bound Encryption, Argos launches the installed Chrome with a temporary copy of the profile; otherwise use a manual session.

## Updates

Argos checks the official GitHub release after startup and every six hours. The sidebar shows **Atualizações** with the release notes; downloading and installing require confirmation.

The updater validates the package size and SHA-256 from `argos-release.json`, replaces `app/` and, in the portable Windows package, the root launcher files (`Argos.exe`, wrappers and docs), always preserving `data/`. Windows installed/portable and Linux portable packages restart the server automatically. Development checkouts, Docker and file mode show the release link instead. Set `ARGOS_DISABLE_UPDATE=1` to disable checks.

## Instagram export

In **Dados e backup**, choose **Importar exportação oficial do Instagram** and select the JSON files from your own export. Argos normalizes handles, removes duplicates and saves one verification. Re-importing the same data does not create a duplicate. Files are read locally; ZIP and session files are not accepted.

## CLI

The Windows and Linux packages include the `argos` CLI:

```bash
argos status
argos setup
argos connection status
argos connection manual --browser chrome --cookie "$SESSIONID"
argos scan @profile
argos activity --days 7
argos graph --top 20
argos cases report "Main case"
argos backup export --out backup.json
```

Every command supports `--json`. Destructive operations require explicit confirmation flags. See [`CLI.md`](CLI.md) for the full reference.

## Build and release

```powershell
npm run release:validate
npm run release:build
npm run release:publish -- --dry-run
npm run release:publish
```

`release:build` runs tests/build, produces the Windows ZIP, installer and Linux tarball, generates `argos-release.json` and SHA-256 checksums, and runs the installer smoke test. `release:publish` validates the artifacts, creates the annotated tag and publishes through `gh`. See [`docs/RELEASING.md`](docs/RELEASING.md) for the procedure.

## Repository

| Path | Purpose |
| --- | --- |
| `server/` | API, SQLite archive, scans, graph, rules, scheduler and updater |
| `src/` | React interface, graph, privacy mode and update dialog |
| `cli/` | `argos` CLI and tests |
| `scripts/` | Release build, smoke tests and webhook receiver |
| `installer/` | Windows setup executable and uninstaller |
| `desktop/launcher/` | Native Windows tray launcher (`Argos.exe`) for the portable ZIP |
| `docs/` | Release, Docker and contribution notes |

## Disclaimer

Argos is independent and not affiliated with Instagram or Meta. You are responsible for how you use it: automated reading may be limited or blocked, and accounts can be restricted. Use reasonable intervals, respect Instagram's terms and local laws, and only inspect data you are authorized to access.

The software is provided "as is", without warranty. Keep your own backups and never share `data/argos.db`, `data/session.json`, browser profiles or session cookies.

## License

[MIT](LICENSE) © 2026 Leonardo Briquezi. Keep the copyright and permission notice when redistributing.
