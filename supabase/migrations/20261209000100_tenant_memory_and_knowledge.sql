-- CeCortex — Tenant memory and knowledge (docs/CONTEXT_MEMORY.md sections 3, 5 and 6)
-- Covers: durable memory facts with provenance, uploaded documents split into page chunks,
-- pgvector embeddings (Workers AI bge-base, 768 dims) and full-text search, and ranked
-- retrieval that is always confined to one tenant.
--
-- Tenant isolation rules:
-- 1. Every row carries tenant_id not null; child rows reference their parent through
--    (tenant_id, id), so a chunk or a superseding fact cannot point into another tenant.
-- 2. For signed-in users the tenant is private.current_tenant_id(): the active_tenant_id in
--    the JWT's app_metadata (writable only by the server), and only while the user is an
--    active member. RLS and the public search functions use it; no search function accepts a
--    tenant id from an authenticated caller.
-- 3. Server code running as service_role passes the tenant it resolved itself to the
--    *_service functions, which authenticated users cannot execute.
-- 4. There is deliberately no ANN (HNSW / IVFFlat) or GIN index: such an index spans every
--    tenant, so a lookup through it would be a cross-tenant index scan. Search is exact and
--    runs only over rows matching tenant_id through btree indexes. If a tenant outgrows
--    exact search, partition these tables by tenant and index each partition.

create schema if not exists extensions;
create extension if not exists vector with schema extensions;
-- Supabase already grants this; stated so the vector type and operators resolve for every role
-- that runs the search functions.
grant usage on schema extensions to authenticated, service_role;

-- ============================================================================
-- 1. Tables
-- ============================================================================

create table public.memory_facts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  subject text not null
    constraint memory_facts_subject_chk check (char_length(btrim(subject)) between 1 and 120),
  category text not null default 'note'
    constraint memory_facts_category_chk check (category ~ '^[a-z][a-z_]{0,39}$'),
  fact text not null
    constraint memory_facts_fact_chk check (char_length(btrim(fact)) between 1 and 1000),
  source text not null
    constraint memory_facts_source_chk
    check (source in ('user_said', 'assistant_inferred', 'document', 'event', 'seed')),
  source_ref text
    constraint memory_facts_source_ref_chk check (source_ref is null or char_length(source_ref) <= 200),
  created_by uuid references public.profiles(id) on delete set null,
  confirmations integer not null default 1
    constraint memory_facts_confirmations_chk check (confirmations >= 1),
  first_seen_at timestamptz not null default now(),
  last_confirmed_at timestamptz not null default now(),
  expires_at timestamptz,
  superseded_by uuid,
  embedding extensions.vector(768),
  embedding_model text
    constraint memory_facts_embedding_model_chk
    check (embedding_model is null or char_length(embedding_model) between 1 and 120),
  search tsvector generated always as (
    to_tsvector('english'::regconfig, subject || ' ' || category || ' ' || fact)
  ) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint memory_facts_tenant_id_uniq unique (tenant_id, id),
  constraint memory_facts_superseded_by_fk
    foreign key (tenant_id, superseded_by) references public.memory_facts (tenant_id, id)
    on delete set null (superseded_by),
  constraint memory_facts_not_self_superseded_chk check (superseded_by is null or superseded_by <> id),
  constraint memory_facts_embedding_pair_chk check ((embedding is null) = (embedding_model is null))
);

create index memory_facts_tenant_subject_idx on public.memory_facts (tenant_id, lower(subject));
create index memory_facts_tenant_confirmed_idx on public.memory_facts (tenant_id, last_confirmed_at desc);
create index memory_facts_tenant_superseded_idx on public.memory_facts (tenant_id, superseded_by);
create index memory_facts_created_by_idx on public.memory_facts (created_by);

create table public.knowledge_documents (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  title text not null
    constraint knowledge_documents_title_chk check (char_length(btrim(title)) between 1 and 200),
  mime_type text not null default 'text/plain'
    constraint knowledge_documents_mime_chk check (char_length(mime_type) between 1 and 120),
  page_count integer not null
    constraint knowledge_documents_page_count_chk check (page_count between 1 and 5000),
  content_hash text not null
    constraint knowledge_documents_hash_chk check (content_hash ~ '^[0-9a-f]{64}$'),
  uploaded_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint knowledge_documents_tenant_id_uniq unique (tenant_id, id),
  constraint knowledge_documents_tenant_hash_uniq unique (tenant_id, content_hash)
);

