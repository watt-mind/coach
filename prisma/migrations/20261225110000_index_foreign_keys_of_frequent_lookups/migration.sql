-- Plain builds, not CONCURRENTLY, for the reasons in 20261224180000_index_usage_entity_and_webhook_claim.
-- Each one blocks writes to its table while it builds.

-- CreateIndex
CREATE INDEX "OAuthToken_userId_idx" ON "OAuthToken"("userId");

-- CreateIndex
CREATE INDEX "OAuthToken_appId_idx" ON "OAuthToken"("appId");

-- CreateIndex
CREATE INDEX "McpToolExecution_tokenId_idx" ON "McpToolExecution"("tokenId");

-- CreateIndex
CREATE INDEX "Account_userId_idx" ON "Account"("userId");

-- CreateIndex
CREATE INDEX "Session_userId_idx" ON "Session"("userId");

-- CreateIndex
CREATE INDEX "Workout_plannedWorkoutId_idx" ON "Workout"("plannedWorkoutId");

-- CreateIndex
CREATE INDEX "Workout_duplicateOf_idx" ON "Workout"("duplicateOf");

-- CreateIndex
CREATE INDEX "PlannedWorkout_trainingWeekId_idx" ON "PlannedWorkout"("trainingWeekId");

-- CreateIndex
CREATE INDEX "Report_userId_createdAt_idx" ON "Report"("userId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "ActivityRecommendation_plannedWorkoutId_idx" ON "ActivityRecommendation"("plannedWorkoutId");

-- CreateIndex
CREATE INDEX "ChatParticipant_roomId_idx" ON "ChatParticipant"("roomId");

-- CreateIndex
CREATE INDEX "MetricHistory_workoutId_idx" ON "MetricHistory"("workoutId");

-- CreateIndex
CREATE INDEX "PersonalBest_workoutId_idx" ON "PersonalBest"("workoutId");

