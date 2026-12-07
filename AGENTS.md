# AGENTS.md

Instruções para agentes de IA que forem operar ou alterar o Argos.

## Visão geral

Argos é um painel local para acompanhar seguidores/seguindo de perfis do Instagram e comparar o que mudou entre verificações. Tudo roda na máquina do usuário.

- **API**: Express em `http://127.0.0.1:8787` (`server/index.mjs`).
- **Interface (dev)**: `http://localhost:5173` (Vite com proxy `/api` → 8787).
- **Interface (produção local)**: `http://127.0.0.1:8787` após `npm run build`.
- **Fonte da verdade**: `data/argos.db` (SQLite). Não existe nuvem nem sincronização.
- **Pasta de dados**: `data/` por padrão; `ARGOS_DATA_DIR` sobrescreve (o pacote instalado usa `%LOCALAPPDATA%\Argos\data`).
- **Licença**: MIT; mantenha o aviso de copyright ao reutilizar o código (veja `LICENSE`).
- **Sessão manual opcional**: `data/session.json`; perfis de varredura: `data/playwright-profile` (Firefox) e `data/playwright-profile-chrome` (Chromium).
- As verificações usam a sessão do Firefox ou Chrome/Chromium do usuário via Playwright. São **somente leitura**: o Argos não publica, não segue, não envia mensagens.

## Regras invioláveis

1. **Nunca apague, resete ou recrie** `data/argos.db`, `data/session.json`, `data/playwright-profile`, `data/playwright-profile-chrome` (ou os equivalentes em `ARGOS_DATA_DIR`) nem as chaves de `localStorage` do app. O histórico e o layout do grafo são trabalho do usuário.
2. Prefira **arquivar** (`PUT /api/archived/:handle`) a excluir. `DELETE /api/archive/accounts/:handle` apaga a conta e todas as verificações dela — só use com pedido explícito.
3. **Não suba servidor em background** se o usuário já roda `npm run dev`. Verifique antes: `curl http://127.0.0.1:8787/api/health`.
4. Verificações são caras e o Instagram limita leituras frequentes. Não dispare scans em loop; respeite 409 e intervalos.
5. Não altere as chaves de persistência da UI (`argos.graph.*`, `argos.activeHandle`) sem necessidade; mudanças de nome quebram o estado salvo.
6. Mantenha textos da interface em **pt-BR** e commits em português, no imperativo (ex.: "Adiciona…", "Corrige…").

## Comandos

```bash
npm run dev        # API (8787) + UI (5173) + receptor de webhooks (8790)
npm run dev:api    # só a API
npm run dev:web    # só o Vite
npm test           # vitest (139 testes)
npm run build      # tsc + vite build
npm start          # API servindo dist/ em 8787
npm run webhooks   # receptor local de webhooks em 127.0.0.1:8790
npm run argos -- status   # CLI (ou npm link e depois argos status)
npm run release:validate  # confere versão, Node e csc
npm run release:build     # testes + build + ZIP + instalador + smoke
npm run release:publish   # cria tag + draft + ativos + publica via gh
ARGOS_HEADLESS=0 npm run dev   # scan com navegador visível
```

Antes de mexer na API, confirme sessão:

```bash
curl -s http://127.0.0.1:8787/api/health
curl -s http://127.0.0.1:8787/api/connection
```

`/api/connection` retorna `{ connected, source: "firefox"|"chrome"|"manual"|null, browserName, expiresAt, cookieCount, message }`.

## Fluxo de uma verificação

1. `POST /api/scan` com `{ "username": "@perfil" | "https://instagram.com/perfil", "limit": 5000 }`.
   - Limite: 1–50000, padrão 5000, páginas de 50.
   - `202 { jobId, job }`; `409 scan_busy` se já houver scan; `400 invalid_username`; `401 no_session`.
