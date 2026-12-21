/**
 * The flow behind tinnox/media-tool-argument (media-tool-argument.ql), kept here so its test
 * (test/media-tool-argument) holds the same configuration.
 */

import javascript

/** A node in the media worker's own source. */
predicate inWorker(DataFlow::Node node) {
  node.getLocation().getFile().getRelativePath().matches("apps/media-worker/src/%")
}

/** A call, in the worker, to a function `name`: by the call graph, or by the name it is called by. */
DataFlow::CallNode workerCall(string name) {
  inWorker(result) and
  (result.getACallee().getName() = name or result.getCalleeName() = name)
}

/** `call`, and the value an `await` of it gives. */
DataFlow::Node orAwaited(DataFlow::CallNode call) {
  result = call
  or
  exists(AwaitExpr await | await.getOperand().getUnderlyingValue() = call.asExpr() |
    result = await.flow()
  )
}

/**
 * What a parser in the worker read from a customer's file: a tool's output (runTool), the type
 * file-type detected, and the metadata sharp read.
 */
predicate fileMetadata(DataFlow::Node node) {
  exists(DataFlow::CallNode call |
    call = workerCall(["runTool", "fileTypeFromFile", "fileTypeFromBuffer", "fileTypeFromStream"])
    or
    inWorker(call) and call.(DataFlow::MethodCallNode).getMethodName() = "metadata"
  |
    node = orAwaited(call)
  )
}

/**
 * An upload as @fastify/multipart gives it: the file's part, with its name, type and fields, or
 * every part. CodeQL's Fastify model takes a request's params, query, body and headers only.
 */
predicate uploadPart(DataFlow::Node node) {
  exists(DataFlow::MethodCallNode call |
    call =
      any(Http::Servers::RequestSource request)
          .ref()
          .getAMethodCall(["file", "files", "parts", "saveRequestFiles"])
  |
    node = orAwaited(call)
  )
}

/** A program the worker's image runs on a customer's file, by its name or path. */
bindingset[command]
predicate mediaTool(string command) {
  command.regexpMatch("(.*/)?(ffprobe|ffmpeg|pdfinfo|pdftoppm)")
}

/** The worker's runTool: it starts only the image's parsers (apps/media-worker/src/tool.ts). */
DataFlow::Node runToolArguments() { result = workerCall("runTool").getArgument(1) }

module MediaToolArgumentConfig implements DataFlow::ConfigSig {
  predicate isSource(DataFlow::Node source) {
    source instanceof RemoteFlowSource or uploadPart(source) or fileMetadata(source)
  }

  predicate isSink(DataFlow::Node sink) {
    sink = runToolArguments()
    or
    exists(SystemCommandExecution run, string command |
      run.getACommandArgument().mayHaveStringValue(command) and mediaTool(command)
    |
      sink = run.getArgumentList()
    )
    or
    // The stock model of child_process sees `node:child_process` only where some file of the
    // database also imports the plain name, so its functions are named here too.
    exists(DataFlow::CallNode run, string command |
      run =
        DataFlow::moduleMember("child_process", ["spawn", "spawnSync", "execFile", "execFileSync"])
            .getACall() and
      run.getArgument(0).mayHaveStringValue(command) and
      mediaTool(command)
    |
      sink = run.getArgument(1)
    )
  }

  // A list given to runTool is reported there, not again at the spawn inside it.
  predicate isBarrierOut(DataFlow::Node node) { node = runToolArguments() }

  // A value anywhere in an argument list counts: in an option, an option's value or an input.
  predicate allowImplicitRead(DataFlow::Node node, DataFlow::ContentSet contents) {
    isSink(node) and contents = DataFlow::ContentSet::arrayElement()
  }

  predicate isAdditionalFlowStep(DataFlow::Node pred, DataFlow::Node succ) {
    TaintTracking::defaultTaintStep(pred, succ)
  }
}

/**
 * Data flow with the taint steps, not TaintTracking::Global: that also takes every value tested
 * against a fully anchored regular expression as safe (SanitizingRegExpTest), whether or not the
 * expression lets a leading `-` through.
 */
module MediaToolArgumentFlow = DataFlow::Global<MediaToolArgumentConfig>;
