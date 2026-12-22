-- Restrict client mutation of multiplayer room state.
-- The client may change only status on game_rooms; all room identity,
-- host, mode, capacity, and timestamps remain database-controlled.
revoke update on table public.room_players from authenticated;

revoke update on table public.game_rooms from authenticated;
grant update (status) on table public.game_rooms to authenticated;

create or replace function public.guard_game_room_updates()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if new.id is distinct from old.id
     or new.room_code is distinct from old.room_code
     or new.mode is distinct from old.mode
     or new.host_user_id is distinct from old.host_user_id
     or new.max_players is distinct from old.max_players
     or new.region is distinct from old.region
     or new.created_at is distinct from old.created_at then
    raise exception 'Room identity and capacity fields cannot be changed';
  end if;

  if new.status is distinct from old.status then
    if old.status = 'waiting' and new.status not in ('starting', 'active', 'cancelled') then
      raise exception 'Invalid room status transition';
    elsif old.status = 'starting' and new.status not in ('active', 'cancelled') then
      raise exception 'Invalid room status transition';
    elsif old.status = 'active' and new.status not in ('finished', 'cancelled') then
      raise exception 'Invalid room status transition';
    elsif old.status in ('finished', 'cancelled') then
      raise exception 'Closed rooms cannot change status';
    end if;

    if new.status = 'active' and old.started_at is null then
      new.started_at := now();
    end if;
    if new.status in ('finished', 'cancelled') and old.finished_at is null then
      new.finished_at := now();
    end if;
  elsif new.started_at is distinct from old.started_at
     or new.finished_at is distinct from old.finished_at then
    raise exception 'Room timestamps are managed by the database';
  end if;

  return new;
end;
$$;

drop trigger if exists game_rooms_guard_updates on public.game_rooms;
create trigger game_rooms_guard_updates
before update on public.game_rooms
for each row execute function public.guard_game_room_updates();
