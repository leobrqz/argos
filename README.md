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

Argos is a local-first OSINT workspace for mapping public Instagram audiences. It reads followers and following lists using the Instagram session already open in Firefox or a Chrome-family browser, stores every verification in a local SQLite archive, and shows exactly what changed between scans.

- Run live scans with Firefox or Chrome/Chromium sessions on Windows, Linux and Docker; macOS is supported from source.
- Detect sessions from **Firefox**, **Chrome**, **Chromium**, **Edge**, **Brave**, **Vivaldi** and **Opera**, including Snap and Flatpak profiles on Linux.
- Fall back to a manual `sessionid` when automatic detection is not possible, choosing Firefox or Chrome/Chromium for the scan.
- Track multiple profiles, favorites and archived profiles.
- See additions, removals and mutual changes in a global activity feed.
- Explore a force-directed relationship graph with communities and proximity scoring.
- Compare audiences side by side and find shared or exclusive followers.
- Follow growth, churn, anomalies, coverage suggestions and username changes.
- Organize profiles, radar handles, alerts and evidence into investigation cases.
- Automate alerts, notes and webhooks with local rules.
- Schedule local sweeps and inspect per-profile diffs after each run.
- Operate everything from the bundled `argos` CLI, including JSON output for agents.
- Toggle **privacy mode** to censor @ handles and avatar initials for screenshots; numbers stay readable.
- Check for official updates inside the app, with SHA-256 verification and an explicit install confirmation.

Use it for OSINT research, audience mapping, brand/community analysis and personal archive review — only with profiles and data you are authorized to inspect.

The archive stays on the machine. There is no cloud account, no remote database and no synchronization service. The scanner is read-only: it never follows, likes, publishes or sends messages. Update checks only read public release metadata from GitHub.

## Get started

### Windows installer

