# CLI do Argos

A CLI fala com a API local do Argos em `http://127.0.0.1:8787`. Ela não abre outro banco, não recria `data/argos.db` e não substitui a interface: é outra porta de entrada para o mesmo arquivo local.

- **Node:** 24 ou superior.
- **API:** no checkout, rode `npm run dev`, `npm run dev:api` ou `npm start`; no pacote instalado, `argos serve`.
- **Dados:** no checkout, `data/argos.db`; no instalado, `%LOCALAPPDATA%\Argos\data\argos.db`. A CLI usa a mesma API e o mesmo arquivo da interface.

## Instalar e rodar

Sem instalar nada globalmente:

```bash
npm run argos -- status
npm run argos -- scan @perfil
```

Para ter o comando `argos` no terminal:

```bash
npm link
argos status
```

Também é possível chamar o entrypoint direto:

```bash
node bin/argos.mjs status
node cli/argos.mjs status
```

### Instalação empacotada (Windows)

A release publica `Argos-Setup-x64.exe` e `Argos-Windows-x64.zip`.

- O instalador não pede admin: instala em `%LOCALAPPDATA%\Argos`, adiciona `%LOCALAPPDATA%\Argos\bin` ao Path do usuário e cria `argos` e `argos-server`.
- O ZIP portátil inclui `argos.cmd` e `argos-server.cmd`; extraia em uma pasta com permissão de escrita.
- Depois de instalar, abra um terminal novo e rode `argos setup` uma vez para baixar Firefox e Chromium do Playwright.

```powershell
argos setup
argos serve
# em outro terminal
argos open
```

No Linux, rode `./argos setup` (e `./argos setup --with-deps` se faltarem bibliotecas do sistema) antes de `./argos serve`. As verificações usam a sessão do Firefox ou Chrome/Chromium, ou uma sessão manual.

O detalhamento do instalador, build e publicação está em [docs/RELEASING.md](docs/RELEASING.md).

## Opções globais

| Opção | Uso |
|---|---|
| `--api <url>` | URL da API (padrão: `http://127.0.0.1:8787`) |
| `--json` | Saída JSON para agentes/automação |
| `--quiet` | Esconde a saída humana; erros continuam |
| `--no-color` | Sem cores ANSI |
| `--color` | Força cores mesmo fora de um TTY |
| `--timeout <ms>` | Timeout por requisição (padrão: 20000) |
| `--debug` | Mostra método e URL de cada requisição no stderr |
| `-h`, `--help` | Ajuda do comando |
| `-v`, `--version` | Versão |

Variáveis de ambiente:

- `ARGOS_API_URL` — mesma função de `--api`.
- `ARGOS_DATA_DIR` — pasta de dados do servidor/receptor; o padrão é `data/` no checkout e `%LOCALAPPDATA%\Argos\data` no pacote instalado.
- `NO_COLOR` — desliga cores, como em outras CLIs.

A precedência é `--api` > `ARGOS_API_URL` > `http://127.0.0.1:8787`.

Handles são normalizados (minúsculos, sem `@`/URL), então `@perfil` e `perfil` funcionam. No **PowerShell**, `@perfil` é interpretado como splatting; use `'@perfil'` entre aspas ou apenas `perfil`. No **Git Bash**, caminhos de API como `/api/health` podem ser convertidos pelo shell; a CLI reconhece o prefixo do MSYS e restaura `/api/...` automaticamente.

## Códigos de saída

| Código | Significado |
|---|---|
| `0` | Comando concluído |
| `1` | Falha da API, da verificação ou da rede |
| `2` | Uso incorreto, opção desconhecida ou confirmação ausente |

Com `--json`, erros também saem como JSON:

```json
{
  "error": {
    "code": "scan_busy",
    "message": "Já existe uma verificação em andamento. Aguarde ela terminar.",
    "status": 409
  }
}
```

## Comandos

### Visão geral

```bash
argos status
argos doctor
argos commands
argos commands --json
argos serve
argos setup
argos open
```

