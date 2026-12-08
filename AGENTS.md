# AGENTS.md

Instruções para agentes que forem operar ou alterar o Argos.

## Visão geral

Argos é um painel local para acompanhar seguidores/seguindo do Instagram e comparar verificações. Tudo roda na máquina do usuário.

- **API:** Express em `http://127.0.0.1:8787` (`server/index.mjs`).
- **Interface dev:** `http://localhost:5173` (Vite com proxy `/api`).
- **Interface local:** `http://127.0.0.1:8787` após `npm run build`.
- **Fonte da verdade:** `data/argos.db` (SQLite). Sem nuvem ou sincronização.
- **Dados:** `data/` por padrão; `ARGOS_DATA_DIR` sobrescreve. Windows instalado: `%LOCALAPPDATA%\Argos\data`; Linux: `$XDG_DATA_HOME/argos/data` ou `~/.local/share/argos/data`.
- **Sessão manual:** `data/session.json`. Perfis de scan: `data/playwright-profile` (Firefox) e `data/playwright-profile-chrome` (Chromium).
- **Licença:** MIT; preserve o copyright (`LICENSE`).
- As verificações usam Firefox ou Chrome/Chromium via Playwright e são **somente leitura**.

## Regras invioláveis

1. **Nunca apague, resete ou recrie** `data/argos.db`, `data/session.json`, `data/playwright-profile`, `data/playwright-profile-chrome` (ou equivalentes em `ARGOS_DATA_DIR`) nem chaves de `localStorage` do app.
2. Prefira **arquivar** (`PUT /api/archived/:handle`) a excluir. `DELETE /api/archive/accounts/:handle` apaga conta e histórico; só use com pedido explícito.
3. **Não suba servidor em background** se o usuário já roda `npm run dev`. Verifique com `curl http://127.0.0.1:8787/api/health`.
4. Scans são caros e o Instagram limita leituras. Não dispare em loop; respeite `409` e intervalos.
5. Não altere chaves de persistência da UI (`argos.graph.*`, `argos.activeHandle`) sem necessidade.
6. Textos da interface em **pt-BR**; commits em português, imperativo.

## Comandos

```bash
npm run dev        # API (8787) + UI (5173) + webhooks (8790)
npm run dev:api    # só API
npm run dev:web    # só Vite
npm test           # vitest (139 testes)
npm run build      # tsc + vite build
npm start          # API servindo dist/ em 8787
npm run webhooks   # receptor local em 127.0.0.1:8790
npm run argos -- status
npm run release:validate
npm run release:build
npm run release:publish
ARGOS_HEADLESS=0 npm run dev   # scan com navegador visível
```

Antes de mexer na API:

```bash
curl -s http://127.0.0.1:8787/api/health
curl -s http://127.0.0.1:8787/api/connection
```

`/api/connection` retorna `{ connected, source: "firefox"|"chrome"|"manual"|null, browserName, expiresAt, cookieCount, message }`.

## Fluxo de uma verificação

1. `POST /api/scan` com `{ "username": "@perfil" | URL, "limit": 5000 }`.
   - Limite 1–50000, padrão 5000, páginas de 50.
   - `202 { jobId, job }`; `409 scan_busy`; `400 invalid_username`; `401 no_session`.
2. `GET /api/scan/:jobId` a cada ~2 s até `done`/`error`.
   - `job`: `{ id, username, status, progress: { stage, followers, following, message }, result?, error? }`.
   - `result`: `{ profile: { username, userId, isPrivate, followersCount, followingCount }, followers, following, truncated, limitedByInstagram, scannedAt, durationMs }`.
   - Listas incompletas viram `truncated: true` em vez de diff falso.
   - Jobs vivem 30 min em memória; após restart, `404 job_not_found`.
3. **O scan não salva sozinho.** Persista com `POST /api/archive/snapshots`:

```json
{
  "handle": "perfil",
  "followers": ["@"],
  "following": ["@"],
  "sourceFiles": ["varredura ao vivo"],
  "truncated": false,
  "limitedByInstagram": false
}
```

