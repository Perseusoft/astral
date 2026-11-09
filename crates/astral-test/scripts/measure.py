"""Usage: python3 -I measure.py [--ndjson FILE] CMD ARGS...

Run a command, sample the RSS of its whole process tree every 50 ms,
and summarise the NDJSON it prints: wall time, time to run_start, per-test
durations and statuses, peak tree RSS and peak runner-only RSS."""
import json, subprocess, sys, time

def tree_rss(root):
    out = subprocess.run(["ps", "-A", "-o", "pid=,ppid=,rss="], capture_output=True, text=True).stdout
    kids, rss = {}, {}
    for line in out.splitlines():
        p, pp, r = line.split()
        kids.setdefault(int(pp), []).append(int(p))
        rss[int(p)] = int(r)
    total, stack = 0, [root]
    while stack:
        p = stack.pop()
        total += rss.get(p, 0)
        stack.extend(kids.get(p, []))
    return total, rss.get(root, 0)

argv = sys.argv[1:]
ndjson = None
if argv[:1] == ["--ndjson"]:
    ndjson, argv = argv[1], argv[2:]
t0 = time.time()
proc = subprocess.Popen(argv, stdout=subprocess.PIPE, text=True)
peak_tree = peak_self = 0
lines = []
import threading
def reader():
    for l in proc.stdout:
        lines.append((time.time() - t0, l))
th = threading.Thread(target=reader); th.start()
while proc.poll() is None:
    t, s = tree_rss(proc.pid)
    peak_tree, peak_self = max(peak_tree, t), max(peak_self, s)
    time.sleep(0.05)
th.join()
wall = time.time() - t0
if ndjson:
    with open(ndjson, "w") as f:
        f.writelines(l for _, l in lines)
events = []
for at, l in lines:
    try:
        events.append((at, json.loads(l)))
    except ValueError:
        pass
start = next((at for at, e in events if e.get("type") == "run_start"), None)
eng = next((e["engine"] for _, e in events if e.get("type") == "run_start"), {})
print(f"exit={proc.returncode} wall={wall:.2f}s run_start_at={start and round(start, 2)}s engine={eng.get('kind')} {eng.get('product')} engine_start_ms={eng.get('startMs')}")
print(f"peak_rss_tree={peak_tree/1024:.0f}MB peak_rss_runner={peak_self/1024:.0f}MB")
for _, e in events:
    if e.get("type") == "test_end":
        f = e.get("failure") or {}
        print(f"  {e['testId']:<24} {e['status']:<8} {e['durationMs']:>6} ms  {f.get('kind','')}")
    if e.get("type") == "run_end":
        print("  totals", e["totals"], "exitCode", e["exitCode"])
