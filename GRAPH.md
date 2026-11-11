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
- Layout force-directed com agrupamento automático, halos de “panelinhass”, movimento natural, zoom muito amplo (0,5%–12.000%), arraste e foco em um perfil.
- Slider de escala dos nós (15%–400%), persistido no navegador, para ajustar o tamanho das bolas e conexões em qualquer nível de zoom.
- Os raios são adaptativos em espaço de tela: as bolas dos perfis acompanhados mantêm um mínimo visível e as conexões são limitadas pela distância até o vizinho mais próximo. Conexões muito próximas são distribuídas em uma grade local apenas no desenho, sem alterar as posições salvas, com espaço maior entre si e ordenadas por tipo de relação (segue, seguidor, mútuo). O slider de escala afeta também os pontinhos menores. Os rótulos @ dos perfis acompanhados ficam sempre visíveis, sem depender de hover. Rótulos, badges e halos acompanham a escala.
- Modo **Arrasto livre** com física reativa: ao arrastar, as conexões reagem como no modo normal, mas os perfis acompanhados ficam travados e não se movem. Ao soltar, o nó fica onde foi largado, a reação assenta e congela. Arestas retas, ponto de pega preservado, e modo/posições/filtros persistidos no navegador e resistentes a trocar de página, recarregar ou Ctrl+Shift+R.
- Conexões usam halo e as arestas têm contorno claro para manter a leitura em áreas densas.
- Cores: verde = segue, vermelho = é seguido, dourado = relação mútua; estrela dourada = favorito.
- Tudo local, baseado nos dados puxados pelo próprio Argos.
