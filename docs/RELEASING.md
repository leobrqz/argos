# Builds e releases do Argos

Uma release do Argos inclui pacotes portáteis Windows x64 e Linux x86-64 com servidor local, interface, CLI e runtime Node incluído. O instalador `.exe` continua disponível no Windows.

A versão estável em `package.json` é a fonte da verdade. A tag é `vMAJOR.MINOR.PATCH` e precisa apontar para o commit já enviado em `main`.

## Artefatos

Cada release publica cinco arquivos:

- `Argos-Windows-x64.zip` — pacote portátil. Extraia em uma pasta com permissão de escrita e rode `argos setup` / `argos serve`.
- `Argos-Setup-x64.exe` — instalador sem admin. Instala em `%LOCALAPPDATA%\Argos`, adiciona `%LOCALAPPDATA%\Argos\bin` ao Path do usuário e cria `argos`, `argos-server` e `uninstall.ps1`.
- `Argos-Linux-x64.tar.gz` — pacote portátil para Linux x86-64, com Node.js 24 x64. Suporta verificações ao vivo com a sessão do Firefox ou Chrome/Chromium local, além de dados importados.
- `argos-release.json` — versão, runtime Node, plataforma, nome, tamanho e SHA-256 de cada artefato; o atualizador usa esse manifesto.
- `SHA256SUMS.txt` — inventário SHA-256 dos três pacotes acima.

Os nomes são fixos para que os links `releases/latest/download/...` continuem válidos. O instalador embute o ZIP portátil como recurso; o `.exe` não baixa nada durante a instalação.

## Estrutura instalada

```text
%LOCALAPPDATA%\Argos\
  app\                 código, dist, node_modules de produção e runtime\node.exe
  bin\                 argos.cmd e argos-server.cmd (entram no Path)
  data\                argos.db, session.json, playwright-profile, playwright-profile-chrome, agent-inbox
  uninstall.ps1
  install.log
```

- `app\` é substituído em upgrades. `data\` é preservado.
- `ARGOS_DATA_DIR` sobrescreve a pasta de dados. O wrapper só define o padrão quando a variável não existe.
- O servidor e o receptor de webhooks usam `ARGOS_DATA_DIR`; a CLI fala com a API e não abre outro banco.
- `argos setup` instala Firefox e Chromium do Playwright no cache do usuário; no Linux, `--with-deps` instala as bibliotecas de sistema.
- `argos serve` inicia a API/interface; `argos open` abre o painel.
- Para migrar o histórico de um checkout para a instalação, feche os dois servidores e copie `data/argos.db` (e, se quiser, `data/session.json`, `data/playwright-profile` e `data/playwright-profile-chrome`) para `%LOCALAPPDATA%\Argos\data`. Também é possível apontar `ARGOS_DATA_DIR` para a pasta antiga.
- Para desinstalar sem apagar dados: `powershell -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\Argos\uninstall.ps1"`. Use `-PurgeData` para apagar também `data\`.

O instalador não usa admin, não altera o Path de sistema e não assina o `.exe` com Authenticode. O Windows pode mostrar SmartScreen na primeira execução; confira o SHA-256 publicado.

## Atualizações automáticas

A partir da **v1.2.0**, o próprio Argos consulta a release estável mais recente no GitHub, baixa o pacote da plataforma e aplica a troca depois da confirmação do usuário. Versões até a v1.1.0 foram publicadas antes desse recurso e precisam ser atualizadas manualmente uma vez.

O contrato usa os ativos já publicados:

- `argos-release.json` é a fonte de integridade: `format: "argos-release"`, `name: "argos"`, `version` igual à tag e um item em `artifacts` com `platform`, `name`, `bytes` e `sha256` para cada pacote.
- `SHA256SUMS.txt` é o fallback quando o manifesto não estiver disponível.
- O nome do pacote é fixo por plataforma: `Argos-Windows-x64.zip` (`win32-x64`) ou `Argos-Linux-x64.tar.gz` (`linux-x64`).
- O download confere tamanho e SHA-256 antes de extrair. O `app/` novo é validado por `package.json`, `server/index.mjs`, `dist/index.html` e o runtime incluído.

O staging fica em `<raiz>/.updates`, fora de `data/`. A aplicação substitui somente `app/` e reinicia o servidor; `data/argos.db`, `session.json`, `playwright-profile` e `playwright-profile-chrome` não são tocados. Se `ARGOS_DATA_DIR` apontar para dentro de `app/`, o updater recusa a aplicação para não apagar dados.

Modos:

- Windows instalado (`%LOCALAPPDATA%\Argos`) e portátil: aplica e reinicia via `bin\argos-server.cmd` ou `argos-server.cmd`.
- Linux portátil: aplica e reinicia via `argos-server`.
- Checkout de desenvolvimento, Docker e checkout em modo arquivo: apenas mostram o link da release; não aplicam.
- `ARGOS_DISABLE_UPDATE=1` desliga as consultas.

No Windows, o aplicador é iniciado por CIM (`Win32_Process.Create`) para sobreviver ao encerramento do servidor. Ele espera o PID antigo, troca `app/`, testa `http://127.0.0.1:<porta>/api/health` e restaura a versão anterior se a nova não responder. O log fica em `<raiz>/.updates/apply.log`.

Para testar localmente sem publicar, use `ARGOS_UPDATE_TEST=1` e `ARGOS_UPDATE_FEED` apontando para um feed HTTP local que sirva o JSON da release, o manifesto e o ZIP/tarball. Esse modo só aceita URLs locais `http://127.0.0.1` ou `http://localhost`; a produção exige HTTPS e os caminhos oficiais do GitHub.

