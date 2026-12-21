/**
 * @name Upload data in a media tool's arguments
 * @description The media worker runs ffprobe, pdfinfo and pdftoppm on a customer's file with
 *              arguments it writes itself (apps/media-worker/src/inspect.ts and document.ts). An
 *              upload's name or fields, request data, or what a parser read from the file, put in
 *              a media tool's argument list, can become an option or another input: an argument
 *              array avoids the shell, not argument injection.
 * @kind path-problem
 * @problem.severity error
 * @security-severity 7.0
 * @precision high
 * @id tinnox/media-tool-argument
 * @tags security
 *       external/cwe/cwe-088
 */

import javascript
import MediaToolArgument
import MediaToolArgumentFlow::PathGraph

from MediaToolArgumentFlow::PathNode source, MediaToolArgumentFlow::PathNode sink
where MediaToolArgumentFlow::flowPath(source, sink)
select sink.getNode(), source, sink,
  "This media tool's argument list holds data from $@, not only the worker's own arguments.",
  source.getNode(), "an upload, a request or the customer's file"
