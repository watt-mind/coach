import { expect, test } from '../fixtures/test-fixtures.ts'

// Analytics endpoints are browser-session endpoints: requireAuth() without
// scopes rejects OAuth bearer tokens by design, so authenticate with a session.
test.describe('E2E Analytics Endpoints', () => {
  test('fetches analytics fields and dashboard definitions', async ({ authedPage }) => {
    const { request } = authedPage

    // 1. Fetch analytics fields
    const fieldsRes = await request.get('/api/analytics/fields')
    expect(fieldsRes.ok(), await fieldsRes.text()).toBeTruthy()

    // 2. Fetch analytics dashboards
    const dashboardsRes = await request.get('/api/analytics/dashboards')
    expect(dashboardsRes.ok(), await dashboardsRes.text()).toBeTruthy()
  })
})
