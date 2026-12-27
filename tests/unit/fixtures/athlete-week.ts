export const athleteWeek = {
  timezone: 'America/Los_Angeles',
  sunday: '2026-03-08',
  ride: {
    id: 'ride',
    type: 'Ride',
    title: 'Evening ride',
    date: new Date('2026-03-09T05:30:00Z'),
    durationSec: 2700,
    elapsedTimeSec: 3200,
    distanceMeters: 16800,
    tss: 0,
    manuallyEditedFields: ['tss'],
    trainingLoad: 57,
    trimp: 93
  },
  plans: [
    { id: 'note', type: 'Other', category: 'Note', durationSec: 1200, tss: 15 },
    { id: 'rest', type: 'Rest', durationSec: 1800, tss: 20 },
    { id: 'skipped', type: 'Run', completionStatus: 'SKIPPED', durationSec: 3600, tss: 60 },
    { id: 'gym', type: 'WeightTraining', completed: true, durationSec: 2400, tss: 35 }
  ]
}
