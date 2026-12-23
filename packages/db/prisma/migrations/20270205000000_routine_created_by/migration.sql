-- Which routine's run made a routine, so switching the first one off covers what it set up.
ALTER TABLE "routines" ADD COLUMN "createdByRoutineId" TEXT;

CREATE INDEX "routines_createdByRoutineId_idx" ON "routines"("createdByRoutineId");
