-- Sole statement so the index builds outside an implicit transaction, without blocking chat
-- writes. Lets chat search walk messages newest first and stop at a full page.
CREATE INDEX CONCURRENTLY "messages_createdAt_id_idx" ON "messages"("createdAt", "id");
