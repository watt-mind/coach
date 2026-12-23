/**
 * Opens public pages in a real browser, to see that their scripts start.
 *
 *   node scripts/deploy/browser-check.mjs https://coachwatts.com
 *
 * Needs the package playwright-core and an installed Chrome.
 */
import { chromium } from 'playwright-core'

const site = new URL(process.argv[2]).origin
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }
)

async function open(path) {
  const page = await browser.newPage()
  const problems = []
  page.on('pageerror', (error) => {
    // Errors of other companies' scripts are not ours to fix.
    if (error.stack?.includes(`${site}/_nuxt/`)) problems.push(`Script error: ${error.message}`)
  })
  page.on('response', (response) => {
    const { origin, pathname } = new URL(response.url())
    if (origin === site && pathname.startsWith('/_nuxt/') && response.status() >= 400) {
      problems.push(`${pathname} answers ${response.status()}.`)
    }
  })
  try {
    const response = await page.goto(site + path, { waitUntil: 'load', timeout: 30_000 })
    if (response?.headers()['cf-mitigated'] === 'challenge') return { challenged: true, problems }
    // Vue puts this on the root element once the app runs in the browser.
    await page.waitForFunction(() => document.querySelector('#__nuxt')?.__vue_app__, null, {
      timeout: 20_000
    })
    await page.waitForTimeout(2_000)
    const text = await page.locator('body').innerText()
    if (text.trim().length < 100) problems.push('The page is empty.')
    if (path === '/login' && !/google/i.test(text)) problems.push('There is no Google sign-in.')
  } catch (error) {
    problems.push(`The page did not start: ${error.message.split('\n')[0]}`)
  } finally {
    await page.close()
  }
  return { challenged: false, problems }
}

let failed = false
for (const path of ['/', '/login']) {
  let result = await open(path)
  if (result.problems.length) result = await open(path)
  if (result.challenged) {
    console.log(`::warning::Cloudflare did not let the browser open ${path}, so it is not checked.`)
  } else if (result.problems.length) {
    failed = true
    for (const problem of result.problems) console.log(`::error::${path}: ${problem}`)
  } else {
    console.log(`${path} works in a browser.`)
  }
}
await browser.close()
if (failed) process.exitCode = 1
