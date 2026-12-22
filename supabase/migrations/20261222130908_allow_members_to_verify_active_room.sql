create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create or replace function private.is_room_member(p_room_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog
as $$
  select auth.uid() is not null
    and exists (
      select 1
      from public.room_players rp
      where rp.room_id = p_room_id
        and rp.user_id = auth.uid()
    );
$$;

revoke all on function private.is_room_member(uuid) from public, anon;
grant execute on function private.is_room_member(uuid) to authenticated;

drop policy if exists "authenticated users can view waiting rooms and hosts can view their rooms" on public.game_rooms;
create policy "room participants can view their room state"
on public.game_rooms
for select
to authenticated
using (
  status = 'waiting'
  or host_user_id = (select auth.uid())
  or (select private.is_room_member(id))
);
