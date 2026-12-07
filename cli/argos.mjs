#!/usr/bin/env node
import fs from 'node:fs'
import { CliError, createClient } from './lib/client.mjs'
import { booleanFlag, numberFlag, parseArgv, stringFlag } from './lib/args.mjs'
import { createPalette, print, printError, printJson, shouldUseColor } from './lib/format.mjs'
import { dataCommands } from './commands/data.mjs'
import { automationCommands } from './commands/automation.mjs'
import { scheduleCommands } from './commands/schedules.mjs'

const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const VERSION = pkg.version ?? '1.0.0'
const DEFAULT_API = process.env.ARGOS_API_URL || 'http://127.0.0.1:8787'

const GLOBAL_FLAGS = [
  ['--api <url>', 'URL da API local (padrão: http://127.0.0.1:8787)'],
  ['--json', 'Saída JSON para agentes e automações'],
  ['--quiet', 'Esconde a saída humana; erros continuam no stderr'],
  ['--no-color', 'Sem cores ANSI (também respeita NO_COLOR)'],
  ['--color', 'Força cores mesmo fora de um terminal'],
  ['--timeout <ms>', 'Tempo máximo de cada requisição (padrão: 20000)'],
  ['--debug', 'Mostra as requisições HTTP no stderr'],
  ['-h, --help', 'Ajuda do comando'],
  ['-v, --version', 'Versão da CLI'],
]

const KNOWN_FLAGS = new Set([
  'api', 'json', 'quiet', 'no-color', 'color', 'timeout', 'help', 'version', 'debug',
  'limit', 'no-save', 'no-wait', 'save', 'all', 'private', 'public', 'level', 'reason',
  'account', 'handle', 'type', 'since', 'days', 'top', 'handles', 'out', 'file', 'body',
  'yes', 'kind', 'title', 'status', 'description', 'trigger', 'action', 'threshold',
  'relation', 'alerted-only', 'webhook', 'text', 'tags', 'note', 'enabled', 'disabled',
  'name', 'url', 'event', 'events', 'item', 'time', 'weekday', 'weekdays', 'clear-items',
  'runs', 'wait', 'at', 'cookie', 'sessionid', 'csrf', 'csrf-token', 'communities',
  'required', 'headless', 'port', 'with-deps', 'browser',
])

