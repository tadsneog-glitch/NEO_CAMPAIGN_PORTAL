-- Pin search_path on our functions (Supabase security advisor: function_search_path_mutable).
-- A fixed search_path stops a caller's session settings from redirecting the
-- unqualified names these functions use.
alter function public.profile_is_complete(profiles) set search_path = public;
alter function public.profiles_set_completed() set search_path = public;
alter function public.touch_updated_at() set search_path = public;
