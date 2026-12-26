/**
 * The test of tinnox/player-request-destination: each request the query reports in the planted
 * supervisor below, with where its destination came from. The planted files mark each request
 * as reported or not, and Destinations.expected holds the same.
 */

import javascript
import PlayerRequestDestination

from DataFlow::Node source, DataFlow::Node sink
where DestinationFlow::flow(source, sink)
select sink,
  "from " + source.getLocation().getFile().getBaseName() + ":" + source.getLocation().getStartLine()
