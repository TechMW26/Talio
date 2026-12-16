"""Fixed cross-platform input operations. No generated code or shell execution."""
import ctypes
import json
import os
import re
import subprocess
import sys
import time


def run(args):
    return subprocess.run(args, check=True, capture_output=True, text=True, timeout=8).stdout.strip()


def status():
    if sys.platform == "win32":
        import psutil
        user = ctypes.windll.user32
        user.OpenInputDesktop.restype = ctypes.c_void_p
        user.SwitchDesktop.argtypes = [ctypes.c_void_p]
        user.CloseDesktop.argtypes = [ctypes.c_void_p]
        user.GetForegroundWindow.restype = ctypes.c_void_p
        user.GetWindowThreadProcessId.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_ulong)]
        try:
            ctypes.windll.shcore.SetProcessDpiAwareness(2)
        except (AttributeError, OSError):
            pass
        desktop = user.OpenInputDesktop(0, False, 0x0100)
        if not desktop:
            return {"success": False, "message": "Unlock Windows before using desktop controls."}
        try:
            if not user.SwitchDesktop(desktop):
                return {"success": False, "message": "Unlock Windows before using desktop controls."}
        finally:
            user.CloseDesktop(desktop)
        handle = user.GetForegroundWindow()
        pid = ctypes.c_ulong()
        user.GetWindowThreadProcessId(handle, ctypes.byref(pid))
        from ctypes import wintypes
        rect = wintypes.RECT()
        user.GetWindowRect.argtypes = [ctypes.c_void_p, ctypes.POINTER(wintypes.RECT)]
        user.GetWindowRect(handle, ctypes.byref(rect))
        # Let Electron map physical coordinates across mixed-DPI monitors.
        return {"success": True, "pid": pid.value, "app": psutil.Process(pid.value).name(), "windowId": str(handle), "frame": {"x":rect.left, "y":rect.top, "width":rect.right-rect.left, "height":rect.bottom-rect.top}, "physicalCenter": {"x": (rect.left + rect.right) // 2, "y": (rect.top + rect.bottom) // 2}}
    if sys.platform == "linux":
        if os.environ.get("XDG_SESSION_TYPE") == "wayland" or not os.environ.get("DISPLAY"):
            return {"success": False, "message": "Desktop controls currently require a Linux X11 session. Wayland blocks this input method."}
        locked = run(["loginctl", "show-session", os.environ.get("XDG_SESSION_ID", "self"), "-p", "LockedHint", "--value"])
        if locked != "no":
            return {"success": False, "message": "Unlock the Linux session before using desktop controls."}
        active = run(["xprop", "-root", "_NET_ACTIVE_WINDOW"]).split()[-1]
        if not re.fullmatch(r"0x[0-9a-fA-F]+", active) or int(active, 16) == 0:
            raise ValueError("No foreground window")
        pid = int(run(["xprop", "-id", active, "_NET_WM_PID"]).split()[-1])
        import psutil
        result = {"success": True, "pid": pid, "app": psutil.Process(pid).name(), "windowId": active}
        for line in run(['wmctrl', '-lG']).splitlines():
            fields = line.split(None, 7)
            if len(fields) >= 6 and int(fields[0], 16) == int(active, 16):
                x, y, width, height = map(int, fields[2:6])
                result.update(frame={"x":x,"y":y,"width":width,"height":height}, center={"x":x+width//2,"y":y+height//2})
                break
        return result
    raise ValueError("Unsupported platform")


def open_app(name):
    if not isinstance(name, str) or not 1 <= len(name) <= 80 or not all(c.isalnum() or c in " ._-" for c in name):
        raise ValueError("Invalid app name")
    if sys.platform == "win32":
        # Name is passed as environment data, never interpolated into PowerShell.
        script = r'''$n=$env:TALIO_TARGET_APP; $p=Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and ($_.ProcessName -ieq $n -or $_.MainWindowTitle -ieq $n) } | Select-Object -First 1; if($p){Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class MiraWindow { [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h, int n); }'; [MiraWindow]::ShowWindowAsync($p.MainWindowHandle,9) | Out-Null; $s=New-Object -ComObject WScript.Shell; if($s.AppActivate($p.Id)){exit 0}; exit 3}; $a=Get-StartApps | Where-Object {$_.Name -ieq $n} | Select-Object -First 1; if($a){Start-Process explorer.exe -ArgumentList ('shell:AppsFolder\'+$a.AppID);exit 0};exit 2'''
        result = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script], env={**os.environ, "TALIO_TARGET_APP": name}, capture_output=True, timeout=10)
        return {"success": result.returncode == 0, "notInstalled": result.returncode == 2}
    windows = run(["wmctrl", "-lx"])
    for line in windows.splitlines():
        fields = line.split(None, 4)
        if len(fields) >= 4 and any(name.casefold() == part.casefold() for part in fields[2].split(".")):
            run(["wmctrl", "-ia", fields[0]])
            return {"success": True}
    import configparser
    from pathlib import Path
    roots = [Path.home() / ".local/share/applications", Path("/usr/local/share/applications"), Path("/usr/share/applications")]
    for root in roots:
        for file in root.glob("*.desktop"):
            config = configparser.ConfigParser(interpolation=None, strict=False)
            try:
                config.read(file)
                entry = config["Desktop Entry"]
                if entry.get("Name", "").casefold() == name.casefold() and entry.get("Hidden", "false") != "true":
                    run(["gio", "launch", str(file)])
                    return {"success": True}
            except (configparser.Error, KeyError):
                continue
    return {"success": False, "notInstalled": True}


def control(value):
    probe = status()
    if not probe["success"] or value.get("type") == "status":
        return probe
    kind = value.get("type")
    if (("expectedPid" in value and value["expectedPid"] != probe.get("pid")) or
            ("expectedWindowId" in value and value["expectedWindowId"] != probe.get("windowId"))):
        return {"success": False, "notExecuted": True}
    if kind in ("prepare_window", "restore_window"):
        if sys.platform == "win32":
            from ctypes import wintypes
            user = ctypes.windll.user32
            class Placement(ctypes.Structure):
                _fields_ = [("length", wintypes.UINT), ("flags", wintypes.UINT), ("showCmd", wintypes.UINT), ("min", wintypes.POINT), ("max", wintypes.POINT), ("rect", wintypes.RECT)]
            handle = int(probe['windowId'] if kind == 'prepare_window' else value['state']['handle'])
            user.GetWindowPlacement.argtypes = [ctypes.c_void_p, ctypes.POINTER(Placement)]
            user.SetWindowPlacement.argtypes = [ctypes.c_void_p, ctypes.POINTER(Placement)]
            user.ShowWindow.argtypes = [ctypes.c_void_p, ctypes.c_int]
            placement = Placement(length=ctypes.sizeof(Placement))
            if not user.GetWindowPlacement(handle, ctypes.byref(placement)):
                return {"success": False}
            if kind == 'prepare_window':
                if placement.showCmd == 3:
                    return {"success": True}
                state = {"handle": str(handle), "pid": probe['pid'], "placement": list(bytes(placement))}
                user.ShowWindow(handle, 3)
                time.sleep(.15)
                return {"success": True, "state": state}
            pid = ctypes.c_ulong()
            user.GetWindowThreadProcessId(handle, ctypes.byref(pid))
            if pid.value == value['state']['pid'] and placement.showCmd == 3:
                original = Placement.from_buffer_copy(bytes(value['state']['placement']))
                user.SetWindowPlacement(handle, ctypes.byref(original))
            return {"success": True}
        handle = probe['windowId'] if kind == 'prepare_window' else value['state']['handle']
        states = run(['xprop', '-id', handle, '_NET_WM_STATE'])
        maximized = [axis for axis in ('vert', 'horz') if '_NET_WM_STATE_MAXIMIZED_' + axis.upper() in states]
        if kind == 'prepare_window':
            if '_NET_WM_STATE_FULLSCREEN' in states:
                return {"success": True}
            run(['wmctrl', '-ir', handle, '-b', 'add,maximized_vert,maximized_horz'])
            time.sleep(.15)
            return {"success": True, "state": {"handle":handle, "pid":probe['pid'], "maximized":maximized}}
        pid = int(run(['xprop', '-id', handle, '_NET_WM_PID']).split()[-1])
        if pid == value['state']['pid'] and len(maximized) == 2:
            remove = ['maximized_' + axis for axis in ('vert', 'horz') if axis not in value['state']['maximized']]
            if remove:
                run(['wmctrl', '-ir', handle, '-b', 'remove,' + ','.join(remove)])
        return {"success": True}
    if kind == "open_app":
        return open_app(value.get("name"))
    if kind == "lock":
        if sys.platform == "win32":
            if not ctypes.windll.user32.LockWorkStation():
                raise ValueError("Lock unavailable")
        else:
            run(["loginctl", "lock-session"])
        return {"success": True}
    import pyautogui
    pyautogui.FAILSAFE = True
    pyautogui.PAUSE = 0.08
    if kind == "click":
        x, y = value["x"], value["y"]
        if not isinstance(x, (int, float)) or not isinstance(y, (int, float)) or not pyautogui.onScreen(x, y):
            raise ValueError("Invalid click")
        pyautogui.moveTo(x, y, duration=0)
        pyautogui.click()
    elif kind == 'drag':
        points = [(value['x'], value['y']), (value['toX'], value['toY'])]
        if not all(pyautogui.onScreen(x, y) for x, y in points):
            raise ValueError('Drag must remain on the captured display')
        pyautogui.moveTo(*points[0], duration=.15)
        try:
            pyautogui.dragTo(*points[1], duration=.6)
        finally:
            pyautogui.mouseUp()
    elif kind == "type" and isinstance(value.get("text"), str) and len(value["text"]) <= 2000:
        if sys.platform == 'win32':
            # Unicode input preserves all clipboard formats, unlike text-only
            # clipboard backup/restore (which would discard copied images).
            from ctypes import wintypes
            class KeyboardInput(ctypes.Structure):
                _fields_ = [('wVk', wintypes.WORD), ('wScan', wintypes.WORD), ('dwFlags', wintypes.DWORD), ('time', wintypes.DWORD), ('dwExtraInfo', ctypes.c_size_t)]
            class InputUnion(ctypes.Union):
                _fields_ = [('ki', KeyboardInput), ('padding', ctypes.c_byte * (32 if ctypes.sizeof(ctypes.c_void_p) == 8 else 24))]
            class Input(ctypes.Structure):
                _fields_ = [('type', wintypes.DWORD), ('data', InputUnion)]
            units = value['text'].encode('utf-16-le')
            for offset in range(0, len(units), 2):
                unit = int.from_bytes(units[offset:offset+2], 'little')
                for flags in (0x0004, 0x0004 | 0x0002):
                    event = Input(type=1, data=InputUnion(ki=KeyboardInput(0, unit, flags, 0, 0)))
                    if ctypes.windll.user32.SendInput(1, ctypes.byref(event), ctypes.sizeof(event)) != 1:
                        raise ValueError('Windows rejected keyboard input')
            return {"success": True, "message": "Input delivered; verify the next screenshot."}
        import pyperclip
        targets = run(['xclip', '-selection', 'clipboard', '-t', 'TARGETS', '-o'])
        if any(item.startswith('image/') or item in ('text/html', 'text/uri-list') for item in targets.splitlines()):
            return {"success": False, "message": "Copy plain text first; desktop typing will not overwrite your rich clipboard content."}
        previous = pyperclip.paste()
        pyperclip.copy(value["text"])
        pyautogui.hotkey("ctrl", "v")
        time.sleep(0.15)
        if pyperclip.paste() == value["text"]:
            pyperclip.copy(previous)
    elif kind == "key":
        modifier = "command" if sys.platform == "darwin" else "ctrl"
        keys = {
            "next_tab": ["ctrl", "tab"], "previous_tab": ["ctrl", "shift", "tab"],
            "zoom_in": [modifier, "="], "zoom_out": [modifier, "-"],
            "page_down": ["pagedown"], "page_up": ["pageup"],
            "select_all": [modifier, "a"], "find": [modifier, "f"], "copy": [modifier, "c"],
            "paste": [modifier, "v"], "open_location": [modifier, "l"],
            "app_switch": ["command", "tab"] if sys.platform == "darwin" else ["alt", "tab"],
            "app_search": ["command", "space"] if sys.platform == "darwin" else ["win"],
            "browser_address": [modifier, "l"], "new_tab": [modifier, "t"],
            "close_tab": [modifier, "w"], "refresh": [modifier, "r"],
            "save": [modifier, "s"], "undo": [modifier, "z"],
            "redo": [modifier, "shift", "z"],
        }
        if value.get("key") in keys:
            pyautogui.hotkey(*keys[value["key"]])
        elif value.get("key") in ("space", "enter", "tab", "escape", "backspace", "up", "down", "left", "right"):
            pyautogui.press(value["key"])
        else:
            raise ValueError("Unsupported key")
    elif kind == "scroll" and type(value.get("amount")) is int and abs(value["amount"]) <= 10:
        pyautogui.scroll(-value["amount"])
    else:
        raise ValueError("Unsupported action")
    return {"success": True, "message": "Input delivered; verify the next screenshot."}


def main(serve=False):
    while True:
        line = sys.stdin.readline(10001)
        if not line:
            return
        try:
            if len(line) > 10000 or not line.endswith('\n'):
                return  # Never split an oversized action into multiple inputs.
            result = control(json.loads(line))
        except Exception:
            result = {"success": False, "message": "Desktop input is unavailable. Check session permissions and required desktop utilities."}
        print(json.dumps(result), flush=True)
        if not serve:
            return
