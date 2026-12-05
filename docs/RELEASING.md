# Builds e releases do Argos

Uma release do Argos é um pacote Windows x64 com o servidor local, a interface, a CLI e um runtime Node incluído. O mesmo pacote alimenta o ZIP portátil e o instalador `.exe`.

A versão estável em `package.json` é a fonte da verdade. A tag é `vMAJOR.MINOR.PATCH` e precisa apontar para o commit já enviado em `main`.

## Artefatos

Cada release publica quatro arquivos:

- `Argos-Windows-x64.zip` — pacote portátil. Extraia em uma pasta com permissão de escrita e rode `argos setup` / `argos serve`.
- `Argos-Setup-x64.exe` — instalador sem admin. Instala em `%LOCALAPPDATA%\Argos`, adiciona `%LOCALAPPDATA%\Argos\bin` ao Path do usuário e cria `argos`, `argos-server` e `uninstall.ps1`.
- `argos-release.json` — versão, runtime Node, tamanho e SHA-256 dos artefatos.
- `SHA256SUMS.txt` — inventário SHA-256 dos três arquivos acima.

Os nomes são fixos para que os links `releases/latest/download/...` continuem válidos. O instalador embute o ZIP portátil como recurso; o `.exe` não baixa nada durante a instalação.

## Estrutura instalada

```text
%LOCALAPPDATA%\Argos\
  app\                 código, dist, node_modules de produção e runtime\node.exe
  bin\                 argos.cmd e argos-server.cmd (entram no Path)
  data\                argos.db, session.json, playwright-profile, agent-inbox
  uninstall.ps1
  install.log
```

- `app\` é substituído em upgrades. `data\` é preservado.
- `ARGOS_DATA_DIR` sobrescreve a pasta de dados. O wrapper só define o padrão quando a variável não existe.
- O servidor e o receptor de webhooks usam `ARGOS_DATA_DIR`; a CLI fala com a API e não abre outro banco.
- `argos setup` instala o Firefox do Playwright no cache do usuário.
- `argos serve` inicia a API/interface; `argos open` abre o painel.
- Para migrar o histórico de um checkout para a instalação, feche os dois servidores e copie `data/argos.db` (e, se quiser, `data/session.json` e `data/playwright-profile`) para `%LOCALAPPDATA%\Argos\data`. Também é possível apontar `ARGOS_DATA_DIR` para a pasta antiga.
- Para desinstalar sem apagar dados: `powershell -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\Argos\uninstall.ps1"`. Use `-PurgeData` para apagar também `data\`.

O instalador não usa admin, não altera o Path de sistema e não assina o `.exe` com Authenticode. O Windows pode mostrar SmartScreen na primeira execução; confira o SHA-256 publicado.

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

`release:validate` só confere versão, Node e `csc`. `release:build`:

1. roda `npm test` e `npm run build`;
2. instala dependências de produção em staging temporário;
3. copia CLI, servidor, interface, receptor de webhooks e `node.exe`;
4. gera o ZIP portátil;
5. compila `Argos-Setup-x64.exe` embutindo o ZIP;
6. gera manifesto e checksums;
7. roda um smoke test: extrai o ZIP, executa a CLI portátil, instala em uma pasta temporária com Path de teste, inicia a API em uma porta livre, verifica `/api/health` e roda o desinstalador.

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
# 1. edite package.json (ex.: 1.1.0), teste e envie
npm test
npm run build
git add -A
git commit -m "Prepara release 1.1.0"
git push origin main

# 2. gere e valide os artefatos locais
npm run release:build

# 3. crie a tag, o draft, envie os ativos e publique
npm run release:publish
```

Notas de release podem vir de um arquivo **fora do repositório**; sem arquivo, o `gh` gera as notas pelos commits:

```powershell
npm run release:publish -- --notes-file 'C:\release-notes\argos-1.1.0.md'
```

`release:publish`:

- exige árvore limpa, branch `main`, `HEAD` igual a `origin/main` e artefatos locais da mesma versão;
- confere os SHA-256 do manifesto/checksums;
- cria a tag anotada `v<versão>` e envia para o origin;
- cria ou retoma um **draft**, envia os quatro ativos e publica com `--latest`;
- baixa/valida a release publicada e confere os nomes dos ativos.

Use `--dry-run` para conferir tudo sem criar tag nem release:

```powershell
npm run release:publish -- --dry-run
```

Se uma publicação falhar depois do draft, rode o comando de novo: o draft é retomado. Depois de publicada, a release é imutável; não reutilize a tag.

## Checklist antes de publicar

- [ ] `npm test` e `npm run build` passaram.
- [ ] `npm run release:build` gerou os quatro artefatos e o smoke passou.
- [ ] `gh auth status` está autenticado.
- [ ] `SHA256SUMS.txt` confere com os arquivos baixados.
- [ ] O ZIP não contém `data/`, `session.json`, `playwright-profile`, `node_modules` de desenvolvimento, `.git` ou segredos.
- [ ] O instalador foi testado em uma pasta temporária e não adicionou duplicata ao Path.
- [ ] A versão em `package.json` é maior que a última release.
- [ ] A tag aponta para o commit enviado em `main`.
