-- 0031: the Directory app (CMS-142; docs/portal-v2/directory-app-plan.md sections 6.2 and 10.1,
-- slice 2; decision Q3 b of its section 11). Every earlier file is unchanged.
--
-- app: a row of the ninth type, 'directory' (LIBRARY_APP_TYPES of packages/contracts/src/app.ts):
-- a titled table of up to three columns and 100 rows (DirectorySettingsSchema,
-- packages/contracts/src/directory.ts). Its rows are its settings, so 4 KB, which holds about 60
-- of them, is too little: a directory's settings may be up to 32 KB (Q3 b). Every other type
-- keeps 4 KB, and every type's settings are still an object.
--
--   - app_type_known lists 'directory' after the eight earlier types.
--   - app_settings_shape (0007) keeps the object test for every row and its 4,096 bytes for
--     every type but 'directory'.
--   - app_directory_settings_size, new, holds a directory to 32,768 bytes.
--
-- Both sizes are pg_column_size(settings): the bytes of the jsonb value as the check is given
-- it, which on INSERT and on an UPDATE of settings is the whole value, before any compression.
-- The contract refuses a directory first, by the bytes of its JSON text
-- (DIRECTORY_SETTINGS_MAX_BYTES, 30,720: 2 KiB under this limit, because jsonb is larger than
-- the text by at most about 1.3 KB at the contract's counts), so a directory the contract takes
-- never fails here; packages/db/test/migration-0031.integration.test.ts measures that margin.
--
-- The apps routes (apps/api/src/routes/apps.ts) already parse a directory, with AppContentSchema;
-- before 0031 the database refused the row they then wrote.
--
-- Grants: none new. tinnox_app's table-wide INSERT and SELECT on app and its UPDATE (settings)
-- (0007) cover the new type; type stays fixed for life (no UPDATE grant on it), so a row cannot
-- move between the two limits. tinnox_definer gets nothing, and no sec.* function is added or
-- changed. Row-level security: app's tenant policy is unchanged and stays forced.
--
-- Locks: ACCESS EXCLUSIVE on app until commit (DROP and ADD CONSTRAINT, in one ALTER TABLE). No
-- table is rewritten. app is read once to validate the three checks (a few dozen rows per
-- organisation), and jsonb_typeof(settings) fetches each row's settings from TOAST to do it, as
-- 0007's check did on every write; pg_column_size reads the stored size alone. Every existing
-- row passes: none is a directory, and each already met the 4,096 bytes it keeps. An API from
-- before 0031 never stores the type 'directory', so migrate, then start the new API; run it
-- while the API is idle.

ALTER TABLE public.app
  -- 0030's check, widened under its own name (twin: LIBRARY_APP_TYPES).
  DROP CONSTRAINT app_type_known,
  ADD CONSTRAINT app_type_known CHECK (
    type IN ('clock', 'date', 'countdown', 'ticker', 'qr', 'text', 'web', 'wayfinding', 'directory')
  ),
  -- 0007's check, with its size limit lifted for a directory only.
  DROP CONSTRAINT app_settings_shape,
  ADD CONSTRAINT app_settings_shape CHECK (
    jsonb_typeof(settings) = 'object'
    AND (type = 'directory' OR pg_column_size(settings) <= 4096)
  ),
  -- 32 KB. The contract's DIRECTORY_SETTINGS_MAX_BYTES (packages/contracts/src/directory.ts) is
  -- this number less 2,048, counted on the JSON text: change the two together.
  ADD CONSTRAINT app_directory_settings_size CHECK (
    type <> 'directory' OR pg_column_size(settings) <= 32768
  );
