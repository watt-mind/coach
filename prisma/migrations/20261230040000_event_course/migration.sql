-- CreateTable
CREATE TABLE "EventCourse" (
    "eventId" TEXT NOT NULL,
    "name" TEXT,
    "distanceM" INTEGER NOT NULL,
    "elevations" DOUBLE PRECISION[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EventCourse_pkey" PRIMARY KEY ("eventId")
);

-- AddForeignKey
ALTER TABLE "EventCourse" ADD CONSTRAINT "EventCourse_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;
