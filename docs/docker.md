# Argos em container

O Compose executa o painel e a API com **Firefox e Chromium embutidos**. É possível importar dados, consultar o arquivo local e também fazer **verificações ao vivo** usando uma sessão manual do Instagram salva no painel.

O container não tem acesso ao perfil do Firefox/Chrome do host por padrão. Isso é intencional: o perfil e as chaves de criptografia ficam fora do container. Para varrer ao vivo, conecte uma sessão manual:

1. Abra o painel em `http://127.0.0.1:8788`.
2. Abra **Conexão**.
3. Clique em **Usar sessionid manualmente**.
4. Cole o `sessionid` (e o `csrftoken`, se tiver), escolha **Firefox** ou **Chrome/Chromium** e salve.
5. Rode a verificação normalmente.

Também é possível salvar a sessão pela CLI:

```sh
docker compose exec argos node bin/argos.mjs connection manual \
  --browser chrome \
  --cookie "$SESSIONID" \
  --csrf "$CSRF"
```

A sessão fica em `/app/data/session.json`, dentro do volume `argos-data`. O mesmo volume guarda o banco SQLite. Nunca compartilhe esse volume ou o `sessionid`.

## Subir

```sh
docker compose up --build -d
```

A interface fica em `http://127.0.0.1:8788`. Para mudar a porta publicada, defina `ARGOS_PORT` (por exemplo, `ARGOS_PORT=8789`). A porta escuta apenas no loopback do host.

O primeiro build baixa Firefox e Chromium e instala as bibliotecas do Playwright; a imagem fica maior e o build demora alguns minutos. Depois disso, os navegadores ficam na imagem e não precisam ser baixados de novo.

## Perfil do host (opcional, Linux)

Em Linux, você pode montar um perfil do Firefox ou Chrome como somente leitura para a detecção automática. Exemplo com Firefox:

```yaml
services:
  argos:
    environment:
      HOME: /home/node
    volumes:
      - ${HOME}/.mozilla/firefox:/home/node/.mozilla/firefox:ro
```

Para Chrome/Chromium, monte `${HOME}/.config/google-chrome` ou o diretório correspondente em `/home/node/.config/...`. A descriptografia do Chrome depende do keyring do host; se o container não conseguir acessá-lo, use a sessão manual.

Perfis de Windows ou macOS não podem ser descriptografados dentro de um container Linux (DPAPI/Keychain). Nesses casos, use a sessão manual.

## Modo arquivo

Para rodar apenas como arquivo local, sem navegadores nem scans, use um override:

```yaml
services:
  argos:
    environment:
      ARGOS_FILE_MODE: "1"
```

Nesse modo, a leitura de sessões, a sessão manual, as varreduras ao vivo e o agendador ficam desativados. O container padrão do Compose usa o modo ao vivo com sessão manual.

## Operação

Use a CLI dentro do container, por exemplo:

```sh
docker compose exec argos node bin/argos.mjs status
docker compose exec argos node bin/argos.mjs scan @perfil
```

O container roda como usuário `node`, com sistema de arquivos somente leitura, `/tmp` em tmpfs, `shm_size` de 1 GB e `init` para encaminhar sinais e recolher processos. O Chromium é iniciado com `--no-sandbox` dentro do container; a fronteira de segurança é o próprio container. Mantenha a porta em loopback e não exponha o painel publicamente.

Atualizações do container são feitas pela imagem: rode `docker compose up --build -d` após baixar uma versão nova. O atualizador interno fica desativado por `ARGOS_DOCKER=1`.

Para backup, use a exportação do painel/API e copie o arquivo exportado para fora do container. `docker compose down` para o serviço; o volume nomeado permanece. Não use `docker compose down -v` se quiser preservar o banco e a sessão.