`status` mostra sessão, tamanho do arquivo, favoritos, alertas, radar, regras, casos, varreduras e webhooks. `doctor` separa o que é obrigatório (API, sessão e arquivo) do que é opcional (receptor local e webhooks ativos). `serve` inicia a API/interface em primeiro plano; `setup` instala Firefox e Chromium do Playwright; `open` abre o painel.

### Sessão do Instagram

```bash
argos connection status
argos connection detect
argos connection manual --cookie "$SESSIONID" --csrf "$CSRF"
argos connection clear
```

A sessão manual fica em `data/session.json`. A detecção usa o Firefox ou Chrome/Chromium do usuário via Playwright; `--browser chrome` faz a verificação usar o Chromium e `--browser firefox` (padrão) usa o Firefox.

### Verificações

```bash
argos scan @perfil
argos scan @perfil --limit 1000
argos scan @perfil --no-save
argos scan @perfil --no-wait
argos scan status <jobId>
argos scan wait <jobId>
argos scan wait <jobId> --no-save
```

O fluxo completo é:

1. inicia o job em `POST /api/scan`;
2. acompanha o progresso em `GET /api/scan/:jobId`;
3. mostra o diff contra a verificação anterior;
4. salva o snapshot em `POST /api/archive/snapshots` (a API de scan sozinha não salva).

`--no-save` lê sem gravar. `--no-wait` devolve o `jobId`; use `scan wait <jobId>` para esperar e salvar depois. `scan status` apenas consulta. Se outro scan estiver rodando, a API responde `409 scan_busy` e a CLI mostra o erro sem iniciar outro.

### Perfis

```bash
argos profiles list
argos profiles list --all
argos profiles add @privado
argos profiles add @publico --public
argos profiles favorite @perfil
argos profiles unfavorite @perfil
argos profiles archive @perfil
argos profiles unarchive @perfil
argos profiles flag @perfil --level danger --reason "perfil falso"
argos profiles unflag @perfil
argos profiles show @perfil
argos profiles history @perfil
argos profiles remove @perfil --yes
```

- `remove` apaga a conta e **todo o histórico**. Exige `--yes`.
- `archive` é reversível e é o padrão recomendado.
- `show` é um atalho para `argos dossier @perfil`.

### Histórico e atividade

```bash
argos history @perfil
argos activity --days 7
argos activity --account @perfil --type lost-follower
argos activity --since 2026-11-01 --limit 200
argos identities --limit 50
```

Tipos de evento aceitos em `--type`: `new-follower`, `lost-follower`, `new-following`, `stopped-following`, `became-mutual`, `lost-mutual`.

### Comparação, grafo e dossiê

```bash
argos compare @a @b
argos compare @a @b @c
argos graph
argos graph --top 20
argos graph --json
argos dossier @perfil
argos dossier @perfil --json
```

### Insights e cobertura

```bash
argos insights --days 30
argos coverage --limit 10
argos digest --days 7
```

`insights` mostra anomalias e padrões (quedas/ganhos fora da média, entradas coordenadas, ondas de unfollow, novas pontes, movimento de sinalizados). `coverage` sugere os próximos perfis que revelariam mais conexões. `digest` junta atividade, insights, alertas e cobertura em um resumo.

### Notas e busca

```bash
argos notes get @perfil
argos notes set @perfil --text "Contexto" --tags "prioridade,perigo"
argos notes append @perfil --text "Nova evidência"
argos search "texto"
argos search @perfil
```

A nota do dossiê aceita até 4000 caracteres e 12 tags.

### Alertas

```bash
argos alerts list
argos alerts show @perfil
argos alerts add @perfil --level danger --reason "motivo"
argos alerts remove @perfil --yes
```

Níveis: `attention` (atenção) e `danger` (perigo). O alerta entra no backup e no feed da interface.

### Radar

```bash
argos radar list
argos radar show @handle
argos radar add @handle --note "observar"
argos radar edit @handle --note "nova nota" --disabled
argos radar enable @handle
argos radar disable @handle
argos radar events --limit 100
argos radar refresh
argos radar remove @handle --yes
```

`radar refresh` recalcula a presença, grava eventos e dispara webhooks/regras configurados. `remove` apaga o histórico do handle e exige `--yes`.