const COMMANDS = {
  status: {
    summary: 'Resumo do arquivo, sessão, alertas e automações',
    usage: 'argos status [--json]',
    run: dataCommands.status,
  },
  doctor: {
    summary: 'Diagnóstico da API, sessão, receptor de webhooks e arquivo',
    usage: 'argos doctor [--json]',
    run: dataCommands.doctor,
  },
  connection: {
    summary: 'Sessão do Instagram usada nas verificações',
    usage: 'argos connection <status|detect|manual|clear>',
    subcommands: {
      status: 'Mostra a sessão atual',
      detect: 'Revalida a sessão do Firefox ou Chrome',
      manual: 'Salva sessionId/csrf manualmente (--cookie, --csrf, --browser firefox|chrome)',
      clear: 'Remove a sessão manual',
    },
    details: [
      'Exemplos:',
      '  argos connection status',
      '  argos connection detect',
      '  argos connection manual --cookie "$SESSIONID" --csrf "$CSRF"',
      '  argos connection clear',
    ],
    run: dataCommands.connection,
  },
  scan: {
    summary: 'Verifica um perfil e salva o snapshot',
    usage: 'argos scan @perfil [--limit 5000] [--no-save] [--no-wait]\n  argos scan status <jobId>\n  argos scan wait <jobId> [--no-save]',
    details: [
      'Faz a varredura ao vivo, espera o job terminar, salva o snapshot e mostra o diff.',
      '--no-save apenas lê o perfil; --no-wait devolve o jobId sem esperar.',
      'scan status mostra um job existente; scan wait espera e, por padrão, salva o resultado.',
    ],
    run: dataCommands.scan,
  },
  profiles: {
    summary: 'Perfis do arquivo, favoritos, arquivamento e alertas',
    usage: 'argos profiles <list|add|remove|archive|unarchive|favorite|unfavorite|flag|unflag|show|history>',
    subcommands: {
      list: 'Lista perfis com contagens, favorito, alerta e status (--all inclui arquivados)',
      add: 'Adiciona um perfil manual/privado (--public para não marcar privado)',
      remove: 'Apaga a conta e todo o histórico (--yes obrigatório)',
      archive: 'Arquiva sem apagar (reversível)',
      unarchive: 'Desarquiva',
      favorite: 'Adiciona aos favoritos',
      unfavorite: 'Remove dos favoritos',
      flag: 'Sinaliza com alerta (--level attention|danger, --reason)',
      unflag: 'Remove o alerta',
      show: 'Abre o dossiê do perfil',
      history: 'Mostra o histórico de contagens',
    },
    details: [
      'Exemplos:',
      '  argos profiles list --all',
      '  argos profiles add @privado --public',
      '  argos profiles favorite @perfil',
      '  argos profiles flag @perfil --level danger --reason "perfil falso"',
      '  argos profiles remove @perfil --yes',
    ],
    run: dataCommands.profiles,
  },
  history: {
    summary: 'Série de seguidores/seguindo/mútuos de um perfil',
    usage: 'argos history @perfil [--json]',
    run: dataCommands.history,
  },
  activity: {
    summary: 'Feed global de mudanças entre verificações',
    usage: 'argos activity [--days 30] [--since <data|N>] [--account @perfil] [--type <evento>] [--limit 100]',
    details: [
      'Tipos: new-follower, lost-follower, new-following, stopped-following,',
      '       became-mutual, lost-mutual.',
    ],
    run: dataCommands.activity,
  },
  compare: {
    summary: 'Compara audiências de dois ou mais perfis',
    usage: 'argos compare @a @b [@c…] [--handles @a,@b]',
    run: dataCommands.compare,
  },
  insights: {
    summary: 'Anomalias e padrões das verificações',
    usage: 'argos insights [--days 30]',
    run: dataCommands.insights,
  },
  coverage: {
    summary: 'Sugestões de próximos perfis a verificar',
    usage: 'argos coverage [--limit 10]',
    run: dataCommands.coverage,
  },
  graph: {
    summary: 'Grafo de relações, comunidades e nós por grau',
    usage: 'argos graph [--top 20] [--json]',
    details: ['--top mostra os N nós com maior grau.'],
    run: dataCommands.graph,
  },
  dossier: {
    summary: 'Dossiê completo de um perfil',
    usage: 'argos dossier @perfil [--json]',
    run: dataCommands.dossier,
  },
  notes: {
    summary: 'Notas e tags do dossiê de um perfil',
    usage: 'argos notes <get|set|append> @perfil [--text "..."] [--tags "tag1,tag2"]',
    subcommands: {
      get: 'Mostra a nota e as tags',
      set: 'Substitui a nota (--text obrigatório)',
      append: 'Acrescenta uma linha à nota existente (--text obrigatório)',
    },
    run: dataCommands.notes,
  },
  search: {
    summary: 'Busca global em perfis, notas, alertas e radar',
    usage: 'argos search <texto> [--limit 20]',
    run: dataCommands.search,
  },
  identities: {
    summary: 'Trocas de @ detectadas pelo ID do Instagram',
    usage: 'argos identities [--limit 50] [--since <data|N>]',
    run: dataCommands.identities,
  },
  digest: {
    summary: 'Resumo do período: atividade, insights, alertas e cobertura',
    usage: 'argos digest [--days 7]',
    run: dataCommands.digest,
  },
  backup: {
    summary: 'Exporta ou restaura o backup JSON do arquivo',
    usage: 'argos backup <export|restore> [--out arquivo] [--file arquivo] [--yes]',
    subcommands: {
      export: 'Baixa o backup JSON (--out escolhe o arquivo)',
      restore: 'Restaura um backup de forma aditiva (--file e --yes)',
    },
    run: dataCommands.backup,
  },
  api: {
    summary: 'Faz uma chamada crua à API local',
    usage: 'argos api <MÉTODO> <caminho> [--body <json>] [--file <arquivo>]',
    details: ['Exemplos: argos api GET /api/graph; argos api POST /api/radar --body \'{"handle":"@"}\''],
    run: dataCommands.api,
  },
  open: {
    summary: 'Abre o painel no navegador padrão',
    usage: 'argos open [--url http://127.0.0.1:8787]',
    run: dataCommands.open,
  },
  serve: {
    summary: 'Inicia a API e a interface local em primeiro plano',
    usage: 'argos serve [--port 8787]',
    details: [
      'Usa o Node e o código deste pacote. Em uma instalação empacotada,',
      'os dados ficam em %LOCALAPPDATA%\\Argos\\data.',
      'Para o painel, abra outro terminal e rode argos open.',
    ],
    run: dataCommands.serve,
  },
  setup: {
    summary: 'Instala Firefox e Chromium usados pelo Playwright',
    usage: 'argos setup [--with-deps]',
    details: [
      'Baixa os navegadores para o cache do Playwright; rode uma vez após instalar o Argos.',
      'No Linux, --with-deps instala as bibliotecas de sistema necessárias (pode pedir sudo).',
    ],
    run: dataCommands.setup,
  },
  alerts: {
    summary: 'Perfis sinalizados com nível e motivo',
    usage: 'argos alerts <list|show|add|remove>',
    subcommands: {
      list: 'Lista os alertas',
      show: 'Mostra um alerta (@perfil)',
      add: 'Cria/atualiza um alerta (@perfil --level attention|danger --reason "...")',
      remove: 'Remove o alerta (@perfil --yes)',
    },
    run: automationCommands.alerts,
  },
  radar: {
    summary: 'Handles observados fora dos perfis monitorados',
    usage: 'argos radar <list|show|add|edit|enable|disable|remove|refresh|events>',
    subcommands: {
      list: 'Lista handles, presença e últimos eventos',
      show: 'Mostra um handle do radar (@handle)',
      add: 'Adiciona um handle (--note "...")',
      edit: 'Atualiza nota/status (--note, --enabled, --disabled)',
      enable: 'Ativa o handle',
      disable: 'Pausa o handle',
      remove: 'Remove o handle e o histórico (--yes)',
      refresh: 'Recalcula a presença e dispara webhooks/regras',
      events: 'Lista eventos de aparecimento/desaparecimento/relação',
    },
    run: automationCommands.radar,
  },
  rules: {
    summary: 'Regras automáticas: gatilho → ação',
    usage: 'argos rules <list|show|create|edit|enable|disable|delete|preview|runs>',
    subcommands: {
      list: 'Lista regras e, com --runs, os últimos disparos',
      show: 'Mostra uma regra (id, prefixo do id ou nome)',
      create: 'Cria uma regra',
      edit: 'Edita uma regra preservando o que não foi passado',
      enable: 'Ativa uma regra',
      disable: 'Pausa uma regra',
      delete: 'Exclui a regra e o histórico (--yes)',
      preview: 'Simula uma regra salva ou montada por flags/--file, sem executar',
      runs: 'Lista o log de disparos (--limit 80)',
    },
    details: [
      'Gatilhos:',
      '  radar-appeared, radar-disappeared, radar-relation, new-follower,',
      '  lost-follower, new-following, stopped-following, became-mutual,',
      '  lost-mutual, follower-drop, follower-gain, identity-change.',
      '',
      'Ações: alert, webhook, note, radar.',
      '',
      'Flags de criação/edição:',
      '  --name, --trigger, --action, --account, --handle, --threshold,',
      '  --relation mutual|follower|following, --alerted-only,',
      '  --level attention|danger, --reason, --webhook <id|nome>,',
      '  --text, --tags, --note, --enabled, --disabled, --file <json>.',
      '',
      'Exemplos:',
      '  argos rules create --name "Radar virou mútuo" --trigger radar-relation \\',
      '    --relation mutual --action alert --level danger --reason "{handle} virou mútuo"',
      '  argos rules create --file regra.json',
      '  argos rules preview "Radar virou mútuo"',
    ],
    run: automationCommands.rules,
  },
  cases: {
    summary: 'Casos de investigação com perfis, radar, alertas e notas',
    usage: 'argos cases <list|show|create|edit|delete|add-*|remove-item|report>',
    subcommands: {
      list: 'Lista os casos',
      show: 'Abre um caso com itens e linha do tempo',
      create: 'Cria um caso (--name, --description, --status, --color, --file)',
      edit: 'Edita um caso preservando o que não foi passado',
      delete: 'Exclui um caso e os itens (--yes)',
      'add-profile': 'Anexa um perfil monitorado (caso @perfil)',
      'add-radar': 'Anexa um handle do radar (caso @handle)',
      'add-alert': 'Anexa um alerta (caso @handle)',
      'add-note': 'Anexa uma nota/evidência (caso "texto" ou --body)',
      add: 'Anexa um item genérico (--kind profile|radar|alert|note)',
      'remove-item': 'Remove um item (caso <itemId> --yes)',
      report: 'Gera relatório markdown (--out arquivo)',
    },
    run: automationCommands.cases,
  },
  sweeps: {
    summary: 'Varreduras agendadas e histórico de execuções',
    usage: 'argos sweeps <list|show|create|edit|enable|disable|delete|run|runs|run-show|cancel>',
    subcommands: {
      list: 'Lista varreduras e a próxima execução',
      show: 'Mostra uma varredura e os itens',
      create: 'Cria uma varredura',
      edit: 'Edita preservando o que não foi passado',
      enable: 'Ativa',
      disable: 'Pausa',
      delete: 'Exclui a varredura e o histórico (--yes)',
      run: 'Executa agora (--wait para acompanhar)',
      runs: 'Lista execuções (--limit 30)',
      'run-show': 'Mostra uma execução (--wait para acompanhar)',
      cancel: 'Cancela os itens pendentes de uma execução',
    },
    details: [
      'Itens:',
      '  --item "@perfil@17:00"  (repetível; também aceita "@perfil 17:00")',
      '  --handle @perfil --time 17:00  (para vários perfis no mesmo horário)',
      '  --limit 5000',
      '  --clear-items  (edição: remove todos os itens)',
      '',
      'Agenda:',
      '  --recurrence once|daily|weekly',
      '  --weekday 1 --weekday 3  (ou --weekdays seg,qua; semanal exige dias)',
      '',
      'Exemplos:',
      '  argos sweeps create --name "Rotina" --recurrence daily \\',
      '    --item "@perfil@17:00"',
      '  argos sweeps edit Rotina --time 18:00',
      '  argos sweeps run Rotina --wait',
    ],
    run: scheduleCommands.sweeps,
  },
  webhooks: {
    summary: 'Webhooks de agentes para started/error/finished/radar',
    usage: 'argos webhooks <list|show|create|edit|enable|disable|delete|test>',
    subcommands: {
      list: 'Lista webhooks e a última entrega',
      show: 'Mostra um webhook (id, prefixo ou nome)',
      serve: 'Inicia o receptor local em 127.0.0.1:8790 (--port)',
      create: 'Cria um webhook (--name, --url, --event, --disabled)',
      edit: 'Edita preservando o que não foi passado',
      enable: 'Ativa',
      disable: 'Pausa',
      delete: 'Exclui (--yes)',
      test: 'Envia um payload de teste',
    },
    details: [
      'Eventos: started, error, finished, radar.',
      'Exemplo: argos webhooks create --name OpenCode --url http://127.0.0.1:8790/opencode',
    ],
    run: scheduleCommands.webhooks,
  },
  commands: {
    summary: 'Lista todos os comandos e subcomandos',
    usage: 'argos commands [--json]',
    run: async (ctx) => {
      const rows = []
      for (const [name, command] of Object.entries(COMMANDS)) {
        rows.push({ command: `argos ${name}`, summary: command.summary })
        for (const [sub, description] of Object.entries(command.subcommands ?? {})) {
          rows.push({ command: `argos ${name} ${sub}`, summary: description })
        }
      }
      ctx.emit({ commands: rows }, rows.map((row) => `${row.command.padEnd(36)} ${row.summary}`).join('\n'))
    },
  },
}

