-- Deleting the latest value must not reactivate the value it corrected.
-- Only predecessors in the same tenant reference the deleted row.
alter table public.memory_facts
  drop constraint memory_facts_superseded_by_fk,
  add constraint memory_facts_superseded_by_fk
    foreign key (tenant_id, superseded_by) references public.memory_facts (tenant_id, id)
    on delete cascade;