2. `GET /api/scan/:jobId` a cada ~2 s até `status` virar `done` ou `error`.
   - `job`: `{ id, username, status: "running"|"done"|"error", progress: { stage, followers, following, message }, result?, error? }`.
   - `result`: `{ profile: { username, userId, isPrivate, followersCount, followingCount }, followers: string[], following: string[], truncated, limitedByInstagram, scannedAt, durationMs }`.
   - O servidor repete a coleta quando o Instagram devolve menos perfis que o total do perfil; se continuar faltando, marca `truncated: true` (lista parcial) em vez de gerar diferenças falsas.
   - O agendador de varreduras usa o mesmo fluxo de job; ele espera o job terminar, salva o snapshot e calcula o resumo de mudanças.
   - O `profile.userId` é salvo junto da verificação para detectar troca de nome de usuário.
   - Jobs vivem em memória por 30 min. Se a API reiniciar no meio, o job some (`404 job_not_found`) — trate como falha e tente de novo.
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

Retorna `201` com o snapshot salvo (`snapshotKey`, `accountHandle`, `capturedAt`, `followersCount`, `followingCount`, `truncated`, `limitedByInstagram`).

Erros de job: `no_session`, `browser_missing`, `session_expired`, `rate_limited`, `profile_not_found`, `private_account`, `instagram_error`, `scan_timeout`, `scan_failed`. Perfil privado só é legível se a conta conectada o segue; caso contrário, use perfil manual.

## API

