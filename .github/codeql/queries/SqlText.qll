/**
 * The flow behind tinnox/sql-text (sql-text.ql), kept here so its test (test/sql-text) holds the
 * same configuration. The stock js/sql-injection query takes pg's own query calls, inside
 * packages/db/src/tx.ts, and does not follow a handle's query to them: the handle calls through
 * the Statements interface, which CodeQL does not resolve. So a statement is taken where it is
 * handed to a handle.
 */

import javascript
import semmle.javascript.security.dataflow.SqlInjectionCustomizations

/** A statement given to a handle's query by name: OrgTx, OrgReadTx and the rest (packages/db/src/tx.ts). */
DataFlow::Node handleStatement() {
  exists(DataFlow::MethodCallNode call | call.getMethodName() = "query" |
    result = call.getArgument(0)
  )
}

/** The statement a query function of packages/db receives, however it was called: taken off its handle, bound, or applied. */
DataFlow::Node definedQueryText() {
  exists(DataFlow::ObjectLiteralNode handle, DataFlow::FunctionNode query |
    handle.getFile().getRelativePath().matches("packages/db/src/%") and
    query = handle.getAPropertySource("query")
  |
    result = query.getParameter(0)
  )
}

/** A handle's query as a function value: read off it (`const { query } = tx`), or bound. */
DataFlow::SourceNode queryFunction(DataFlow::TypeTracker t) {
  t.start() and
  exists(DataFlow::PropRead read | read.getPropertyName() = "query" |
    result = read or result = read.getAMethodCall("bind")
  )
  or
  exists(DataFlow::TypeTracker t2 | result = queryFunction(t2).track(t2, t))
}

/** The statement given to a query taken off its handle, wherever it is called, or to call and apply. */
DataFlow::Node takenOffStatement() {
  exists(DataFlow::SourceNode query | query = queryFunction(DataFlow::TypeTracker::end()) |
    result = query.getACall().getArgument(0)
    or
    result = query.getAMethodCall("call").getArgument(1)
    or
    result = query.getAMethodCall("apply").getArgument(1)
  )
}

module SqlTextConfig implements DataFlow::ConfigSig {
  predicate isSource(DataFlow::Node source) { source instanceof RemoteFlowSource }

  predicate isSink(DataFlow::Node sink) {
    sink = handleStatement() or
    sink = takenOffStatement() or
    sink = definedQueryText() or
    sink instanceof SqlInjection::Sink
  }

  // A statement is reported where it is handed over, not again inside packages/db.
  predicate isBarrierOut(DataFlow::Node node) {
    node = handleStatement() or node = takenOffStatement() or node = definedQueryText()
  }

  // A placeholder: `$` and the number it was given (sqlParameter).
  predicate isBarrier(DataFlow::Node node) {
    node = any(DataFlow::CallNode call | call.getCalleeName() = "sqlParameter")
  }

  // joinSql(parts, separator): every part is in the text it gives; and apply's argument list.
  predicate allowImplicitRead(DataFlow::Node node, DataFlow::ContentSet contents) {
    (
      node = any(DataFlow::CallNode call | call.getCalleeName() = "joinSql").getArgument(0)
      or
      isSink(node)
    ) and
    contents = DataFlow::ContentSet::arrayElement()
  }

  predicate isAdditionalFlowStep(DataFlow::Node pred, DataFlow::Node succ) {
    TaintTracking::defaultTaintStep(pred, succ)
    or
    // sql`...${part}...`: the part is in the text it gives.
    exists(TaggedTemplateExpr tagged | tagged.getTag().(VarAccess).getName() = "sql" |
      pred.asExpr() = tagged.getTemplate().getAnElement() and succ.asExpr() = tagged
    )
    or
    exists(DataFlow::CallNode call | call.getCalleeName() = "joinSql" |
      pred = call.getAnArgument() and succ = call
    )
  }
}

/**
 * Data flow with the taint steps, not TaintTracking::Global: that also takes every value tested
 * against a fully anchored regular expression as safe (SanitizingRegExpTest), and here no check
 * makes a value SQL text: a value is a parameter.
 */
module SqlTextFlow = DataFlow::Global<SqlTextConfig>;
