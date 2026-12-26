/**
 * The test of tinnox/media-tool-argument: each argument list the query reports in the planted
 * worker and API below, with where its data came from. The planted files mark each list as
 * reported or not, and Arguments.expected holds the same. They import no package, because
 * scripts/lib/workspace-deps.ts reads every tracked file: the worker's declare file-type's and
 * sharp's functions, which the query knows by name, and the API's runs on Node's own server.
 */

import javascript
import MediaToolArgument

from DataFlow::Node source, DataFlow::Node sink
where MediaToolArgumentFlow::flow(source, sink)
select sink,
  "from " + source.getLocation().getFile().getBaseName() + ":" + source.getLocation().getStartLine()
