/**
 * The flow behind tinnox/storage-path (storage-path.ql), kept here so its test (test/storage-path)
 * holds the same configuration.
 *
 * Taint tracking with CodeQL's own sanitizers, unlike the other TINNOX queries: for a storage path
 * a check of the whole name against a fixed pattern (a UUID, a SHA-256) is the validation the
 * storage code does, and what the query must not report.
 */

import javascript
import PlayerRequestDestination
import MediaToolArgument

/**
 * A key given to the API's object storage (packages/storage/src/storage.ts), by the receiver's
 * name: ctx.storage, this.#storage. Keys are generated (newObjectKey) or read from a row.
 */
DataFlow::Node objectKey() {
  exists(DataFlow::MethodCallNode call, DataFlow::PropRead storage |
    call.getMethodName() = ["put", "putFile", "stat", "openRead", "delete"] and
    storage = call.getReceiver().getALocalSource() and
    storage.getPropertyName() = ["storage", "#storage"]
  |
    result = call.getArgument(0)
  )
}

/**
 * A path given to fs or fs/promises: the first argument, and the second of a call that names two.
 * The stock model of fs sees `node:fs` only where some file of the database also imports the
 * plain name, so its functions are named here too.
 */
DataFlow::Node fsPath() {
  exists(DataFlow::CallNode call, string name |
    call = DataFlow::moduleMember(["fs", "fs/promises"], name).getACall()
  |
    result = call.getArgument(0)
    or
    name =
      [
        "rename", "renameSync", "link", "linkSync", "copyFile", "copyFileSync", "symlink",
        "symlinkSync", "cp", "cpSync"
      ] and
    result = call.getArgument(1)
  )
}

/**
 * A request the supervisor's own server routed (LocalRequest of server.ts): its params, query and
 * headers, which CodeQL does not follow from the socket through the route table.
 */
predicate routedRequest(DataFlow::PropRead read) {
  inSupervisor(read) and
  read.getPropertyName() = ["params", "query", "headers"] and
  read.getBase().asExpr().(VarAccess).getName() = "request"
}

module StoragePathConfig implements DataFlow::ConfigSig {
  // Request data, an upload's parts (MediaToolArgument.qll), the updater's network answers
  // (PlayerRequestDestination.qll) and the supervisor's routed requests.
  predicate isSource(DataFlow::Node source) {
    source instanceof RemoteFlowSource or
    uploadPart(source) or
    networkAnswer(source) or
    routedRequest(source)
  }

  predicate isSink(DataFlow::Node sink) {
    sink = objectKey() or sink = fsPath() or sink = any(FileSystemAccess access).getAPathArgument()
  }

  // A key is reported where it is given to the storage, not again inside it.
  predicate isBarrierOut(DataFlow::Node node) { node = objectKey() }
}

module StoragePathFlow = TaintTracking::Global<StoragePathConfig>;
