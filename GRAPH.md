# Grafo de relações — requisitos

- Nova página **Grafo** na sidebar, com um canvas visual de relações.
- Perfis monitorados = perfis verificados explicitamente **ou** favoritados com estrela.
- Perfis podem ser arquivados sem apagar o histórico; arquivados saem do grafo, das relações e das listas ativas, e podem ser desarquivados numa página própria.
- Cada card de perfil na página Perfis deve ter um botão **Nova verificação** que abre o modal já com aquele perfil.
- O grafo tem um toggle global **Apenas relações**, com tipos **Segue/Seguidores/Mútuos**, e a opção **Caminhos entre perfis**, que mantém pontes entre dois ou mais perfis acompanhados e remove conexões isoladas. Há também filtros por nó para segue, seguidores e mútuos; o global sobrescreve, e desligá-lo restaura as escolhas por nó.
- Favoritos podem ser marcados na visualização das listas e aparecem numa seção **Favoritos** na página Perfis.
- Cada card de perfil na página Perfis deve ter um botão **Nova verificação** que abre o modal já com aquele perfil.
- O grafo mostra os perfis monitorados, quem eles seguem e quem os segue, com setas e cores indicando a direção.
- Relações cruzadas: ao verificar um novo perfil, comparar suas listas com os demais perfis monitorados/favoritos e atualizar as conexões.
- Os dados de seguidores/seguindo já ficam salvos localmente; o índice do grafo é derivado dessas listas e armazenado em cache por verificação para não reprocessar tudo a cada abertura.
- Layout force-directed com agrupamento automático, halos de “panelinhass”, movimento natural, zoom, arraste e foco em um perfil.
- Modo **Arrasto livre** sem física: os nós ficam onde forem soltos, com arestas retas e o ponto de pega preservado. Modo, posições, magnetismo e filtros são persistidos no navegador e resistem a trocar de página, recarregar ou Ctrl+Shift+R.
- **Magnetismo** (dentro do modo livre) move apenas as conexões ligadas ao nó arrastado; perfis acompanhados nunca são movidos por ele. Desligado, cada nó é movido individualmente.
- **Espaçar** separa conexões sobrepostas sem mover os perfis acompanhados, com **Desfazer** para restaurar as posições anteriores. Conexões usam halo e as arestas têm contorno claro para manter a leitura em áreas densas.
- Cores: verde = segue, vermelho = é seguido, dourado = relação mútua; estrela dourada = favorito.
- Tudo local, baseado nos dados puxados pelo próprio Argos.
