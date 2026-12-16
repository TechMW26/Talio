import AppKit
final class Fixture: NSObject, NSApplicationDelegate {
    var window: NSWindow!
    let field = NSTextField(frame: NSRect(x: 20, y: 120, width: 360, height: 30))
    let benchmark = CommandLine.arguments.contains("--benchmark")
    var verified = false
    var shortcutCount = 0
    func applicationDidFinishLaunching(_ notification: Notification) {
        window = NSWindow(contentRect: NSRect(x: 200, y: 200, width: 420, height: 220), styleMask: [.titled, .closable, .resizable, .miniaturizable], backing: .buffered, defer: false)
        window.title = "MIRA isolated input test"
        field.placeholderString = "Search"
        field.setAccessibilityLabel("Search")
        window.contentView!.addSubview(field)
        let button = NSButton(title: "Verify test input", target: self, action: #selector(verify))
        button.frame = NSRect(x: 20, y: 50, width: 180, height: 32)
        window.contentView!.addSubview(button)
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        if CommandLine.arguments.contains("--file-picker") {
            let panel = NSOpenPanel()
            panel.allowsMultipleSelection = false
            panel.canChooseDirectories = false
            panel.beginSheetModal(for: window) { result in
                print(result == .OK ? "SELECTED \(panel.url!.path)" : "CANCELLED"); fflush(stdout)
                NSApp.terminate(nil)
            }
        }
        func point(_ view: NSView) -> [String: Double] {
            let p = window.convertPoint(toScreen: view.convert(NSPoint(x: view.bounds.midX, y: view.bounds.midY), to: nil))
            return ["x":p.x,"y":NSScreen.screens[0].frame.height - p.y]
        }
        let data = try! JSONSerialization.data(withJSONObject: ["field":point(field),"button":point(button),
            "width": NSScreen.screens[0].frame.width, "height": NSScreen.screens[0].frame.height])
        print(String(data:data,encoding:.utf8)!); fflush(stdout)
        if benchmark {
            // Observe only the expected shortcut sequence inside our own
            // disposable window. Never install a global keyboard monitor.
            let shortcuts: [(UInt16, NSEvent.ModifierFlags)] = [
                (48, .control), (48, [.control, .shift]), (24, .command),
                (27, .command), (116, []), (121, []), (3, .command), (17, .command)
            ]
            NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
                if self.shortcutCount < shortcuts.count {
                    let (code, flags) = shortcuts[self.shortcutCount]
                    if event.keyCode == code && event.modifierFlags.intersection([.control, .command, .shift, .option]) == flags {
                        self.shortcutCount += 1
                        return nil
                    }
                }
                return event
            }
            window.makeFirstResponder(nil)
            DispatchQueue.global().async {
                while let command = readLine() {
                    DispatchQueue.main.sync { self.sample(command) }
                }
                DispatchQueue.main.async { NSApp.terminate(nil) }
            }
            Timer.scheduledTimer(withTimeInterval: 90, repeats: false) { _ in NSApp.terminate(nil) }
            return
        }
        Timer.scheduledTimer(withTimeInterval: 8, repeats: false) { _ in
            print("TEST_STATE field=\(self.field.stringValue) active=\(NSApp.isActive) key=\(self.window.isKeyWindow)"); fflush(stdout)
        }
    }
    @objc func verify() {
        if benchmark {
            verified = field.stringValue == "MIRA native smoke test"
            field.stringValue = verified ? "Verified" : "Rejected"
            return
        }
        print(field.stringValue == "MIRA native smoke test" ? "PASS" : "FAIL"); fflush(stdout)
        NSApp.terminate(nil)
    }
    // Render only this disposable view, never the user's desktop.
    func sample(_ command: String) {
        if command == "reset" {
            window.makeFirstResponder(nil)
            field.stringValue = ""
            verified = false
        }
        let view = window.contentView!
        let rep = view.bitmapImageRepForCachingDisplay(in: view.bounds)!
        view.cacheDisplay(in: view.bounds, to: rep)
        let jpeg = rep.representation(using: .jpeg, properties: [.compressionFactor: 0.75])!
        let data = try! JSONSerialization.data(withJSONObject: ["image": jpeg.base64EncodedString(),
            "active": NSApp.isActive && window.isKeyWindow, "verified": verified, "shortcutCount": shortcutCount,
            "focused": field.currentEditor() != nil, "typed": field.stringValue == "MIRA native smoke test"])
        print(String(data:data, encoding:.utf8)!); fflush(stdout)
    }
}
let app = NSApplication.shared
let delegate = Fixture()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
