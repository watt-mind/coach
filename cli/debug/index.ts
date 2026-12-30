import { Command } from 'commander'
import webhookCommand from './webhook'
import testWebhookCommand from './test-webhook'
import triggerCommand from './webhook-trigger'
import profileCommand from './profile'
import workoutCommand from './workout'
import userStatsCommand from './user-stats'
import llmRequestCommand from './llm-request'
import athleteCommand from './athlete'
import trainingLoadCommand from './training-load'
import wellnessCommand from './wellness'
import recommendationsCommand from './recommendations'
import analyzeStreamsCommand from './analyze-streams'
import streamCommand from './stream'
import findAnyCommand from './find-any'
import plannedCommand from './planned'
import goalsCommand from './goals'
import intervalsCommand from './intervals'
import intervalsTypesCommand from './intervals-types'
import intervalsWorkoutCommand from './intervals-workout'
import calendarNotesCommand from './calendar-notes'
import verifyLazyProfileCommand from './verify-lazy-profile'
import deduplicateCommand from './deduplicate'
import compareIntervalsCommand from './compare-intervals'
import calendarCommand from './calendar'
import planCommand from './plan'
import checkPlannedStepsCommand from './check-planned-steps'
import authLogicCommand from './auth-logic'
import subscriptionCommand from './subscription'
import fixCheckinsCommand from './fix-checkins'
import pmcCommand from './pmc'
import formCommand from './form'
import chatHistoryCommand from './chat-history'
import quotasCommand from './quotas'
import chartCommand from './chart'
import nutritionPlanDebugCommand from './nutrition-plan'
import chatLogCommand from './chat'
import chatroomCommand from './chatroom'
import chatReviewCommand from './chat-review'
import chatGeminiCommand from './chat-gemini'
import cadenceJitterCommand from './cadence-jitter'
import curveFreshnessCommand from './curve-freshness'
import garminIngestCommand from './garmin-ingest'
import garminTrainingInspectCommand from './garmin-training-inspect'
import garminShapeProbeCommand from './garmin-shape-probe'
import garminTestCommand from './garmin-test-suite'
import garminWebhookCommand from './webhook-garmin'
import elevationAnomaliesCommand from './elevation-anomalies'
import thresholdCheckCommand from './threshold-check'
import pbCheckCommand from './pb-check'
import workoutFactsCommand from './workout-facts'
import ultrahumanIngestCommand from './ultrahuman-ingest'

const debugCommand = new Command('debug').description('Debugging utilities')

debugCommand.addCommand(webhookCommand)
webhookCommand.addCommand(garminWebhookCommand)
debugCommand.addCommand(testWebhookCommand)
debugCommand.addCommand(triggerCommand)
debugCommand.addCommand(profileCommand)
debugCommand.addCommand(workoutCommand)
debugCommand.addCommand(userStatsCommand)
debugCommand.addCommand(llmRequestCommand)
debugCommand.addCommand(athleteCommand)
debugCommand.addCommand(trainingLoadCommand)
debugCommand.addCommand(wellnessCommand)
debugCommand.addCommand(recommendationsCommand)
debugCommand.addCommand(analyzeStreamsCommand)
debugCommand.addCommand(streamCommand)
debugCommand.addCommand(findAnyCommand)
debugCommand.addCommand(plannedCommand)
debugCommand.addCommand(goalsCommand)
debugCommand.addCommand(intervalsCommand)
debugCommand.addCommand(intervalsTypesCommand)
debugCommand.addCommand(intervalsWorkoutCommand)
debugCommand.addCommand(calendarNotesCommand)
debugCommand.addCommand(verifyLazyProfileCommand)
debugCommand.addCommand(deduplicateCommand)
debugCommand.addCommand(compareIntervalsCommand)
debugCommand.addCommand(calendarCommand)
debugCommand.addCommand(planCommand)
debugCommand.addCommand(checkPlannedStepsCommand)
debugCommand.addCommand(authLogicCommand)
debugCommand.addCommand(subscriptionCommand)
debugCommand.addCommand(fixCheckinsCommand)
debugCommand.addCommand(pmcCommand)
debugCommand.addCommand(formCommand)
debugCommand.addCommand(chatHistoryCommand)
debugCommand.addCommand(chatLogCommand)
debugCommand.addCommand(chatroomCommand)
debugCommand.addCommand(chatReviewCommand)
debugCommand.addCommand(chatGeminiCommand)
debugCommand.addCommand(quotasCommand)
debugCommand.addCommand(chartCommand)
debugCommand.addCommand(curveFreshnessCommand)
debugCommand.addCommand(nutritionPlanDebugCommand)
debugCommand.addCommand(cadenceJitterCommand)
debugCommand.addCommand(garminIngestCommand)
debugCommand.addCommand(garminTrainingInspectCommand)
debugCommand.addCommand(garminShapeProbeCommand)
debugCommand.addCommand(garminTestCommand)
debugCommand.addCommand(elevationAnomaliesCommand)
debugCommand.addCommand(thresholdCheckCommand)
debugCommand.addCommand(pbCheckCommand)
debugCommand.addCommand(workoutFactsCommand)
debugCommand.addCommand(ultrahumanIngestCommand)

export default debugCommand
