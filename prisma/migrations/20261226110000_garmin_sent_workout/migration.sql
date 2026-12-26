-- CreateTable
CREATE TABLE "GarminSentWorkout" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "plannedWorkoutId" TEXT NOT NULL,
    "garminWorkoutId" TEXT NOT NULL,
    "garminScheduleId" TEXT,
    "garminUserId" TEXT,
    "date" DATE NOT NULL,
    "contentHash" TEXT NOT NULL,
    "workoutUpdatedAt" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GarminSentWorkout_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GarminSentWorkout_plannedWorkoutId_key" ON "GarminSentWorkout"("plannedWorkoutId");

-- CreateIndex
CREATE INDEX "GarminSentWorkout_userId_idx" ON "GarminSentWorkout"("userId");

-- CreateIndex
CREATE INDEX "GarminSentWorkout_date_idx" ON "GarminSentWorkout"("date");

-- AddForeignKey
ALTER TABLE "GarminSentWorkout" ADD CONSTRAINT "GarminSentWorkout_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
