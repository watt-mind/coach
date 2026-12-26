import { defineEventHandler } from 'h3'
import { prisma } from '../../../utils/db'
import { requireAdmin } from '../../../utils/auth-guard'
import { mcpMetrics } from '../../../utils/mcp/metrics'

export default defineEventHandler(async (event) => {
  await requireAdmin(event)

  const since = new Date(Date.now() - 24 * 60 * 60 * 1000)

  const [executions, failures, byTool, byApp, byErrorCode, latencyRaw, dcrClients, recentDcr] =
    await Promise.all([
      prisma.mcpToolExecution.count({ where: { createdAt: { gte: since } } }),
      prisma.mcpToolExecution.groupBy({
        by: ['status'],
        where: { createdAt: { gte: since } },
        _count: { _all: true }
      }),
      prisma.mcpToolExecution.groupBy({
        by: ['toolName', 'status'],
        where: { createdAt: { gte: since } },
        _count: { _all: true }
      }),
      prisma.mcpToolExecution.groupBy({
        by: ['appId'],
        where: { createdAt: { gte: since } },
        _count: { _all: true }
      }),
      prisma.mcpToolExecution.groupBy({
        by: ['errorCode'],
        where: { createdAt: { gte: since }, errorCode: { not: null } },
        _count: { _all: true }
      }),
      prisma.$queryRaw<{ p50: number | null; p95: number | null }[]>`
        SELECT
          PERCENTILE_DISC(0.5) WITHIN GROUP (ORDER BY "durationMs") AS p50,
          PERCENTILE_DISC(0.95) WITHIN GROUP (ORDER BY "durationMs") AS p95
        FROM "McpToolExecution"
        WHERE "createdAt" >= ${since}
          AND "durationMs" IS NOT NULL
      `,
      prisma.oAuthApp.count({ where: { registrationType: 'dcr' } }),
      prisma.oAuthApp.count({
        where: {
          registrationType: 'dcr',
          createdAt: { gte: since }
        }
      })
    ])

  const appIds = byApp.map((row) => row.appId)
  const apps = appIds.length
    ? await prisma.oAuthApp.findMany({
        where: { id: { in: appIds } },
        select: { id: true, name: true, clientId: true, registrationType: true }
      })
    : []

  const appNameById = new Map(apps.map((app) => [app.id, app]))
  const latencyRow = latencyRaw[0]

  return {
    windowHours: 24,
    totalExecutions: executions,
    byStatus: failures.map((row) => ({ status: row.status, count: row._count._all })),
    byErrorCode: byErrorCode.map((row) => ({
      errorCode: row.errorCode,
      count: row._count._all
    })),
    latencyMs: {
      p50: latencyRow?.p50 != null ? Number(latencyRow.p50) : null,
      p95: latencyRow?.p95 != null ? Number(latencyRow.p95) : null
    },
    runtimeMetrics: mcpMetrics.snapshot(),
    dcr: {
      totalClients: dcrClients,
      registeredLast24h: recentDcr
    },
    topTools: byTool
      .sort((a, b) => b._count._all - a._count._all)
      .slice(0, 20)
      .map((row) => ({
        toolName: row.toolName,
        status: row.status,
        count: row._count._all
      })),
    topClients: byApp
      .sort((a, b) => b._count._all - a._count._all)
      .slice(0, 20)
      .map((row) => ({
        appId: row.appId,
        count: row._count._all,
        app: appNameById.get(row.appId) || null
      }))
  }
})