| Método | Rota | Uso |
|---|---|---|
| GET | `/api/health` | `{ ok: true }` |
| GET | `/api/update` | estado do atualizador (versão, progresso, modo) |
| POST | `/api/update/check` | consulta a release oficial no GitHub |
| POST | `/api/update/download` | baixa e verifica o pacote da plataforma |
| POST | `/api/update/apply` | troca `app/` e reinicia o servidor |
| GET | `/api/connection` | status da sessão |
| POST | `/api/connection/detect` | revalida a sessão do Firefox ou Chrome |
| POST | `/api/connection/manual` | salva `{ cookie/sessionId, csrfToken, browser }` |
| DELETE | `/api/connection/manual` | remove a sessão manual |
| POST | `/api/scan` | inicia verificação (job) |
| GET | `/api/scan/:jobId` | progresso/resultado do job |
| GET | `/api/archive` | `{ accounts, snapshots }` (snapshots desc) |
| GET | `/api/archive/lists/:snapshotKey` | `{ snapshotKey, followers, following }` |
| POST | `/api/archive/snapshots` | salva uma verificação |
| POST | `/api/archive/manual-profiles` | `{ handle, private }` — perfil sem dados |
| POST | `/api/archive/restore` | restaura backup (aditivo) |
| DELETE | `/api/archive/accounts/:handle` | **destrutivo**: apaga conta + histórico |
| GET | `/api/archive/backup` | backup JSON (`argos-local-backup`) |
| GET | `/api/sweeps` | `{ sweeps }` com itens, próxima execução e último run |
| POST | `/api/sweeps` | cria varredura (`name`, `enabled`, `recurrence`, `weekdays`, `items`) |
| PUT | `/api/sweeps/:id` | atualiza a varredura |
| PUT | `/api/sweeps/:id/enabled` | `{ enabled }` — pausa/ativa |
| DELETE | `/api/sweeps/:id` | exclui a varredura e o histórico dela |
| POST | `/api/sweeps/:id/run` | executa agora (manual) |
| GET | `/api/sweeps/runs` | últimas execuções (`?limit=`) |
| GET | `/api/sweeps/runs/:id` | detalhe de uma execução com itens e resumos |
| POST | `/api/sweeps/runs/:id/cancel` | cancela os itens pendentes |
| GET | `/api/webhooks` | `{ webhooks }` |
| POST | `/api/webhooks` | cria webhook (`name`, `url`, `enabled`, `events`) |
| PUT | `/api/webhooks/:id` | atualiza webhook |
| DELETE | `/api/webhooks/:id` | remove webhook |
| POST | `/api/webhooks/:id/test` | envia um payload de teste |
| GET | `/api/favorites` | `{ favorites: string[] }` |
| PUT/DELETE | `/api/favorites/:handle` | adiciona/remove favorito |
| GET | `/api/flagged` | `{ flagged: string[] }` — perfis com alerta |
| PUT/DELETE | `/api/flagged/:handle` | adiciona/remove alerta (triângulo) |
| GET | `/api/archived` | `{ archived: string[] }` |
| PUT/DELETE | `/api/archived/:handle` | arquiva/desarquiva (reversível) |
| GET | `/api/graph` | grafo de relações + comunidades |
| GET | `/api/activity` | feed global de mudanças (`limit`, `account`, `type`, `since`) |
| GET | `/api/compare` | comparação de 2+ perfis (`?handles=a,b`) |
| GET | `/api/alerts` | `{ alerts }` com nível, motivo, contagens e notas |
| PUT | `/api/alerts/:handle` | `{ level: "attention"\|"danger", reason }` |
| DELETE | `/api/alerts/:handle` | remove o alerta |
| GET | `/api/history/:handle` | série de crescimento/churn do perfil |
| GET | `/api/search` | busca global (`?q=`) em perfis, notas, alertas e radar |
| GET | `/api/radar` | `{ handles, events }` do radar de handles |
| POST | `/api/radar` | `{ handle, note }` — adiciona e faz baseline |
| PUT | `/api/radar/:handle` | `{ enabled, note }` |
| DELETE | `/api/radar/:handle` | remove handle e histórico |
| POST | `/api/radar/refresh` | recalcula presença e entrega webhook `radar` |
| GET | `/api/identity-changes` | trocas de @ detectadas (`limit`, `since`) |
| GET | `/api/insights` | anomalias e padrões (`?days=30`) |
| GET | `/api/coverage` | sugestões de próximos perfis a monitorar |
| GET | `/api/rules` | `{ rules, runs }` |
| POST | `/api/rules` | cria regra (`name`, `trigger`, `scope`, `action`, `actionConfig`) |
| POST | `/api/rules/preview` | simula uma regra contra os eventos recentes, sem executar |
| PUT/DELETE | `/api/rules/:id` | atualiza/remove regra |
| PUT | `/api/rules/:id/enabled` | pausa/ativa |
| GET | `/api/cases` | lista de casos |
| POST | `/api/cases` | cria caso |
| GET/PUT/DELETE | `/api/cases/:id` | detalhe/atualização/exclusão |
| POST | `/api/cases/:id/items` | adiciona perfil, radar, alerta ou nota |
| DELETE | `/api/cases/:id/items/:itemId` | remove item |
| GET | `/api/dossier/:handle` | dossiê do perfil |
| PUT | `/api/dossier/:handle/notes` | `{ note, tags: string[] }` |

Erros seguem `{ error: { code, message } }`. Handles são normalizados (minúsculos, sem `@`/URL).

## Modelo de dados

- `accounts`: perfis que já tiveram verificação ou foram adicionados manualmente.
- `snapshots`: uma linha por verificação, com contagens; `lists` guarda os arrays de seguidores/seguindo.
- `favorites`, `archived_profiles`, `manual_profiles`, `notes`: estado local do usuário.
- `flagged_profiles`: handles marcados com alerta, com `level` (`attention`|`danger`), `reason` e datas; entra no backup.
- `sweeps`, `sweep_items`: roteiros agendados, repetição e horários por perfil.
- `sweep_runs`, `sweep_run_items`: histórico de execuções, status por item, erros e resumos de mudanças.
- `webhooks`: URLs e eventos (`started`, `error`, `finished`, `radar`), com último status de entrega.
- `radar_handles`, `radar_events`: handles observados, estado de presença e histórico de mudanças.
- `account_identities`, `username_changes`: ID do Instagram → @ atual e trocas de nome detectadas.
- `rules`, `rule_runs`: gatilhos/escopos/ações e log idempotente de disparos.
- `cases`, `case_items`: casos de investigação, perfis/radar/alertas/notas anexados.
- O feed de atividade, as comunidades do grafo, a série de crescimento, os insights e a cobertura são **derivados** das verificações/grafo, com cache em memória; não têm tabela própria.
- `manual_profiles`: perfil adicionado sem dados (privado). Um scan bem-sucedido limpa o flag manual.
- Contagens e diffs são sempre derivados das listas; não edite contadores à mão.

