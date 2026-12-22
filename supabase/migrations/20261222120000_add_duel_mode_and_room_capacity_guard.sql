alter table public.game_rooms drop constraint if exists game_rooms_mode_check;
alter table public.game_rooms add constraint game_rooms_mode_check check (mode in ('survival','battle_royale','duel'));
alter table public.matches drop constraint if exists matches_mode_check;
alter table public.matches add constraint matches_mode_check check (mode in ('survival','battle_royale','duel'));

create or replace function public.enforce_room_capacity()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_capacity smallint;
  v_status text;
  v_count integer;
begin
  perform pg_advisory_xact_lock(hashtext(new.room_id::text));
  select max_players, status into v_capacity, v_status
  from public.game_rooms where id = new.room_id for update;
  if v_capacity is null or v_status <> 'waiting' then
    raise exception 'Room is no longer accepting players';
  end if;
  select count(*) into v_count from public.room_players where room_id = new.room_id;
  if v_count >= v_capacity then raise exception 'Room is full'; end if;
  return new;
end;
$$;

drop trigger if exists room_players_capacity_guard on public.room_players;
create trigger room_players_capacity_guard
before insert on public.room_players
for each row execute function public.enforce_room_capacity();

create or replace function public.mark_room_ready_after_join()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_capacity smallint;
  v_count integer;
begin
  select max_players into v_capacity from public.game_rooms where id = new.room_id;
  select count(*) into v_count from public.room_players where room_id = new.room_id;
  if v_count = v_capacity then
    update public.game_rooms set status = 'starting' where id = new.room_id and status = 'waiting';
  end if;
  return new;
end;
$$;

drop trigger if exists room_players_ready_after_join on public.room_players;
create trigger room_players_ready_after_join
after insert on public.room_players
for each row execute function public.mark_room_ready_after_join();