Retorna `201` com `snapshotKey`, `accountHandle`, `capturedAt`, contagens e flags.

Erros de job: `no_session`, `browser_missing`, `session_expired`, `rate_limited`, `profile_not_found`, `private_account`, `instagram_error`, `scan_timeout`, `scan_failed`. Perfil privado só é legível se a conta conectada o segue.

## API

| Método | Rota | Uso |
|---|---|---|
| GET | `/api/health` | `{ ok: true }` |
| GET | `/api/update` | estado do atualizador |
| POST | `/api/update/check` | consulta a release oficial |
| POST | `/api/update/download` | baixa e verifica o pacote |
| POST | `/api/update/apply` | troca `app/` e reinicia |
| GET | `/api/connection` | status da sessão |
| POST | `/api/connection/detect` | revalida Firefox/Chrome |
| POST | `/api/connection/manual` | salva `{ cookie/sessionId, csrfToken, browser }` |
| DELETE | `/api/connection/manual` | remove sessão manual |
| POST | `/api/scan` | inicia verificação |
| GET | `/api/scan/:jobId` | progresso/resultado |
| GET | `/api/archive` | contas e snapshots |
| GET | `/api/archive/lists/:snapshotKey` | listas do snapshot |
| POST | `/api/archive/snapshots` | salva verificação |
| POST | `/api/archive/manual-profiles` | perfil sem dados |
| POST | `/api/archive/restore` | restaura backup aditivo |
| DELETE | `/api/archive/accounts/:handle` | **destrutivo** |
| GET | `/api/archive/backup` | backup JSON |
| GET/POST | `/api/sweeps` | lista/cria varredura |
| PUT/DELETE | `/api/sweeps/:id` | atualiza/exclui |
| PUT | `/api/sweeps/:id/enabled` | pausa/ativa |
| POST | `/api/sweeps/:id/run` | executa agora |
| GET | `/api/sweeps/runs` | últimas execuções |
| GET | `/api/sweeps/runs/:id` | detalhe da execução |
| POST | `/api/sweeps/runs/:id/cancel` | cancela pendentes |
| GET/POST | `/api/webhooks` | lista/cria webhook |
| PUT/DELETE | `/api/webhooks/:id` | atualiza/remove |
| POST | `/api/webhooks/:id/test` | payload de teste |
| GET | `/api/favorites` | favoritos |
| PUT/DELETE | `/api/favorites/:handle` | adiciona/remove |
| GET | `/api/flagged` | perfis sinalizados |
| PUT/DELETE | `/api/flagged/:handle` | adiciona/remove alerta |
| GET | `/api/archived` | arquivados |
| PUT/DELETE | `/api/archived/:handle` | arquiva/desarquiva |
| GET | `/api/graph` | grafo + comunidades |
| GET | `/api/activity` | feed global (`limit`, `account`, `type`, `since`) |
| GET | `/api/compare` | compara 2+ perfis (`?handles=a,b`) |
| GET | `/api/alerts` | alertas com nível/motivo |
| PUT/DELETE | `/api/alerts/:handle` | cria/remove alerta |
| GET | `/api/history/:handle` | crescimento/churn |
| GET | `/api/search` | busca global (`?q=`) |
| GET/POST | `/api/radar` | lista/adiciona handle |
| PUT/DELETE | `/api/radar/:handle` | atualiza/remove |
| POST | `/api/radar/refresh` | recalcula presença |
| GET | `/api/identity-changes` | trocas de @ |
| GET | `/api/insights` | anomalias (`?days=30`) |
| GET | `/api/coverage` | sugestões de perfis |
| GET/POST | `/api/rules` | lista/cria regra |
| POST | `/api/rules/preview` | simula sem executar |
| PUT/DELETE | `/api/rules/:id` | atualiza/remove |
| PUT | `/api/rules/:id/enabled` | pausa/ativa |
| GET/POST | `/api/cases` | lista/cria caso |
| GET/PUT/DELETE | `/api/cases/:id` | detalhe/atualiza/exclui |
| POST | `/api/cases/:id/items` | adiciona item |
| DELETE | `/api/cases/:id/items/:itemId` | remove item |
| GET | `/api/dossier/:handle` | dossiê |
| PUT | `/api/dossier/:handle/notes` | `{ note, tags }` |