### Semântica do grafo

- `followers` = quem segue a conta; `following` = quem a conta segue.
- Aresta `source → target` significa **source segue target**. `mutual: true` quando há aresta nos dois sentidos.
- Nós `tracked` são contas com snapshot ou perfil manual; `favorite` é favorito; `connection` é qualquer pessoa que aparece nas listas.
- `GET /api/graph` retorna `{ nodes, edges, stats, truncated }`; `node` inclui `id, tracked, favorite, kind, groupId, degree, followersCount, followingCount, snapshotCount, manual, private, hasData` e, para conexões, `closeness` (nota 0–100 + componentes).
- O grafo mostra todos os anchors e no máximo **320 conexões** (as mais relevantes por nº de perfis, proximidade e grau); `truncated: true` quando há mais.
- Arquivados ficam fora do grafo, das análises e do dossiê. Favoritos viram nós mesmo sem snapshot.

### Dossiê

`GET /api/dossier/:handle` retorna `{ handle, kind, isAnchor, tracked, favorite, manual, private, hasData, followersCount, followingCount, capturedAt, snapshotCount, closeness, summary, relationships[], events[], closest[], notes }`.

- `events[].type`: `first-seen`, `became-mutual`, `started-following`, `gained-follower`, `stopped-following`, `lost-follower`, `mutual-ended`.
- `closeness.components`: `mutuality`, `reach`, `bridges`, `longevity`, `recency` (0–100).
- Notas: `PUT /api/dossier/:handle/notes` com `{ note, tags }` (nota até 4000 chars, até 12 tags). Entram no backup.

## CLI

`bin/argos.mjs` + `cli/` form a CLI sem dependências novas que fala com a API local; ela não abre outro banco nem substitui a interface.

- Comando global: `npm run argos -- <args>` ou `npm link` e `argos <args>`.
- Opções: `--api <url>`, `--json`, `--quiet`, `--no-color`, `--color`, `--timeout`, `--debug`, `--yes`.
- O `scan` acompanha o job, salva o snapshot via `POST /api/archive/snapshots` e mostra o diff; `--no-save` e `--no-wait` controlam isso, e `scan status|wait <jobId>` retoma um job.
- Comandos de dados: `status`, `doctor`, `connection`, `profiles`, `history`, `activity`, `compare`, `insights`, `coverage`, `graph`, `dossier`, `notes`, `search`, `identities`, `digest`, `backup`, `api`, `open`, `serve`, `setup`.
- Automação: `alerts`, `radar`, `rules` (create/edit/enable/disable/preview/runs/delete) e `cases` (itens, relatório e linha do tempo).
- Agendamentos: `sweeps` (create/edit/run/runs/run-show/cancel) e `webhooks` (create/edit/test; `webhooks serve` para o receptor local).
- Comandos destrutivos exigem `--yes`; erros com `--json` saem como `{ error: { code, message, status } }`.
- Regras de casos/varreduras aceitam `--file <json>`; a referência completa está em `CLI.md`.

## Releases e instalador

O Argos publica um pacote Windows x64 com servidor, interface, CLI e runtime Node próprio. A versão estável de `package.json` é a fonte da verdade e a tag é `vMAJOR.MINOR.PATCH`.

