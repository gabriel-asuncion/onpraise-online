create or replace function public.can_access_song_for_user(
  p_song_id uuid,
  p_team_id uuid,
  p_visibility_scope text,
  p_approval_status text,
  p_created_by uuid
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_role text;
begin
  if v_user_id is null then
    return false;
  end if;

  select role
  into v_role
  from public.profiles
  where id = v_user_id;

  if p_visibility_scope = 'global' then
    return true;
  end if;

  if coalesce(v_role, '') in ('admin', 'moderator') then
    return true;
  end if;

  if p_created_by = v_user_id then
    return true;
  end if;

  if p_visibility_scope = 'workspace'
    and (
      exists (
        select 1
        from public.song_workspace_access as assignment
        where assignment.song_id = p_song_id
          and public.is_song_workspace_member(v_user_id, assignment.team_id)
      )
      or (
        not exists (
          select 1
          from public.song_workspace_access as assignment
          where assignment.song_id = p_song_id
        )
        and public.is_song_workspace_member(v_user_id, p_team_id)
      )
    )
  then
    return true;
  end if;

  return exists (
    select 1
    from public.setlist_songs as setlist_song
    join public.setlists as setlist
      on setlist.id = setlist_song.setlist_id
    left join public.events as event
      on event.id = setlist.event_id
    where setlist_song.song_id = p_song_id
      and (
        public.is_song_workspace_member(v_user_id, setlist.team_id)
        or public.is_song_workspace_member(v_user_id, event.team_id)
        or exists (
          select 1
          from public.event_rosters as roster
          where roster.event_id = event.id
            and roster.user_id = v_user_id
        )
      )
  );
end;
$function$;

revoke all on function public.can_access_song_for_user(uuid, uuid, text, text, uuid) from public;
revoke all on function public.can_access_song_for_user(uuid, uuid, text, text, uuid) from anon;
grant execute on function public.can_access_song_for_user(uuid, uuid, text, text, uuid) to authenticated;

alter table public.setlist_songs replica identity full;
alter table public.songs replica identity full;
alter table public.song_sections replica identity full;

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'setlist_songs'
  ) then
    alter publication supabase_realtime add table public.setlist_songs;
  end if;

  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'songs'
  ) then
    alter publication supabase_realtime add table public.songs;
  end if;

  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'song_sections'
  ) then
    alter publication supabase_realtime add table public.song_sections;
  end if;
end;
$$;