### Regras automáticas

```bash
argos rules list
argos rules list --runs
argos rules show "nome ou id"
argos rules create --name "Queda grande" \
  --trigger follower-drop --account @perfil \
  --threshold 10 --action alert --level danger --reason "Queda de {count}"
argos rules edit "Queda grande" --threshold 20
argos rules disable "Queda grande"
argos rules enable "Queda grande"
argos rules preview "Queda grande"
argos rules runs --limit 50
argos rules delete "Queda grande" --yes
```

Gatilhos:

- `radar-appeared`, `radar-disappeared`, `radar-relation`
- `new-follower`, `lost-follower`, `new-following`, `stopped-following`
- `became-mutual`, `lost-mutual`
- `follower-drop`, `follower-gain`
- `identity-change`

Ações: `alert`, `webhook`, `note`, `radar`.

Flags de criação/edição:

| Flag | Uso |
|---|---|
| `--name` | Nome da regra |
| `--trigger` | Gatilho |
| `--action` | Ação |
| `--account` | Conta monitorada (repetível ou separada por vírgula) |
| `--handle` | Handle específico (repetível ou separado por vírgula) |
| `--threshold` | Limite para queda/ganho |
| `--relation` | `mutual`, `follower` ou `following` para `radar-relation` |
| `--alerted-only` | Só perfis sinalizados |
| `--level` | `attention` ou `danger` para ação `alert` |
| `--reason` | Motivo do alerta; aceita `{handle}`, `{account}`, `{type}`, `{count}`, `{from}`, `{to}` |
| `--webhook` | Id ou nome do webhook para ação `webhook` |
| `--text` / `--tags` | Texto/tags para ação `note` |
| `--note` | Nota para ação `radar` |
| `--enabled` / `--disabled` | Estado da regra |
| `--file` | JSON completo da regra |

Exemplo de arquivo:

```json
{
  "name": "Radar virou mútuo",
  "enabled": true,
  "trigger": "radar-relation",
  "scope": {
    "accounts": ["vitoriaderesende"],
    "handles": ["alvo"],
    "threshold": 5,
    "relation": "mutual",
    "alertedOnly": false
  },
  "action": "alert",
  "actionConfig": {
    "level": "danger",
    "reason": "{handle} virou mútuo com {account}"
  }
}
```

```bash
argos rules create --file regra.json
argos rules preview --file regra.json
```

`rules preview` simula contra os eventos recentes e **não executa** a ação. O log é idempotente: cada evento dispara no máximo uma vez por regra.

### Casos de investigação

```bash
argos cases list
argos cases create "Caso principal" --description "Contexto" --color "#4f6d9a"
argos cases show "Caso principal"
argos cases add-profile "Caso principal" @perfil --title "Perfil principal"
argos cases add-radar "Caso principal" @handle
argos cases add-alert "Caso principal" @perfil
argos cases add-note "Caso principal" "Print do story" --title "Evidência"
argos cases add "Caso principal" --kind profile --handle @perfil
argos cases remove-item "Caso principal" <itemId> --yes
argos cases report "Caso principal"
argos cases report "Caso principal" --out caso.md
argos cases edit "Caso principal" --status archived
argos cases delete "Caso principal" --yes
```

O `show` exibe o id curto dos itens; `remove-item` aceita o id completo ou um prefixo. O relatório em markdown inclui descrição, perfis, radar, alertas, notas e linha do tempo.

### Varreduras agendadas

```bash
argos sweeps list
argos sweeps show Rotina
argos sweeps create --name "Rotina" --recurrence daily \
  --item "@perfil@17:00"
argos sweeps create --name "Semanal" --recurrence weekly \
  --weekday seg --weekday qua --handle @a --handle @b --time 18:00
argos sweeps edit Rotina --time 17:30
argos sweeps edit Rotina --clear-items --item "@novo@09:00"
argos sweeps enable Rotina
argos sweeps disable Rotina
argos sweeps run Rotina
argos sweeps run Rotina --wait
argos sweeps runs --limit 30
argos sweeps run-show b9df11a2
argos sweeps run-show b9df11a2 --wait
argos sweeps cancel b9df11a2
argos sweeps delete Rotina --yes
```

