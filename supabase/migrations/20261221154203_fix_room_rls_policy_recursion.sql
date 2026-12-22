-- Avoid recursive RLS: game_rooms policies must not query room_players,
-- because room_players policies also inspect game_rooms.
drop policy if exists "authenticated users can view waiting rooms or their own rooms" on public.game_rooms;
create policy "authenticated users can view waiting rooms and hosts can view their rooms"
on public.game_rooms for select to authenticated
using (status='waiting' or host_user_id=(select auth.uid()));
