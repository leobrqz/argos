# Ideias

Backlog de features do Argos. Nada aqui deve ser implementado sem pedido explícito.

## Implementadas

### Regras automáticas de alerta

**Status:** implementada em 05/12/2026.

**Objetivo:** transformar radar, alertas, webhooks e diffs em automações declarativas, sem o usuário precisar criar uma varredura para cada caso.

**Gatilhos possíveis:**
- um handle do radar aparece, some ou muda de relação em qualquer perfil monitorado;
- um perfil sinalizado ganha/se perde seguidor ou muda de @;
- um perfil perde mais de N seguidores em uma verificação;
- um radar vira mútuo com alguém;
- um perfil entra/sai de uma comunidade do grafo;
- uma troca de @ é detectada.

**Ações possíveis:**
- criar/atualizar um alerta com nível e motivo;
- disparar um webhook específico;
- adicionar nota/tag ao dossiê;
- adicionar o handle ao radar;
- ignorar a regra por um período (snooze).

**Requisitos de implementação:**
- UI de regras com gatilho, condição, ação, escopo e preview em seco (dry-run);
- engine no servidor executada após snapshots/refresh do radar, sem loops;
- log de execuções por regra (o que disparou, quando, resultado);
- anti-duplicidade: uma regra não pode disparar duas vezes para o mesmo evento;
- testes de gatilho/ação e documentação.

**Não incluído nesta versão:** gatilho de entrada/saída de comunidade e snooze de regra.

### Casos de investigação

**Status:** implementada em 05/12/2026.

**Objetivo:** agrupar perfis, notas, alertas, radares e evidências em um caso exportável, com linha do tempo própria e relatório em markdown. A página **Casos** guarda nome, descrição, status e cor; o detalhe anexa perfis monitorados, handles do radar, alertas e notas, mostra contagens atuais e uma linha do tempo derivada das verificações. O caso entra no backup.

### Motor de insights/anomalias

**Status:** implementada em 05/12/2026.

**Objetivo:** narrativa semanal, picos de unfollow, entradas coordenadas em vários perfis e contas dormentes/reativadas, sempre explicável. A aba **Insights** dentro de Atividade detecta quedas/ganhos fora da média, entradas coordenadas, ondas de unfollow, novas pontes críticas e movimentação de perfis sinalizados, com severidade, handles/contas envolvidos e atalho para o painel.

### Recomendação de cobertura

**Status:** implementada em 05/12/2026.

**Objetivo:** sugerir o próximo perfil a monitorar para revelar mais conexões, pontes e comunidades. A seção **Cobertura da rede** na página Perfis mostra score, perfis monitorados conectados, motivo (ponte crítica, grau, proximidade) e o botão **Verificar**.

### CLI para agentes

**Status:** implementada em 05/12/2026.

**Objetivo:** comandos locais (`argos scan`, `argos activity`, `argos rules`, `argos cases`, `argos sweeps`, `argos radar`) com saída JSON para OpenCode/Codex, falando com a mesma API e o mesmo `data/argos.db` da interface.

**Entregue:**
- bin `argos` e script `npm run argos`, sem dependências novas;
- verificação com diff + snapshot salvo, `--no-save`, `--no-wait` e retomada por `scan status|wait`;
- perfis, notas, alertas, radar, atividade, comparação, insights, cobertura, grafo, dossiê, busca, identidades e digest;
- regras, casos, varreduras e webhooks com criação/edição/execução e confirmação `--yes` nas ações destrutivas;
- backup/restauração, chamada crua à API e referência completa em `CLI.md`.

## Em avaliação

- **Argos Remote**: PWA responsiva + acesso autenticado via Tailscale para consultar do celular/outro PC, com push de varredura/alerta e ações opcionais.
- **Importar export oficial do Instagram**: ler followers/following de um “Download your information” e criar snapshots históricos para começar com anos de dados.
- **Simulador de impacto**: mostrar o que o grafo perde/ganha ao arquivar ou remover um perfil (nós isolados, pontes críticas, comunidades).
- **Possíveis contas alternativas**: sugerir vínculos por co-follow, similaridade de handle e comportamento, com evidências e confiança — nunca como veredito.
- **Log de auditoria + desfazer**: registrar ações manuais (arquivar, alertar, editar varredura, mesclar identidade) e permitir desfazer.
- **Retenção/compactação**: limite de snapshots por perfil e compactação de listas antigas para controlar o crescimento do SQLite.
