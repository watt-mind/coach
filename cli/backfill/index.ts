import { Command } from 'commander'
import backfillMetricsCommand from './metrics'
import backfillTssCommand from './tss'
import backfillPlannedWorkoutsCommand from './planned-workouts'
import backfillWorkoutsCommand from './workouts'
import backfillFeelCommand from './feel'
import backfillWellnessScoresCommand from './wellness-scores'
import backfillKilojoulesCommand from './kilojoules'
import backfillCalendarNotesCommand from './calendar-notes'
import backfillSportSettingsCommand from './sport-settings'
import backfillReportTemplatesCommand from './report-templates'
import backfillIntervalsParsingCommand from './intervals-parsing'
import backfillMaxWattsCommand from './max-watts'
import backfillProfileCommand from './profile'
import backfillPlanIndicesCommand from './plan-indices'
import backfillOuraCommand from './wellness-oura'
import backfillChatRoomsCommand from './chat-rooms'
import backfillChatEmptyFailuresCommand from './chat-empty-failures'
import backfillWorkoutSummaryNotesCommand from './workout-summary-notes'
import removeWorkoutSummaryNotesCommand from './remove-workout-summary-notes'
import backfillPowerSummaryFromStreamsCommand from './power-summary-from-streams'
import backfillStravaStreamsCommand from './strava-streams'
import backfillFitExtrasMetaCommand from './fit-extras-meta'
import backfillElevationGainCommand from './elevation-gain'
import backfillPBCommand from './pb'
import backfillThresholdsCommand from './thresholds'
import backfillBodyMeasurementsCommand from './body-measurements'
import backfillWorkoutTagsCommand from './workout-tags'
import backfillWellnessSpO2Command from './wellness-spo2'
import backfillHiddenDuplicatesCommand from './hidden-duplicates'
import backfillMissingLoadsCommand from './missing-loads'
import backfillFitnessCommand from './fitness'
import backfillImpossibleLoadsCommand from './impossible-loads'
import backfillSportRecordsCommand from './sport-records'
import backfillFitSportsCommand from './fit-sports'
import backfillRepeatedUploadsCommand from './repeated-uploads'
import backfillDoneSessionsCommand from './done-sessions'
import backfillGarminWorkCommand from './garmin-work'
import backfillImpossibleValuesCommand from './impossible-values'

const backfill = new Command('backfill')

backfill
  .description('Backfill data/fix schema issues')
  .addCommand(backfillMetricsCommand)
  .addCommand(backfillTssCommand)
  .addCommand(backfillPlannedWorkoutsCommand)
  .addCommand(backfillWorkoutsCommand)
  .addCommand(backfillFeelCommand)
  .addCommand(backfillWellnessScoresCommand)
  .addCommand(backfillKilojoulesCommand)
  .addCommand(backfillCalendarNotesCommand)
  .addCommand(backfillSportSettingsCommand)
  .addCommand(backfillReportTemplatesCommand)
  .addCommand(backfillIntervalsParsingCommand)
  .addCommand(backfillMaxWattsCommand)
  .addCommand(backfillProfileCommand)
  .addCommand(backfillPlanIndicesCommand)
  .addCommand(backfillOuraCommand)
  .addCommand(backfillChatRoomsCommand)
  .addCommand(backfillChatEmptyFailuresCommand)
  .addCommand(backfillWorkoutSummaryNotesCommand)
  .addCommand(removeWorkoutSummaryNotesCommand)
  .addCommand(backfillPowerSummaryFromStreamsCommand)
  .addCommand(backfillStravaStreamsCommand)
  .addCommand(backfillFitExtrasMetaCommand)
  .addCommand(backfillElevationGainCommand)
  .addCommand(backfillPBCommand)
  .addCommand(backfillThresholdsCommand)
  .addCommand(backfillBodyMeasurementsCommand)
  .addCommand(backfillWorkoutTagsCommand)
  .addCommand(backfillWellnessSpO2Command)
  .addCommand(backfillHiddenDuplicatesCommand)
  .addCommand(backfillMissingLoadsCommand)
  .addCommand(backfillImpossibleLoadsCommand)
  .addCommand(backfillFitnessCommand)
  .addCommand(backfillSportRecordsCommand)
  .addCommand(backfillFitSportsCommand)
  .addCommand(backfillRepeatedUploadsCommand)
  .addCommand(backfillDoneSessionsCommand)
  .addCommand(backfillGarminWorkCommand)
  .addCommand(backfillImpossibleValuesCommand)

export default backfill
