/**
 * A small stand-in for MutationObserver, so page scripts that watch the chat can run
 * under Node. Set it as globalThis.MutationObserver before the page script runs.
 *
 * Nothing in the stub DOM reports its own changes. The test code that changes a node
 * reports it with StubMutationObserver.notify(). As in a browser, the observers of that
 * node that watch that kind of change get the records in a microtask.
 */
export class StubMutationObserver {
  /**
   * What each observer watches: {observer, target, options}.
   */
  static watching = [];

  /**
   * Create an observer.
   *
   * :param callback: Called with the records and the observer for each reported change.
   */
  constructor(callback) {
    this.callback = callback;
  }

  /**
   * Watch a node.
   *
   * :param target: The node.
   * :param options: What to watch, such as {childList: true} or {attributeFilter: [...]}.
   */
  observe(target, options = {}) {
    StubMutationObserver.watching.push({observer: this, target: target, options: options});
  }

  /**
   * Stop watching every node.
   */
  disconnect() {
    StubMutationObserver.watching = StubMutationObserver.watching.filter((entry) => entry.observer !== this);
  }

  /**
   * Report changes to a node, as a browser does after the change.
   *
   * :param target: The node that changed.
   * :param records: Its mutation records, such as {type: "childList", addedNodes,
   *   removedNodes} or {type: "attributes", attributeName}.
   * :return: A promise that resolves once the observers have been called.
   */
  static notify(target, records) {
    return new Promise((resolve) => {
      queueMicrotask(() => {
        for (const entry of StubMutationObserver.watching.filter((item) => item.target === target)) {
          const wanted = records.filter((record) => StubMutationObserver.wants(entry.options, record));
          if (wanted.length) {
            entry.observer.callback(wanted, entry.observer);
          }
        }
        resolve();
      });
    });
  }

  /**
   * Tell whether an observer's options cover a change.
   *
   * :param options: The options given to observe().
   * :param record: The mutation record.
   * :return: True when the observer watches that kind of change.
   */
  static wants(options, record) {
    if (record.type === "attributes") {
      const filter = options.attributeFilter;
      return Boolean(options.attributes || filter) && (!filter || filter.includes(record.attributeName));
    }
    return Boolean(options[record.type]);
  }
}
