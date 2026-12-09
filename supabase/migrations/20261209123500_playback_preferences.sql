alter table public.user_control_preferences
  add column if not exists playback_preferences jsonb not null default '{}'::jsonb;
