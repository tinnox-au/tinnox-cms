/**
 * @name Player request to a destination the device was not configured with
 * @description The player supervisor asks only its configured API origin and file host
 *              (docs/linux-player-update-design.md, sections 4, 9 and 15). An address whose
 *              origin comes from a network answer, or from a request to the fetcher that did
 *              not pass its check, can send the device, and its token, elsewhere.
 * @kind path-problem
 * @problem.severity error
 * @security-severity 8.1
 * @precision high
 * @id tinnox/player-request-destination
 * @tags security
 *       external/cwe/cwe-918
 */

import javascript
import PlayerRequestDestination
import DestinationFlow::PathGraph

from DestinationFlow::PathNode source, DestinationFlow::PathNode sink
where DestinationFlow::flowPath(source, sink)
select sink.getNode(), source, sink,
  "This request's destination comes from $@, not from the device's configuration.",
  source.getNode(), "an answer or a request from outside"
