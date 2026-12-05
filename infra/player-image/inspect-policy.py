# The kiosk's Chromium managed policy, from standard input: whether it is valid JSON (Chromium
# ignores a file that is not), then one line per policy, sorted. Run by inspect-image.sh.
import json
import sys

try:
    policy = json.load(sys.stdin)
except ValueError:
    print("Chromium policy: not valid JSON")
    sys.exit(0)
print("Chromium policy: valid JSON")
for key in sorted(policy):
    print("policy " + key + ": " + json.dumps(policy[key]))
