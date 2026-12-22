-- Keep privileged profile mutations in the non-exposed schema.
-- Public RPC wrappers run as invoker and call only narrowly scoped private functions.
create or replace function private.record_player_kill()
returns bigint
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_uid uuid := auth.uid();
  v_total bigint;
begin
  if v_uid is null then raise exception 'Player session required'; end if;
  update public.player_profiles p
    set total_kills = p.total_kills + 1, updated_at = now()
    where p.user_id = v_uid
    returning p.total_kills into v_total;
  if v_total is null then raise exception 'Player profile not found'; end if;
  return v_total;
end;
$$;

create or replace function private.register_player(p_username text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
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
  insert into public.player_profiles as p (user_id, username)
    values (v_uid, v_username)
    on conflict (user_id) do update
      set username = excluded.username, updated_at = now()
    returning p.* into v_profile;
  return jsonb_build_object(
    'user_id', v_profile.user_id,
    'username', v_profile.username,
    'total_kills', v_profile.total_kills
  );
end;
$$;

revoke all on function private.record_player_kill() from public, anon, authenticated;
revoke all on function private.register_player(text) from public, anon, authenticated;
grant execute on function private.record_player_kill() to authenticated;
grant execute on function private.register_player(text) to authenticated;

create or replace function public.record_player_kill()
returns bigint
language sql
security invoker
set search_path = pg_catalog, public, private
as $$ select private.record_player_kill(); $$;

create or replace function public.register_player(p_username text)
returns jsonb
language sql
security invoker
set search_path = pg_catalog, public, private
as $$ select private.register_player(p_username); $$;

revoke all on function public.record_player_kill() from public, anon, authenticated;
revoke all on function public.register_player(text) from public, anon, authenticated;
grant execute on function public.record_player_kill() to authenticated;
grant execute on function public.register_player(text) to authenticated;
