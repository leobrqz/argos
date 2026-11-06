# Fio

Painel local para acompanhar as listas de seguidores e seguindo de qualquer perfil público do Instagram. O Fio faz uma verificação ao vivo usando a sessão do Instagram já aberta no Firefox, guarda cada resultado no navegador e mostra o que mudou entre verificações.

## Executar

Requer Node.js 24+.

```bash
npm install
npm run setup
npm run dev
```

`npm run setup` instala o Firefox usado pelo Playwright (apenas na primeira vez). `npm run dev` sobe a API local em `http://127.0.0.1:8787` e a interface em `http://localhost:5173`.

Para produção local:

```bash
npm run build
npm start
```

Nesse modo a interface é servida pela própria API em `http://127.0.0.1:8787`.

Verificações automatizadas:

```bash
npm test
```

## Conectar o Instagram

1. Abra `instagram.com` no Firefox e confirme que você está logado.
2. No Fio, abra **Conexão Instagram** e clique em **Verificar o Firefox de novo**.
3. Se o Fio não encontrar o perfil do Firefox, cole o valor do cookie `sessionid` em **Usar sessionid manualmente**.

A sessão é lida localmente. Com a sessão manual, o cookie fica em `data/session.json`; o perfil de automação do Playwright fica em `data/playwright-profile`. Nada é enviado para outro serviço.

## Fazer uma verificação

1. Clique em **Nova verificação**.
2. Informe o `@`, o nome de usuário ou o link do perfil.
3. Escolha o limite por lista (1.000 a 50.000 perfis).
4. Aguarde a leitura das duas listas. O Instagram entrega os resultados em páginas de 50 perfis.
5. O Fio salva a verificação no IndexedDB e compara automaticamente com a anterior.

Perfis públicos funcionam sem seguir a conta. Perfis privados só podem ser lidos se a conta conectada já seguir o perfil. O Instagram também pode limitar listas muito grandes, mesmo para perfis públicos; nesse caso a verificação é salva como parcial e o painel avisa.

O Fio não publica nada, não envia mensagens e não executa ações no perfil. A automação é feita em um Firefox local controlado pelo Playwright. Use com moderação: leituras muito frequentes podem ser temporariamente bloqueadas pelo Instagram.

## Dados e backups

Perfis, verificações e listas ficam no IndexedDB deste navegador. Use **Dados e backup → Baixar backup completo** para guardar uma cópia JSON; **Restaurar um backup** adiciona as verificações ao histórico atual. Apagar um perfil remove todas as verificações dele deste navegador.

O armazenamento é separado por navegador e endereço local. Limpar os dados do site pode remover o histórico; mantenha um backup em outro local para recuperação.

## Estrutura

- `server/index.mjs` — API local, fila de verificações e arquivos estáticos de produção.
- `server/instagram.mjs` — automação Playwright e paginação das listas.
- `server/firefox-session.mjs` — leitura local dos cookies do Firefox.
- `server/session-store.mjs` — sessão manual opcional em `data/session.json`.
- `server/scan-core.mjs` — normalização, extração de perfil e paginação testável.
- `src/api.ts` — cliente da API local.
- `src/relationships.ts` — normalização de `@`, links e listas.
- `src/db.ts` — persistência local, backups e remoção de perfis com Dexie/IndexedDB.
- `src/App.tsx` — painel, comparações, histórico, listas e diálogos de verificação/conexão.
- `src/styles.css` — interface responsiva e estados visuais.
