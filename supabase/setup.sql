-- LitterLog — configuration de la base Supabase (à exécuter UNE FOIS)
--
-- Où : tableau de bord Supabase > SQL Editor > New query > coller tout ce fichier > Run.
-- Ce script peut être relancé sans danger (il ne recrée pas ce qui existe déjà).
--
-- Principe : une seule table générique "records" contient tous les enregistrements de tous les
-- utilisateurs (portées, animaux, pesées, soins…). La sécurité par ligne (RLS) garantit que chaque
-- utilisateur ne voit et ne modifie QUE ses propres lignes. Les photos vont dans un bucket privé.

-- ---------- Table des enregistrements ----------
create table if not exists public.records (
  user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  store      text        not null,
  id         text        not null,
  data       jsonb,
  deleted    boolean     not null default false,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (user_id, store, id)
);

create index if not exists records_user_updated_idx on public.records (user_id, updated_at);

-- L'horodatage est toujours fixé par le serveur (jamais par l'application) : il sert de curseur de synchronisation
create or replace function public.records_touch()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

drop trigger if exists records_touch on public.records;
create trigger records_touch
  before insert or update on public.records
  for each row execute function public.records_touch();

-- ---------- Sécurité : chacun ne voit que ses lignes ----------
alter table public.records enable row level security;

drop policy if exists "records_own_rows" on public.records;
create policy "records_own_rows" on public.records
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ---------- Photos : bucket privé, un dossier par utilisateur ----------
insert into storage.buckets (id, name, public)
values ('photos', 'photos', false)
on conflict (id) do nothing;

drop policy if exists "photos_own_folder" on storage.objects;
create policy "photos_own_folder" on storage.objects
  for all
  to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
