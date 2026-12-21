/**
 * The flow behind tinnox/player-request-destination (player-request-destination.ql), kept here so
 * its test (test/player-request-destination) holds the same configuration.
 */

import javascript
import semmle.javascript.security.dataflow.RequestForgeryCustomizations

/** A node in the player supervisor's own source. */
predicate inSupervisor(DataFlow::Node node) {
  node.getLocation().getFile().getRelativePath().matches("apps/player-supervisor/src/%")
}

/** A call, in the supervisor, to its function `name`: by the call graph, or by the name it is called by. */
DataFlow::CallNode supervisorCall(string name) {
  inSupervisor(result) and
  (
    result.getACallee().getName() = name and
    result.getACallee().getFile().getRelativePath().matches("apps/player-supervisor/src/%")
    or
    result.getCalleeName() = name
  )
}

/** An answer from the network: the updater's GET (http.ts), and the body readBody reads from it. */
predicate networkAnswer(DataFlow::Node node) {
  exists(DataFlow::CallNode call | call = supervisorCall(["httpGet", "readBody"]) |
    node = call
    or
    exists(AwaitExpr await | await.getOperand().getUnderlyingValue() = call.asExpr() |
      node = await.flow()
    )
  )
}

module DestinationConfig implements DataFlow::ConfigSig {
  predicate isSource(DataFlow::Node source) {
    networkAnswer(source)
    or
    // A request to one of the supervisor's own servers: the sources of the stock
    // js/request-forgery query, and the request's headers, which the fetcher reads by a computed
    // name (`req.headers[URL_HEADER]`): the stock sources take a header only by a name written
    // in place.
    inSupervisor(source) and
    (
      source instanceof RequestForgery::Source
      or
      exists(NodeJSLib::RequestNode request, DataFlow::PropRead headers |
        headers.accesses(request, "headers")
      |
        source = headers or source = headers.getAPropertyRead()
      )
    )
  }

  predicate isSink(DataFlow::Node sink) {
    sink = supervisorCall("httpGet").getArgument(0)
    or
    exists(ClientRequest request | inSupervisor(request) |
      sink = request.getUrl() or sink = request.getHost()
    )
  }

  predicate isBarrier(DataFlow::Node node) {
    // The path under a configured base: urlUnder checks each segment, and that the address stays
    // under the base. The base itself is not a barrier: a base from an answer is the finding.
    node = supervisorCall("urlUnder").getArgument(1)
    or
    // The fetcher's check: an address under one of the two bases the image names (relay.ts).
    node = supervisorCall("targetOf")
  }

  // An address given to the updater's GET is reported there, not again at the fetch inside it.
  predicate isBarrierOut(DataFlow::Node node) { node = supervisorCall("httpGet").getArgument(0) }

  // CodeQL's taint steps, and `new URL(address)` as the stock js/request-forgery query takes it.
  predicate isAdditionalFlowStep(DataFlow::Node pred, DataFlow::Node succ) {
    TaintTracking::defaultTaintStep(pred, succ)
    or
    RequestForgery::isAdditionalRequestForgeryStep(pred, succ)
  }
}

/**
 * Data flow with the taint steps, not TaintTracking::Global: that also takes every value tested
 * against a fully anchored regular expression as safe (SanitizingRegExpTest), and the fetcher's
 * own ADDRESS test, which any printable address passes, would then count as the check. Here only
 * the two barriers above do.
 */
module DestinationFlow = DataFlow::Global<DestinationConfig>;
