-- Revoke anonymous/public table grants where the current migration role owns
-- the Realtime system table. Supabase may retain its service-managed anon grant
-- because realtime.messages is owned by supabase_realtime_admin; therefore the
-- effective access boundary is its RLS policy, which grants no anon policy and
-- permits only authenticated members of the UUID room topic.
revoke all on table realtime.messages from anon, public;
