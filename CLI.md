# CLI do Argos

A CLI fala com a API local em `http://127.0.0.1:8787`. Não abre outro banco nem substitui a interface.

- **Node:** 24+.
- **API:** `npm run dev` / `npm start` no checkout, ou `argos serve` no pacote.
- **Dados:** `data/argos.db` no checkout; `%LOCALAPPDATA%\Argos\data\argos.db` no Windows instalado; `$XDG_DATA_HOME/argos/data/argos.db` no Linux.

## Instalar e rodar

```bash
npm run argos -- status
npm link          # opcional: argos status
argos status
```

Nos pacotes Windows e Linux, rode `argos setup` uma vez para baixar Firefox e Chromium. No Linux, use `./argos setup --with-deps` se faltarem bibliotecas do sistema.

```powershell
argos setup
argos serve
# em outro terminal
argos open
```

## Opções globais

| Opção | Uso |
|---|---|
| `--api <url>` | URL da API (padrão `http://127.0.0.1:8787`) |
| `--json` | Saída JSON para automação |
| `--quiet` | Esconde a saída humana; erros continuam |
| `--no-color` / `--color` | Desliga/força cores ANSI |
| `--timeout <ms>` | Timeout por requisição (padrão 20000) |
| `--debug` | Mostra método e URL de cada requisição |
| `-h`, `--help` | Ajuda |
| `-v`, `--version` | Versão |

Variáveis: `ARGOS_API_URL`, `ARGOS_DATA_DIR`, `NO_COLOR`. Precedência: `--api` > `ARGOS_API_URL` > padrão.

Handles são normalizados (minúsculos, sem `@`/URL). No PowerShell, use `'@perfil'` ou `perfil`; no Git Bash, caminhos `/api/...` são restaurados automaticamente.

## Códigos de saída

| Código | Significado |
|---|---|
| `0` | Concluído |
| `1` | Falha da API, da verificação ou da rede |
| `2` | Uso incorreto ou confirmação ausente |

Com `--json`, erros saem como `{ "error": { "code", "message", "status" } }`.

## Comandos

### Visão geral

```bash
argos status
argos doctor
argos commands
argos serve
argos setup
argos open
```

`status` resume sessão, arquivo, favoritos, alertas, radar, regras, casos, varreduras e webhooks. `doctor` separa requisitos de opcionais. `setup` instala Firefox e Chromium; `serve` inicia API/interface; `open` abre o painel.

### Sessão do Instagram

```bash
argos connection status
argos connection detect
argos connection manual --cookie "$SESSIONID" --csrf "$CSRF" --browser chrome
argos connection clear
```

A sessão manual fica em `data/session.json`. `--browser chrome` usa Chromium; `firefox` é o padrão.

### Verificações

```bash
argos scan @perfil
argos scan @perfil --limit 1000
argos scan @perfil --no-save
argos scan @perfil --no-wait
argos scan status <jobId>
argos scan wait <jobId>
```

O fluxo é: inicia o job, acompanha o progresso, mostra o diff e salva o snapshot. A API de scan não salva sozinha. `--no-save` lê sem gravar; `--no-wait` devolve o `jobId`; `scan status` apenas consulta. Um scan concorrente retorna `409 scan_busy`.

### Perfis

```bash
argos profiles list --all
argos profiles add @privado
argos profiles add @publico --public
argos profiles favorite @perfil
argos profiles archive @perfil
argos profiles flag @perfil --level danger --reason "perfil falso"
argos profiles show @perfil
argos profiles remove @perfil --yes
```

`archive` é reversível e recomendado. `remove` apaga a conta e todo o histórico e exige `--yes`. `show` é atalho para `argos dossier`.

### Histórico e atividade

```bash
argos history @perfil
argos activity --days 7
argos activity --account @perfil --type lost-follower
argos identities --limit 50
```

Tipos: `new-follower`, `lost-follower`, `new-following`, `stopped-following`, `became-mutual`, `lost-mutual`.

### Comparação, grafo e dossiê

```bash
argos compare @a @b
argos graph --top 20
argos dossier @perfil
argos dossier @perfil --json
```

### Insights e cobertura

```bash
argos insights --days 30
argos coverage --limit 10
argos digest --days 7
```

`insights` mostra anomalias e padrões; `coverage` sugere próximos perfis; `digest` reúne atividade, insights, alertas e cobertura.

### Notas e busca

```bash
argos notes get @perfil
argos notes set @perfil --text "Contexto" --tags "prioridade,perigo"
argos notes append @perfil --text "Nova evidência"
argos search "texto"
```

A nota aceita até 4000 caracteres e 12 tags.

### Alertas

```bash
argos alerts list
argos alerts add @perfil --level danger --reason "motivo"
argos alerts remove @perfil --yes
```

Níveis: `attention` e `danger`. Entram no backup e no feed da interface.

### Radar

```bash
argos radar list
argos radar add @handle --note "observar"
argos radar edit @handle --note "nova nota" --disabled
argos radar enable @handle
argos radar events --limit 100
argos radar refresh
argos radar remove @handle --yes
```

`refresh` recalcula presença, grava eventos e dispara webhooks/regras. `remove` apaga o histórico e exige `--yes`.

