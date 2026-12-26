#!/usr/bin/env python3
"""Writes one brief (goal, state, next step) per Herdr terminal that runs Claude Code.

  brief.py hook                      Claude Code Stop hook: reads the hook JSON on stdin,
                                     starts `settle` detached, returns at once.
  brief.py reset                     Claude Code SessionStart hook: removes the brief of the
                                     session this terminal showed before (/clear, a new start).
  brief.py settle <terminal> <transcript.jsonl>
                                     waits for the turn's last reply on disk, then writes the brief.
  brief.py make <terminal> <transcript.jsonl>
  brief.py backfill                  every live terminal, found through its claude pid.
  brief.py prune                     removes the briefs of terminals that are no longer live.

Briefs go to ~/.config/herdr-app/briefs/<terminal>.json; the briefing mod watches that folder.
"""
import glob
import json
import os
import re
import subprocess
import sys
import tempfile
import time
from datetime import datetime

HOME = os.path.expanduser("~")
OUT = os.path.join(os.environ.get("HERDR_APP_HOME") or os.path.join(HOME, ".config/herdr-app"), "briefs")
# The summarizer is itself a Claude Code run: its own Stop hook must not start another one.
GUARD = "HERDR_BRIEFING_CHILD"
NOT_FOR_CHILD = ("HC_TERMINAL_ID", "CLAUDE_CODE_PLUGIN_DIRS")
TURN_END = ("stop_hook_summary", "turn_duration")
SETTLE_SECONDS = 6
NOISE = re.compile(r"^\s*<(system-reminder|command-name|command-message|local-command|task-notification|hc |bash-)")

SYSTEM = """You write status briefs of coding-agent sessions for the person who runs many agents.
Reply with one JSON object and nothing else:
{"goal": "...", "state": "...", "next": "...", "owner": "you" | "agent" | "close", "pr": "..." | null}
- goal: what the person wants from this session, one sentence, at most 90 characters.
- state: what is true now (done, found, or blocked), at most 150 characters. Facts from the session only.
- next: the single next step, at most 90 characters, imperative.
- owner: "you" when the person must act or decide, "agent" when the agent still has work it can do
  alone, "close" when nothing is left to do.
- pr: the pull request number the session works on, digits only, or null.
Plain words. No markdown. Never invent a number, a name, or a result."""


def text_of(content):
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(b.get("text", "") for b in content if isinstance(b, dict) and b.get("type") == "text")
    return ""


def read_transcript(path):
    prompts, replies, cwd, branch, session, last, turn_ended = [], [], None, None, None, None, False
    with open(path, encoding="utf-8", errors="replace") as f:
        for line in f:
            try:
                row = json.loads(line)
            except ValueError:
                continue
            if row.get("isSidechain") or row.get("isMeta"):
                continue
            cwd = row.get("cwd") or cwd
            branch = row.get("gitBranch") or branch
            session = row.get("sessionId") or session
            kind = row.get("type")
            if kind == "system" and row.get("subtype") in TURN_END:
                turn_ended = True
            if kind not in ("user", "assistant"):
                continue
            turn_ended = False
            text = text_of((row.get("message") or {}).get("content")).strip()
            if not text:
                continue
            if kind == "user":
                if not NOISE.match(text):
                    prompts.append(text)
            else:
                replies.append(text)
            last = row.get("timestamp") or last
    return prompts, replies, cwd, branch, session, last, turn_ended


def read_settled(path):
    """The Stop hook runs before Claude Code writes the turn's last reply to the transcript.
    The rows in TURN_END come after that reply, so they show that it is on disk."""
    deadline = time.time() + SETTLE_SECONDS
    while True:
        rows = read_transcript(path)
        if rows[-1] or time.time() >= deadline:
            return rows
        time.sleep(0.2)


def millis(stamp):
    """When the session last spoke: the card's age is the work's, not the summary's."""
    try:
        return int(datetime.fromisoformat(stamp.replace("Z", "+00:00")).timestamp() * 1000)
    except (AttributeError, ValueError):
        return int(time.time() * 1000)


def digest(prompts, replies):
    parts = []
    if prompts:
        parts.append("FIRST REQUEST:\n" + prompts[0][:1200])
        for p in prompts[1:][-4:]:
            parts.append("LATER REQUEST:\n" + p[:700])
    for r in replies[-3:-1]:
        parts.append("EARLIER AGENT REPLY (end):\n" + r[-900:])
    if replies:
        parts.append("LAST AGENT REPLY:\n" + replies[-1][-3500:])
    return "\n\n".join(parts)


def summarize(text):
    env = {k: v for k, v in os.environ.items() if k not in NOT_FOR_CHILD}
    env[GUARD] = "1"
    # An empty folder and project-only settings: no user hooks, plugins or CLAUDE.md in this run.
    with tempfile.TemporaryDirectory() as empty:
        run = subprocess.run(
            ["claude", "-p", "--model", "haiku", "--no-session-persistence", "--tools", "",
             "--setting-sources", "project", "--system-prompt", SYSTEM, "--output-format", "json"],
            input=text, capture_output=True, text=True, timeout=150, cwd=empty, env=env)
    if run.returncode != 0:
        raise RuntimeError((run.stderr or run.stdout).strip()[:300] or f"claude exited {run.returncode}")
    result = json.loads(run.stdout).get("result", "")
    found = re.search(r"\{.*\}", result, re.S)
    if not found:
        raise RuntimeError("no JSON in the summary: " + result[:200])
    return json.loads(found.group(0))


