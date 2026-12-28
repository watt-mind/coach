import { EmailDeliveryService } from './services/emailDeliveryService'
import { getEmailTemplateDefinition } from './email-template-registry'

export async function sendTeamInviteEmail(options: {
  to: string
  teamName: string
  role: string
  joinUrl: string
  code: string
}) {
  const teamName = options.teamName.trim() || 'A team'
  const template = getEmailTemplateDefinition('TeamInvite')
  const subject = template?.defaultSubject || `You're invited to join ${teamName} on Coach Watts`

  return await EmailDeliveryService.runSendEmail({
    toEmail: options.to,
    templateKey: 'TeamInvite',
    eventKey: 'TEAM_INVITE',
    audience: 'TRANSACTIONAL',
    subject,
    props: {
      teamName,
      role: options.role,
      joinUrl: options.joinUrl,
      code: options.code.toUpperCase()
    },
    idempotencyKey: `team-invite:${options.to}:${options.code.toUpperCase()}`
  })
}
