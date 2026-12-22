-- Scope leaderboard kill reports to an active room and apply per-player limits.
-- This reduces casual RPC abuse; authoritative hit validation still belongs on a game server.
create table if not exists private.player_kill_limits (
  user_id uuid not null references auth.users(id) on delete cascade,
  room_id uuid not null references public.game_rooms(id) on delete cascade,
  last_kill_at timestamptz not null,
  kills_recorded integer not null default 0 check (kills_recorded between 0 and 500),
  primary key (user_id, room_id)
);

alter table private.player_kill_limits enable row level security;
revoke all on table private.player_kill_limits from public, anon, authenticated;

drop function if exists public.record_player_kill();
drop function if exists private.record_player_kill();

create or replace function private.record_player_kill(p_room_id uuid)
returns bigint
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_uid uuid := auth.uid();
  v_total bigint;
  v_kill_count integer;
  v_now timestamptz := clock_timestamp();
begin
  if v_uid is null then raise exception 'Player session required'; end if;
  if p_room_id is null or not exists (
    select 1
    from public.room_players rp
    join public.game_rooms gr on gr.id = rp.room_id
    where rp.room_id = p_room_id
      and rp.user_id = v_uid
      and gr.status = 'active'
  ) then
    raise exception 'An active room membership is required to record a kill';
  end if;

  insert into private.player_kill_limits(user_id, room_id, last_kill_at, kills_recorded)
  values (v_uid, p_room_id, v_now, 1)
  on conflict (user_id, room_id) do update
    set last_kill_at = excluded.last_kill_at,
        kills_recorded = private.player_kill_limits.kills_recorded + 1
    where private.player_kill_limits.last_kill_at <= excluded.last_kill_at - interval '300 milliseconds'
      and private.player_kill_limits.kills_recorded < 500
  returning kills_recorded into v_kill_count;

  if v_kill_count is null then
    raise exception 'Kill report rate limit or room kill cap reached';
  end if;

  update public.player_profiles p
    set total_kills = p.total_kills + 1, updated_at = v_now
    where p.user_id = v_uid
    returning p.total_kills into v_total;
  if v_total is null then raise exception 'Player profile not found'; end if;
  return v_total;
end;
$$;

revoke all on function private.record_player_kill(uuid) from public, anon, authenticated;

create or replace function public.record_player_kill(p_room_id uuid)
returns bigint
language sql
security definer
set search_path = pg_catalog, public, private
as $$
  select private.record_player_kill(p_room_id);
$$;

revoke all on function public.record_player_kill(uuid) from public, anon;
grant execute on function public.record_player_kill(uuid) to authenticated;
