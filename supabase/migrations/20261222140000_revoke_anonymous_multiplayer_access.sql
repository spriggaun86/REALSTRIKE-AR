-- Anonymous auth is disabled for REALSTRIKE. Multiplayer rows and private
-- Realtime messages must be accessible only after a user has authenticated.
revoke all on table public.game_rooms from anon;
revoke all on table public.room_players from anon;
revoke all on table public.matches from anon;
revoke all on table public.match_players from anon;
revoke all on table realtime.messages from anon;
