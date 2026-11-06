# Grafo de relações — requisitos

- Nova página **Grafo** na sidebar, com um canvas visual de relações.
- Perfis monitorados = perfis verificados explicitamente **ou** favoritados com estrela.
- Favoritos podem ser marcados na visualização das listas e aparecem numa seção **Favoritos** na página Perfis.
- Cada card de perfil na página Perfis deve ter um botão **Nova verificação** que abre o modal já com aquele perfil.
- O grafo mostra os perfis monitorados, quem eles seguem e quem os segue, com setas e cores indicando a direção.
- Relações cruzadas: ao verificar um novo perfil, comparar suas listas com os demais perfis monitorados/favoritos e atualizar as conexões.
- Os dados de seguidores/seguindo já ficam salvos localmente; o índice do grafo é derivado dessas listas e armazenado em cache por verificação para não reprocessar tudo a cada abertura.
- Layout force-directed com agrupamento automático, halos de “panelinhass”, movimento natural, zoom, arraste e foco em um perfil.
- Cores: verde = segue, vermelho = é seguido, dourado = relação mútua; estrela dourada = favorito.
- Tudo local, baseado nos dados puxados pelo próprio Argos.
