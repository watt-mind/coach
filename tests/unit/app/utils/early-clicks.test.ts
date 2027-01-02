// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h } from 'vue'
import { EARLY_CLICK_SCRIPT, replayEarlyClick } from '../../../../app/utils/early-clicks'

beforeEach(() => {
  document.body.innerHTML = `
    <button id="refine"><span>Refine</span></button><button id="sync">Sync</button>
    <a href="#plan"><button id="in-link">Plan</button></a><p>Text</p>
    <form><button id="send" type="submit">Send</button></form>`
  document.querySelector('form')!.addEventListener('submit', (event) => event.preventDefault())
  // The page's own script, as the browser runs it
  new Function(EARLY_CLICK_SCRIPT)()
})
afterEach(() => vi.useRealTimers())

/** The app starts: from now on the buttons do something. */
function start() {
  const clicked: string[] = []
  for (const button of document.querySelectorAll('button')) {
    button.addEventListener('click', () => clicked.push(button.id))
  }
  replayEarlyClick()
  return clicked
}
const click = (selector: string) => document.querySelector<HTMLElement>(selector)!.click()

it('carries out the last click once, also on what is inside the button', () => {
  click('#sync')
  click('#refine span')
  const clicked = start()
  expect(clicked).toEqual(['refine'])
  replayEarlyClick()
  expect(clicked).toEqual(['refine'])
})

it.each(['#in-link', '#send', 'p'])('leaves %s to the browser', (selector) => {
  click('#refine')
  click(selector)
  expect(start()).toEqual([])
})

it('does nothing for a removed button or a click long ago', () => {
  click('#refine')
  document.querySelector('#refine')!.remove()
  expect(start()).toEqual([])

  new Function(EARLY_CLICK_SCRIPT)()
  vi.useFakeTimers({ toFake: ['Date'] })
  click('#sync')
  vi.setSystemTime(Date.now() + 6000)
  expect(start()).toEqual([])
})

it('never repeats a click that a live part of the page already handled, nor the one before', () => {
  // A real Vue button: this fails when a Vue update no longer marks the events it handled
  const clicked: string[] = []
  const host = document.createElement('div')
  document.body.append(host)
  const app = createApp({
    render: () => h('button', { id: 'pay', onClick: () => clicked.push('pay') }, [h('span', 'Pay')])
  })
  app.mount(host)
  click('#refine')
  click('#pay span')
  expect(clicked).toEqual(['pay'])
  expect(start()).toEqual([])
  expect(clicked).toEqual(['pay'])
  app.unmount()
})

it('does nothing when the button stands for something else by now', () => {
  click('#refine')
  document.querySelector('#refine')!.textContent = 'Delete'
  expect(start()).toEqual([])
})
