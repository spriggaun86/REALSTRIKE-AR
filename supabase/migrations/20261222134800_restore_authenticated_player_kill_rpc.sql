-- Restore the kill-report RPC used by the game HUD. The function itself
-- requires an authenticated active-room member and enforces per-player rate
-- and per-room kill caps; authoritative hit validation remains a separate task.
grant execute on function public.record_player_kill(uuid) to authenticated;
revoke execute on function public.record_player_kill(uuid) from anon, public;
