// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { fixAriaExpandedRolesInRoot } from '../../../app/utils/aria-fix'

describe('fixAriaExpandedRolesInRoot', () => {
  it('adds role=button and aria-label to span/div with aria-expanded lacking a role', () => {
    const container = document.createElement('div')
    container.innerHTML = `
      <ul>
        <li>
          <span>Training</span>
          <span aria-expanded="false"></span>
        </li>
      </ul>
      <div id="already" role="menuitem" aria-expanded="true"></div>
      <div id="text-trigger" aria-expanded="false">Details</div>
    `

    fixAriaExpandedRolesInRoot(container)

    const emptyTrigger = container.querySelector('span[aria-expanded]') as HTMLElement
    expect(emptyTrigger.getAttribute('role')).toBe('button')
    expect(emptyTrigger.getAttribute('aria-label')).toBe('Training')

    const existingRole = container.querySelector('#already') as HTMLElement
    expect(existingRole.getAttribute('role')).toBe('menuitem')

    const textTrigger = container.querySelector('#text-trigger') as HTMLElement
    expect(textTrigger.getAttribute('role')).toBe('button')
    expect(textTrigger.hasAttribute('aria-label')).toBe(false)
  })

  it('fixes the root element itself when it directly matches the selector', () => {
    const span = document.createElement('span')
    span.setAttribute('aria-expanded', 'true')

    fixAriaExpandedRolesInRoot(span)

    expect(span.getAttribute('role')).toBe('button')
    expect(span.getAttribute('aria-label')).toBe('Toggle section')
  })
})