def one_line(s, limit):
    s = " ".join(str(s or "").split())
    return s if len(s) <= limit else s[: limit - 1].rstrip() + "…"


def brief_path(terminal):
    return os.path.join(OUT, f"{terminal}.json")


def shows(terminal, transcript):
    """False when the terminal's claude process moved to another session (/clear) meanwhile."""
    try:
        now = transcript_of(terminal)
    except (OSError, ValueError):
        return True
    return now is None or os.path.realpath(now) == os.path.realpath(transcript)


def make(terminal, transcript, settle=False):
    read = read_settled if settle else read_transcript
    prompts, replies, cwd, branch, session, last, _ = read(transcript)
    brief = {"terminal": terminal, "session": session, "transcript": transcript, "cwd": cwd,
             "branch": branch, "turns": len(prompts), "at": millis(last)}
    if not prompts and not replies:
        return
    try:
        s = summarize(digest(prompts, replies))
        owner = s.get("owner") if s.get("owner") in ("you", "agent", "close") else "you"
        pr = re.sub(r"\D", "", str(s.get("pr") or "")) or None
        brief.update(goal=one_line(s.get("goal"), 110), state=one_line(s.get("state"), 180),
                     next=one_line(s.get("next"), 110), owner=owner, pr=pr, source="haiku")
    except Exception as e:  # the card still shows the raw text
        brief.update(goal=one_line(prompts[0] if prompts else "", 110),
                     state=one_line(replies[-1] if replies else "", 180),
                     next="", owner="you", pr=None, source="raw", error=one_line(e, 200))
    if settle and not shows(terminal, transcript):
        return
    os.makedirs(OUT, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=OUT, suffix=".tmp")
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(brief, f, ensure_ascii=False)
    os.replace(tmp, brief_path(terminal))
    return brief


def live_terminals():
    """The addresses of the live terminals on this machine, or None when hc cannot say."""
    try:
        got = subprocess.run(["hc", "ls"], capture_output=True, text=True, timeout=10)
        listed = json.loads(got.stdout)["terminals"]
    except (OSError, ValueError, KeyError, TypeError, subprocess.TimeoutExpired):
        return None
    if got.returncode != 0:
        return None
    return {t["address"] for t in listed if t.get("state") == "live" and "/" not in t.get("address", "/")}


def prune():
    """Removes the briefs of terminals that ended. Without an answer from hc, it removes nothing."""
    live = live_terminals()
    if live is None:
        return []
    removed = []
    for path in glob.glob(os.path.join(OUT, "*.json")):
        terminal = os.path.basename(path)[: -len(".json")]
        if terminal in live:
            continue
        try:
            os.remove(path)
            removed.append(terminal)
        except OSError:
            pass
    return removed


def hook():
    terminal = os.environ.get("HC_TERMINAL_ID")
    if not terminal or os.environ.get(GUARD):
        return
    try:
        event = json.load(sys.stdin)
    except ValueError:
        return
    transcript = event.get("transcript_path")
    if not transcript or not os.path.exists(transcript):
        return
    subprocess.Popen([sys.executable, os.path.abspath(__file__), "settle", terminal, transcript],
                     stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                     start_new_session=True)


def reset():
    terminal = os.environ.get("HC_TERMINAL_ID")
    if not terminal or os.environ.get(GUARD):
        return
    try:
        event = json.load(sys.stdin)
    except ValueError:
        return
    try:
        with open(brief_path(terminal), encoding="utf-8") as f:
            shown = json.load(f).get("session")
    except (OSError, ValueError):
        return
    if event.get("source") == "clear" or shown != event.get("session_id"):
        try:
            os.remove(brief_path(terminal))
        except OSError:
            pass


def transcript_of(terminal):
    """The transcript of the claude process in front of a terminal, through ~/.claude/sessions/<pid>.json."""
    got = subprocess.run(["hc", "get", terminal], capture_output=True, text=True)
    pid = (json.loads(got.stdout).get("foreground") or {}).get("pid")
    try:
        with open(os.path.join(HOME, ".claude/sessions", f"{pid}.json")) as f:
            session = json.load(f)["sessionId"]
    except (OSError, ValueError, KeyError):
        return None
    paths = glob.glob(os.path.join(HOME, ".claude/projects", "*", f"{session}.jsonl"))
    return paths[0] if paths else None


def backfill(only):
    listed = json.loads(subprocess.run(["hc", "ls"], capture_output=True, text=True).stdout)["terminals"]
    for t in listed:
        address = t["address"]
        if t.get("state") != "live" or "/" in address or (only and address not in only):
            continue
        transcript = transcript_of(address)
        if not transcript:
            print(f"{address}: no claude session found")
            continue
        brief = make(address, transcript)
        print(f"{address}: {brief['source'] if brief else 'empty transcript'}"
              + (f" ({brief['error']})" if brief and brief.get("error") else ""))


if __name__ == "__main__":
    mode = sys.argv[1] if len(sys.argv) > 1 else ""
    if mode == "hook":
        hook()
    elif mode == "reset":
        reset()
    elif mode in ("make", "settle") and len(sys.argv) == 4:
        make(sys.argv[2], sys.argv[3], settle=mode == "settle")
        if mode == "settle":
            prune()
    elif mode == "backfill":
        backfill(set(sys.argv[2:]))
        prune()
    elif mode == "prune":
        for terminal in prune():
            print(f"{terminal}: removed")
    else:
        sys.exit(__doc__)
