-- The client does not call this legacy kill-report RPC. It is not authoritative
-- combat validation, so exposing it lets any active room member farm leaderboard kills.
revoke all on function public.record_player_kill(uuid) from public, anon, authenticated;
grant execute on function public.record_player_kill(uuid) to service_role;
