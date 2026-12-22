-- Authorize private room Realtime channels only for authenticated members.
drop policy if exists "realstrike room members can receive realtime" on realtime.messages;
drop policy if exists "realstrike room members can send broadcasts" on realtime.messages;

create policy "realstrike room members can receive realtime"
on realtime.messages
for select
to authenticated
using (
  extension in ('broadcast', 'presence')
  and exists (
    select 1
    from public.room_players rp
    where rp.user_id = (select auth.uid())
      and rp.room_id = substring(
        realtime.topic()
        from '^room:([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$'
      )::uuid
  )
);

create policy "realstrike room members can send broadcasts"
on realtime.messages
for insert
to authenticated
with check (
  extension = 'broadcast'
  and exists (
    select 1
    from public.room_players rp
    where rp.user_id = (select auth.uid())
      and rp.room_id = substring(
        realtime.topic()
        from '^room:([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$'
      )::uuid
  )
);
