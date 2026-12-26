/**
 * @name Request data in SQL text
 * @description A statement is text from the source; a value is a parameter (OTH-12,
 *              packages/db/src/sql.ts). Request data in the statement given to a handle's query,
 *              through a helper in another module, a forged SqlFragment or a query taken off its
 *              handle, is SQL injection.
 * @kind path-problem
 * @problem.severity error
 * @security-severity 8.8
 * @precision high
 * @id tinnox/sql-text
 * @tags security
 *       external/cwe/cwe-089
 */

import javascript
import SqlText
import SqlTextFlow::PathGraph

from SqlTextFlow::PathNode source, SqlTextFlow::PathNode sink
where SqlTextFlow::flowPath(source, sink)
select sink.getNode(), source, sink, "This statement holds $@, not only text from the source.",
  source.getNode(), "request data"
