# Builds e releases do Argos

Cada release publica pacotes Windows x64 e Linux x86-64 com servidor, interface, CLI e runtime Node. A versão de `package.json` é a fonte da verdade; a tag é `vX.Y.Z` e aponta para um commit já enviado em `main`.

## Artefatos

- `Argos-Windows-x64.zip` — portátil Windows; extraia e abra `Argos.exe` (launcher nativo com bandeja, servidor e navegador padrão). `argos setup` / `argos serve` continuam disponíveis para CLI.
- `Argos-Setup-x64.exe` — instalador Windows sem admin; instala em `%LOCALAPPDATA%\Argos`, cria `argos`, `argos-server` e `uninstall.ps1`.
- `Argos-Linux-x64.tar.gz` — portátil Linux x86-64 com Node.js 24; aceita scans ao vivo com Firefox/Chrome ou dados importados.
- `argos-release.json` — versão, runtime, plataforma, nome, tamanho e SHA-256 de cada pacote.
- `SHA256SUMS.txt` — checksums dos três pacotes.

O instalador embute o ZIP Windows; o `.exe` não baixa nada. A imagem Docker é construída do repositório e não é um ativo da release.

O ZIP portátil precisa ter entradas relativas sem o prefixo `./` (por exemplo `app/` e `argos.cmd`). Ao empacotar com o `tar.exe` do Windows, nunca use `.` como origem: o bsdtar grava todas as entradas como `./nome` e o Explorer do Windows não abre o arquivo (a extração nativa encontra zero itens). `zipDirectory` lista as entradas da pasta e passa cada nome explicitamente ao tar. O smoke falha se o Shell do Windows não enumerar o ZIP.

## Estrutura instalada

```text
%LOCALAPPDATA%\Argos\
  app\                 código, dist, node_modules e runtime\node.exe
  bin\                 argos.cmd e argos-server.cmd
  data\                argos.db, session.json, perfis Playwright, agent-inbox
  uninstall.ps1
  install.log
```

- `app\` é substituído em upgrades; `data\` é preservado.
- `ARGOS_DATA_DIR` sobrescreve a pasta de dados.
- `argos setup` instala Firefox e Chromium; no Linux, `--with-deps` instala bibliotecas do sistema.
- `argos serve` inicia API/interface; `argos open` abre o painel.
- Para mover dados de um checkout, copie `data/argos.db` (e, se quiser, `session.json` e os perfis Playwright) para a pasta de dados, ou aponte `ARGOS_DATA_DIR` para a pasta antiga.
- Desinstalar sem apagar dados: `powershell -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\Argos\uninstall.ps1"`. Use `-PurgeData` para apagar `data\`.

O instalador não usa admin, não altera o Path de sistema e não tem Authenticode. O Windows pode mostrar SmartScreen; confira o SHA-256 publicado.

## Atualizações automáticas

O Argos consulta a release estável, baixa o pacote da plataforma e aplica a troca após confirmação.

- `argos-release.json` é a fonte de integridade: `format: "argos-release"`, `name: "argos"`, `version` igual à tag e `artifacts` com `platform`, `name`, `bytes` e `sha256`.
- `SHA256SUMS.txt` é fallback.
- Pacotes: `Argos-Windows-x64.zip` (`win32-x64`) e `Argos-Linux-x64.tar.gz` (`linux-x64`).
- O download confere tamanho e SHA-256 antes de extrair; o novo `app/` é validado por `package.json`, `server/index.mjs`, `dist/index.html` e runtime; links simbólicos são recusados.
- Staging em `<raiz>/.updates`. A troca substitui `app/` e, no portátil Windows, os arquivos da raiz (`Argos.exe`, `.cmd`, `LEIA-ME.txt`, `LICENSE`, `uninstall.ps1`), preservando `data/`; se `ARGOS_DATA_DIR` estiver dentro de `app/`, a aplicação é recusada.
- Uma única instância por pasta de dados: o servidor adquire um named pipe derivado de `ARGOS_DATA_DIR` e grava `server.json`; o launcher usa esse arquivo para anexar a um servidor da CLI em qualquer porta e detectar quando ele termina.
- Windows instalado/portátil e Linux portátil aplicam e reiniciam. Desenvolvimento, Docker e modo arquivo apenas mostram o link.
- `ARGOS_DISABLE_UPDATE=1` desliga as consultas.

No Windows, o aplicador é iniciado por CIM (`Win32_Process.Create`) para sobreviver ao encerramento do servidor. Ele espera o PID antigo, encerra o launcher (`ARGOS_LAUNCHER_PID`) para liberar `Argos.exe`, troca `app/` e a raiz portátil, inicia `Argos.exe`, testa `/api/health` com a versão nova e faz rollback de app e raiz se necessário. O log fica em `<raiz>/.updates/apply.log`.

