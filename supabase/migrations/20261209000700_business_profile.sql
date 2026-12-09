-- Who Cece works for: the business's own description, what it uses her for, and the user's role.
--
-- Written by an admin when creating a paying customer's account, or by the business in
-- setup and settings. Sent to the model as quoted information, never as instructions.

alter table public.tenant_assistant_settings
  add column business_profile text not null default ''
    constraint tenant_assistant_business_profile_chk check (char_length(business_profile) <= 4000),
  add column assistant_purpose text not null default ''
    constraint tenant_assistant_purpose_chk check (char_length(assistant_purpose) <= 2000);

alter table public.profiles
  add column job_title text not null default ''
    constraint profiles_job_title_chk check (char_length(job_title) <= 120);