[Download the latest installer](https://github.com/leobrqz/argos/releases/latest/download/Argos-Setup-x64.exe) and run it. It does not require administrator rights. It installs under `%LOCALAPPDATA%\Argos`, adds `%LOCALAPPDATA%\Argos\bin` to the user Path, creates the `argos` command and keeps user data in `%LOCALAPPDATA%\Argos\data` across upgrades.

Open a new terminal after installation:

```powershell
argos setup   # downloads Firefox and Chromium used by Playwright
argos serve   # starts the local API and web interface
# in another terminal
argos open
```

The portable [`Argos-Windows-x64.zip`](https://github.com/leobrqz/argos/releases/latest/download/Argos-Windows-x64.zip) contains the same app plus `argos.cmd` and `argos-server.cmd`. Extract it to a writable directory and run the commands from there.

Data is stored in `data\argos.db` inside the portable folder, or in `%LOCALAPPDATA%\Argos\data\argos.db` for the installed package. Set `ARGOS_DATA_DIR` to use another directory.

### Linux portable package

Download [`Argos-Linux-x64.tar.gz`](https://github.com/leobrqz/argos/releases/latest/download/Argos-Linux-x64.tar.gz), extract it to a writable folder and install the browsers once:

```bash
mkdir argos
tar -xzf Argos-Linux-x64.tar.gz -C argos
cd argos
./argos setup          # Firefox and Chromium for Playwright
./argos serve          # local API and web interface
# in another terminal
./argos open
```

Live scans use the Instagram session from Firefox or a Chrome-family browser on the machine — standard, Snap and Flatpak profiles are supported — or a manual session saved in the panel. If Playwright reports missing system libraries, run `./argos setup --with-deps` (it may ask for sudo).

Data goes to `$XDG_DATA_HOME/argos/data` or `~/.local/share/argos/data`, unless `ARGOS_DATA_DIR` is set.

### From source

Requires Node.js 24 or later.

```powershell
npm ci
npm run setup   # downloads Firefox and Chromium used by Playwright
npm run dev
```

The API starts at `http://127.0.0.1:8787` and Vite serves the interface at `http://localhost:5173`. On Linux, `npm run setup` installs the browsers for the current user; use `npx playwright install --with-deps firefox chromium` if the system is missing libraries.

### Docker

See [`docs/docker.md`](docs/docker.md) for the local Compose setup. The image includes Firefox and Chromium and supports live scans with a manual Instagram session; automatic host-profile detection is optional on Linux. The panel binds to host loopback. Updates are managed by rebuilding the image.

## Sessions and browsers

Argos reads cookies locally and never uploads them. The scan engine follows the session source:

- **Firefox** sessions use Playwright Firefox and the `playwright-profile` folder.
- **Chrome, Chromium, Edge, Brave, Vivaldi and Opera** sessions use Playwright Chromium and the `playwright-profile-chrome` folder.
- **Manual sessions** let you choose Firefox or Chrome/Chromium in the connection dialog or with `argos connection manual --browser chrome`; this is the default path inside Docker.

On Windows, Chrome cookie decryption uses DPAPI/AES-GCM. On macOS it uses the Keychain, and on Linux it uses the keyring when available or the standard Chromium fallback. When Chrome uses App-Bound Encryption, Argos copies the selected profile to a temporary folder and launches the installed Chrome so the browser can unlock the session; if that is not possible, a manual session is still available.

## Updates

Argos checks the official GitHub release after startup and every six hours. When a newer version exists, the sidebar shows **Atualizações** with the release notes; downloading and installing always require your confirmation.

The updater downloads `Argos-Windows-x64.zip` or `Argos-Linux-x64.tar.gz`, validates the size and SHA-256 from `argos-release.json`, extracts the new `app/` and replaces only that folder. `data/` (SQLite archive, manual session and Playwright profiles) is never touched. On Windows, the installed and portable packages restart the local server automatically; on Linux, the portable package does the same. Development checkouts, Docker and file mode show the release link for a manual update instead.

**v1.2.0 introduced the updater.** Versions up to v1.1.0 must be updated manually once; from v1.2.0 onward, future releases can update in place. The current release is **v1.2.2**, which adds live scans in Docker with a manual session and baked-in Firefox/Chromium. After upgrading from v1.2.0 or earlier, run `argos setup` again to download Chromium. Set `ARGOS_DISABLE_UPDATE=1` to skip update checks entirely.

## Import your Instagram export

In the interface, open **Dados e backup** and choose **Importar exportação oficial do Instagram**. Select the JSON files `followers.json` (or every `followers_1.json`, `followers_2.json` part) and `following.json` (or every part), downloaded from your own account export. Enter the profile that owns the data, review the preview and confirm.

Select every part of each list. Argos detects gaps in the sequence, but the format cannot reveal a missing final part. It normalizes handles, removes duplicates and saves a single verification. Re-sending the same import after a lost response does not create a duplicate.

The import accepts JSON only; it does not accept ZIP files or session files. The files are read locally by the interface and are not sent to external services.

## CLI

The Windows and Linux packages include the `argos` CLI. Common commands:

```powershell
argos status
argos setup
argos connection status
argos connection manual --browser chrome --cookie "$SESSIONID"
argos scan @profile
argos activity --days 7
argos profiles list
argos graph --top 20
argos insights --days 30
argos rules list --runs
argos cases report "Main case"
argos sweeps run Routine --wait
argos backup export --out backup.json
```

On Linux, `argos setup --with-deps` installs the Playwright system libraries. Every command supports `--json` for automation. Destructive account deletion and release operations require explicit confirmation flags. See [`CLI.md`](CLI.md) for the full command reference.

## Build and release

The release pipeline runs locally on Windows:

```powershell
npm run release:validate
npm run release:build
npm run release:publish -- --dry-run
npm run release:publish
```

`release:build` runs the tests and build, produces `Argos-Windows-x64.zip`, `Argos-Setup-x64.exe` and `Argos-Linux-x64.tar.gz`, generates `argos-release.json` and SHA-256 checksums, and runs an installer smoke test in a temporary directory. `release:publish` validates the artifacts and checksums, creates the annotated tag through the GitHub CLI and publishes the release from your machine. There is no GitHub Actions workflow.

See [`docs/RELEASING.md`](docs/RELEASING.md) for prerequisites, installer layout, Linux package validation, data migration, checksums and troubleshooting.

## Repository

| Path | Purpose |
| --- | --- |
| `server/` | Express API, SQLite archive, Firefox/Chromium scans, graph, rules, scheduler and updater |
| `src/` | React interface, graph, activity, insights, alerts, cases, privacy mode and update dialog |
| `cli/` | `argos` command-line interface and tests |
| `bin/` | CLI entrypoint exposed by `npm link` and the installer |
| `scripts/` | Webhook receiver, release build, Windows/Linux smoke tests and publish scripts |
| `installer/` | Native Windows setup executable and uninstaller |
| `public/` | App icons, manifest and static assets |
| `docs/RELEASING.md` | Local build, installer and release procedure |
| `docs/docker.md` | Docker Compose setup, live scans and file mode |
| `CLI.md` | CLI reference and examples |
| `AGENTS.md` | Repository conventions for contributors and AI agents |

## Disclaimer

Argos is an independent, unofficial project. It is not affiliated with, endorsed by, or sponsored by Instagram, Meta, or any of their subsidiaries.

You are responsible for how you use this software. Automated reading may be limited or blocked by Instagram, and accounts can be restricted for unusual activity. Use reasonable intervals, respect Instagram's terms and the laws that apply to you, and only inspect profiles and data you are authorized to access.

The software is provided "as is", without warranty of any kind. The authors are not liable for account restrictions, data loss, misuse, legal issues or any other damages resulting from the use of Argos. Keep your own backups of the local archive and never share `data/argos.db`, `data/session.json`, browser profiles or session cookies.

## License

Released under the [MIT License](LICENSE).

Copyright (c) 2026 Leonardo Briquezi.

You may use, copy, modify, merge, publish, distribute, sublicense and sell copies of the software, provided the copyright notice and this permission notice are retained in all copies or substantial portions of the software. Credit to the original author is required through that notice; a link back to this repository is appreciated.