create index knowledge_documents_tenant_created_idx on public.knowledge_documents (tenant_id, created_at desc);
create index knowledge_documents_uploaded_by_idx on public.knowledge_documents (uploaded_by);

create table public.knowledge_chunks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  document_id uuid not null,
  chunk_index integer not null
    constraint knowledge_chunks_index_chk check (chunk_index >= 0),
  page_number integer not null
    constraint knowledge_chunks_page_chk check (page_number >= 1),
  heading text
    constraint knowledge_chunks_heading_chk check (heading is null or char_length(heading) <= 200),
  content text not null
    constraint knowledge_chunks_content_chk check (char_length(btrim(content)) between 1 and 8000),
  token_estimate integer not null
    constraint knowledge_chunks_tokens_chk check (token_estimate >= 1),
  embedding extensions.vector(768),
  embedding_model text
    constraint knowledge_chunks_embedding_model_chk
    check (embedding_model is null or char_length(embedding_model) between 1 and 120),
  search tsvector generated always as (
    to_tsvector('english'::regconfig, coalesce(heading, '') || ' ' || content)
  ) stored,
  created_at timestamptz not null default now(),
  constraint knowledge_chunks_document_fk
    foreign key (tenant_id, document_id) references public.knowledge_documents (tenant_id, id)
    on delete cascade,
  constraint knowledge_chunks_document_index_uniq unique (tenant_id, document_id, chunk_index),
  constraint knowledge_chunks_embedding_pair_chk check ((embedding is null) = (embedding_model is null))
);

create index knowledge_chunks_tenant_document_page_idx
  on public.knowledge_chunks (tenant_id, document_id, page_number);

-- ============================================================================
-- 2. Triggers
-- ============================================================================

create trigger memory_facts_touch_updated_at
  before update on public.memory_facts
  for each row execute function private.touch_updated_at();

create trigger knowledge_documents_touch_updated_at
  before update on public.knowledge_documents
  for each row execute function private.touch_updated_at();

-- ============================================================================
-- 3. Active tenant and ranked retrieval
-- ============================================================================

-- The tenant a signed-in request acts for. Taken from app_metadata, which users cannot
-- edit, and honoured only while the user is an active member of that tenant.
create or replace function private.current_tenant_id()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_raw text;
  v_tenant uuid;
begin
  v_raw := (select auth.jwt()) -> 'app_metadata' ->> 'active_tenant_id';
  if v_raw is null
     or v_raw !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return null;
  end if;
  v_tenant := v_raw::uuid;
  if not private.is_active_tenant_member(v_tenant) then
    return null;
  end if;
  return v_tenant;
end;
$$;

