#!/usr/bin/python3 -I
"""Sit in one meeting as a guest and record what the others say.

It runs on a bot's computer with its own display, its own throwaway browser profile, and no camera
or microphone. Everything about a meeting's page lives in the page script given with --page; the
sound is taken by meet_sound.js. The server reads status.json, collects the chunk-*.wav files, and
asks it to leave by creating the file "stop".
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import shutil
import signal
import struct
import subprocess
import sys
import time

RATE = 16_000
# status.json's final states. Anything else means the bot is still running.
FINAL = ("ended", "failed")


def arguments() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    for name in ("--dir", "--url", "--name", "--notice", "--page", "--sound"):
        parser.add_argument(name, required=True)
    parser.add_argument("--browser", default="lares-browser")
    parser.add_argument("--browser-arg", action="append", default=[])
    parser.add_argument("--lib", default="/usr/local/lib/lares")
    parser.add_argument("--chunk-seconds", type=float, default=30)
    parser.add_argument("--admit-seconds", type=float, default=600)
    parser.add_argument("--max-seconds", type=float, default=3 * 60 * 60)
    parser.add_argument("--alone-seconds", type=float, default=120)
    parser.add_argument("--page-seconds", type=float, default=90)
    # How long the server may stay silent before the bot leaves by itself.
    parser.add_argument("--orphan-seconds", type=float, default=600)
    return parser.parse_args()


class Recording:
    """Sound on disk in numbered WAV chunks, so a long call never sits in memory."""

    def __init__(self, directory: str, seconds: float) -> None:
        self.directory = directory
        self.size = int(seconds * RATE) * 2
        self.pending = bytearray()
        self.chunks = 0

    def add(self, pcm: bytes) -> None:
        self.pending.extend(pcm)
        while len(self.pending) >= self.size:
            self._write(bytes(self.pending[: self.size]))
            del self.pending[: self.size]

    def finish(self) -> None:
        if self.pending:
            self._write(bytes(self.pending))
            self.pending.clear()

    def _write(self, pcm: bytes) -> None:
        header = b"RIFF" + struct.pack("<I", 36 + len(pcm)) + b"WAVEfmt " + struct.pack(
            "<IHHIIHH", 16, 1, 1, RATE, RATE * 2, 2, 16) + b"data" + struct.pack("<I", len(pcm))
        path = os.path.join(self.directory, f"chunk-{self.chunks:05d}.wav")
        with open(path + ".part", "wb") as file:
            file.write(header + pcm)
        os.replace(path + ".part", path)
        self.chunks += 1


class Bot:
    def __init__(self, args: argparse.Namespace) -> None:
        self.args = args
        self.recording = Recording(args.dir, args.chunk_seconds)
        self.processes: list[subprocess.Popen] = []
        self.client = None
        self.session = ""
        self.state = "joining"
        self.stopping = False
        self.beat = 0

    # -- files ---------------------------------------------------------------

    def path(self, name: str) -> str:
        return os.path.join(self.args.dir, name)

    def report(self, state: str, reason: str | None = None) -> None:
        self.state = state
        self.beat += 1
        status = {"state": state, "reason": reason, "beat": self.beat, "chunks": self.recording.chunks}
        with open(self.path("status.part"), "w") as file:
            json.dump(status, file)
        os.replace(self.path("status.part"), self.path("status.json"))

    def asked_to_leave(self) -> bool:
        if self.stopping or os.path.exists(self.path("stop")):
            return True
        try:
            silent = time.time() - os.path.getmtime(self.path("alive"))
        except OSError:
            return False
        return silent > self.args.orphan_seconds

    # -- browser -------------------------------------------------------------

    def start(self) -> None:
        sys.path.insert(0, self.args.lib)
        import page_secrets

        display = next(n for n in range(90, 200) if not os.path.exists(f"/tmp/.X{n}-lock"))
        quiet = {"stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL}
        self.processes.append(subprocess.Popen(
            ["Xvfb", f":{display}", "-screen", "0", "1280x800x24", "-nolisten", "tcp"], **quiet))
        time.sleep(1)
        profile = self.path("profile")
        # English page wording, which the page script reads.
        env = dict(os.environ, DISPLAY=f":{display}", LANGUAGE="en_US", LARES_BROWSER_PROFILE=profile)
        port = 9221 + display
        self.processes.append(subprocess.Popen(
            [self.args.browser, f"--user-data-dir={profile}", f"--remote-debugging-port={port}",
             "--autoplay-policy=no-user-gesture-required", "--window-size=1280,800", "--no-first-run",
             "--disable-background-timer-throttling", *self.args.browser_arg, "about:blank"],
            env=env, **quiet))
        deadline = time.time() + 40
        while True:
            try:
                address = page_secrets.discover_ws_url(port)
                break
            except Exception:
                if time.time() > deadline:
                    raise
                time.sleep(0.25)
        self.client = page_secrets.CdpClient(address)
        self.client.connect()
        pages = []
        while not pages:
            pages = [t for t in self.call("Target.getTargets")["targetInfos"] if t["type"] == "page"]
            time.sleep(0.1)
        self.session = self.client.call(
            "Target.attachToTarget", {"targetId": pages[0]["targetId"], "flatten": True})["sessionId"]
        # The bot only listens: the browser itself refuses the camera and microphone.
        for name in ("microphone", "camera"):
            self.call("Browser.setPermission", {"permission": {"name": name}, "setting": "denied"})
        self.page_call("Page.enable")
        for script in (self.args.sound, self.args.page):
            with open(script) as file:
                self.page_call("Page.addScriptToEvaluateOnNewDocument", {"source": file.read()})
        self.page_call("Page.navigate", {"url": self.args.url})

    def call(self, method: str, params: dict | None = None) -> dict:
        return self.client.call(method, params or {})

    def page_call(self, method: str, params: dict | None = None) -> dict:
        return self.client.call(method, params or {}, session_id=self.session)

    def evaluate(self, expression: str):
        result = self.page_call("Runtime.evaluate", {"expression": expression, "returnByValue": True})
        return result.get("result", {}).get("value")

    def act(self, step: dict | None) -> None:
        if not step:
            return
        target = step.get("type") or step.get("click")
        if target:
            for kind in ("mousePressed", "mouseReleased"):
                self.page_call("Input.dispatchMouseEvent", {
                    "type": kind, "x": target["x"], "y": target["y"], "button": "left", "clickCount": 1})
        if "type" in step:
            self.evaluate("document.activeElement.select && document.activeElement.select()")
            self.page_call("Input.insertText", {"text": step["type"]["text"]})
        if step.get("enter"):
            for kind in ("keyDown", "keyUp"):
                self.page_call("Input.dispatchKeyEvent", {
                    "type": kind, "key": "Enter", "code": "Enter", "windowsVirtualKeyCode": 13,
                    **({"text": "\r"} if kind == "keyDown" else {})})

    def collect(self) -> None:
        data = self.evaluate("window.__laresSound ? window.__laresSound.take() : ''")
        if data:
            self.recording.add(base64.b64decode(data))

    def close(self) -> None:
        if self.client is not None:
            try:
                self.client.call("Browser.close", timeout_s=3)
            except Exception as error:
                print(f"browser close: {error}", file=sys.stderr)
            self.client.close()
        for process in reversed(self.processes):
            process.terminate()
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()
        shutil.rmtree(self.path("profile"), ignore_errors=True)

    # -- the call ------------------------------------------------------------

    def leave(self) -> None:
        if self.state == "joined":
            self.act(self.evaluate("__laresMeet.leave()"))
            time.sleep(1)

    def run(self) -> tuple[str, str | None]:
        """Returns the final state and why."""
        self.start()
        args = self.args
        started = time.time()
        asked_at = joined_at = alone_since = None
        unknown_since = started
        others_seen = False
        notice_steps = 0
        name = json.dumps(args.name)
        while True:
            time.sleep(1)
            now = time.time()
            if self.asked_to_leave():
                self.leave()
                return ("ended", "asked") if joined_at else ("failed", "cancelled")
            seen = self.evaluate(f"window.__laresMeet ? __laresMeet.read({name}) : {{state: 'loading'}}")
            state = (seen or {}).get("state", "loading")
            if joined_at:
                self.collect()
                if state in ("removed", "ended", "refused"):
                    return "ended", state
                if now - started >= args.max_seconds:
                    self.leave()
                    return "ended", "limit"
                if state == "joined":
                    unknown_since = now
                    people = seen.get("people")
                    others_seen = others_seen or (people or 0) > 1
                    alone_since = (alone_since or now) if people == 1 else None
                    # Someone who has not arrived yet is waited for as long as admission is.
                    patience = args.alone_seconds if others_seen else args.admit_seconds
                    if alone_since and now - alone_since >= patience:
                        self.leave()
                        return "ended", "alone"
                    if notice_steps >= 0:
                        step = self.evaluate(f"__laresMeet.chat({json.dumps(args.notice)})")
                        self.act(step)
                        notice_steps = -1 if not step or step.get("done") or notice_steps >= 5 else notice_steps + 1
                elif now - unknown_since >= args.page_seconds:
                    return "ended", "page"
                self.report("joined")
                continue
            if state == "joined":
                joined_at = unknown_since = now
                self.report("joined")
                continue
            if state in ("signin", "captcha", "refused"):
                return "failed", state
            if state == "removed":
                return "failed", "refused"
            if state == "ended":
                return "failed", "over"
            if asked_at or state == "waiting":
                asked_at = asked_at or now
                if now - asked_at >= args.admit_seconds:
                    return "failed", "admission"
                self.report("waiting" if state == "waiting" else "joining")
                continue
            if state == "lobby":
                self.act(seen)
                asked_at = now if seen.get("join") else None
                unknown_since = now
            elif now - unknown_since >= args.page_seconds:
                return "failed", "page"
            self.report("joining")


def main() -> int:
    args = arguments()
    # One recorder per meeting, whoever asks twice.
    try:
        os.mkdir(os.path.join(args.dir, "running"))
    except FileExistsError:
        return 0
    bot = Bot(args)
    signal.signal(signal.SIGTERM, lambda *_: setattr(bot, "stopping", True))
    bot.report("joining")
    state, reason = "failed", "join"
    try:
        state, reason = bot.run()
    except Exception as error:
        print(f"meeting bot stopped: {error!r}", file=sys.stderr)
        if bot.state == "joined":
            state, reason = "ended", "lost"
    finally:
        bot.close()
        bot.recording.finish()
        bot.report(state, reason)
    return 0


if __name__ == "__main__":
    sys.exit(main())
