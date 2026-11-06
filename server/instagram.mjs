import fs from 'node:fs'
import path from 'node:path'
import { firefox } from 'playwright'
import {
  PAGE_SIZE,
  ScanError,
  collectConnections,
  extractProfileUser,
  sleep,
} from './scan-core.mjs'

const PROFILE_DIR = path.join(process.cwd(), 'data', 'playwright-profile')
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:159.0) Gecko/20100101 Firefox/159.0'
const APP_ID = '936619743392459'

function emit(onProgress, stage, followers, following, message) {
  onProgress?.({ stage, followers, following, message })
}

function watchProfileUser(page, username) {
  let captured = null

  const listener = (response) => {
    if (captured) return
    const url = response.url()
    if (!url.includes('graphql')) return
    const contentType = response.headers()['content-type'] ?? ''
    if (!contentType.includes('json')) return
    response.json().then((payload) => {
      if (captured) return
      const user = extractProfileUser(payload, username)
      if (user) captured = user
    }).catch(() => { /* not every graphql response is JSON */ })
  }

  page.on('response', listener)
  return {
    async wait(timeoutMs = 25000) {
      const deadline = Date.now() + timeoutMs
      while (!captured && Date.now() < deadline) {
        await sleep(250)
      }
      return captured
    },
    stop() {
      page.off('response', listener)
    },
  }
}

async function discoverUserIdByModal(page) {
  const followersLink = page.locator('a[href="#"]:has-text("followers"), a[href="#"]:has-text("seguidores")').first()
  if (await followersLink.count() === 0) return null

  const responsePromise = page.waitForResponse(
    (response) => /\/api\/v1\/friendships\/\d+\/followers\//.test(response.url()),
    { timeout: 20000 },
  ).catch(() => null)

  await followersLink.click({ timeout: 15000 }).catch(() => null)
  const response = await responsePromise
  if (!response) return null

  const match = response.url().match(/\/api\/v1\/friendships\/(\d+)\//)
  await page.keyboard.press('Escape').catch(() => null)
  return match ? match[1] : null
}

async function fetchConnectionsPage(page, userId, kind, maxId, { onWait } = {}) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const result = await page.evaluate(async ({ userId, kind, maxId, pageSize, appId }) => {
      const params = new URLSearchParams({ count: String(pageSize) })
      if (maxId) params.set('max_id', maxId)
      const response = await fetch(`/api/v1/friendships/${userId}/${kind}/?${params.toString()}`, {
        credentials: 'include',
        headers: { 'x-ig-app-id': appId, 'x-requested-with': 'XMLHttpRequest' },
      })
      const text = await response.text()
      let payload = null
      try { payload = JSON.parse(text) } catch { /* may be an HTML login page */ }
      return { status: response.status, payload, text: payload ? '' : text.slice(0, 300) }
    }, { userId, kind, maxId, pageSize: PAGE_SIZE, appId: APP_ID })

    if (result.status === 200 && result.payload) return result.payload

    const message = result.payload?.message || result.text || `HTTP ${result.status}`
    const sessionProblem = result.status === 401
      || result.status === 403
      || /require_login|checkpoint|not[-_ ]?logged|please log ?in|faça login/i.test(message)
    const rateLimited = result.status === 429 || /wait a few minutes|rate limit|tente novamente|try again later/i.test(message)
    const privateAccount = /private|not authorized|não autorizado/i.test(message)

    if (privateAccount) {
      throw new ScanError('private_account', 'Este perfil é privado. A conta conectada precisa seguir esse perfil para ver as listas.')
    }
    if (sessionProblem) {
      throw new ScanError('session_expired', 'Sua sessão do Instagram expirou. Entre novamente pelo Firefox e repita a verificação.')
    }
    if (rateLimited && attempt < 3) {
      const waitMs = attempt * 20000
      onWait?.(waitMs, `O Instagram pediu uma pausa. Tentando de novo em ${Math.round(waitMs / 1000)}s…`)
      await sleep(waitMs + Math.floor(Math.random() * 3000))
      continue
    }
    if (rateLimited) {
      throw new ScanError('rate_limited', 'O Instagram limitou temporariamente os acessos. Aguarde alguns minutos e tente de novo.')
    }
    throw new ScanError('instagram_error', `O Instagram recusou a solicitação (${result.status}). ${String(message).slice(0, 180)}`)
  }

  throw new ScanError('instagram_error', 'Não consegui ler a lista de conexões do Instagram.')
}