-- Hybrid ranking inside one tenant: cosine similarity and full-text rank, fused by
-- reciprocal rank (k = 60). Only rows that match the text query get a keyword rank. Security invoker, so RLS applies on top of the tenant filter.
create or replace function private.rank_memory_facts(
  p_tenant_id uuid,
  p_query_text text,
  p_query_embedding extensions.vector,
  p_subject text,
  p_limit integer,
  p_min_similarity double precision
)
returns table (
  id uuid,
  subject text,
  category text,
  fact text,
  source text,
  confirmations integer,
  last_confirmed_at timestamptz,
  vector_similarity double precision,
  text_rank real,
  score double precision
)
language sql
stable
security invoker
set search_path = ''
as $$
  with q as (
    -- Any query word may match (OR), so ranking rewards rows that share more of them.
    -- English config drops stop words such as "what" and "the" that would match every row.
    select nullif(
      replace(plainto_tsquery('english'::regconfig, coalesce(p_query_text, ''))::text, ' & ', ' | '),
      ''
    )::tsquery as tsq
  ),
  candidates as (
    select
      f.id, f.subject, f.category, f.fact, f.source, f.confirmations, f.last_confirmed_at,
      case
        when p_query_embedding is not null and f.embedding is not null
        then 1 - (f.embedding operator(extensions.<=>) p_query_embedding)
      end as vector_similarity,
      case when q.tsq is not null and f.search @@ q.tsq then ts_rank(f.search, q.tsq) end as text_rank
    from public.memory_facts f
    cross join q
    where p_tenant_id is not null
      and f.tenant_id = p_tenant_id
      and f.superseded_by is null
      and (f.expires_at is null or f.expires_at > now())
      and (p_subject is null or lower(f.subject) = lower(p_subject) or f.subject = 'General')
  ),
  ranked as (
    select
      c.*,
      case when c.vector_similarity >= p_min_similarity
        then rank() over (order by c.vector_similarity desc nulls last) end as vector_rank,
      case when c.text_rank > 0
        then rank() over (order by c.text_rank desc nulls last) end as keyword_rank
    from candidates c
  )
  select
    r.id, r.subject, r.category, r.fact, r.source, r.confirmations, r.last_confirmed_at,
    r.vector_similarity, r.text_rank,
    (coalesce(1.0 / (60 + r.vector_rank), 0) + coalesce(1.0 / (60 + r.keyword_rank), 0))::double precision as score
  from ranked r
  where r.vector_rank is not null or r.keyword_rank is not null
  order by score desc, r.last_confirmed_at desc, r.id
  limit least(greatest(coalesce(p_limit, 6), 1), 20);
$$;

create or replace function private.rank_knowledge_chunks(
  p_tenant_id uuid,
  p_query_text text,
  p_query_embedding extensions.vector,
  p_document_id uuid,
  p_limit integer,
  p_min_similarity double precision
)
returns table (
  id uuid,
  document_id uuid,
  document_title text,
  page_number integer,
  chunk_index integer,
  heading text,
  content text,
  token_estimate integer,
  vector_similarity double precision,
  text_rank real,
  score double precision
)
language sql
stable
security invoker
set search_path = ''
as $$
  with q as (
    -- Any query word may match (OR), so ranking rewards rows that share more of them.
    -- English config drops stop words such as "what" and "the" that would match every row.
    select nullif(
      replace(plainto_tsquery('english'::regconfig, coalesce(p_query_text, ''))::text, ' & ', ' | '),
      ''
    )::tsquery as tsq
  ),
  candidates as (
    select
      c.id, c.document_id, d.title as document_title, c.page_number, c.chunk_index, c.heading,
      c.content, c.token_estimate,
      case
        when p_query_embedding is not null and c.embedding is not null
        then 1 - (c.embedding operator(extensions.<=>) p_query_embedding)
      end as vector_similarity,
      case when q.tsq is not null and c.search @@ q.tsq then ts_rank(c.search, q.tsq) end as text_rank
    from public.knowledge_chunks c
    join public.knowledge_documents d
      on d.tenant_id = c.tenant_id and d.id = c.document_id
    cross join q
    where p_tenant_id is not null
      and c.tenant_id = p_tenant_id
      and (p_document_id is null or c.document_id = p_document_id)
  ),
  ranked as (
    select
      c.*,
      case when c.vector_similarity >= p_min_similarity
        then rank() over (order by c.vector_similarity desc nulls last) end as vector_rank,
      case when c.text_rank > 0
        then rank() over (order by c.text_rank desc nulls last) end as keyword_rank
    from candidates c
  )
  select
    r.id, r.document_id, r.document_title, r.page_number, r.chunk_index, r.heading, r.content,
    r.token_estimate, r.vector_similarity, r.text_rank,
    (coalesce(1.0 / (60 + r.vector_rank), 0) + coalesce(1.0 / (60 + r.keyword_rank), 0))::double precision as score
  from ranked r
  where r.vector_rank is not null or r.keyword_rank is not null
  order by score desc, r.document_id, r.chunk_index
  limit least(greatest(coalesce(p_limit, 3), 1), 10);
$$;

-- Signed-in callers: the tenant comes from private.current_tenant_id(), never an argument.
-- 0.5 is the minimum cosine similarity for a vector match to count (bge-base scale).
create or replace function public.match_memory_facts(
  p_query_text text,
  p_query_embedding extensions.vector default null,
  p_subject text default null,
  p_limit integer default 6
)
returns table (
  id uuid, subject text, category text, fact text, source text, confirmations integer,
  last_confirmed_at timestamptz, vector_similarity double precision, text_rank real,
  score double precision
)
language sql
stable
security invoker
set search_path = ''
as $$
  select * from private.rank_memory_facts(
    (select private.current_tenant_id()), p_query_text, p_query_embedding, p_subject, p_limit, 0.5
  );
