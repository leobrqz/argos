# Argos

Painel local para acompanhar as listas de seguidores e seguindo de perfis públicos do Instagram. O Argos faz uma verificação ao vivo usando a sessão do Instagram aberta no Firefox, guarda cada resultado em um arquivo local e mostra o que mudou entre verificações.

## Executar

Requer Node.js 24+.

```bash
npm install
npm run setup
npm run dev
```

`npm run setup` instala o Firefox usado pelo Playwright (apenas na primeira vez). `npm run dev` sobe a API em `http://127.0.0.1:8787` e a interface em `http://localhost:5173` (porta fixa).

Para produção local:

```bash
npm run build
npm start
```

A interface fica em `http://127.0.0.1:8787`. Para acompanhar a verificação com o navegador visível, rode `ARGOS_HEADLESS=0 npm start` ou `ARGOS_HEADLESS=0 npm run dev`.

## Instalar no Windows

Baixe o instalador da [release mais recente](https://github.com/leobrqz/argos/releases/latest/download/Argos-Setup-x64.exe) e execute. Ele não pede admin:

- instala em `%LOCALAPPDATA%\Argos`;
- adiciona `%LOCALAPPDATA%\Argos\bin` ao Path do usuário;
- cria os comandos `argos` e `argos-server`;
- mantém os dados em `%LOCALAPPDATA%\Argos\data`, preservados em upgrades.

Depois, em um terminal novo:

```powershell
argos setup   # baixa o Firefox usado pelo Playwright
argos serve   # inicia a API e a interface
# em outro terminal
argos open
```

Também existe `Argos-Windows-x64.zip` portátil. O instalador é gerado localmente e publicado como release no GitHub; o processo completo está em [docs/RELEASING.md](docs/RELEASING.md).

Verificações automatizadas:

```bash
npm test
```

## CLI

O Argos tem uma CLI local que fala com a mesma API e o mesmo arquivo da interface. Ela serve para operar o painel pelo terminal e para agentes (OpenCode, Codex etc.) com saída JSON.

```bash
npm run argos -- status
npm run argos -- scan @perfil
npm run argos -- activity --days 7
npm run argos -- rules list --runs
npm run argos -- cases report "Caso principal"
npm run argos -- sweeps run Rotina --wait
npm run argos -- backup export --out backup.json
npm run argos -- serve
npm run argos -- setup
```

Para usar o comando `argos` direto no terminal, rode `npm link` uma vez. Todas as opções, comandos, payloads de regras/casos/varreduras, instalação empacotada e exemplos de `--json` estão em [CLI.md](CLI.md).

A CLI não abre outro banco nem substitui a interface: o `scan` salva o snapshot no mesmo `data/argos.db` e os comandos destrutivos exigem `--yes`.

## Conectar o Instagram

1. Abra `instagram.com` no Firefox e confirme que você está logado.
2. No Argos, abra **Conexão** e clique em **Verificar o Firefox de novo**.
3. Se o Argos não encontrar a sessão, cole o cookie `sessionid` em **Usar sessionid manualmente**.

A sessão é lida localmente. A sessão manual fica em `data/session.json`; o perfil do navegador de automação fica em `data/playwright-profile`. Nada é enviado para outro serviço.

## Fazer uma verificação

1. Clique em **Nova verificação**.
2. Informe o `@`, o nome de usuário ou o link do perfil.
3. Escolha o limite por lista.
4. Aguarde a leitura das duas listas. O Instagram entrega os resultados em páginas de 50 perfis.
5. O Argos salva a verificação e compara automaticamente com a anterior.

Perfis públicos funcionam sem seguir a conta. Perfis privados só podem ser lidos se a conta conectada já seguir o perfil. Se um perfil privado não puder ser lido, use **Adicionar sem verificar** no diálogo de verificação: ele entra em Perfis e no Grafo como perfil acompanhado, com um aviso de privado e sem seguidores/seguindo; uma verificação futura bem-sucedida importa os dados e remove o aviso. O Instagram também pode limitar listas muito grandes; nesse caso a verificação é salva como parcial e o painel avisa.

O Argos não publica nada, não envia mensagens e não executa ações no perfil. A automação roda em um Firefox local controlado pelo Playwright. Use com moderação: leituras muito frequentes podem ser temporariamente bloqueadas pelo Instagram. Quando o Instagram devolve uma lista incompleta, a verificação repete a leitura e junta os resultados; se ainda faltar gente em relação ao total do perfil, o snapshot é marcado como parcial em vez de gerar mudanças falsas.

## Varreduras agendadas

A página **Varreduras** monta roteiros com nome, repetição e vários perfis, cada um com seu horário. A varredura começa no horário do primeiro item e termina depois que o último item roda; itens no meio esperam a hora certa. A repetição pode ser **uma vez**, **todos os dias** ou **em dias da semana escolhidos**, sempre no fuso deste computador. No campo de perfil, dá para digitar um `@` livre ou escolher um dos **perfis já acompanhados** no dropdown (favoritos aparecem primeiro).

- **Executar** roda o roteiro inteiro na hora; **Pausar** mantém tudo salvo sem disparar.
- Cada execução guarda, por perfil, as contagens antes/depois e as listas de novos e perdidos seguidores, seguindo e mútuos, além de erros e listas parciais.
- O agendador roda dentro do servidor local; se o Argos reiniciar no meio, a execução é marcada como interrompida e a próxima ocorrência continua agendada.
- Se já houver uma verificação em andamento, os itens entram na fila em vez de falhar.

### Webhooks para agentes

A seção **Webhooks dos agentes** envia um `POST` JSON quando a varredura **começa**, quando um perfil **falha** e quando ela **termina**. O payload traz `event`, `sweep`, `run`, `item`, `error`, `summary` e `text` com um resumo em markdown pronto para o agente ler.

Rode `npm run dev` (ou `npm run webhooks` se estiver usando `npm start`) para subir o receptor local em `127.0.0.1:8790` e ative os webhooks **OpenCode** e **Codex** na interface. Cada entrega vira um `.json` e um `.md` em `data/agent-inbox/AAAA-MM-DD/`, com histórico em `data/agent-inbox/events.jsonl`. O receptor é opcional: qualquer URL HTTP que aceite JSON funciona.

## Grafo de relações

A página **Grafo** desenha um canvas force-directed com os perfis monitorados, os favoritos e as conexões de seguidores/seguindo. Verde indica “segue”, terracota indica “é seguido” e dourado indica relação mútua. Arraste os nós, use o scroll para dar zoom, clique em um nó para abrir os detalhes e use a busca para localizar um perfil. O zoom vai de 0,5% a 12.000%. As bolas dos perfis acompanhados mantêm um tamanho mínimo visível, e o @ delas fica sempre escrito embaixo, sem precisar passar o mouse. Os pontinhos das conexões se adaptam ao zoom: quando ficam próximos demais, são distribuídos em uma grade local só no desenho, sem alterar as posições salvas, então nunca se sobrepõem — inclusive durante o arrasto livre. A grade separa os pontinhos por tipo de relação (segue, seguidor, mútuo). O slider **Tamanho dos nós** (15%–400%) ajusta a escala de todos os nós, inclusive os pontinhos menores; a escolha fica salva no navegador.

O botão **Apenas relações** abre um filtro global com os tipos **Segue**, **Seguidores** e **Mútuos**. A opção **Caminhos entre perfis** mantém as pessoas que fazem ponte entre dois ou mais perfis acompanhados e remove as conexões isoladas que não levam a nenhum outro perfil. Ao selecionar um nó, você também pode escolher individualmente se ele mostra **Segue**, **Seguidores** e **Mútuos**; o filtro global tem prioridade e restaura essas escolhas quando é desligado.

O modo **Arrasto livre** mantém a física apenas durante o arrasto: ao puxar um nó, as conexões reagem como no modo normal, mas os perfis acompanhados ficam travados no lugar; só os perfis não acompanhados se movem. Ao soltar, o nó fica exatamente onde foi largado, a reação assenta e congela. As arestas ficam retas nesse modo. O modo e as posições ficam salvos no navegador e sobrevivem a recarregar a página ou a um Ctrl+Shift+R, inclusive ao trocar de página e voltar. As conexões têm halo e as linhas têm contorno claro para continuarem legíveis quando ficam próximas. Ao desligar o arrasto livre, a simulação volta a organizar o grafo.

O botão **Proximidade** liga um mapa de calor com o ranking das pessoas mais próximas. A nota de 0 a 100 combina **mútuos**, **alcance entre perfis acompanhados**, **pontes** (incluindo bônus para pontes críticas), **longevidade/consistência** e **presença recente**. Você pode ver a rede inteira ou escolher um perfil para ranquear só quem se conecta a ele; tamanho e cor dos pontos indicam a proximidade, e o contorno mantém o tipo de relação. Os perfis acompanhados também recebem um anel de centralidade, que fica maior e mais forte conforme a proximidade — e o perfil escolhido como escopo fica no anel máximo.

O modo **Investigar** permite escolher dois ou mais perfis e isolar o subgrafo com os menores caminhos entre eles. Há dois recortes: **a partir de um perfil central** (X com Y e X com Z, sem exigir Y com Z) ou **todos os pares entre si**. O painel mostra os passos de cada par e o grafo se reorganiza para destacar os caminhos — no Arrasto livre, as posições salvas são preservadas. O botão **Investigar** liga/desliga o recorte; a **setinha ao lado** abre e fecha a configuração. Com 2+ perfis o recorte continua ativo mesmo com o painel fechado. **Sair** restaura o grafo completo. Os filtros de relação ficam pausados durante a investigação.

O botão **Comunidades** agrupa o grafo em comunidades por densidade de relações. Cada grupo ganha uma cor, aparece na lista lateral com tamanho e perfis monitorados, e pode ser isolado com um clique; as arestas e os anéis dos nós seguem a cor do grupo. O modo fica salvo no navegador e é só uma camada de visualização — não altera dados nem posições.

O **alerta** é o triângulo vermelho que marca perfis para atenção ou perigo. Ligue/desligue no card de **Perfis**, na lista de **Listas** ou no painel de detalhes do **Grafo**; o sinal aparece no avatar e no nó do grafo, e o alerta fica salvo no banco (entra no backup). É independente de favorito e de arquivado. A página **Alertas** organiza os sinalizados por nível e guarda o motivo.

Clicar em qualquer nó abre o **dossiê**: nota de proximidade com a composição, primeira e última vez visto, verificações em que apareceu, primeiro mútuo, relações com cada perfil monitorado, informação de ponte, linha do tempo de mudanças e **notas/tags locais**. As notas entram no backup.

Favoritos podem ser marcados com a estrela na visualização das listas. Eles aparecem na seção **Favoritos** de Perfis e viram nós do grafo mesmo antes de terem uma verificação própria.

## Atividade

A página **Atividade** reúne em um só feed tudo que mudou entre as verificações de todos os perfis: novos e perdidos seguidores, quem passou a seguir ou deixou de seguir e mútuos que começaram ou terminaram. Dá para filtrar por perfil, tipo e período (7/30/90 dias ou tudo), buscar um @, abrir o painel da conta e marcar tudo como visto. O feed ignora verificações parciais para não inventar mudanças, agrupa por dia e pode ser copiado em markdown. A seção **Trocas de @** mostra quando um perfil monitorado mudou de nome de usuário, detectado pelo ID do Instagram.

## Comparar

A página **Comparar** cruza de 2 a 6 perfis monitorados e mostra, lado a lado, seguidores, seguindo, mútuos, fãs e quem não segue de volta. Para cada par, calcula audiência em comum, união e percentual de sobreposição; abaixo, lista quem aparece em dois ou mais perfis e os seguidores/seguindo **exclusivos** de cada um. O relatório inteiro pode ser copiado em markdown.

## Central de alertas

A página **Alertas** separa os perfis em **Perigo** e **Atenção**, com o motivo do alerta, a nota/tags do dossiê, as últimas contagens e a data da última alteração. Ligue o triângulo em qualquer lugar do app ou adicione um alerta por aqui, com nível e motivo; editar o nível muda a cor do selo no grafo. O nível, o motivo e a data entram no backup.

## Radar

A página **Radar** acompanha qualquer `@` mesmo sem monitorar o perfil. Para cada handle, o Argos guarda em quais perfis acompanhados ele aparece e com qual relação (seguidor, seguindo ou mútuo). Quando ele aparece, some ou muda de relação, o radar registra a mudança no histórico da página e pode disparar o evento **Radar** nos webhooks. O **Atualizar agora** recalcula na hora, e pausar mantém o handle salvo sem gerar eventos.

## Busca global (Ctrl+K)

O atalho **Ctrl+K** (ou o botão **Buscar** na sidebar) abre uma paleta para navegar entre páginas, iniciar uma verificação, abrir backup/conexão/ajuda e buscar por perfis monitorados, notas, alertas e handles do radar. Use as setas e **Enter** para abrir; **Esc** fecha.

## Crescimento e churn

O **Painel** de cada perfil ganhou o gráfico **Evolução do perfil**: linhas de seguidores, seguindo e mútuos ao longo das verificações e barras de quem entrou/saiu a cada intervalo, com filtros de 30/90 dias ou tudo. A seção também mostra o saldo do período e, quando detectado, os @ antigos daquele perfil.

## Trocas de @

Cada verificação salva o ID interno do perfil do Instagram. Se o mesmo ID aparecer depois com outro nome de usuário, o Argos registra a troca, mostra `@antigo → @novo` na Atividade, nos gráficos do perfil e no dossiê. O histórico antigo continua no @ anterior; a troca é um aviso, não uma fusão automática de dados.

## Regras automáticas

A página **Regras** faz o Argos agir sozinho quando algo acontece. Cada regra tem um **gatilho** (radar apareceu/sumiu/mudou, novo seguidor, seguidor perdido, passou/deixou de seguir, virou/desfez mútuo, queda/ganho de seguidores, troca de @), um **escopo** (todas as contas ou contas/handles específicos, limite de queda/ganho e “só sinalizados”) e uma **ação**:

- criar/atualizar um alerta com nível e motivo;
- disparar um webhook específico;
- adicionar uma nota/tags ao dossiê;
- colocar o handle no radar.

As regras rodam depois de cada snapshot e de cada atualização do radar. O histórico de disparos mostra o evento, o resultado e o erro, e cada evento só executa a mesma regra uma vez.

## Casos

A página **Casos** organiza uma investigação em um lugar: nome, descrição, status e uma cor. Dentro do caso você anexa perfis monitorados, handles do radar, alertas e notas/evidências. O caso monta uma **linha do tempo** com as mudanças dos perfis anexados e as notas, mostra as contagens atuais de cada perfil e pode ser copiado como relatório em markdown.

## Insights e cobertura

A aba **Insights** dentro de Atividade detecta padrões fora do comum: quedas/ganhos de seguidores fora da média, várias pessoas entrando nos mesmos perfis na mesma janela, ondas de unfollow, novas pontes críticas e movimentação de perfis sinalizados. Cada insight é explicável e mostra os handles/contas envolvidos.

Na página **Perfis**, a seção **Cobertura da rede** sugere os próximos perfis que valem uma verificação, com nota, quantidade de monitorados conectados e motivo (ponte crítica, grau, proximidade). O botão **Verificar** já abre a verificação com o @ escolhido.

## Arquivados

O botão de arquivar no card de um perfil remove aquele perfil da lista ativa, dos favoritos, das análises e do grafo, sem apagar nenhuma verificação. A página **Arquivados**, acessível no topo de Perfis, lista esses perfis e permite desarquivá-los a qualquer momento.

## Dados e backups

Perfis, verificações e listas ficam em `data/argos.db` (ou `ARGOS_DATA_DIR/argos.db`; no pacote instalado, `%LOCALAPPDATA%\Argos\data\argos.db`), um banco SQLite local. Reiniciar o servidor, trocar a porta da interface ou fechar o navegador não apaga o histórico. Varreduras agendadas, webhooks e as últimas execuções também ficam no banco.

Use **Dados e backup → Baixar backup** para guardar uma cópia JSON. **Restaurar um backup** adiciona as verificações ao histórico atual sem substituir os dados existentes. Notas, nível/motivo dos alertas, varreduras, webhooks, regras, casos, radar e trocas de @ também entram no backup.

Na primeira execução desta versão, o Argos tenta importar automaticamente um histórico antigo salvo no IndexedDB do navegador (`fio-social-archive`) quando o arquivo local ainda está vazio. Backups exportados pela versão anterior (`fio-local-backup`) também continuam aceitos.

## Estrutura

- `server/index.mjs` — API local, fila de verificações e arquivos estáticos de produção.
- `server/archive-store.mjs` — banco SQLite com perfis, verificações, listas, favoritos e cache incremental do grafo.
- `server/instagram.mjs` — automação Playwright e paginação das listas.
- `server/radar-core.mjs` — presença e diffs do radar de handles.
- `server/rules-core.mjs` — validação e matching das regras automáticas.
- `server/rule-engine.mjs` — execução das ações e log de disparos.
- `server/insights-core.mjs` — detecção de anomalias e padrões.
- `server/coverage-core.mjs` — recomendação de cobertura do grafo.
- `server/firefox-session.mjs` — leitura local dos cookies do Firefox.
- `server/session-store.mjs` — sessão manual opcional em `data/session.json`.
- `server/scan-core.mjs` — normalização, extração de perfil e paginação testável.
- `server/activity-core.mjs` — feed global de mudanças entre verificações.
- `server/compare-core.mjs` — comparação de audiências e sobreposição.
- `server/community-core.mjs` — detecção de comunidades do grafo.
- `server/sweep-core.mjs` — validação, recorrência, diffs e resumos de varredura.
- `server/sweep-scheduler.mjs` — fila e agendador de varreduras.
- `server/webhooks.mjs` — entrega de eventos para agentes.
- `scripts/agent-webhook-receiver.mjs` — receptor local que grava os resumos em `data/agent-inbox`.
- `src/api.ts` — cliente da API local.
- `src/relationships.ts` — normalização de `@`, links e listas.
- `src/db.ts` — cliente do arquivo local, favoritos, grafo, backup e migração do histórico antigo.
- `src/activity.ts`, `src/compare.ts`, `src/alerts.ts`, `src/radar.ts`, `src/identity.ts`, `src/search.ts`, `src/history.ts` — clientes das visões derivadas.
- `src/rules.ts`, `src/cases.ts`, `src/insights.ts`, `src/coverage.ts` — clientes de regras, casos, insights e cobertura.
- `src/App.tsx` — painel, comparações, histórico, listas e diálogos.
- `src/ActivityPage.tsx` — feed global de atividade.
- `src/ComparePage.tsx` — comparação lado a lado.
- `src/AlertsPage.tsx` — central de alertas.
- `src/RadarPage.tsx` — radar de handles.
- `src/RulesPage.tsx` — regras automáticas.
- `src/CasesPage.tsx` — casos de investigação.
- `src/ProfileCharts.tsx` — gráficos de crescimento e churn.
- `src/CommandPalette.tsx` — busca global Ctrl+K.
- `src/SweepsPage.tsx` — varreduras agendadas e webhooks.
- `src/GraphPage.tsx` — canvas force-directed, clusters, comunidades, zoom, arraste e painel de detalhes.
- `src/styles.css` — interface responsiva.
- `public/argos-logo.svg` — símbolo oficial (fundo preto), usado no favicon e nos ícones de app.
- `public/argos-mark.svg` — o mesmo símbolo sem a moldura preta, usado na sidebar.
- `brand/final/` — fonte vetorial do símbolo, variante clara, versão sem fundo e showcase.
