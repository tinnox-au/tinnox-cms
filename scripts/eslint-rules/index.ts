// The repository's own ESLint rules (adoption plan section 3.4, D16): one file per rule, each
// built with createRule and tested with ESLint's RuleTester in <rule>.test.ts beside it.
// eslint.config.js loads this file with `await import()`, after it has checked that this Node
// runs TypeScript files; index.test.ts fails when a rule file is missing here, has no test, or
// is enabled in no block of eslint.config.js.
import type { ESLint, Rule } from 'eslint';
import exchangeFiles from './exchange-files.ts';
import noLegacyTransaction from './no-legacy-transaction.ts';
import noNestedTransaction from './no-nested-transaction.ts';
import noQueryOffTransaction from './no-query-off-transaction.ts';
import noReadInEffect from './no-read-in-effect.ts';
import noWriteOutsideDraftSave from './no-write-outside-draft-save.ts';
import noRawAddress from './no-raw-address.ts';
import noRawAuditInsert from './no-raw-audit-insert.ts';
import noRawDialog from './no-raw-dialog.ts';
import sqlFragments from './sql-fragments.ts';
import writeErrorNotice from './write-error-notice.ts';

// Each rule under its file's name; eslint.config.js enables it as tinnox/<name>.
const rules: Record<string, Rule.RuleModule> = {
  'exchange-files': exchangeFiles,
  'no-legacy-transaction': noLegacyTransaction,
  'no-nested-transaction': noNestedTransaction,
  'no-query-off-transaction': noQueryOffTransaction,
  'no-read-in-effect': noReadInEffect,
  'no-raw-address': noRawAddress,
  'no-raw-audit-insert': noRawAuditInsert,
  'no-raw-dialog': noRawDialog,
  'no-write-outside-draft-save': noWriteOutsideDraftSave,
  'sql-fragments': sqlFragments,
  'write-error-notice': writeErrorNotice,
};

export default { meta: { name: 'tinnox' }, rules } satisfies ESLint.Plugin;
