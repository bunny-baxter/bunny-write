#!/usr/bin/env python3
"""Run JavaScript inside the running dev app and print what it reports.

Uses the debug-build hook in src/main.rs: the app watches the file named by
BUNNY_EVAL and runs it whenever it changes. The script runs inside an async
function with `report(value)` for sending results back and `sleep(ms)`;
`bunny` is the App instance. Reports go to the app's stderr, so this reads
them back from the dev log.

    BUNNY_EVAL=/tmp/eval.js npx tauri dev > /tmp/dev.log 2>&1 &
    tools/eval.py --log /tmp/dev.log --file /tmp/eval.js 'report(bunny.editor.text)'

Unlike tools/drive.py this works while the screen is locked, but it pokes
the app from inside rather than through real input.
"""

import argparse
import os
import sys
import time
import uuid

WRAPPER = """(async () => {
  const report = (x) => window.__TAURI_INTERNALS__.invoke("debug_report",
    { text: typeof x === "string" ? x : JSON.stringify(x) });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const bunny = window.bunny;
  try {
%s
  } catch (e) {
    await report("ERROR " + (e && e.stack || e));
  } finally {
    await report("__done__ %s");
  }
})();
"""


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("script", help="JavaScript, or @path to read it from a file")
    parser.add_argument("--file", default=os.environ.get("BUNNY_EVAL"), help="the BUNNY_EVAL file")
    parser.add_argument("--log", default=os.environ.get("BUNNY_LOG"), help="the dev log")
    parser.add_argument("--timeout", type=float, default=10)
    args = parser.parse_args()
    if not args.file or not args.log:
        sys.exit("need --file and --log (or BUNNY_EVAL and BUNNY_LOG)")

    script = args.script
    if script.startswith("@"):
        with open(script[1:]) as f:
            script = f.read()

    token = uuid.uuid4().hex[:8]
    start = os.path.getsize(args.log)
    with open(args.file, "w") as f:
        f.write(WRAPPER % (script, token))

    deadline = time.time() + args.timeout
    while time.time() < deadline:
        time.sleep(0.2)
        with open(args.log, errors="replace") as f:
            f.seek(start)
            lines = [l.rstrip("\n") for l in f if l.startswith("[report] ")]
        if any(l == f"[report] __done__ {token}" for l in lines):
            for line in lines:
                if line.startswith("[report] __done__"):
                    continue
                print(line[len("[report] "):])
            return
    sys.exit("timed out waiting for the script to finish; is the app running with BUNNY_EVAL?")


if __name__ == "__main__":
    main()