Erros seguem `{ error: { code, message } }`. Handles são normalizados (minúsculos, sem `@`/URL).

## Modelo de dados

- `accounts`, `snapshots`, `lists`: perfis, verificações e arrays de seguidores/seguindo.
- `favorites`, `archived_profiles`, `manual_profiles`, `notes`: estado local.
- `flagged_profiles`: alerta com `level` (`attention`/`danger`), motivo e datas.
- `sweeps`, `sweep_items`, `sweep_runs`, `sweep_run_items`: agendamento e histórico.
- `webhooks`: URLs, eventos (`started`, `error`, `finished`, `radar`) e último status.
- `radar_handles`, `radar_events`: presença e mudanças de handles observados.
- `account_identities`, `username_changes`: ID do Instagram → @ atual e trocas.
- `rules`, `rule_runs`: gatilhos/ações e log idempotente.
- `cases`, `case_items`: investigações e itens anexados.
- Feed, comunidades, histórico, insights e cobertura são **derivados** com cache em memória.
- Contagens e diffs são derivados das listas; não edite contadores à mão.

### Grafo

- `followers` = quem segue a conta; `following` = quem a conta segue.
- Aresta `source → target` = source segue target; `mutual: true` nos dois sentidos.
- `tracked` = snapshot/perfil manual; `favorite`; `connection` = aparece nas listas.
- `/api/graph` retorna `{ nodes, edges, stats, truncated }`; nós incluem grau, contagens, grupo e `closeness` (0–100 + componentes).
- Todos os anchors e no máximo **320 conexões**; arquivados ficam fora. Favoritos viram nós.

### Dossiê

`GET /api/dossier/:handle` retorna `{ handle, kind, isAnchor, tracked, favorite, manual, private, hasData, followersCount, followingCount, capturedAt, snapshotCount, closeness, summary, relationships, events, closest, notes }`.

- `events[].type`: `first-seen`, `became-mutual`, `started-following`, `gained-follower`, `stopped-following`, `lost-follower`, `mutual-ended`.
- `closeness.components`: `mutuality`, `reach`, `bridges`, `longevity`, `recency`.
- Notas: `PUT /api/dossier/:handle/notes` com `{ note, tags }` (4000 chars, 12 tags).

## CLI

`bin/argos.mjs` + `cli/` falam com a API local; não abrem outro banco.

- Global: `npm run argos -- <args>` ou `npm link` + `argos <args>`.
- Opções: `--api`, `--json`, `--quiet`, `--no-color`, `--color`, `--timeout`, `--debug`, `--yes`.
- `scan` acompanha o job, salva o snapshot e mostra o diff; `--no-save`, `--no-wait`, `scan status|wait`.
- Dados: `status`, `doctor`, `connection`, `profiles`, `history`, `activity`, `compare`, `insights`, `coverage`, `graph`, `dossier`, `notes`, `search`, `identities`, `digest`, `backup`, `api`, `open`, `serve`, `setup`.
- Automação: `alerts`, `radar`, `rules`, `cases`, `sweeps`, `webhooks`.
- Destrutivos exigem `--yes`; erros com `--json` saem como `{ error: { code, message, status } }`.
- Referência completa: `CLI.md`.

## Releases

A versão de `package.json` é a fonte da verdade; a tag é `vMAJOR.MINOR.PATCH`.

