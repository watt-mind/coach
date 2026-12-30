import { prisma } from '../db'
import type { BugStatus } from '@prisma/client'
import { containsText } from '../../../shared/text-filter'

export interface IssueMetadata {
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT'
  area: string
  issue_id: string
  github_issue_url?: string
}

export interface ListIssuesFilters {
  userId?: string
  status?: BugStatus | BugStatus[]
  search?: string
}

/** Staff keep their triage notes in metadata; the reporter doesn't get to see them. */
function forReporter<T extends { metadata?: unknown }>(report: T) {
  const { metadata: _metadata, ...rest } = report
  return rest as Omit<T, 'metadata'> & { metadata?: T['metadata'] }
}

/** For answers to the reporter: the author of a comment can be a staff member. */
export function withoutAuthorEmail<T extends { user?: { email?: string | null } | null }>(
  comment: T
) {
  if (!comment.user) return comment
  const { email: _email, ...user } = comment.user
  return { ...comment, user }
}

export const issuesRepository = {
  /**
   * Fetch a single issue by ID. With a userId it is the reporter's own view: without the
   * emails of staff, their triage metadata and the AI cost of the account.
   */
  async getById(id: string, userId?: string, isAdmin = false) {
    const report = await prisma.bugReport.findUnique({
      where: { id },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            image: true,
            timezone: true,
            country: true,
            dob: true,
            deactivatedAt: true,
            subscriptionTier: true,
            subscriptionStatus: true,
            _count: {
              select: {
                workouts: true,
                plannedWorkouts: true,
                wellness: true
              }
            }
          }
        },
        comments: {
          // Internal notes require an explicit admin context. Omitting userId alone must
          // not turn an otherwise unrestricted lookup into an internal-comment lookup.
          where: isAdmin ? undefined : { type: 'MESSAGE' },
          include: {
            user: {
              select: {
                id: true,
                name: true,
                image: true,
                email: true
              }
            }
          },
          orderBy: { createdAt: 'asc' }
        },
        chatRoom: {
          select: { id: true }
        }
      }
    })

    if (!report) return null
    if (userId && report.userId !== userId) return null

    if (userId) {
      return {
        ...forReporter(report),
        comments: report.comments.map((comment) => withoutAuthorEmail(comment))
      }
    }

    // Calculate total LLM cost for this user
    const costAggregate = await prisma.llmUsage.aggregate({
      where: { userId: report.userId },
      _sum: {
        estimatedCost: true
      }
    })

    return {
      ...report,
      user: {
        ...report.user,
        totalLlmCost: costAggregate._sum.estimatedCost || 0
      }
    }
  },

  /**
   * List issues with filtering and pagination.
   */
  async list(filters: ListIssuesFilters = {}, page = 1, limit = 10, isAdmin = false) {
    const skip = (page - 1) * limit
    const where: any = {}

    if (filters.userId) where.userId = filters.userId
    if (filters.status) {
      if (Array.isArray(filters.status)) {
        where.status = { in: filters.status }
      } else {
        where.status = filters.status
      }
    }
    if (filters.search) {
      where.OR = [
        { title: containsText(filters.search) },
        { description: containsText(filters.search) }
      ]
    }

    const [total, items] = await Promise.all([
      prisma.bugReport.count({ where }),
      prisma.bugReport.findMany({
        where,
        include: {
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              image: true,
              subscriptionTier: true,
              subscriptionStatus: true
            }
          },
          comments: {
            where: isAdmin ? undefined : { type: 'MESSAGE' },
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: {
              isAdmin: true,
              createdAt: true
            }
          }
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit
      })
    ])

    return {
      total,
      items: isAdmin ? items : items.map(forReporter),
      totalPages: Math.ceil(total / limit)
    }
  },

  /**
   * Create a new issue.
   */
  async create(
    userId: string,
    data: { title: string; description: string; context?: any; chatRoomId?: string },
    metadata?: IssueMetadata
  ) {
    const issue = await prisma.bugReport.create({
      data: {
        userId,
        title: data.title,
        description: data.description,
        context: data.context || {},
        chatRoomId: data.chatRoomId,
        metadata: (metadata as any) || {}
      }
    })

    // this.triage(issue.id).catch(console.error)
    return issue
  },

  /**
   * Update an existing issue.
   */
  async update(
    id: string,
    data: {
      status?: BugStatus
      priority?: string
      title?: string
      description?: string
      metadata?: any
    },
    userId?: string
  ) {
    // If userId is provided, ensure ownership
    if (userId) {
      const existing = await prisma.bugReport.findFirst({
        where: { id, userId }
      })
      if (!existing) return null
    }

    const updateData: any = { ...data }

    // If metadata is provided, we merge it or set it
    if (data.metadata) {
      updateData.metadata = data.metadata
    }

    const updated = await prisma.bugReport.update({
      where: { id },
      data: updateData
    })
    return userId ? forReporter(updated) : updated
  },

  /**
   * Delete an issue.
   */
  async delete(id: string, userId?: string) {
    if (userId) {
      const existing = await prisma.bugReport.findFirst({
        where: { id, userId }
      })
      if (!existing) return null
    } else {
      const existing = await prisma.bugReport.findUnique({
        where: { id }
      })
      if (!existing) return null
    }

    const deleted = await prisma.bugReport.delete({
      where: { id }
    })
    // Their link would open nothing
    await prisma.userNotification.deleteMany({
      where: { userId: deleted.userId, link: `/issues/${id}` }
    })
    return deleted
  },

  async updateMetadata(id: string, metadataUpdate: IssueMetadata) {
    return prisma.bugReport.update({
      where: { id },
      data: {
        metadata: metadataUpdate as any,
        priority: metadataUpdate.priority
      }
    })
  },

  /**
   * Add a comment to an issue.
   */
  async addComment(
    issueId: string,
    userId: string,
    content: string,
    isAdmin = false,
    type: 'NOTE' | 'MESSAGE' = 'MESSAGE'
  ) {
    return prisma.bugReportComment.create({
      data: {
        bugReportId: issueId,
        userId,
        content,
        isAdmin,
        type
      },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            image: true
          }
        }
      }
    })
  },

  /**
   * Update a comment on an issue.
   */
  async updateComment(
    issueId: string,
    commentId: string,
    content: string,
    options: { userId?: string; isAdmin?: boolean } = {}
  ) {
    const where: any = {
      id: commentId,
      bugReportId: issueId
    }

    if (options.userId) {
      where.userId = options.userId
      where.isAdmin = false
    }

    if (options.isAdmin !== undefined) {
      where.isAdmin = options.isAdmin
    }

    const existing = await prisma.bugReportComment.findFirst({
      where
    })

    if (!existing) return null

    return prisma.bugReportComment.update({
      where: { id: commentId },
      data: { content },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            image: true,
            email: true
          }
        }
      }
    })
  },

  /**
   * Delete a comment from an issue.
   */
  async deleteComment(
    issueId: string,
    commentId: string,
    options: { userId?: string; isAdmin?: boolean } = {}
  ) {
    const where: any = {
      id: commentId,
      bugReportId: issueId
    }

    if (options.userId) {
      where.userId = options.userId
      where.isAdmin = false
    }

    if (options.isAdmin !== undefined) {
      where.isAdmin = options.isAdmin
    }

    const existing = await prisma.bugReportComment.findFirst({
      where
    })

    if (!existing) return null

    return prisma.bugReportComment.delete({
      where: { id: commentId }
    })
  },

  /**
   * Acknowledge a comment.
   */
  async acknowledgeComment(issueId: string, commentId: string, userId: string) {
    const comment = await prisma.bugReportComment.findFirst({
      where: { id: commentId, bugReportId: issueId },
      select: { id: true }
    })

    if (!comment) return null

    return prisma.bugReportComment.update({
      where: { id: commentId },
      data: {
        acknowledgedAt: new Date(),
        acknowledgedBy: userId
      },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            image: true,
            email: true
          }
        }
      }
    })
  },

  /**
   * Toggle a reaction on a comment.
   */
  async toggleReaction(issueId: string, commentId: string, userId: string, emoji: string) {
    console.log(
      `[issuesRepository] toggleReaction START: commentId=${commentId}, userId=${userId}, emoji=${emoji}`
    )
    if (!userId) {
      console.error(`[issuesRepository] toggleReaction ERROR: userId is missing`)
      return null
    }

    const comment = await prisma.bugReportComment.findFirst({
      where: { id: commentId, bugReportId: issueId },
      select: { reactions: true, userId: true, acknowledgedAt: true }
    })

    if (!comment) {
      console.log(`[issuesRepository] toggleReaction ERROR: comment not found`)
      return null
    }

    let reactions = (comment.reactions as Record<string, string[]>) || {}
    console.log(
      `[issuesRepository] toggleReaction: current reactions for comment ${commentId}=`,
      JSON.stringify(reactions)
    )

    if (!reactions[emoji]) {
      reactions[emoji] = []
    }

    // Ensure it's an array (Prisma Json can be anything)
    if (!Array.isArray(reactions[emoji])) {
      console.log(
        `[issuesRepository] toggleReaction: reactions[${emoji}] was not an array, resetting`
      )
      reactions[emoji] = []
    }

    const userIndex = reactions[emoji].indexOf(userId)
    if (userIndex > -1) {
      console.log(
        `[issuesRepository] toggleReaction: removing userId ${userId} from emoji ${emoji}`
      )
      reactions[emoji].splice(userIndex, 1)
      if (reactions[emoji].length === 0) {
        const { [emoji]: _, ...remaining } = reactions
        reactions = remaining
      }
    } else {
      console.log(`[issuesRepository] toggleReaction: adding userId ${userId} to emoji ${emoji}`)
      reactions[emoji].push(userId)
    }

    console.log(
      `[issuesRepository] toggleReaction: final reactions for comment ${commentId}=`,
      JSON.stringify(reactions)
    )

    const updateData: any = { reactions: reactions as any }

    // UX Improvement: Automatically acknowledge comment if recipient reacts
    if (comment.userId !== userId && !comment.acknowledgedAt) {
      console.log(
        `[issuesRepository] toggleReaction: automatically acknowledging comment ${commentId} for user ${userId}`
      )
      updateData.acknowledgedAt = new Date()
      updateData.acknowledgedBy = userId
    }

    return prisma.bugReportComment.update({
      where: { id: commentId },
      data: updateData,
      include: {
        user: {
          select: {
            id: true,
            name: true,
            image: true,
            email: true
          }
        }
      }
    })
  },

  /**
   * Toggle a reaction on a bug report.
   */
  async toggleIssueReaction(issueId: string, userId: string, emoji: string) {
    console.log(
      `[issuesRepository] toggleIssueReaction START: issueId=${issueId}, userId=${userId}, emoji=${emoji}`
    )
    if (!userId) {
      console.error(`[issuesRepository] toggleIssueReaction ERROR: userId is missing`)
      return null
    }

    const report = await prisma.bugReport.findUnique({
      where: { id: issueId },
      select: { reactions: true }
    })

    if (!report) {
      console.log(`[issuesRepository] toggleIssueReaction ERROR: report not found`)
      return null
    }

    let reactions = (report.reactions as Record<string, string[]>) || {}
    console.log(
      `[issuesRepository] toggleIssueReaction: current reactions for report ${issueId}=`,
      JSON.stringify(reactions)
    )

    if (!reactions[emoji]) {
      reactions[emoji] = []
    }

    // Ensure it's an array
    if (!Array.isArray(reactions[emoji])) {
      console.log(
        `[issuesRepository] toggleIssueReaction: reactions[${emoji}] was not an array, resetting`
      )
      reactions[emoji] = []
    }

    const userIndex = reactions[emoji].indexOf(userId)
    if (userIndex > -1) {
      console.log(
        `[issuesRepository] toggleIssueReaction: removing userId ${userId} from emoji ${emoji}`
      )
      reactions[emoji].splice(userIndex, 1)
      if (reactions[emoji].length === 0) {
        const { [emoji]: _, ...remaining } = reactions
        reactions = remaining
      }
    } else {
      console.log(
        `[issuesRepository] toggleIssueReaction: adding userId ${userId} to emoji ${emoji}`
      )
      reactions[emoji].push(userId)
    }

    console.log(
      `[issuesRepository] toggleIssueReaction: final reactions for report ${issueId}=`,
      JSON.stringify(reactions)
    )

    return prisma.bugReport.update({
      where: { id: issueId },
      data: { reactions: reactions as any }
    })
  },

  /**
   * Run AI triage on an issue (stubbed for now)
   */
  async triage(id: string) {
    console.log(`[Triage] Starting triage for issue ${id}...`)
    // Implementation would go here
  }
}
