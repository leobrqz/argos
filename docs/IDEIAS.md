# Ideias

Backlog de features do Argos. Nada aqui deve ser implementado sem pedido explícito.

## Aprovadas para depois

### Regras automáticas de alerta

**Status:** aprovada em 05/12/2026 — **não implementar ainda**.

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

## Em avaliação

- **Argos Remote**: PWA responsiva + acesso autenticado via Tailscale para consultar do celular/outro PC, com push de varredura/alerta e ações opcionais.
- **Casos de investigação**: agrupar perfis, notas, alertas, radares e evidências em um caso exportável, com linha do tempo própria.
- **Importar export oficial do Instagram**: ler followers/following de um “Download your information” e criar snapshots históricos para começar com anos de dados.
- **Motor de insights/anomalias**: narrativa semanal, picos de unfollow, entradas coordenadas em vários perfis e contas dormentes/reativadas, sempre explicável.
- **Recomendação de cobertura**: sugerir o próximo perfil a monitorar para revelar mais conexões, pontes e comunidades.
- **Simulador de impacto**: mostrar o que o grafo perde/ganha ao arquivar ou remover um perfil (nós isolados, pontes críticas, comunidades).
- **Possíveis contas alternativas**: sugerir vínculos por co-follow, similaridade de handle e comportamento, com evidências e confiança — nunca como veredito.
- **Log de auditoria + desfazer**: registrar ações manuais (arquivar, alertar, editar varredura, mesclar identidade) e permitir desfazer.
- **CLI para agentes**: comandos locais (`argos scan`, `argos report`, `argos radar add`) com saída JSON para OpenCode/Codex.
- **Retenção/compactação**: limite de snapshots por perfil e compactação de listas antigas para controlar o crescimento do SQLite.