const GROUPS = [
  ['Dados', ['status', 'doctor', 'connection', 'scan', 'profiles', 'history', 'activity', 'compare', 'insights', 'coverage', 'graph', 'dossier', 'notes', 'search', 'identities', 'digest']],
  ['Automação', ['alerts', 'radar', 'rules', 'cases']],
  ['Agendamentos', ['sweeps', 'webhooks']],
  ['Sistema', ['backup', 'api', 'open', 'serve', 'setup', 'commands']],
]

function colorize(color, text) {
  return color?.enabled ? text : text
}

function printGlobalFlags(color) {
  return GLOBAL_FLAGS.map(([flag, description]) => `  ${flag.padEnd(18)} ${description}`).join('\n')
}

function printGeneralHelp(color) {
  const lines = [
    color.bold(`Argos ${VERSION}`),
    'Painel local do Instagram — CLI para verificações, análises e automações.',
    '',
    'Uso:',
    '  argos <comando> [opções]',
    '  argos help <comando>',
    '  argos <grupo> <subcomando> [opções]',
    '',
  ]
  for (const [title, names] of GROUPS) {
    lines.push(color.gray(title.toUpperCase()))
    for (const name of names) {
      lines.push(`  ${name.padEnd(14)} ${COMMANDS[name].summary}`)
    }
    lines.push('')
  }
  lines.push(color.gray('OPÇÕES GLOBAIS'), printGlobalFlags(color), '')
  lines.push(color.gray('EXEMPLOS'))
  lines.push('  argos status')
  lines.push('  argos scan @perfil')
  lines.push('  argos activity --days 7')
  lines.push('  argos compare @a @b')
  lines.push('  argos rules list --runs')
  lines.push('  argos cases report "Caso Vitória" --out caso.md')
  lines.push('  argos sweeps run Rotina --wait')
  lines.push('  argos backup export --out backup.json')
  lines.push('  argos api GET /api/graph --json')
  return lines.join('\n')
}

