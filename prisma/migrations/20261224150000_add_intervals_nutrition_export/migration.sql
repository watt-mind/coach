-- CreateTable
CREATE TABLE "IntervalsNutritionExport" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "athleteId" TEXT,
    "logged" JSONB NOT NULL DEFAULT '{}',
    "sent" JSONB NOT NULL DEFAULT '{}',
    "pending" JSONB NOT NULL DEFAULT '{}',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IntervalsNutritionExport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "IntervalsNutritionExport_userId_date_key" ON "IntervalsNutritionExport"("userId", "date");

-- AddForeignKey
ALTER TABLE "IntervalsNutritionExport" ADD CONSTRAINT "IntervalsNutritionExport_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