Para testar sem publicar, use `ARGOS_UPDATE_TEST=1` e `ARGOS_UPDATE_FEED` com um feed HTTP local que sirva JSON, manifesto e pacote. Só `http://127.0.0.1`/`http://localhost` são aceitos nesse modo; produção exige HTTPS e caminhos oficiais do GitHub.

## Pré-requisitos

- Windows 10/11 x64.
- Node.js 24 x64.
- `csc.exe` e referências do .NET Framework 4 em `%WINDIR%\Microsoft.NET\Framework64\v4.0.30319`.
- PowerShell 5.1+.
- `npm ci` executado no checkout.

Publicação local via `gh`.

## Build local

```powershell
npm run release:validate
npm run release:build
```

`release:validate` confere versão, Node e `csc`. `release:build`:

1. roda `npm test` e `npm run build`;
2. instala dependências de produção em staging;
3. copia CLI, servidor, interface e dependências e compila `Argos.exe` (launcher WinForms de bandeja com o Node incluído);
4. gera ZIP Windows e tarball Linux (baixando o runtime Node Linux oficial);
5. compila `Argos-Setup-x64.exe` com o ZIP embutido;
6. gera manifesto e checksums dos três pacotes;
7. roda o smoke Windows: confere o SHA-256, abre o ZIP pelo Shell do Explorer, extrai o ZIP, executa `Argos.exe` com porta e dados temporários, valida `/api/health` e a parada graciosa, testa a CLI, instala em pasta temporária, sobe a API em porta livre, verifica `/api/health` e desinstala;
8. roda `scripts/test-portable-update.mjs`: atualização real 1.2.x → 1.2.x+1 por feed local, conferindo troca de `Argos.exe`/raiz/app e preservação de dados, seguida de rollback forçado por arquivo travado, que precisa restaurar o executável, a raiz, o app e os dados.

O tarball Linux usa `./argos setup` (Firefox/Chromium), `./argos serve` e `./argos open`. Se faltarem bibliotecas, `./argos setup --with-deps`. Dados em `$XDG_DATA_HOME/argos/data` ou `~/.local/share/argos/data`, salvo `ARGOS_DATA_DIR`.

Valide o tarball em Linux x86-64 descartável, sem rede e sem montar `data/`:

```sh
docker run --rm --network none \
  -v "$PWD/dist:/release:ro" \
  -v "$PWD/scripts/test-linux-release.mjs:/smoke.mjs:ro" \
  node:24-bookworm node /smoke.mjs --release-dir /release
```

Opções úteis (com `--` do npm):

```powershell
npm run release:build -- --skip-checks
npm run release:build -- --no-smoke
npm run release:build -- --keep-staging
```

O staging fica em `%TEMP%\argos-release-*`; os artefatos ficam em `dist\`. O smoke usa `ARGOS_INSTALL_DIR`, `ARGOS_SETUP_TEST=1` e `ARGOS_SETUP_PATH_FILE`; ele não altera o Path real nem os dados do usuário.

## Publicar

Pré-requisito: `gh auth status` autenticado.

```powershell
# 1. atualize a versão, teste e envie
npm test
npm run build
git add -A
git commit -m "Prepara release X.Y.Z"
git push origin main

# 2. gere e valide os artefatos
npm run release:build

# 3. crie a tag, o draft, envie os ativos e publique
npm run release:publish
```

Notas podem vir de arquivo fora do repositório:

```powershell
npm run release:publish -- --notes-file 'C:\release-notes\argos-X.Y.Z.md'
```

`release:publish` exige árvore limpa, `main` igual a `origin/main` e artefatos da mesma versão; confere checksums, cria a tag anotada, envia os cinco ativos, publica com `--latest` e valida a release. Use `--dry-run` para simular.

Se falhar após o draft, rode de novo: o draft é retomado. Depois de publicada, a release é imutável; não reutilize a tag.

## Checklist

- [ ] `npm test` e `npm run build` passaram.
- [ ] `npm run release:build` gerou os cinco artefatos e o smoke Windows passou.
- [ ] O smoke Linux em contêiner sem rede passou.
- [ ] `gh auth status` está autenticado.
- [ ] `SHA256SUMS.txt` confere com pacotes e manifesto.
- [ ] `argos-release.json` tem `platform`, `name`, `bytes` e `sha256` de cada pacote.
- [ ] `/api/update` responde e o modo detectado corresponde à instalação.
- [ ] Os pacotes não contêm `data/`, `session.json`, perfis Playwright, `node_modules` de desenvolvimento, `.git` ou segredos.
- [ ] O instalador foi testado em pasta temporária sem duplicar o Path.
- [ ] A versão em `package.json` é maior que a última release e a tag aponta para `main`.