$$;

create or replace function public.match_knowledge_chunks(
  p_query_text text,
  p_query_embedding extensions.vector default null,
  p_document_id uuid default null,
  p_limit integer default 3
)
returns table (
  id uuid, document_id uuid, document_title text, page_number integer, chunk_index integer,
  heading text, content text, token_estimate integer, vector_similarity double precision,
  text_rank real, score double precision
)
language sql
stable
security invoker
set search_path = ''
as $$
  select * from private.rank_knowledge_chunks(
    (select private.current_tenant_id()), p_query_text, p_query_embedding, p_document_id, p_limit, 0.5
  );
$$;

-- Trusted server code (service_role) passes the tenant it resolved from its own auth or
-- from the event row. Not executable by authenticated users.
create or replace function public.match_memory_facts_service(
  p_tenant_id uuid,
  p_query_text text,
  p_query_embedding extensions.vector default null,
  p_subject text default null,
  p_limit integer default 6
)
returns table (
  id uuid, subject text, category text, fact text, source text, confirmations integer,
  last_confirmed_at timestamptz, vector_similarity double precision, text_rank real,
  score double precision
)
language sql
stable
security invoker
set search_path = ''
as $$
  select * from private.rank_memory_facts(
    p_tenant_id, p_query_text, p_query_embedding, p_subject, p_limit, 0.5
  );
$$;

create or replace function public.match_knowledge_chunks_service(
  p_tenant_id uuid,
  p_query_text text,
  p_query_embedding extensions.vector default null,
  p_document_id uuid default null,
  p_limit integer default 3
)
returns table (
  id uuid, document_id uuid, document_title text, page_number integer, chunk_index integer,
  heading text, content text, token_estimate integer, vector_similarity double precision,
  text_rank real, score double precision
)
language sql
stable
security invoker
set search_path = ''
as $$
  select * from private.rank_knowledge_chunks(
    p_tenant_id, p_query_text, p_query_embedding, p_document_id, p_limit, 0.5
  );
$$;

revoke execute on function private.current_tenant_id() from public, anon;
revoke execute on function private.rank_memory_facts(uuid, text, extensions.vector, text, integer, double precision) from public, anon;
revoke execute on function private.rank_knowledge_chunks(uuid, text, extensions.vector, uuid, integer, double precision) from public, anon;
grant execute on function private.current_tenant_id() to authenticated, service_role;
-- Callable by authenticated only through the public wrappers; RLS still confines rows to
-- the caller's active tenant whatever tenant id reaches it.
grant execute on function private.rank_memory_facts(uuid, text, extensions.vector, text, integer, double precision) to authenticated, service_role;
grant execute on function private.rank_knowledge_chunks(uuid, text, extensions.vector, uuid, integer, double precision) to authenticated, service_role;

revoke execute on function public.match_memory_facts(text, extensions.vector, text, integer) from public, anon;
revoke execute on function public.match_knowledge_chunks(text, extensions.vector, uuid, integer) from public, anon;
grant execute on function public.match_memory_facts(text, extensions.vector, text, integer) to authenticated, service_role;
grant execute on function public.match_knowledge_chunks(text, extensions.vector, uuid, integer) to authenticated, service_role;

revoke execute on function public.match_memory_facts_service(uuid, text, extensions.vector, text, integer) from public, anon, authenticated;
revoke execute on function public.match_knowledge_chunks_service(uuid, text, extensions.vector, uuid, integer) from public, anon, authenticated;
grant execute on function public.match_memory_facts_service(uuid, text, extensions.vector, text, integer) to service_role;
grant execute on function public.match_knowledge_chunks_service(uuid, text, extensions.vector, uuid, integer) to service_role;

-- ============================================================================
-- 4. Least-Privilege Grants & Row-Level Security Policies
-- ============================================================================

revoke all on public.memory_facts, public.knowledge_documents, public.knowledge_chunks
from public, anon;

