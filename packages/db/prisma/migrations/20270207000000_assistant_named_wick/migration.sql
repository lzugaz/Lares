-- The personal assistant is now called Wick. One its person renamed keeps their name.
-- The previous release reads a bot's name as free text, so it works with either.
UPDATE "bots" AS b
SET "name" = 'Wick'
FROM "account_assistants" AS a
WHERE a."botId" = b."id" AND b."name" = 'Assistant';
