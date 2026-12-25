-- Not CONCURRENTLY on purpose: that build deadlocks with a second `prisma migrate deploy`, and when
-- interrupted it leaves an invalid index and a failed migration, which stops every later start.
-- A plain build rolls back as a whole. It briefly blocks writes on these tables during deploy.

-- CreateIndex
CREATE INDEX "UserSystemMessageDismissal_systemMessageId_idx" ON "UserSystemMessageDismissal"("systemMessageId");

-- CreateIndex
CREATE INDEX "OAuthConsent_appId_idx" ON "OAuthConsent"("appId");

-- CreateIndex
CREATE INDEX "OAuthAuthCode_userId_idx" ON "OAuthAuthCode"("userId");

-- CreateIndex
CREATE INDEX "OAuthAuthCode_appId_idx" ON "OAuthAuthCode"("appId");

-- CreateIndex
CREATE INDEX "OAuthToken_userId_idx" ON "OAuthToken"("userId");

-- CreateIndex
CREATE INDEX "OAuthToken_appId_idx" ON "OAuthToken"("appId");

-- CreateIndex
CREATE INDEX "McpToolExecution_tokenId_idx" ON "McpToolExecution"("tokenId");

-- CreateIndex
CREATE INDEX "McpIdempotencyKey_tokenId_idx" ON "McpIdempotencyKey"("tokenId");

-- CreateIndex
CREATE INDEX "CoachingInvite_athleteId_idx" ON "CoachingInvite"("athleteId");

-- CreateIndex
CREATE INDEX "Account_userId_idx" ON "Account"("userId");

-- CreateIndex
CREATE INDEX "Session_userId_idx" ON "Session"("userId");

-- CreateIndex
CREATE INDEX "Workout_userId_isDuplicate_date_idx" ON "Workout"("userId", "isDuplicate", "date");

-- CreateIndex
CREATE INDEX "Workout_plannedWorkoutId_idx" ON "Workout"("plannedWorkoutId");

-- CreateIndex
CREATE INDEX "Workout_duplicateOf_idx" ON "Workout"("duplicateOf");

-- CreateIndex
CREATE INDEX "WorkoutTemplate_userId_lastUsedAt_updatedAt_idx" ON "WorkoutTemplate"("userId", "lastUsedAt" DESC, "updatedAt" DESC);

-- CreateIndex
CREATE INDEX "PlannedWorkout_trainingWeekId_idx" ON "PlannedWorkout"("trainingWeekId");

-- CreateIndex
CREATE INDEX "Report_userId_type_createdAt_idx" ON "Report"("userId", "type", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "Report_userId_createdAt_idx" ON "Report"("userId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "ActivityRecommendation_plannedWorkoutId_idx" ON "ActivityRecommendation"("plannedWorkoutId");

-- CreateIndex
CREATE INDEX "TrainingPlan_goalId_idx" ON "TrainingPlan"("goalId");

-- CreateIndex
CREATE INDEX "TrainingPlan_fromTemplateId_idx" ON "TrainingPlan"("fromTemplateId");

-- CreateIndex
CREATE INDEX "ChatParticipant_roomId_idx" ON "ChatParticipant"("roomId");

-- CreateIndex
CREATE INDEX "ChatMessage_roomId_updatedAt_idx" ON "ChatMessage"("roomId", "updatedAt" DESC);

-- CreateIndex
CREATE INDEX "UserNotification_userId_createdAt_idx" ON "UserNotification"("userId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "UserNotification_userId_read_idx" ON "UserNotification"("userId", "read");

-- CreateIndex
CREATE INDEX "MetricHistory_workoutId_idx" ON "MetricHistory"("workoutId");

-- CreateIndex
CREATE INDEX "PersonalBest_workoutId_idx" ON "PersonalBest"("workoutId");

-- CreateIndex
CREATE INDEX "TeamInvite_groupId_idx" ON "TeamInvite"("groupId");
