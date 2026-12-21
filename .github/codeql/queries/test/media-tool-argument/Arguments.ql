/**
 * The test of tinnox/media-tool-argument: each argument list the query reports in the planted
 * worker and API below, with where its data came from. The planted files mark each list as
 * reported or not, and Arguments.expected holds the same.
 */

import javascript
import MediaToolArgument

from DataFlow::Node source, DataFlow::Node sink
where MediaToolArgumentFlow::flow(source, sink)
select sink,
  "from " + source.getLocation().getFile().getBaseName() + ":" + source.getLocation().getStartLine()