Itens aceitam:

- `--item "@perfil@17:00"` (repetível; também `--item "@perfil 17:00"`)
- `--handle @perfil --time 17:00` para vários perfis no mesmo horário
- `--limit 5000`
- `--clear-items` na edição

Agenda:

- `--recurrence once|daily|weekly`
- `--weekday 0..6` ou `dom, seg, ter, qua, qui, sex, sáb`
- semanal exige pelo menos um dia

`run` inicia imediatamente e devolve o id; `--wait` acompanha até o fim. `run-show` aceita id completo ou prefixo. A execução salva snapshots e dispara webhooks/regras como a interface.

### Webhooks

```bash
argos webhooks list
argos webhooks show OpenCode
argos webhooks create --name OpenCode \
  --url http://127.0.0.1:8790/opencode \
  --event started --event finished
argos webhooks edit OpenCode --event radar
argos webhooks disable OpenCode
argos webhooks enable OpenCode
argos webhooks test OpenCode
argos webhooks delete OpenCode --yes
argos webhooks serve --port 8790
```

Eventos: `started`, `error`, `finished`, `radar`. O receptor local pode ser iniciado com `argos webhooks serve` (ou `npm run webhooks` no checkout); ele escuta em `127.0.0.1:8790` e grava os resumos em `data/agent-inbox` (ou `ARGOS_DATA_DIR/agent-inbox`).

### Backup

```bash
argos backup export
argos backup export --out backup.json
argos backup restore backup.json --yes
```

`restore` é **aditivo**: não apaga o arquivo atual, mas pode duplicar itens já existentes. Faça export antes de restaurar.

### API crua

```bash
argos api GET /api/graph
argos api GET /api/health --json
argos api POST /api/radar --body '{"handle":"@alvo","note":"teste"}'
argos api PUT /api/alerts/@perfil --file alerta.json
```

Aceita qualquer método e rota da API local, com `--body` inline ou `--file` JSON. No Git Bash do Windows, caminhos como `/api/health` podem ser convertidos pelo shell; a CLI reconhece o prefixo do MSYS e restaura `/api/...` automaticamente.

## Saída JSON

Qualquer comando aceita `--json`. A saída é o payload bruto da API (ou um objeto montado pela CLI), sem tabelas e sem cores.

```bash
argos status --json
argos profiles list --json
argos insights --days 30 --json
argos rules list --json
argos cases show "Caso principal" --json
argos sweeps run-show b9df11a2 --json
```

Exemplo para agentes:

```bash
argos status --json | jq '.accounts, .alerts.total'
argos activity --days 7 --json | jq '.stats'
argos scan @perfil --json | jq '.change'
```

## Segurança e dados

- A CLI nunca reseta `data/argos.db`, `data/session.json` ou `data/playwright-profile` (nem os equivalentes em `ARGOS_DATA_DIR`).
- Comandos destrutivos exigem `--yes`: remover perfil, remover alerta, remover radar, excluir regra/caso/varredura/webhook e restaurar backup.
- Prefira `profiles archive` a `profiles remove`.
- Verificações são caras e o Instagram limita leituras. Não rode `scan` em loop; respeite `409 scan_busy` e os intervalos das varreduras.
- A CLI é somente leitura no Instagram: não publica, não segue, não envia mensagens.

## Solução de problemas

**“Não consegui falar com o Argos”**

A API não está rodando ou está em outra porta. Confira:

```bash
curl http://127.0.0.1:8787/api/health
argos --api http://127.0.0.1:8787 status
```

**“Já existe uma verificação em andamento”**

Há um scan ativo. Espere o job terminar; `argos scan status <jobId>` consulta um job conhecido.

**Sessão expirada**

```bash
argos connection status
argos connection detect
```

Se continuar desconectada, abra a interface e reconecte o Firefox ou Chrome ou use `connection manual`.

**Tabela desalinhada**

Use `--no-color` ou um terminal com fonte monoespaçada. A saída JSON não tem esse problema.