-- Members with memory:manage may curate memory from the app. The assistant's own writes go
-- through trusted server code as service_role after it has resolved the tenant from auth.
grant select, insert, update, delete on public.memory_facts to authenticated;
grant select, insert, update, delete on public.knowledge_documents to authenticated;
grant select, insert, update, delete on public.knowledge_chunks to authenticated;

grant all on public.memory_facts, public.knowledge_documents, public.knowledge_chunks
to service_role;

alter table public.memory_facts enable row level security;
alter table public.memory_facts force row level security;

alter table public.knowledge_documents enable row level security;
alter table public.knowledge_documents force row level security;

alter table public.knowledge_chunks enable row level security;
alter table public.knowledge_chunks force row level security;

-- memory_facts
create policy memory_facts_select_active_tenant on public.memory_facts
  for select
  to authenticated
  using (
    tenant_id = (select private.current_tenant_id())
    and (select private.has_tenant_permission(tenant_id, 'memory:read'))
  );

create policy memory_facts_insert_manage on public.memory_facts
  for insert
  to authenticated
  with check (
    tenant_id = (select private.current_tenant_id())
    and (select private.has_tenant_permission(tenant_id, 'memory:manage'))
  );

create policy memory_facts_update_manage on public.memory_facts
  for update
  to authenticated
  using (
    tenant_id = (select private.current_tenant_id())
    and (select private.has_tenant_permission(tenant_id, 'memory:manage'))
  )
  with check (
    tenant_id = (select private.current_tenant_id())
    and (select private.has_tenant_permission(tenant_id, 'memory:manage'))
  );

create policy memory_facts_delete_manage on public.memory_facts
  for delete
  to authenticated
  using (
    tenant_id = (select private.current_tenant_id())
    and (select private.has_tenant_permission(tenant_id, 'memory:manage'))
  );

-- knowledge_documents
create policy knowledge_documents_select_active_tenant on public.knowledge_documents
  for select
  to authenticated
  using (
    tenant_id = (select private.current_tenant_id())
    and (select private.has_tenant_permission(tenant_id, 'memory:read'))
  );

create policy knowledge_documents_insert_manage on public.knowledge_documents
  for insert
  to authenticated
  with check (
    tenant_id = (select private.current_tenant_id())
    and (select private.has_tenant_permission(tenant_id, 'memory:manage'))
  );

create policy knowledge_documents_update_manage on public.knowledge_documents
  for update
  to authenticated
  using (
    tenant_id = (select private.current_tenant_id())
    and (select private.has_tenant_permission(tenant_id, 'memory:manage'))
  )
  with check (
    tenant_id = (select private.current_tenant_id())
    and (select private.has_tenant_permission(tenant_id, 'memory:manage'))
  );

create policy knowledge_documents_delete_manage on public.knowledge_documents
  for delete
  to authenticated
  using (
    tenant_id = (select private.current_tenant_id())
    and (select private.has_tenant_permission(tenant_id, 'memory:manage'))
  );

-- knowledge_chunks
create policy knowledge_chunks_select_active_tenant on public.knowledge_chunks
  for select
  to authenticated
  using (
    tenant_id = (select private.current_tenant_id())
    and (select private.has_tenant_permission(tenant_id, 'memory:read'))
  );

create policy knowledge_chunks_insert_manage on public.knowledge_chunks
  for insert
  to authenticated
  with check (
    tenant_id = (select private.current_tenant_id())
    and (select private.has_tenant_permission(tenant_id, 'memory:manage'))
  );

create policy knowledge_chunks_update_manage on public.knowledge_chunks
  for update
  to authenticated
  using (
    tenant_id = (select private.current_tenant_id())
    and (select private.has_tenant_permission(tenant_id, 'memory:manage'))
  )
  with check (
    tenant_id = (select private.current_tenant_id())
    and (select private.has_tenant_permission(tenant_id, 'memory:manage'))
  );

create policy knowledge_chunks_delete_manage on public.knowledge_chunks
  for delete
  to authenticated
  using (
    tenant_id = (select private.current_tenant_id())
    and (select private.has_tenant_permission(tenant_id, 'memory:manage'))
  );
