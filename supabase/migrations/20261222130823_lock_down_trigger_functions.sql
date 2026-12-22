-- Trigger-only SECURITY DEFINER functions must not be callable through PostgREST RPC.
-- Existing triggers continue to invoke these functions as part of row writes.
revoke all on function public.enforce_room_capacity() from public, anon, authenticated;
revoke all on function public.mark_room_ready_after_join() from public, anon, authenticated;
