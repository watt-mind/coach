ALTER TABLE "TeamInvite" ADD COLUMN "invitedById" TEXT;

CREATE INDEX "TeamInvite_invitedById_idx" ON "TeamInvite"("invitedById");

ALTER TABLE "TeamInvite" ADD CONSTRAINT "TeamInvite_invitedById_fkey" FOREIGN KEY ("invitedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
