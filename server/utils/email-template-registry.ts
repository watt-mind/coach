import type { EmailAudience } from '@prisma/client'

export type EmailPreferenceKey =
  | 'onboarding'
  | 'workoutAnalysis'
  | 'thresholdUpdates'
  | 'planUpdates'
  | 'billing'
  | 'productUpdates'
  | 'retentionNudges'
  | 'dailyCoach'
  | 'marketing'

export interface EmailTemplateDefinition {
  templateKey: string
  defaultSubject: string
  audience: EmailAudience
  preferenceKey: EmailPreferenceKey | null
  requiredProps: string[]
  utmCampaign: string
  utmMedium: string
  throttleGroup?: string
  cooldownHours?: number
  /** Without it the email comes from MAIL_FROM_ADDRESS. */
  fromEmail?: string
  replyToEmail?: string
}

export const EMAIL_TEMPLATE_REGISTRY: Record<string, EmailTemplateDefinition> = {
  Welcome: {
    templateKey: 'Welcome',
    defaultSubject: 'Welcome to Coach Watts',
    audience: 'TRANSACTIONAL',
    preferenceKey: null,
    requiredProps: [],
    utmCampaign: 'welcome_onboarding',
    utmMedium: 'transactional'
  },
  WorkoutReceived: {
    templateKey: 'WorkoutReceived',
    defaultSubject: 'Your workout is synced',
    audience: 'ENGAGEMENT',
    preferenceKey: 'workoutAnalysis',
    requiredProps: ['workoutId', 'workoutTitle'],
    utmCampaign: 'workout_received',
    utmMedium: 'engagement',
    throttleGroup: 'WORKOUT_RECEIVED',
    cooldownHours: 0.25
  },
  WorkoutAnalysisReady: {
    templateKey: 'WorkoutAnalysisReady',
    defaultSubject: 'Your workout analysis is ready',
    audience: 'ENGAGEMENT',
    preferenceKey: 'workoutAnalysis',
    requiredProps: ['workoutTitle'],
    utmCampaign: 'workout_analysis_ready',
    utmMedium: 'engagement',
    throttleGroup: 'WORKOUT_INSIGHTS',
    cooldownHours: 12
  },
  ThresholdUpdateDetected: {
    templateKey: 'ThresholdUpdateDetected',
    defaultSubject: 'New threshold detected',
    audience: 'ENGAGEMENT',
    preferenceKey: 'thresholdUpdates',
    requiredProps: ['workoutTitle', 'metricLabel', 'oldValue', 'newValue', 'unit', 'peakValue'],
    utmCampaign: 'threshold_update_detected',
    utmMedium: 'engagement',
    throttleGroup: 'WORKOUT_INSIGHTS',
    cooldownHours: 12
  },
  DailyRecommendation: {
    templateKey: 'DailyRecommendation',
    defaultSubject: "Today's training",
    audience: 'ENGAGEMENT',
    preferenceKey: 'dailyCoach',
    requiredProps: ['date', 'recommendation', 'reasoning'],
    utmCampaign: 'daily_recommendation',
    utmMedium: 'engagement',
    throttleGroup: 'DAILY_RECOMMENDATION',
    cooldownHours: 1
  },
  SubscriptionStarted: {
    templateKey: 'SubscriptionStarted',
    defaultSubject: 'Your Coach Watts plan is active',
    audience: 'TRANSACTIONAL',
    preferenceKey: null,
    requiredProps: ['tier'],
    utmCampaign: 'subscription_started',
    utmMedium: 'transactional'
  },
  AccountDeletionScheduled: {
    templateKey: 'AccountDeletionScheduled',
    defaultSubject: 'Your Coach Watts account is being deleted',
    audience: 'TRANSACTIONAL',
    preferenceKey: null,
    requiredProps: ['initiatedBy', 'requestedAt'],
    utmCampaign: 'account_deletion_scheduled',
    utmMedium: 'transactional'
  },
  TrialEndingSoon: {
    templateKey: 'TrialEndingSoon',
    defaultSubject: 'Your Coach Watts trial ends soon',
    audience: 'ENGAGEMENT',
    preferenceKey: 'retentionNudges',
    requiredProps: ['trialEndsAt', 'pricingUrl'],
    utmCampaign: 'trial_ending_soon',
    utmMedium: 'lifecycle'
  },
  PaymentFailed: {
    templateKey: 'PaymentFailed',
    defaultSubject: "Your Coach Watts payment didn't go through",
    audience: 'TRANSACTIONAL',
    preferenceKey: 'billing',
    requiredProps: [],
    utmCampaign: 'payment_failed',
    utmMedium: 'transactional'
  },
  PaymentSucceeded: {
    templateKey: 'PaymentSucceeded',
    defaultSubject: 'Receipt for your Coach Watts subscription payment',
    audience: 'TRANSACTIONAL',
    preferenceKey: 'billing',
    requiredProps: [],
    utmCampaign: 'payment_succeeded',
    utmMedium: 'transactional'
  },
  SubscriptionCanceled: {
    templateKey: 'SubscriptionCanceled',
    defaultSubject: 'Your Coach Watts subscription has been canceled',
    audience: 'TRANSACTIONAL',
    preferenceKey: 'billing',
    requiredProps: [],
    utmCampaign: 'subscription_canceled',
    utmMedium: 'transactional'
  },
  CoachInvite: {
    templateKey: 'CoachInvite',
    defaultSubject: 'You have been invited to Coach Watts',
    audience: 'TRANSACTIONAL',
    preferenceKey: null,
    requiredProps: ['coachName', 'joinUrl', 'code'],
    utmCampaign: 'coach_invite',
    utmMedium: 'transactional'
  },
  TeamInvite: {
    templateKey: 'TeamInvite',
    defaultSubject: 'You have been invited to join a team on Coach Watts',
    audience: 'TRANSACTIONAL',
    preferenceKey: null,
    requiredProps: ['teamName', 'joinUrl', 'code'],
    utmCampaign: 'team_invite',
    utmMedium: 'transactional'
  },
  MarketingBroadcast: {
    templateKey: 'MarketingBroadcast',
    defaultSubject: 'News from Coach Watts',
    audience: 'MARKETING',
    preferenceKey: 'marketing',
    requiredProps: ['headline', 'bodyContent'],
    utmCampaign: 'product_announcement',
    utmMedium: 'marketing'
  },
  ProductNews: {
    templateKey: 'ProductNews',
    defaultSubject: 'Coach Watts is ready for your 2027',
    audience: 'MARKETING',
    preferenceKey: 'productUpdates',
    requiredProps: [],
    utmCampaign: 'product_news_2027_01',
    utmMedium: 'marketing',
    fromEmail: 'Coach Watts <no-reply@coachwatts.com>',
    // Some people answer anyway, and their mail should reach somebody.
    replyToEmail: 'support@coachwatts.com'
  },
  OnboardingDripDay2: {
    templateKey: 'OnboardingDripDay2',
    defaultSubject: 'Connect your training apps',
    audience: 'ENGAGEMENT',
    preferenceKey: 'onboarding',
    requiredProps: [],
    utmCampaign: 'onboarding_drip_day2',
    utmMedium: 'lifecycle'
  },
  OnboardingDripDay7: {
    templateKey: 'OnboardingDripDay7',
    defaultSubject: 'How was your first week with Coach Watts?',
    audience: 'ENGAGEMENT',
    preferenceKey: 'onboarding',
    requiredProps: [],
    utmCampaign: 'onboarding_drip_day7',
    utmMedium: 'lifecycle'
  }
}

export function getEmailTemplateDefinition(templateKey: string): EmailTemplateDefinition | null {
  return EMAIL_TEMPLATE_REGISTRY[templateKey] || null
}