## Pré-requisitos do build

- Windows 10/11 x64.
- Node.js 24 x64 (`node.exe`).
- `csc.exe` e referências do .NET Framework 4 em `%WINDIR%\Microsoft.NET\Framework64\v4.0.30319`.
- PowerShell 5.1+.
- `npm ci` já executado no checkout.

Não há Android, APK, keystore ou certificado de assinatura neste projeto.

## Build local

```powershell
npm run release:validate
npm run release:build
```

Para validar sem sobrescrever ativos que já estejam em `dist/`, use uma pasta de saída isolada: `node scripts/build-release.mjs --output-dir "$env:TEMP\argos-release-qa"`. O script de build mantém `dist/` como padrão para compatibilidade com `release:publish`.

`release:validate` só confere versão, Node e `csc`. `release:build`:

1. roda `npm test` e `npm run build`;
2. instala dependências de produção em staging temporário;
3. copia CLI, servidor, interface e dependências de produção;
4. gera o ZIP Windows e o tarball Linux, baixando o runtime Node.js Linux x64 da distribuição oficial;
5. compila `Argos-Setup-x64.exe` embutindo o ZIP Windows;
6. gera manifesto e checksums para os três pacotes;
7. roda o smoke Windows: extrai o ZIP, executa a CLI portátil, instala em uma pasta temporária com Path de teste, inicia a API em uma porta livre, verifica `/api/health` e roda o desinstalador.

O tarball Linux usa `./argos setup` para baixar Firefox e Chromium do Playwright, `./argos serve` para iniciar e `./argos open` para abrir o painel. Se faltarem bibliotecas do sistema, `./argos setup --with-deps` instala as dependências (pode pedir sudo). As verificações ao vivo usam o perfil padrão, Snap ou Flatpak do Firefox/Chrome, ou uma sessão manual. Os dados ficam em `$XDG_DATA_HOME/argos/data` ou `~/.local/share/argos/data`, salvo quando `ARGOS_DATA_DIR` já está definido. Execute a validação funcional do tarball em um contêiner Linux x86-64 descartável, sem rede e montando apenas `dist/` e o script de smoke:

```sh
docker run --rm --network none \
  -v "$PWD/dist:/release:ro" \
  -v "$PWD/scripts/test-linux-release.mjs:/smoke.mjs:ro" \
  node:24-bookworm node /smoke.mjs --release-dir /release
```

O smoke extrai o tarball em diretório temporário e usa banco sintético. Não monte `data/` do checkout.

Opções úteis (precisam do `--` do npm):

```powershell
npm run release:build -- --skip-checks
npm run release:build -- --no-smoke
npm run release:build -- --keep-staging
```

O staging fica em `%TEMP%\argos-release-*` e é removido no fim. Os artefatos ficam em `dist\`.

O smoke usa `ARGOS_INSTALL_DIR`, `ARGOS_SETUP_TEST=1` e `ARGOS_SETUP_PATH_FILE`; ele **não altera o Path real** nem os dados do usuário.

## Publicar (local)

Não existe GitHub Actions nem job remoto de build. O publish roda na sua máquina e usa o GitHub apenas para hospedar a release.

Pré-requisito: GitHub CLI autenticado (`gh auth status`).

```powershell
# 1. edite package.json (ex.: 1.2.0), teste e envie
npm test
npm run build
git add -A
git commit -m "Prepara release 1.2.0"
git push origin main

# 2. gere e valide os artefatos locais
npm run release:build

# 3. crie a tag, o draft, envie os ativos e publique
npm run release:publish
```

Notas de release podem vir de um arquivo **fora do repositório**; sem arquivo, o `gh` gera as notas pelos commits:

```powershell
npm run release:publish -- --notes-file 'C:\release-notes\argos-1.2.0.md'
```

`release:publish`:

- exige árvore limpa, branch `main`, `HEAD` igual a `origin/main` e artefatos locais da mesma versão;
- confere os SHA-256 do manifesto/checksums;
- cria a tag anotada `v<versão>` e envia para o origin;
- cria ou retoma um **draft**, envia os cinco ativos e publica com `--latest`;
- baixa/valida a release publicada e confere os nomes dos ativos.

Use `--dry-run` para conferir tudo sem criar tag nem release:

```powershell
npm run release:publish -- --dry-run
```

Se uma publicação falhar depois do draft, rode o comando de novo: o draft é retomado. Depois de publicada, a release é imutável; não reutilize a tag.

## Checklist antes de publicar

- [ ] `npm test` e `npm run build` passaram.
- [ ] `npm run release:build` gerou os cinco artefatos e o smoke Windows passou.
- [ ] O smoke Linux em contêiner sem rede passou com importação, histórico e exigência de sessão para varredura ao vivo.
- [ ] `gh auth status` está autenticado.
- [ ] `SHA256SUMS.txt` confere com os três pacotes e o manifesto baixados.
- [ ] `argos-release.json` contém `platform`, `name`, `bytes` e `sha256` para cada pacote; o ZIP/tarball abre e contém `app/package.json` com a versão da tag.
- [ ] O painel abre, `/api/update` responde e o modo detectado corresponde à instalação (instalado, portátil ou desenvolvimento).
- [ ] Os pacotes não contêm dados, `session.json`, `playwright-profile`, `playwright-profile-chrome`, `node_modules` de desenvolvimento, `.git` ou segredos; o runtime Linux mantém a licença Node e permissões POSIX dos wrappers.
- [ ] O instalador foi testado em uma pasta temporária e não adicionou duplicata ao Path.
- [ ] A versão em `package.json` é maior que a última release.
- [ ] A tag aponta para o commit enviado em `main`.
