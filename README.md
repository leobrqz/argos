<p align="center">
  <img src="public/argos-mark.svg" width="72" height="72" alt="Argos logo">
</p>

<h1 align="center">Argos</h1>

<p align="center">A local-first OSINT workspace for Instagram follower and following history, relationship graphs and investigations.</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-3C9827" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/Windows-x64-0078D4?logo=windows&amp;logoColor=white" alt="Windows x64">
  <img src="https://img.shields.io/badge/Node.js-24%2B-339933?logo=node.js&amp;logoColor=white" alt="Node.js 24 or later">
  <a href="https://github.com/leobrqz/argos/releases/latest"><img src="https://img.shields.io/badge/Download-GitHub-24292f?style=for-the-badge&amp;logo=github&amp;logoColor=white" alt="Download the latest release" height="36"></a>
</p>

## What it does

Argos is a local-first OSINT workspace for mapping public Instagram audiences. It reads followers and following lists using the session already open in your Firefox or Chrome/Chromium, stores every verification in a local SQLite archive, and shows exactly what changed between scans.

- Read sessions from Firefox and Chrome/Chromium, including Snap and Flatpak profiles on Linux.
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

Everything stays on the machine. There is no cloud account, no remote database and no synchronization service. The scanner is read-only: it never follows, likes, publishes or sends messages.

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

Data is stored in `data\argos.db` inside the checkout, or in `%LOCALAPPDATA%\Argos\data\argos.db` for the installed package. Set `ARGOS_DATA_DIR` to use another directory.

### Updates

Argos checks the official GitHub release after startup and every six hours. When a newer version exists, the sidebar shows **Atualizações** with the release notes; downloading and installing always require your confirmation.

The updater downloads `Argos-Windows-x64.zip` or `Argos-Linux-x64.tar.gz`, validates the size and SHA-256 from `argos-release.json`, extracts the new `app/` and replaces only that folder. `data/` (SQLite archive, manual session and Playwright profiles) is never touched. On Windows, the installed and portable packages restart the local server automatically; on Linux, the portable package does the same. Development checkouts, Docker and file mode show the release link for a manual update instead. The check only reads public release metadata; no archive data is sent to GitHub.

**v1.2.0 is the first release with the updater.** Versions up to v1.1.0 must be updated manually once; from v1.2.0 onward, future releases can update in place. Set `ARGOS_DISABLE_UPDATE=1` to skip update checks entirely.

### From source

Requires Node.js 24 or later.

```powershell
npm ci
npm run setup   # downloads Firefox and Chromium used by Playwright
npm run dev
```

The API starts at `http://127.0.0.1:8787` and Vite serves the interface at `http://localhost:5173`.

### Linux portable package

Download `Argos-Linux-x64.tar.gz`, extract it to a writable folder and run `./argos setup` once to install Firefox and Chromium for Playwright. Then start the server with `./argos serve` and open the panel with `./argos open`.

Live scans use the Instagram session from Firefox or Chrome/Chromium on the machine — including standard, Snap and Flatpak profiles — or a manual session saved in the panel. If Playwright reports missing system libraries, run `./argos setup --with-deps` (it may ask for sudo).

See [`docs/RELEASING.md`](docs/RELEASING.md) for the package details.

### Docker

See [`docs/docker.md`](docs/docker.md) for the local Compose setup. It binds to host loopback and runs in file mode, with live scans disabled.

## Importar dados da sua exportação do Instagram

Na interface, abra **Dados e backup** e use **Importar exportação oficial do Instagram**. Selecione os arquivos JSON `followers.json` (ou todas as partes `followers_1.json`, `followers_2.json` etc.) e `following.json` (ou todas as partes `following_1.json`, `following_2.json` etc.) baixados na exportação da sua própria conta, informe o @ dono dos dados, confira a prévia e confirme. Selecione todas as partes de cada lista; o Argos detecta lacunas na sequência, mas o formato não permite identificar uma última parte omitida. O Argos normaliza os nomes e remove duplicados antes de salvar uma única verificação no histórico. Se a mesma importação for reenviada após uma resposta perdida, o Argos confere a origem e as listas e não cria outro registro.

Essa importação não aceita ZIP nem arquivos de sessão. Os JSON são lidos localmente pela interface; não são enviados a serviços externos.

## CLI

The Windows package includes the `argos` CLI. Common commands:

```powershell
argos status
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

Every command supports `--json` for automation. Destructive account deletion and release operations require explicit confirmation flags. See [`CLI.md`](CLI.md) for the full command reference.

## Build and release

The release pipeline runs locally on Windows:

```powershell
npm run release:validate
npm run release:build
npm run release:publish -- --dry-run
npm run release:publish
```

`release:build` runs the tests and build, produces `Argos-Windows-x64.zip` and `Argos-Setup-x64.exe`, generates SHA-256 checksums and runs an installer smoke test in a temporary directory. `release:publish` validates the artifacts, creates the annotated tag through the GitHub CLI and publishes the release from your machine.

See [`docs/RELEASING.md`](docs/RELEASING.md) for prerequisites, installer layout, data migration, checksums and troubleshooting.

## Repository

| Path | Purpose |
| --- | --- |
| `server/` | Express API, SQLite archive, scans, graph, rules and scheduler |
| `src/` | React interface, graph, activity, insights, alerts and cases |
| `cli/` | `argos` command-line interface and tests |
| `bin/` | CLI entrypoint exposed by `npm link` and the installer |
| `scripts/` | Webhook receiver, release build, installer smoke and publish scripts |
| `installer/` | Native Windows setup executable and uninstaller |
| `public/` | App icons, manifest and static assets |
| `docs/RELEASING.md` | Local build, installer and release procedure |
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
