import taskManifest from './task-manifest.json' with { type: 'json' }

/** As long as a generation of a check-in is allowed to run. An older one without a result is dead. */
export const CHECKIN_RUN_LIMIT_MS =
  taskManifest.find((task) => task.id === 'generate-daily-checkin')!.maxDuration! * 1000
