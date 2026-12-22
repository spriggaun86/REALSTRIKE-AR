-- Username-only player profiles and global kill leaderboard.
create table if not exists public.player_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  username text not null check (username ~ '^[A-Za-z0-9_]{3,16}$'),
  total_kills bigint not null default 0 check (total_kills >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists player_profiles_username_lower_uidx on public.player_profiles (lower(username));
create index if not exists player_profiles_leaderboard_idx on public.player_profiles (total_kills desc, username asc);
alter table public.player_profiles enable row level security;
revoke all on public.player_profiles from anon, authenticated;
grant select on public.player_profiles to anon, authenticated;
drop policy if exists "Players can read global leaderboard" on public.player_profiles;
create policy "Players can read global leaderboard" on public.player_profiles for select to anon, authenticated using (true);

create or replace function public.register_player(p_username text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_username text := btrim(p_username);
  v_profile public.player_profiles%rowtype;
begin
  if v_uid is null then raise exception 'Player session required'; end if;
  if v_username !~ '^[A-Za-z0-9_]{3,16}$' then
    raise exception 'Username must be 3-16 characters using letters, numbers or underscores';
  end if;
  insert into public.player_profiles as p (user_id, username) values (v_uid, v_username)
  on conflict (user_id) do update set username = excluded.username, updated_at = now()
  returning p.* into v_profile;
  return jsonb_build_object('user_id', v_profile.user_id, 'username', v_profile.username, 'total_kills', v_profile.total_kills);
end;
$$;

create or replace function public.record_player_kill()
returns bigint language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_total bigint;
begin
  if v_uid is null then raise exception 'Player session required'; end if;
  update public.player_profiles p set total_kills = p.total_kills + 1, updated_at = now()
  where p.user_id = v_uid returning p.total_kills into v_total;
  if v_total is null then raise exception 'Player profile not found'; end if;
  return v_total;
end;
$$;
revoke all on function public.register_player(text) from public, anon;
revoke all on function public.record_player_kill() from public, anon;
grant execute on function public.register_player(text) to authenticated;
grant execute on function public.record_player_kill() to authenticated;
