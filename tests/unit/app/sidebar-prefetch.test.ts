import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('waits for interaction on the sidebar logo and both expanded and collapsed navigation', () => {
  const layout = readFileSync('app/layouts/default.vue', 'utf8')
  const sidebar = layout.slice(
    layout.indexOf('<UDashboardSidebar\n'),
    layout.indexOf('</UDashboardSidebar>')
  )
  const nav = readFileSync('app/components/layout/SidebarNav.vue', 'utf8')
  for (const template of [sidebar, nav]) {
    const links = template.match(/<NuxtLink\b[^>]*>/g) ?? []
    expect(links.length).toBeGreaterThan(0)
    for (const link of links) expect(link).toContain('prefetch-on="interaction"')
  }
})
