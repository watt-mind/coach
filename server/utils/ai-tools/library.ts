import { refuseWrite } from './write-refusal'
import { z } from 'zod/v3'
import { prisma } from '../db'
import type { AiSettings } from '../ai-user-settings'
import { getLibraryOwnerScope, groupLibraryItemsByOwner } from '../library-access'
import {
  adaptStructuredWorkout,
  isCanonicalStructuredWorkout
} from '../../../shared/structured-workout-contract'
import { sportOfType } from '../../../shared/workout-support-matrix'
import { markHandSetLoad } from '../template-load'
import { hasTemplateSteps, prepareTemplateSteps } from '../template-structure'
import { containsText } from '../../../shared/text-filter'
import { sportSearchFilter } from '../../../shared/sport-family'

export const libraryTools = (
  userId: string,
  aiSettings: AiSettings,
  actorUserId: string = userId
) => ({
  save_to_workout_library: {
    description: 'Saves a structured workout definition to the user library for future reuse.',
    inputSchema: z.object({
      title: z.string().describe('The title of the workout'),
      description: z.string().optional().describe('Brief description of the session'),
      type: z.string().describe('Type of workout (e.g. Ride, Run, Swim)'),
      sport: z.string().optional().describe('Sport category'),
      category: z.string().optional().describe('Training category (e.g. Threshold, VO2Max)'),
      structuredWorkout: z.any().describe('The full structured interval JSON definition'),
      durationSec: z.number().int().describe('Total duration in seconds'),
      tss: z.number().optional().describe('Estimated Training Stress Score'),
      tags: z.array(z.string()).optional().describe('Organization tags'),
      ownerScope: z.enum(['athlete', 'coach']).optional()
    }),
    needsApproval: async () => aiSettings.aiRequireToolApproval,
    execute: async (args: any) => {
      try {
        const ownerUserId =
          args.ownerScope === 'athlete' || actorUserId === userId ? userId : actorUserId
        const { ownerScope, ...templateData } = args
        const structure = templateData.structuredWorkout
        // Throws for unresolved targets, which the catch below reports.
        const canonical = hasTemplateSteps(structure)
          ? await prepareTemplateSteps(structure, {
              ownerUserId,
              workoutType: templateData.type,
              capturedFrom: structure,
              normalize: !isCanonicalStructuredWorkout(structure)
            })
          : adaptStructuredWorkout(structure, { source: 'TEMPLATE' })
        if (!canonical || canonical.diagnostics?.length) {
          return refuseWrite({
            success: false,
            message: 'Template has unresolved target units.',
            diagnostics: canonical?.diagnostics
          })
        }
        const template = await (prisma as any).workoutTemplate.create({
          data: {
            userId: ownerUserId,
            ...templateData,
            sport: templateData.sport ?? sportOfType(templateData.type),
            // Without the mark, a plan takes a 0 for a missing load and estimates one
            structuredWorkout: markHandSetLoad(canonical, templateData.tss === 0),
            tags: templateData.tags || []
          }
        })
        return {
          success: true,
          message: `Saved "${args.title}" to your workout library.`,
          templateId: template.id,
          ownerScope: actorUserId !== userId && ownerUserId === actorUserId ? 'coach' : 'athlete'
        }
      } catch (error: any) {
        return { success: false, message: error.message }
      }
    }
  },

  search_workout_library: {
    description: 'Searches the user workout library for existing templates.',
    inputSchema: z.object({
      query: z.string().optional().describe('Text search for title or category'),
      type: z.string().optional().describe('Filter by workout type'),
      category: z.string().optional().describe('Filter by training category'),
      scope: z.enum(['athlete', 'coach', 'all']).optional()
    }),
    execute: async (args: any) => {
      try {
        const scope = args.scope || (actorUserId !== userId ? 'coach' : 'athlete')
        const ownerIds =
          scope === 'coach'
            ? [actorUserId]
            : scope === 'all' && actorUserId !== userId
              ? [actorUserId, userId]
              : [userId]
        const where: any = { userId: { in: ownerIds } }
        if (args.query) {
          where.OR = [{ title: containsText(args.query) }, { category: containsText(args.query) }]
        }
        if (args.type) where.AND = [sportSearchFilter(args.type)]
        if (args.category) where.category = args.category

        const limit = 10
        const matches = await (prisma as any).workoutTemplate.findMany({
          where,
          take: limit + 1,
          orderBy: { updatedAt: 'desc' },
          select: {
            id: true,
            userId: true,
            title: true,
            type: true,
            category: true,
            durationSec: true,
            tss: true
          }
        })

        const templates = matches.slice(0, limit)
        if (templates.length === 0) {
          return { message: 'No matching workout templates found in your library.' }
        }

        return {
          has_more: matches.length > limit,
          templates:
            scope === 'all' && actorUserId !== userId
              ? groupLibraryItemsByOwner(
                  {
                    effectiveUserId: userId,
                    actorUserId,
                    isCoaching: true,
                    originalUserId: actorUserId
                  },
                  templates
                )
              : templates.map((template: any) => ({
                  ...template,
                  ownerUserId: template.userId,
                  ownerScope: getLibraryOwnerScope(
                    {
                      effectiveUserId: userId,
                      actorUserId,
                      isCoaching: actorUserId !== userId,
                      originalUserId: actorUserId !== userId ? actorUserId : null
                    },
                    template.userId
                  )
                })),
          message: `Found ${templates.length} workout ${templates.length === 1 ? 'template' : 'templates'}.`
        }
      } catch (error: any) {
        return { success: false, message: error.message }
      }
    }
  }
})
