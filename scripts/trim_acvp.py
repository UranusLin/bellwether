#!/usr/bin/env python3
"""Trim NIST ACVP ML-DSA sigVer vectors to a small known-answer test file.

Keeps only the "external" signature interface with pure (not pre-hashed)
ML-DSA, the interface the Stellar host functions implement. For each parameter
set it keeps the two passing cases with the shortest messages and, for every
failure reason, the failing case with the shortest message. Secret keys are
dropped.

Usage:
    curl -sLO https://raw.githubusercontent.com/usnistgov/ACVP-Server/$COMMIT/gen-val/json-files/ML-DSA-sigVer-FIPS204/internalProjection.json
    python3 scripts/trim_acvp.py internalProjection.json $COMMIT \
        > contracts/verifier/tests/data/acvp-ml-dsa-sigver-pure.json
"""

import json
import sys

SOURCE = (
    "https://github.com/usnistgov/ACVP-Server/blob/{commit}/gen-val/json-files/"
    "ML-DSA-sigVer-FIPS204/internalProjection.json"
)


def trim(projection, commit):
    cases = []
    for group in projection["testGroups"]:
        if group["signatureInterface"] != "external" or group["preHash"] != "pure":
            continue
        tests = sorted(group["tests"], key=lambda t: len(t["message"]))
        passing = [t for t in tests if t["testPassed"]][:2]
        failing = {}
        for t in tests:
            if not t["testPassed"]:
                failing.setdefault(t["reason"], t)
        for t in passing + list(failing.values()):
            cases.append(
                {
                    "parameterSet": group["parameterSet"],
                    "tcId": t["tcId"],
                    "testPassed": t["testPassed"],
                    "reason": t["reason"],
                    "pk": t["pk"],
                    "message": t["message"],
                    "context": t["context"],
                    "signature": t["signature"],
                }
            )
    return {"source": SOURCE.format(commit=commit), "commit": commit, "tests": cases}


def main():
    path, commit = sys.argv[1], sys.argv[2]
    with open(path) as f:
        projection = json.load(f)
    json.dump(trim(projection, commit), sys.stdout, indent=1)
    sys.stdout.write("\n")


if __name__ == "__main__":
    main()