export async function scanInstagram({ username, limit, cookies, onProgress, headless = process.env.ARGOS_HEADLESS !== '0' && process.env.FIO_HEADLESS !== '0' }) {
  if (!cookies?.some((cookie) => cookie.name === 'sessionid')) {
    throw new ScanError('no_session', 'Nenhuma sessão do Instagram foi encontrada. Entre no Instagram pelo Firefox e tente de novo.')
  }

  fs.mkdirSync(PROFILE_DIR, { recursive: true })
  let context
  const startedAt = Date.now()

  try {
    emit(onProgress, 'profile', 0, 0, 'Abrindo o perfil no Instagram…')
    try {
      context = await firefox.launchPersistentContext(PROFILE_DIR, {
        headless,
        locale: 'en-US',
        userAgent: USER_AGENT,
        viewport: { width: 1440, height: 1000 },
        firefoxUserPrefs: { 'dom.webdriver.enabled': false },
      })
    } catch {
      throw new ScanError('browser_missing', 'Não consegui abrir o navegador de verificação. Rode "npx playwright install firefox" e tente novamente.')
    }

    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => undefined })
    })
    await context.addCookies(cookies)
    await context.route('**/*', (route) => {
      const type = route.request().resourceType()
      if (type === 'image' || type === 'media' || type === 'font') return route.abort()
      return route.continue()
    })

    const page = await context.newPage()
    page.setDefaultTimeout(20000)
    const profileWatcher = watchProfileUser(page, username)

    const navigation = await page.goto(`https://www.instagram.com/${encodeURIComponent(username)}/`, {
      waitUntil: 'domcontentloaded',
      timeout: 45000,
    }).catch(() => null)

    let profileUser = await profileWatcher.wait()
    profileWatcher.stop()

    if (!profileUser) {
      const loginVisible = await page.locator('input[name="username"]').count().catch(() => 0)
      if (loginVisible > 0 || page.url().includes('/accounts/login')) {
        throw new ScanError('session_expired', 'Sua sessão do Instagram expirou. Entre novamente pelo Firefox e repita a verificação.')
      }

      const bodyText = await page.locator('body').innerText().catch(() => '')
      if (/please wait a few minutes|rate limit|muitas solicitações|tente novamente mais tarde/i.test(bodyText)) {
        throw new ScanError('rate_limited', 'O Instagram limitou temporariamente os acessos. Aguarde alguns minutos e tente de novo.')
      }
      if (
        navigation?.status() === 404
        || /página não está disponível|page isn't available|page not found|perfil não encontrado/i.test(bodyText)
      ) {
        throw new ScanError('profile_not_found', 'Não encontrei esse perfil no Instagram. Confira o @ ou o link.')
      }

      const fallbackId = await discoverUserIdByModal(page)
      if (fallbackId) {
        profileUser = { id: fallbackId, username, isPrivate: false }
      }
    }

    if (!profileUser) {
      const bodyText = await page.locator('body').innerText().catch(() => '')
      if (/entrar|log in|sign up|criar nova conta/i.test(bodyText) && !/seguidores|followers|seguindo|following/i.test(bodyText)) {
        throw new ScanError('session_expired', 'Sua sessão do Instagram expirou. Entre novamente pelo Firefox e repita a verificação.')
      }
      throw new ScanError('profile_not_found', 'Não encontrei esse perfil no Instagram. Confira o @ ou o link.')
    }

    const userId = profileUser.id
    const pageSleep = () => sleep(1100 + Math.floor(Math.random() * 700))

    emit(onProgress, 'followers', 0, 0, 'Lendo a lista de seguidores…')
    const followers = await collectConnections({
      limit,
      sleep: pageSleep,
      fetchPage: (maxId) => fetchConnectionsPage(page, userId, 'followers', maxId, {
        onWait: (waitMs, message) => emit(onProgress, 'followers', 0, 0, message),
      }),
      onProgress: ({ loaded }) => emit(onProgress, 'followers', loaded, 0, 'Lendo a lista de seguidores…'),
    })

    await sleep(2000)
    emit(onProgress, 'following', followers.usernames.length, 0, 'Lendo a lista de quem o perfil segue…')
    const following = await collectConnections({
      limit,
      sleep: pageSleep,
      fetchPage: (maxId) => fetchConnectionsPage(page, userId, 'following', maxId, {
        onWait: (waitMs, message) => emit(onProgress, 'following', followers.usernames.length, 0, message),
      }),
      onProgress: ({ loaded }) => emit(onProgress, 'following', followers.usernames.length, loaded, 'Lendo a lista de quem o perfil segue…'),
    })

    emit(onProgress, 'finishing', followers.usernames.length, following.usernames.length, 'Salvando as listas…')

    return {
      profile: {
        username: profileUser.username || username,
        userId,
        isPrivate: Boolean(profileUser.isPrivate),
      },
      followers: followers.usernames,
      following: following.usernames,
      truncated: Boolean(followers.truncated || following.truncated),
      limitedByInstagram: Boolean(followers.limitedByInstagram || following.limitedByInstagram),
      scannedAt: new Date().toISOString(),
      durationMs: Date.now() - startedAt,
    }
  } finally {
    try { await context?.close() } catch { /* the browser may already be closed */ }
  }
}
