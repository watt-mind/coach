export const MCP_SCOPE_LABELS: Record<
  string,
  { id: string; title: string; description: string; icon: string }
> = {
  'profile:read': {
    id: 'profile:read',
    title: 'Read Profile',
    description: 'Access your basic profile info, FTP, and settings.',
    icon: 'i-ph-user-bold'
  },
  'profile:write': {
    id: 'profile:write',
    title: 'Update Profile',
    description: 'Modify your profile settings like weight and FTP.',
    icon: 'i-ph-note-pencil-bold'
  },
  'workout:read': {
    id: 'workout:read',
    title: 'Read Workouts',
    description: 'View your workout history and performance metrics.',
    icon: 'i-ph-pulse-bold'
  },
  'workout:write': {
    id: 'workout:write',
    title: 'Manage Workouts',
    description: 'Upload new workouts or edit existing ones.',
    icon: 'i-ph-upload-simple-bold'
  },
  'planning:read': {
    id: 'planning:read',
    title: 'Read Training Plan',
    description: 'View planned workouts, availability, and current plan.',
    icon: 'i-ph-calendar-dots-bold'
  },
  'planning:write': {
    id: 'planning:write',
    title: 'Manage Training Plan',
    description: 'Create, update, and reschedule planned workouts.',
    icon: 'i-ph-calendar-blank-bold'
  },
  'health:read': {
    id: 'health:read',
    title: 'Read Health Data',
    description: 'Access your HRV, sleep, and recovery metrics.',
    icon: 'i-ph-heart-bold'
  },
  'health:write': {
    id: 'health:write',
    title: 'Log Health Data',
    description: 'Log new health metrics like HRV, sleep, and weight.',
    icon: 'i-ph-plus-circle-bold'
  },
  'nutrition:read': {
    id: 'nutrition:read',
    title: 'Read Nutrition',
    description: 'View your daily nutrition logs and macro targets.',
    icon: 'i-ph-shopping-cart-bold'
  },
  'nutrition:write': {
    id: 'nutrition:write',
    title: 'Log Nutrition',
    description: 'Log new meals, calories, and macros.',
    icon: 'i-ph-plus-circle-bold'
  },
  'analysis:read': {
    id: 'analysis:read',
    title: 'Read Training Analysis',
    description: 'Access training load analysis and forecasts.',
    icon: 'i-ph-chart-bar-bold'
  },
  'memory:read': {
    id: 'memory:read',
    title: 'Read AI Memory',
    description: 'List memories stored for your account.',
    icon: 'i-ph-book-open-bold'
  },
  'memory:write': {
    id: 'memory:write',
    title: 'Manage AI Memory',
    description: 'Create, update, or forget stored memories.',
    icon: 'i-ph-pencil-simple-bold'
  },
  'recommendations:read': {
    id: 'recommendations:read',
    title: 'Read Recommendations',
    description: 'View training recommendations.',
    icon: 'i-ph-lightbulb-bold'
  },
  'recommendations:write': {
    id: 'recommendations:write',
    title: 'Manage Recommendations',
    description: 'Accept or dismiss training recommendations.',
    icon: 'i-ph-check-circle-bold'
  },
  'ai:generate': {
    id: 'ai:generate',
    title: 'AI Generation',
    description: 'Run AI-powered generation tools.',
    icon: 'i-ph-sparkle-bold'
  },
  'chat:read': {
    id: 'chat:read',
    title: 'Read Chat',
    description: 'View your Coach chat rooms, messages, and turn status.',
    icon: 'i-ph-chat-circle-dots-bold'
  },
  'chat:write': {
    id: 'chat:write',
    title: 'Send Chat Messages',
    description: 'Send messages to Coach and manage chat turns.',
    icon: 'i-ph-paper-plane-tilt-bold'
  },
  'availability:read': {
    id: 'availability:read',
    title: 'Read Availability',
    description: 'View your weekly training availability.',
    icon: 'i-ph-calendar-check-bold'
  },
  'availability:write': {
    id: 'availability:write',
    title: 'Manage Availability',
    description: 'Update your weekly training availability.',
    icon: 'i-ph-calendar-plus-bold'
  },
  'plan:read': {
    id: 'plan:read',
    title: 'Read Training Plans',
    description: 'View your training plans and scheduled sessions.',
    icon: 'i-ph-calendar-dots-bold'
  },
  'plan:write': {
    id: 'plan:write',
    title: 'Manage Training Plans',
    description: 'Create and update training plans and sessions.',
    icon: 'i-ph-calendar-blank-bold'
  },
  'coaching:read': {
    id: 'coaching:read',
    title: 'Read Coaching Relationships',
    description: 'View your coach and athlete connections.',
    icon: 'i-ph-users-bold'
  },
  'coaching:write': {
    id: 'coaching:write',
    title: 'Manage Coaching Relationships',
    description: 'Manage coach and athlete invitations and connections.',
    icon: 'i-ph-user-plus-bold'
  },
  'goal:read': {
    id: 'goal:read',
    title: 'Read Goals',
    description: 'View your training goals and target events.',
    icon: 'i-ph-target-bold'
  },
  'goal:write': {
    id: 'goal:write',
    title: 'Manage Goals',
    description: 'Create, update, and remove training goals.',
    icon: 'i-ph-flag-bold'
  },
  'performance:read': {
    id: 'performance:read',
    title: 'Read Performance Metrics',
    description: 'View fitness trends, power curves, and performance summaries.',
    icon: 'i-ph-chart-line-up-bold'
  },
  'recommendation:read': {
    id: 'recommendation:read',
    title: 'Read Recommendations',
    description: 'View training recommendations.',
    icon: 'i-ph-lightbulb-bold'
  },
  'issue:read': {
    id: 'issue:read',
    title: 'Read Support Issues',
    description: 'View your reported issues and support comments.',
    icon: 'i-ph-bug-bold'
  },
  'issue:write': {
    id: 'issue:write',
    title: 'Manage Support Issues',
    description: 'Submit and update support issues and comments.',
    icon: 'i-ph-note-pencil-bold'
  },
  offline_access: {
    id: 'offline_access',
    title: 'Offline Access',
    description: 'Allow this app to access your data when you are not using it.',
    icon: 'i-ph-clock-bold'
  }
}
