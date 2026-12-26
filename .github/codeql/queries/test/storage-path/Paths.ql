/**
 * The test of tinnox/storage-path: each storage path the query reports in the planted API and
 * supervisor below, with where its data came from. The planted files mark each path as reported
 * or not, and Paths.expected holds the same. They import no package, because
 * scripts/lib/workspace-deps.ts reads every tracked file: both run on Node's own server.
 */

import javascript
import StoragePath

from DataFlow::Node source, DataFlow::Node sink
where StoragePathFlow::flow(source, sink)
select sink,
  "from " + source.getLocation().getFile().getBaseName() + ":" + source.getLocation().getStartLine()
