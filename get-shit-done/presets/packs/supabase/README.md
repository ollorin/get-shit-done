# Supabase stack rules

A rule pack for projects that use Supabase: schema, row level security, grants and edge functions.

- Install with `gsd-tools pack install supabase` from the project root.
- The pack copies `.claude/rules/supabase.md` only where that file is absent; a second install skips it.
- The rule file applies to files under `supabase/` (its `paths` frontmatter).
- It adds no settings and no hooks, so there is no `manual_settings` to apply.
- Edit the copied file in the project; a later install never overwrites it.
