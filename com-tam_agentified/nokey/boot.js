// NoKey's drop-in installer. A page that loads it before its own scripts gets NoKey
// with default options before the agent runtime boots:
//   <script type="module" src="nokey/boot.js"></script>
// Module scripts run in document order, so window.fetch is wrapped before the runtime
// sends its first request. A site that gives NoKey options, such as its prime file or
// a mount for the status line, calls NoKey.install(options) from nokey.js instead:
// NoKey installs once, so whichever install runs first sets the options.
import { NoKey } from "./nokey.js";

NoKey.install();
