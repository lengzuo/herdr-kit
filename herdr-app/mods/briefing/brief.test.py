"""Run: python3 ~/.config/herdr-app/mods/briefing/brief.test.py
Checks prune against a temporary briefs folder and a stand-in for hc. No brief of yours is touched."""
import importlib.util
import json
import os
import stat
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))


def load(home):
    os.environ["HERDR_APP_HOME"] = home
    spec = importlib.util.spec_from_file_location("brief", os.path.join(HERE, "brief.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def fake_hc(folder, body):
    path = os.path.join(folder, "hc")
    with open(path, "w") as f:
        f.write("#!/bin/sh\n" + body + "\n")
    os.chmod(path, os.stat(path).st_mode | stat.S_IEXEC)


def briefs(home, names):
    out = os.path.join(home, "briefs")
    os.makedirs(out, exist_ok=True)
    for name in os.listdir(out):
        os.remove(os.path.join(out, name))
    for name in names:
        with open(os.path.join(out, name), "w") as f:
            json.dump({"terminal": name.split(".")[0]}, f)
    return out


def left(out):
    return sorted(os.listdir(out))


with tempfile.TemporaryDirectory() as home, tempfile.TemporaryDirectory() as bin_dir:
    os.environ["PATH"] = bin_dir + os.pathsep + os.environ["PATH"]
    brief = load(home)
    listing = json.dumps({"terminals": [
        {"address": "t1", "state": "live"},
        {"address": "t2", "state": "finished"},
        {"address": "vps/t3", "state": "live"},
    ]})

    fake_hc(bin_dir, f"cat <<'JSON'\n{listing}\nJSON")
    out = briefs(home, ["t1.json", "t2.json", "t3.json", "t9.json", "half.tmp"])
    assert sorted(brief.prune()) == ["t2", "t3", "t9"], "ended, remote-only and unknown terminals go"
    assert left(out) == ["half.tmp", "t1.json"], left(out)
    assert brief.prune() == [], "a second run removes nothing"

    for name, body in [("hc fails", "exit 1"), ("hc prints no JSON", "echo oops"),
                       ("hc prints another shape", "echo '{}'"), ("hc fails with a listing", f"cat <<'JSON'\n{listing}\nJSON\nexit 2")]:
        fake_hc(bin_dir, body)
        out = briefs(home, ["t1.json", "t2.json"])
        assert brief.prune() == [], name
        assert left(out) == ["t1.json", "t2.json"], f"{name}: nothing is removed"

    os.remove(os.path.join(bin_dir, "hc"))
    os.environ["PATH"] = bin_dir
    out = briefs(home, ["t1.json"])
    assert brief.prune() == [] and left(out) == ["t1.json"], "no hc: nothing is removed"

with tempfile.TemporaryDirectory() as home, tempfile.TemporaryDirectory() as bin_dir:
    seen = os.path.join(bin_dir, "env")
    claude = os.path.join(bin_dir, "claude")
    with open(claude, "w") as f:
        f.write(f"#!/bin/sh\n/usr/bin/env > '{seen}'\necho '{{\"result\": \"{{}}\"}}'\n")
    os.chmod(claude, 0o755)
    os.environ.update(PATH=bin_dir, HC_TERMINAL_ID="t1", CLAUDE_CODE_PLUGIN_DIRS="/some/mod", KEPT="yes")
    assert load(home).summarize("text") == {}
    names = {line.split("=")[0] for line in open(seen)}
    assert not names & {"HC_TERMINAL_ID", "CLAUDE_CODE_PLUGIN_DIRS"}, "the summary run loads no mods and has no address"
    assert {"KEPT", "HERDR_BRIEFING_CHILD"} <= names

print("ok: prune, summary environment")