- `npm run release:validate` confere versão, Node x64 e `csc.exe` do .NET Framework.
- `npm run release:build` roda testes/build, staging de produção, ZIP portátil, `Argos-Setup-x64.exe`, manifesto, checksums e smoke do pacote.
- `npm run release:publish` roda localmente: exige `main` limpo/sincronizado, valida os artefatos/checksums, cria a tag anotada, envia para o origin e cria/publica a release via `gh` autenticado.
- Artefatos: `Argos-Windows-x64.zip`, `Argos-Setup-x64.exe`, `argos-release.json` e `SHA256SUMS.txt`.
- O instalador não usa admin: extrai em `%LOCALAPPDATA%\Argos`, preserva `data\`, cria `argos`/`argos-server` e registra `bin` no Path do usuário de forma idempotente. O teste de release usa `ARGOS_INSTALL_DIR`, `ARGOS_SETUP_TEST=1` e `ARGOS_SETUP_PATH_FILE`; **nunca** altere o Path real em teste.
- `ARGOS_DATA_DIR` separa os dados do código instalado; o wrapper só define o padrão se a variável não existir. Nunca inclua `data/`, `session.json`, `playwright-profile`, `playwright-profile-chrome`, `node_modules` de desenvolvimento, `.git` ou segredos nos artefatos.
- `argos setup` instala Firefox e Chromium do Playwright; no Linux, `argos setup --with-deps` instala também as bibliotecas de sistema. `argos serve` inicia API/interface; `argos webhooks serve` inicia o receptor.
- O instalador não é assinado com Authenticode; o SHA-256 e o checksum da release são a referência de integridade.
- Não existe workflow GitHub Actions neste projeto. Build e publicação rodam localmente; o GitHub recebe a tag e os ativos da release.
- Build exige Windows x64, Node 24 x64, PowerShell 5.1+ e `csc.exe`; não há Android/APK/keystore.
- O procedimento completo, checklist e publicação estão em `docs/RELEASING.md`. `release:publish` exige `gh auth status`; notas podem vir de arquivo fora do repositório. Não publique release nem mova tag sem pedido explícito; tags e releases publicadas são imutáveis.

## Atualizações

- O atualizador consulta `https://api.github.com/repos/leobrqz/argos/releases/latest` 10 s após iniciar e a cada 6 h; nunca instala sem confirmação.
- `POST /api/update/check|download|apply` exige loopback e o cabeçalho `x-argos-update: 1`.
- O download usa `argos-release.json` (plataforma, nome, bytes e SHA-256) e confere o hash antes de extrair. `SHA256SUMS.txt` é o fallback.
- O staging fica em `<raiz>/.updates`; a troca substitui somente `app/` e preserva `data/`. Se `ARGOS_DATA_DIR` estiver dentro de `app/`, a aplicação é recusada.
- Modos: `installed` e `portable` aplicam no Windows; `portable` aplica no Linux. `development`, `docker`, `file` (checkout) e `disabled` só mostram o link da release (ou nem consultam).
- No Windows, o aplicador roda fora do job do servidor via CIM (`Win32_Process.Create`), espera o PID encerrar, troca `app/`, testa `/api/health` e faz rollback se a nova versão não responder.
- `ARGOS_DISABLE_UPDATE=1` desliga as consultas. `ARGOS_UPDATE_FEED` e `ARGOS_UPDATE_TEST=1` existem para testes locais do feed.
- A v1.2.0 é a primeira release com o atualizador; versões até a v1.1.0 precisam ser atualizadas manualmente uma vez.

## Docker

- A imagem inclui Firefox e Chromium e roda em modo ao vivo; o `compose.yaml` usa `ARGOS_DOCKER=1` (updater desativado) e não monta perfis do host.
- Sem perfil montado, use uma sessão manual no painel ou `argos connection manual --browser firefox|chrome`.
- `ARGOS_FILE_MODE=1` volta ao modo arquivo, sem sessões, scans ou agendador.
- Atualize o container com `docker compose up --build -d`; o Chromium recebe `--no-sandbox` e `--disable-dev-shm-usage` dentro do container.

## Interface

