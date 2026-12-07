# Argos em container

O Compose executa o painel e a API em modo arquivo para importar, consultar e fazer backup do arquivo local. Não inclui navegador ou perfis e desativa a leitura de perfis Firefox, entrada de sessões manuais, varreduras ao vivo e agendamento de varreduras. O modo é opt-in por `ARGOS_FILE_MODE=1`; fora do Compose o fluxo normal permanece disponível, inclusive no pacote Linux portátil, que suporta Firefox e Chrome/Chromium.

```sh
docker compose up --build -d
```

A interface fica em `http://127.0.0.1:8788`. Para mudar a porta publicada, defina `ARGOS_PORT` (por exemplo, `ARGOS_PORT=8789`). A porta escuta apenas no loopback do host. O volume nomeado `argos-data` guarda o banco SQLite em `/app/data/argos.db`; nenhum diretório do host, perfil, credencial ou banco existente é montado na imagem.

Use a CLI dentro do container, por exemplo:

```sh
docker compose exec argos node bin/argos.mjs status
```

O painel/API permite importar arquivos e continua disponível no modo arquivo. Para backup, use a exportação do painel/API e copie o arquivo exportado para fora do container.

O container roda como usuário `node`, com sistema de arquivos somente leitura e `init` para encaminhar sinais e recolher processos. `docker compose down` para o serviço; o volume nomeado permanece. Não use `docker compose down -v` se quiser preservar o arquivo SQLite.