### Regras

```bash
argos rules list --runs
argos rules create --name "Queda grande" \
  --trigger follower-drop --account @perfil \
  --threshold 10 --action alert --level danger --reason "Queda de {count}"
argos rules edit "Queda grande" --threshold 20
argos rules preview "Queda grande"
argos rules disable "Queda grande"
argos rules delete "Queda grande" --yes
```

Gatilhos: `radar-appeared`, `radar-disappeared`, `radar-relation`, `new-follower`, `lost-follower`, `new-following`, `stopped-following`, `became-mutual`, `lost-mutual`, `follower-drop`, `follower-gain`, `identity-change`.

Ações: `alert`, `webhook`, `note`, `radar`.

| Flag | Uso |
|---|---|
| `--account` / `--handle` | Conta monitorada ou handle específico (repetível) |
| `--threshold` | Limite para queda/ganho |
| `--relation` | `mutual`, `follower` ou `following` |
| `--alerted-only` | Só perfis sinalizados |
| `--level` / `--reason` | Alerta e motivo com `{handle}`, `{account}`, `{type}`, `{count}`, `{from}`, `{to}` |
| `--webhook` / `--text` / `--tags` / `--note` | Configuração da ação |
| `--enabled` / `--disabled` | Estado da regra |
| `--file` | JSON completo da regra |

Exemplo de arquivo:

```json
{
  "name": "Radar virou mútuo",
  "enabled": true,
  "trigger": "radar-relation",
  "scope": { "accounts": ["perfil"], "handles": ["alvo"], "relation": "mutual" },
  "action": "alert",
  "actionConfig": { "level": "danger", "reason": "{handle} virou mútuo com {account}" }
}
```

`preview` simula sem executar. Cada evento dispara no máximo uma vez por regra.

### Casos

```bash
argos cases list
argos cases create "Caso principal" --description "Contexto"
argos cases show "Caso principal"
argos cases add-profile "Caso principal" @perfil
argos cases add-radar "Caso principal" @handle
argos cases add-alert "Caso principal" @perfil
argos cases add-note "Caso principal" "Print do story"
argos cases report "Caso principal" --out caso.md
argos cases delete "Caso principal" --yes
```

O relatório markdown inclui descrição, perfis, radar, alertas, notas e linha do tempo.

### Varreduras

```bash
argos sweeps list
argos sweeps create --name "Rotina" --recurrence daily --item "@perfil@17:00"
argos sweeps create --name "Semanal" --recurrence weekly \
  --weekday seg --weekday qua --handle @a --handle @b --time 18:00
argos sweeps edit Rotina --time 17:30
argos sweeps run Rotina --wait
argos sweeps runs --limit 30
argos sweeps run-show b9df11a2
argos sweeps cancel b9df11a2
argos sweeps delete Rotina --yes
```

Itens: `--item "@perfil@17:00"`, `--handle @perfil --time 17:00`, `--limit 5000`, `--clear-items` na edição. Agenda: `--recurrence once|daily|weekly`, `--weekday 0..6` ou `dom,seg,ter,qua,qui,sex,sáb`. `run --wait` acompanha até o fim; a execução salva snapshots e dispara webhooks/regras.

### Webhooks

```bash
argos webhooks list
argos webhooks create --name OpenCode --url http://127.0.0.1:8790/opencode \
  --event started --event finished
argos webhooks test OpenCode
argos webhooks disable OpenCode
argos webhooks delete OpenCode --yes
argos webhooks serve --port 8790
```

Eventos: `started`, `error`, `finished`, `radar`. O receptor grava em `data/agent-inbox`.

### Backup

```bash
argos backup export --out backup.json
argos backup restore backup.json --yes
```

`restore` é aditivo e pode duplicar itens. Exporte antes de restaurar.

### API crua

```bash
argos api GET /api/graph
argos api POST /api/radar --body '{"handle":"@alvo","note":"teste"}'
argos api PUT /api/alerts/@perfil --file alerta.json
```

Aceita qualquer método/rota da API, com `--body` inline ou `--file` JSON.

## Saída JSON

```bash
argos status --json
argos profiles list --json
argos scan @perfil --json
```

A saída é o payload bruto da API, sem tabelas e sem cores. Para agentes:

```bash
argos status --json | jq '.accounts, .alerts.total'
argos activity --days 7 --json | jq '.stats'
```

## Segurança e dados

- A CLI nunca reseta `argos.db`, `session.json`, `playwright-profile` ou `playwright-profile-chrome`.
- Comandos destrutivos exigem `--yes`.
- Prefira `profiles archive` a `profiles remove`.
- Não rode `scan` em loop; respeite `409 scan_busy` e os intervalos.
- A CLI é somente leitura no Instagram.

## Problemas comuns

**API offline:** confira `curl http://127.0.0.1:8787/api/health` e use `--api <url>` se necessário.

**Scan ocupado:** espere o job ativo; `argos scan status <jobId>` consulta um job conhecido.

**Sessão expirada:** rode `argos connection status` e `argos connection detect`, ou salve uma sessão manual com `--browser chrome` ou `--browser firefox`.
