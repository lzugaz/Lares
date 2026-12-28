-- Sole statement so the index builds outside an implicit transaction, without blocking chat
-- writes. Covers what a person can read in unencrypted messages; sealed blocks yield nothing.
CREATE INDEX CONCURRENTLY "messages_chat_search_trgm_idx" ON "messages"
USING GIN ((jsonb_path_query_array(blocks, '$[*] ? (@.kind == "text" || @.kind == "channel_message" || @.kind == "bot_message_received" || @.kind == "bot_message_sent" || @.kind == "handoff").text')::text || jsonb_path_query_array(blocks, '$[*] ? (@.kind == "file" || @.kind == "image").name')::text || jsonb_path_query_array(blocks, '$[*] ? (@.kind == "products").items[*].title')::text) gin_trgm_ops);