function printCommandHelp(name, color, topic = '') {
  const command = COMMANDS[name]
  const lines = [
    color.bold(`argos ${name} — ${command.summary}`),
    '',
    'Uso:',
    `  ${command.usage}`,
  ]
  if (command.subcommands) {
    lines.push('', 'Comandos:')
    for (const [sub, description] of Object.entries(command.subcommands)) {
      const marker = topic && topic === sub ? color.green('›') : ' '
      lines.push(` ${marker} ${sub.padEnd(14)} ${description}`)
    }
    if (topic && !command.subcommands[topic]) lines.push('', `Subcomando “${topic}” não existe.`)
  }
  if (command.details?.length) lines.push('', ...command.details)
  lines.push('', color.gray('OPÇÕES GLOBAIS'), printGlobalFlags(color))
  return lines.join('\n')
}

function suggest(name) {
  const candidates = Object.keys(COMMANDS)
  const distance = (left, right) => {
    const matrix = Array.from({ length: left.length + 1 }, (_, row) => [row])
    for (let column = 1; column <= right.length; column += 1) matrix[0][column] = column
    for (let row = 1; row <= left.length; row += 1) {
      for (let column = 1; column <= right.length; column += 1) {
        matrix[row][column] = Math.min(
          matrix[row - 1][column] + 1,
          matrix[row][column - 1] + 1,
          matrix[row - 1][column - 1] + (left[row - 1] === right[column - 1] ? 0 : 1),
        )
      }
    }
    return matrix[left.length][right.length]
  }
  return candidates
    .map((candidate) => ({ candidate, score: distance(name, candidate) }))
    .sort((a, b) => a.score - b.score)
    .filter((item) => item.score <= 3)
    .slice(0, 3)
    .map((item) => item.candidate)
}

