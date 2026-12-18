"""Set up and start ws-scrcpy-plus. Double-click this file, or run: python start.py"""
import json
import os
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
RT = ROOT / "runtime"
HIDDEN = sys.stdout is None  # started with pythonw: no console window
NO_WINDOW = subprocess.CREATE_NO_WINDOW if HIDDEN else 0
if HIDDEN:
    (RT).mkdir(exist_ok=True)
    sys.stdout = sys.stderr = open(RT / "server.log", "w", encoding="utf-8", buffering=1)
LAN = True  # True: other devices on your network can open the site. False: this PC only.
PORT = 8001  # 8000 is used by the older ws-scrcpy-plus folder
URL = f"http://localhost:{PORT}"
NODE_URL = "https://nodejs.org/dist/v22.23.5/node-v22.23.5-win-x64.zip"
ADB_URL = "https://dl.google.com/android/repository/platform-tools-latest-windows.zip"


def first_existing(paths):
    for p in paths:
        if p and Path(p).is_file():
            return str(p)
    return None


def download(name, url):
    if HIDDEN:
        sys.exit(f"{name} was not found. Run 'python start.py' once to download it.")
    if input(f"{name} was not found. Download it into this folder? [y/N] ").strip().lower() != "y":
        sys.exit("Cancelled. Nothing was downloaded.")
    RT.mkdir(exist_ok=True)
    zip_path = RT / url.rsplit("/", 1)[-1]
    print(f"Downloading {name}...")
    urllib.request.urlretrieve(url, zip_path)
    with zipfile.ZipFile(zip_path) as z:
        z.extractall(RT)


def find_node():
    places = [
        shutil.which("node"),
        RT / "node" / "node.exe",
        RT / "node-v22.23.5-win-x64" / "node.exe",
    ]
    found = first_existing(places)
    if not found:
        download("Node.js 22", NODE_URL)
        found = first_existing(places)
    if not found:
        sys.exit("Node.js setup failed.")
    return found


def find_adb():
    local = os.environ.get("LOCALAPPDATA")
    places = [
        shutil.which("adb"),
        Path(local) / "Android" / "Sdk" / "platform-tools" / "adb.exe" if local else None,
        RT / "platform-tools" / "adb.exe",
    ]
    found = first_existing(places)
    if not found:
        download("Android platform-tools", ADB_URL)
        found = first_existing(places)
    if not found:
        sys.exit("adb setup failed.")
    return found


def is_running():
    with socket.socket() as s:
        s.settimeout(1)
        return s.connect_ex(("127.0.0.1", PORT)) == 0


def open_when_ready():
    for _ in range(30):
        if is_running():
            webbrowser.open(URL)
            return
        time.sleep(1)


def main():
    if is_running():
        print(f"ws-scrcpy-plus is already running. Opening {URL}")
        webbrowser.open(URL)
        return
    node = find_node()
    adb = find_adb()
    env = os.environ.copy()
    env["PATH"] = os.pathsep.join([str(Path(adb).parent), str(Path(node).parent), env.get("PATH", "")])
    env["WS_SCRCPY_HOST"] = "0.0.0.0" if LAN else "127.0.0.1"
    config = RT / "config.json"
    RT.mkdir(exist_ok=True)
    config.write_text(json.dumps({"server": [{"secure": False, "port": PORT}]}))
    env["WS_SCRCPY_CONFIG"] = str(config)
    subprocess.run([adb, "start-server"], env=env, creationflags=NO_WINDOW)
    subprocess.run([adb, "devices"], env=env, creationflags=NO_WINDOW, stdout=sys.stdout, stderr=sys.stdout)
    print(f"\nOpen {URL}\nKeep this window open. Press Ctrl+C to stop.\n")
    threading.Thread(target=open_when_ready, daemon=True).start()
    subprocess.run([node, str(ROOT / "app" / "index.js")], cwd=ROOT, env=env, creationflags=NO_WINDOW,
                   stdout=sys.stdout, stderr=sys.stdout)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
    except SystemExit as e:
        if e.code:
            print(e.code)
    except Exception as e:
        print(f"Error: {e}")
    if not HIDDEN:
        input("Press Enter to close...")
