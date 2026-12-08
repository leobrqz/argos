# Argos em container

A imagem inclui Firefox e Chromium e roda em modo ao vivo. O container não acessa o perfil do navegador do host por padrão; use uma sessão manual ou monte um perfil Linux como somente leitura.

## Subir

```sh
docker compose up --build -d
```

O painel fica em `http://127.0.0.1:8788` (use `ARGOS_PORT` para outra porta). O primeiro build baixa os navegadores e as bibliotecas do Playwright; depois a imagem fica pronta.

## Sessão manual

1. Abra **Conexão** no painel.
2. Escolha **Usar sessionid manualmente**.
3. Cole o `sessionid` (e o `csrftoken`, se tiver).
4. Escolha **Firefox** ou **Chrome/Chromium** e salve.

Ou pela CLI:

```sh
docker compose exec argos node bin/argos.mjs connection manual \
  --browser chrome --cookie "$SESSIONID" --csrf "$CSRF"
```

A sessão e o banco ficam no volume `argos-data` (`/app/data`). Não compartilhe esse volume.

## Perfil do host (opcional, Linux)

Para detecção automática em Linux, monte um perfil somente leitura:

```yaml
services:
  argos:
    environment:
      HOME: /home/node
    volumes:
      - ${HOME}/.mozilla/firefox:/home/node/.mozilla/firefox:ro
```

Para Chrome/Chromium, monte `${HOME}/.config/google-chrome` ou o diretório correspondente. A descriptografia do Chrome depende do keyring do host; se o container não conseguir acessá-lo, use a sessão manual. Perfis de Windows/macOS não podem ser descriptografados em um container Linux (DPAPI/Keychain).

## Modo arquivo

Para usar apenas como arquivo/importação, sem scans:

```yaml
services:
  argos:
    environment:
      ARGOS_FILE_MODE: "1"
```

## Operação

- O container roda como `node`, com rootfs somente leitura, `/tmp` em tmpfs, `shm_size` de 1 GB e `init`.
- O Chromium usa `--no-sandbox` e `--disable-dev-shm-usage` dentro do container; a fronteira de segurança é o container. Mantenha a porta em loopback.
- Atualizações são feitas pela imagem: `docker compose up --build -d`. O updater interno fica desativado com `ARGOS_DOCKER=1`.
- Para backup, exporte pelo painel/API e copie o arquivo para fora. `docker compose down` preserva o volume; `down -v` apaga banco e sessão.