async function run(argv) {
  let flags = {}
  let color = createPalette(false)
  try {
    const parsed = parseArgv(argv)
    flags = parsed.flags
    const positionals = parsed.positionals
    color = createPalette(shouldUseColor({
      json: booleanFlag(flags, 'json'),
      color: booleanFlag(flags, 'color'),
      noColor: booleanFlag(flags, 'no-color'),
    }))
    const json = booleanFlag(flags, 'json')
    const quiet = booleanFlag(flags, 'quiet')

    if (booleanFlag(flags, 'version')) {
      if (json) printJson({ name: pkg.name ?? 'argos', version: VERSION })
      else print(`argos ${VERSION}`)
      return
    }

    if (positionals.length === 0) {
      print(printGeneralHelp(color))
      return
    }

    if (positionals[0] === 'help') {
      const target = positionals[1]
      if (!target) {
        print(printGeneralHelp(color))
        return
      }
      if (!COMMANDS[target]) throw new CliError(`Comando desconhecido: ${target}.${suggest(target).length ? ` Você quis dizer: ${suggest(target).join(', ')}.` : ''}`, { code: 'usage' })
      print(printCommandHelp(target, color, positionals[2]))
      return
    }

    const name = positionals[0]
    const command = COMMANDS[name]
    if (!command) {
      const hints = suggest(name)
      throw new CliError(`Comando desconhecido: ${name}.${hints.length ? ` Você quis dizer: ${hints.join(', ')}.` : ''} Use argos help.`, { code: 'usage' })
    }

    if (booleanFlag(flags, 'help')) {
      print(printCommandHelp(name, color, positionals[1]))
      return
    }

    if (positionals[1] === 'help') {
      print(printCommandHelp(name, color, positionals[2]))
      return
    }

    const unknownFlags = Object.keys(flags).filter((flag) => !KNOWN_FLAGS.has(flag))
    if (unknownFlags.length > 0) {
      throw new CliError(`Opção desconhecida: --${unknownFlags[0]}. Use argos help ${name}.`, { code: 'usage' })
    }
    if (booleanFlag(flags, 'debug')) process.env.ARGOS_DEBUG = '1'

    const client = createClient({
      baseUrl: stringFlag(flags, 'api', DEFAULT_API),
      timeout: numberFlag(flags, 'timeout', 20000),
    })
    const ctx = {
      client,
      flags,
      positionals,
      json,
      quiet,
      color,
      emit(data, text) {
        if (json) {
          printJson(data)
          return
        }
        if (!quiet && text) print(text)
      },
    }
    await command.run(ctx)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const code = error?.code ?? (error instanceof CliError ? 'cli_error' : 'usage')
    const status = error?.status ? error.status : null
    const json = booleanFlag(flags, 'json')
    if (json) {
      printJson({ error: { code, message, status } })
    } else {
      printError(`${colorize(color, color.red('✖'))} ${message}`)
      if (code === 'server_offline') printError(color.gray('  Dica: rode npm run dev ou npm start e confira --api <url>.'))
      if (code === 'usage') printError(color.gray('  Use argos help para ver os comandos.'))
    }
    process.exitCode = code === 'usage' || code === 'confirmation_required' ? 2 : 1
  }
}

await run(process.argv.slice(2))