- `npm run release:validate` confere versão, Node x64 e `csc.exe`.
- `npm run release:build` roda testes/build, gera ZIP Windows, instalador, tarball Linux, manifesto, checksums e smoke.
- `npm run release:publish` exige `main` limpo/sincronizado, valida artefatos/checksums, cria a tag, envia e publica via `gh`.
- Artefatos: `Argos-Windows-x64.zip`, `Argos-Setup-x64.exe`, `Argos-Linux-x64.tar.gz`, `argos-release.json`, `SHA256SUMS.txt`.
- Instalador Windows: sem admin, em `%LOCALAPPDATA%\Argos`, preserva `data\`, cria `argos`/`argos-server` e registra `bin` no Path. Testes usam `ARGOS_INSTALL_DIR`, `ARGOS_SETUP_TEST=1`, `ARGOS_SETUP_PATH_FILE`; nunca altere o Path real.
- `ARGOS_DATA_DIR` separa dados do código. Nunca inclua `data/`, `session.json`, perfis Playwright, `node_modules` de desenvolvimento, `.git` ou segredos nos artefatos.
- `argos setup` instala Firefox e Chromium; no Linux, `--with-deps` instala bibliotecas do sistema.
- Sem Authenticode; SHA-256/checksums são a integridade. Publicação local via `gh`; não publique nem mova tag sem pedido explícito.

## Atualizações

- Consulta `releases/latest` 10 s após iniciar e a cada 6 h; nunca instala sem confirmação.
- `POST /api/update/check|download|apply` exige loopback e `x-argos-update: 1`.
- `argos-release.json` fornece plataforma, nome, bytes e SHA-256; `SHA256SUMS.txt` é fallback.
- Staging em `<raiz>/.updates`; substitui só `app/` e preserva `data/`. Se `ARGOS_DATA_DIR` estiver dentro de `app/`, recusa.
- `installed`/`portable` aplicam no Windows e Linux; `development`, `docker`, `file` e `disabled` só mostram o link.
- Windows: aplicador via CIM, espera o PID, testa `/api/health` e faz rollback.
- `ARGOS_DISABLE_UPDATE=1` desliga; `ARGOS_UPDATE_FEED`/`ARGOS_UPDATE_TEST=1` são para testes locais.

## Docker

- A imagem inclui Firefox/Chromium, roda em modo ao vivo e usa `ARGOS_DOCKER=1` (updater desativado).
- Sem perfil montado, use sessão manual no painel ou `argos connection manual --browser firefox|chrome`.
- `ARGOS_FILE_MODE=1` volta ao modo arquivo (sem sessões/scans/agendador).
- Atualize com `docker compose up --build -d`; Chromium usa `--no-sandbox` e `--disable-dev-shm-usage`.

## Interface

Views: **Painel**, **Perfis** (+ **Arquivados**), **Grafo**, **Histórico**, **Atividade**, **Comparar**, **Alertas**, **Radar**, **Regras**, **Casos**, **Varreduras**, **Listas**. Diálogos: **Conexão**, **Dados e backup**, **Ajuda**, **Atualizações**. **Ctrl+K** busca global.

- **Privacidade:** censura @, iniciais e campos de handle para prints; números visíveis; estado em `argos.privacyMode.v1`.
- **Atualizações:** estado, notas e ações de baixar/instalar; reinicia após confirmação.
- **Grafo:** filtros de relação, proximidade, investigação de caminhos, arrasto livre, alertas, comunidades e dossiê ao clicar no nó.
- **Varreduras:** recorrência, itens com @/horário, execução manual e diffs; webhooks para agentes.
- **Radar/Regras/Casos:** observação de handles, automações e investigações com relatório markdown.
- **Insights/Cobertura:** anomalias e sugestões de próximos perfis.

Chaves de `localStorage`: `argos.activeHandle`, `argos.graph.freeMode`, `argos.graph.positions.v1`, `argos.graph.nodeScale.v1`, `argos.graph.closeness.v1`, `argos.graph.closenessScope.v1`, `argos.graph.communities.v1`, `argos.graph.globalFilters.v1`, `argos.graph.nodeFilters.v1`, `argos.activity.lastSeen`, `argos.privacyMode.v1`.

## Antes de concluir

Rode `npm test` e `npm run build`. Não deixe servidor nem processos Playwright órfãos. Atualize `README.md`, `CLI.md` e `docs/RELEASING.md` quando o comportamento mudar. Mudanças de release/instalador exigem `npm run release:validate` e, quando possível, `npm run release:smoke`.
