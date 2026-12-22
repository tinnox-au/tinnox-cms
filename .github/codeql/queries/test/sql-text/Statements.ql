/**
 * The test of tinnox/sql-text: each statement the query reports in the planted API below, with
 * where its request data came from. The planted files mark each statement as reported or not,
 * and Statements.expected holds the same. They import no package, because
 * scripts/lib/workspace-deps.ts reads every tracked file: the API runs on Node's own server, and
 * packages/db is a small copy of the handle and of sql.ts.
 */

import javascript
import SqlText

from DataFlow::Node source, DataFlow::Node sink
where SqlTextFlow::flow(source, sink)
select sink,
  "from " + source.getLocation().getFile().getBaseName() + ":" + source.getLocation().getStartLine()
