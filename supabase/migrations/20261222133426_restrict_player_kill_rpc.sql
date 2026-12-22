-- Historical migration: temporarily restricted the legacy RPC while auditing it.
-- 20261222133759_restore_authenticated_player_kill_rpc.sql restores the guarded
-- gameplay path after confirming the live client uses this function.
revoke all on function public.record_player_kill(uuid) from public, anon, authenticated;
grant execute on function public.record_player_kill(uuid) to service_role;
