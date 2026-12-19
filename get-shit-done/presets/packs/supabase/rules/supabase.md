---
paths:
  - "supabase/**"
---

# Supabase rules

These rules apply to the files under `supabase/`: migrations, functions, seeds and config.

## Schema and migrations

- Change the schema only through a migration: write it, apply it, reset the database, then run the tests against the reset database.
- Never edit a migration that has been applied anywhere. Add a new one with the next free timestamp.
- Never change a table in the dashboard or with ad-hoc SQL; the change would exist in one database only.
- A `SECURITY DEFINER` function pins its `search_path` and schema-qualifies every reference inside it.
- A migration that creates a function is proven only after the function runs: call each branch once against seeded rows.

## Row level security and grants

- Every table that holds user data enables row level security and has a policy for each operation the app performs. Row level security with no policy denies every row, which is the safe default.
- Every new table, view and function revokes all privileges from PUBLIC and from the API roles, then grants only the named role.
- The anon key is public. Grant `anon` and `authenticated` only the EXECUTE or write rights a named feature needs; grant nothing else.
- The service key stays on the server. It never reaches a client bundle, a log or a response.
- A test pins the privileges of each role, including PUBLIC execute on functions.

## Edge functions

- Validate every input for type, length and range before the first database or network call. An invalid input is a 400.
- Verify the caller's JWT on every route that needs an identity, and refuse when it is missing or wrong.
- A database or upstream error is logged on the server with a fixed code. The response carries a fixed message, never the database error text.
- Set a deadline on every outbound call. A timeout is an outage (503), not a success.
- A failure logs one fixed code on the server. It never logs a request body, a token or a key.

## Data

- Store time as `timestamptz` and compare it in UTC.
- Use `IS DISTINCT FROM` or `COALESCE` for any nullable comparison in a policy or a check.
- Write a unique index for each key a request must not duplicate, and handle the unique-violation code as a replay.
- A table or function the code uses is created by a committed migration. An object patched by hand in a local database is not evidence.
- A clean reset runs every migration in order from an empty database; a test that passes only on a long-lived database is a defect.