Views: **Painel** (resumo, diff e gráficos), **Perfis** (+ **Arquivados**), **Grafo**, **Histórico**, **Atividade** (feed + insights), **Comparar**, **Alertas**, **Radar**, **Regras**, **Casos**, **Varreduras**, **Listas**. Diálogos: **Conexão**, **Dados e backup**, **Ajuda**. **Ctrl+K** abre a busca global.

- **Modo privacidade**: botão no rodapé da lateral censura @, iniciais de avatar e campos de handle para prints; números permanecem visíveis. O estado fica em `argos.privacyMode.v1`.
- **Atualizações**: botão no rodapé da lateral mostra o estado, as notas da release e as ações de baixar/instalar; o servidor reinicia após a confirmação.

No Grafo:

- **Apenas relações**: filtro global (Segue/Seguidores/Mútuos + Caminhos entre perfis). O botão liga/desliga; a seta abre as opções.
- **Proximidade**: mapa de calor + ranking; escopo em toda a rede ou em um perfil.
- **Investigar**: o botão liga/desliga o recorte; a seta abre a configuração (2+ perfis, modo estrela ou todos os pares, passos). **Sair** restaura o grafo.
- **Arrasto livre**: física só durante o arrasto; posições ficam salvas.
- **Alerta**: o triângulo vermelho marca perfis para atenção/perigo. Ligue/desligue no card em **Perfis**, na lista de **Listas** ou no painel do **Grafo**; o sinal aparece no avatar e no nó do grafo. O alerta fica salvo no banco com nível e motivo (página **Alertas**) e entra no backup.
- **Comunidades**: o toggle agrupa o grafo por densidade, colore os anéis e abre uma lista lateral para isolar um grupo. É só visualização; o modo fica em `argos.graph.communities.v1`.
- **Varreduras**: roteiros com nome, repetição (uma vez/diária/semanal), itens com @ e horário. O campo de perfil aceita @ livre e sugere os perfis acompanhados (favoritos primeiro). O botão **Executar** roda na hora; a seção de execuções mostra diffs por perfil; **Webhooks dos agentes** entrega `started`/`error`/`finished`/`radar` para OpenCode, Codex ou qualquer URL.
- **Radar**: observa @s fora dos perfis monitorados, mostra a presença atual por conta e o histórico de aparecimento/desaparecimento/troca de relação; o evento `radar` pode ir para os webhooks.
- **Busca global (Ctrl+K)**: navegação, ações e busca em perfis, notas, alertas e radar.
- **Regras**: gatilho → ação (alerta, webhook, nota, radar), com escopo por contas/handles, limite e “só sinalizados”; cada evento dispara no máximo uma vez por regra. O editor tem **Testar com eventos recentes**, que simula sem executar.
- **Casos**: agrupam perfis, radar, alertas e notas com linha do tempo e relatório markdown.
- **Insights**: aba da Atividade com anomalias (quedas/ganhos, entradas coordenadas, ondas de unfollow, novas pontes, movimento de sinalizados).
- **Cobertura**: sugestões na página Perfis de próximos perfis a verificar, com nota e motivo.
- Clicar num nó abre o dossiê.

Chaves de `localStorage` (preserve): `argos.activeHandle`, `argos.graph.freeMode`, `argos.graph.positions.v1`, `argos.graph.nodeScale.v1`, `argos.graph.closeness.v1`, `argos.graph.closenessScope.v1`, `argos.graph.communities.v1`, `argos.graph.globalFilters.v1`, `argos.graph.nodeFilters.v1`, `argos.activity.lastSeen`, `argos.privacyMode.v1`.

## Antes de concluir uma mudança

Rode `npm test` e `npm run build`. Não deixe servidor rodando nem processos Playwright órfãos. Se alterar comportamento documentado, atualize `README.md`, `CLI.md` e `docs/RELEASING.md` conforme o caso. Mudanças em scripts de release ou no instalador também exigem `npm run release:validate` e, quando possível, `npm run release:smoke` com artefatos locais.
