import AppKit
import Network
import WebKit
import ImageIO
import UniformTypeIdentifiers

@MainActor
final class RoomDelegate: NSObject, NSApplicationDelegate, WKScriptMessageHandler,
  WKNavigationDelegate
{
  private let lrID = "com.adobe.lightroomCC"
  private let engine = Process()
  private let input = Pipe(), output = Pipe()
  private let queue = DispatchQueue(label: "LightLoom.input")
  private var buffer = Data()
  private var tray: NSStatusItem!
  private var rail: NSPanel!
  private var drawer: DockedChatPanel!
  private var browser: WKWebView!
  private var picking = false
  private var showing = !CommandLine.arguments.contains("--mcp-background")
  private var button = RailToggleButtonView(frame: NSRect(x: 0, y: 0, width: 34, height: 34))
  private var overlay: NSWindow!
  private let cursors = CursorOverlayView(frame: .zero)
  private var listener: NWListener?
  private var animation: Timer?
  private var lastEvent: TimeInterval = 0
  private var offset: CGFloat =
    UserDefaults.standard.object(forKey: "railOffset") as? CGFloat ?? 622
  private var lastRect: NSRect?
  private var missCount: Int = 0
  private var resources: URL { Bundle.main.resourceURL! }

  func applicationDidFinishLaunching(_ notification: Notification) {
    NSApp.setActivationPolicy(.accessory)
    signal(SIGPIPE, SIG_IGN)
    setupMenu()
    setupPanels()
    startEngine()
    if showing { loadRoom() }
    startPointers()
    let tracker = Timer(timeInterval: 0.12, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated { self?.sync() }
    }
    RunLoop.main.add(tracker, forMode: .common)
    let wsCenter = NSWorkspace.shared.notificationCenter
    wsCenter.addObserver(
      self, selector: #selector(handleWorkspaceChange),
      name: NSWorkspace.didActivateApplicationNotification, object: nil)
    wsCenter.addObserver(
      self, selector: #selector(handleWorkspaceChange),
      name: NSWorkspace.activeSpaceDidChangeNotification, object: nil)
    if showing { focusLightroom() }
  }

  @objc private func handleWorkspaceChange(_ notification: Notification) {
    sync()
  }

  private func loadRoom() {
    guard browser.url == nil && !browser.isLoading else { return }
    browser.loadFileURL(
      resources.appendingPathComponent("panel.html"), allowingReadAccessTo: resources)
  }
  private func setupMenu() {
    tray = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    tray.button?.title = "Lr AI"
    let menu = NSMenu()
    for (title, action) in [
      ("단체 채팅 열기 / 닫기", #selector(toggle)), ("버튼 위로 이동", #selector(up)),
      ("버튼 아래로 이동", #selector(down)), ("LightLoom 종료", #selector(quit)),
    ] {
      menu.addItem(withTitle: title, action: action, keyEquivalent: "").target = self
    }
    tray.menu = menu
  }

  private func setupPanels() {
    rail = NSPanel(
      contentRect: button.bounds, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered,
      defer: false)
    rail.isOpaque = false
    rail.backgroundColor = .clear
    rail.hasShadow = false
    button.isActive = showing
    button.toolTip = "LightLoom 단체 채팅 열기 / 닫기"
    button.onClick = { [weak self] in self?.toggle() }
    rail.contentView = button
    drawer = DockedChatPanel(
      contentRect: NSRect(x: 0, y: 0, width: 375, height: 650),
      styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    drawer.backgroundColor = .darkGray
    drawer.hasShadow = true
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    config.userContentController.add(self, name: "room")
    browser = WKWebView(frame: drawer.contentView!.bounds, configuration: config)
    browser.navigationDelegate = self
    browser.autoresizingMask = [.width, .height]
    drawer.contentView = browser
    overlay = NSWindow(contentRect: .zero, styleMask: .borderless, backing: .buffered, defer: false)
    overlay.backgroundColor = .clear
    overlay.isOpaque = false
    overlay.hasShadow = false
    overlay.ignoresMouseEvents = true
    overlay.contentView = cursors
    for window in [rail!, drawer!, overlay!] as [NSWindow] {
      window.hidesOnDeactivate = false
      window.canHide = false
      window.isReleasedWhenClosed = false
      window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
    }
    drawer.level = .floating
    overlay.level = NSWindow.Level(rawValue: NSWindow.Level.floating.rawValue + 1)
    rail.level = NSWindow.Level(rawValue: NSWindow.Level.floating.rawValue + 2)
    rail.worksWhenModal = true
  }

  private func startEngine() {
    let paths = [
      "/usr/local/bin/node", "/opt/homebrew/bin/node", NSHomeDirectory() + "/.local/bin/node",
    ]
    guard let node = paths.first(where: FileManager.default.isExecutableFile(atPath:)) else {
      failure("Node.js 22 이상이 필요합니다.")
      return
    }
    engine.executableURL = URL(fileURLWithPath: node)
    engine.arguments = [resources.appendingPathComponent("studio/room/room.mjs").path]
    engine.standardInput = input
    engine.standardOutput = output
    engine.environment = [
      "HOME": NSHomeDirectory(), "USER": NSUserName(),
      "PATH": "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
      "TMPDIR": NSTemporaryDirectory(),
    ]
    output.fileHandleForReading.readabilityHandler = { [weak self] file in
      let data = file.availableData
      if data.isEmpty {
        file.readabilityHandler = nil
        return
      }
      DispatchQueue.main.async { self?.accept(data) }
    }
    engine.terminationHandler = { [weak self] _ in
      DispatchQueue.main.async { self?.failure("채팅 서비스가 중단되었습니다. LightLoom을 다시 실행하세요.") }
    }
    do { try engine.run() } catch { failure("채팅 서비스를 시작하지 못했습니다.") }
  }
  private func failure(_ text: String) {
    let alert = NSAlert()
    alert.messageText = text
    alert.runModal()
    NSApp.terminate(nil)
  }
  private func accept(_ data: Data) {
    buffer.append(data)
    while let index = buffer.firstIndex(of: 10) {
      let line = Data(buffer[..<index])
      buffer.removeSubrange(...index)
      guard let obj = try? JSONSerialization.jsonObject(with: line) as? [String: Any] else {
        continue
      }
      browser.callAsyncJavaScript(
        "window.receive(eventData)", arguments: ["eventData": obj], in: nil, in: .page,
        completionHandler: nil)
    }
  }
  private func chooseReference() {
    guard !picking, drawer.isVisible else { return }
    picking = true
    let panel = NSOpenPanel()
    panel.title = "레퍼런스 이미지 선택"
    panel.prompt = "첨부"
    panel.allowedContentTypes = [.image]
    panel.allowsMultipleSelection = false
    panel.canChooseDirectories = false
    panel.level = .modalPanel
    NSApp.activate()
    panel.begin { [weak self] result in
      guard let self else { return }
      self.picking = false
      self.focusLightroom()
      guard result == .OK, let url = panel.url else { return }
      let options: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: 1600,
      ]
      var event = ["type":"notice", "text":"이미지를 읽을 수 없습니다. JPEG 또는 PNG로 다시 시도하세요."]
      if let source = CGImageSourceCreateWithURL(url as CFURL, nil),
        let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
        let space = CGColorSpace(name: CGColorSpace.sRGB),
        let canvas = CGContext(data: nil, width: image.width, height: image.height,
          bitsPerComponent: 8, bytesPerRow: 0, space: space,
          bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
      {
        let rect = CGRect(x: 0, y: 0, width: image.width, height: image.height)
        canvas.setFillColor(gray: 1, alpha: 1)
        canvas.fill(rect)
        canvas.draw(image, in: rect)
        // Re-encode pixels only, discarding the file path, location and original EXIF.
        if let pixels = canvas.makeImage(),
          let data = NSBitmapImageRep(cgImage: pixels).representation(
            using: .jpeg, properties: [.compressionFactor: 0.88]), data.count <= 5_000_000 {
          event = ["type":"reference", "data":data.base64EncodedString(),
                   "size":"\(image.width) × \(image.height)"]
        }
      }
      self.browser.callAsyncJavaScript("window.receive(eventData)", arguments: ["eventData":event],
        in: nil, in: .page, completionHandler: nil)
    }
  }

  func userContentController(
    _ userContentController: WKUserContentController, didReceive message: WKScriptMessage
  ) {
    guard message.frameInfo.isMainFrame, message.webView === browser,
      browser.url?.isFileURL == true,
      let body = message.body as? [String: Any], let action = body["action"] as? String
    else { return }
    if action == "chooseReference" { chooseReference(); return }
    if action == "hide" {
      if showing { toggle() }
      return
    }
    if action == "apply" || action == "restore" {
      guard drawer.isVisible else { return }
      let alert = NSAlert()
      alert.messageText = action == "restore" ? "적용 전 보정값으로 복원할까요?" : "Lightroom에 변경을 적용할까요?"
      alert.informativeText = action == "restore" ? "현재 선택한 사진을 확인하세요." : "미리보기에 표시된 변경을 현재 선택한 사진에 적용합니다. 사진과 변경 내용을 확인하세요."
      alert.addButton(withTitle: "취소").keyEquivalent = "\u{1b}"
      alert.addButton(withTitle: action == "restore" ? "복원" : "적용")
      guard alert.runModal() == .alertSecondButtonReturn else { return }
    }
    guard var data = try? JSONSerialization.data(withJSONObject: body) else { return }
    data.append(10)
    let packet = data
    let writer = input.fileHandleForWriting
    queue.async { try? writer.write(contentsOf: packet) }
  }
  func webView(
    _ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    decisionHandler(
      navigationAction.request.url?.isFileURL == true
        && navigationAction.request.url?.path == resources.appendingPathComponent("panel.html").path
        ? .allow : .cancel)
  }
  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }

  private func startPointers() {
    let p = NWParameters.udp
    p.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: 7691)
    listener = try? NWListener(using: p)
    listener?.newConnectionHandler = { [weak self] c in
      c.start(queue: .global(qos: .userInteractive))
      self?.listen(c)
    }
    listener?.start(queue: .global(qos: .userInteractive))
  }
  private nonisolated func listen(_ c: NWConnection) {
    c.receiveMessage { [weak self] data, _, _, error in
      if let data, let packet = try? JSONDecoder().decode(CursorPacket.self, from: data),
        ["codex", "claude", "gemini", "antigravity"].contains(packet.agentId),
        (0...1).contains(packet.x), (0...1).contains(packet.y)
      {
        DispatchQueue.main.async { self?.pointer(packet) }
      }
      if error == nil { self?.listen(c) }
    }
  }
  private func pointer(_ packet: CursorPacket) {
    lastEvent = ProcessInfo.processInfo.systemUptime
    cursors.applyPacket(packet)
    if animation != nil { return }
    animation = Timer.scheduledTimer(withTimeInterval: 1 / 60.0, repeats: true) {
      [weak self] timer in
      MainActor.assumeIsolated {
        guard let self else {
          timer.invalidate()
          return
        }
        self.cursors.stepPhysics(dt: 1 / 60.0)
        if ProcessInfo.processInfo.systemUptime - self.lastEvent > 4 {
          timer.invalidate()
          self.animation = nil
          self.overlay.orderOut(nil)
        }
      }
    }
  }
  private func lightroomRect() -> NSRect? {
    guard
      let lrApp = NSRunningApplication.runningApplications(withBundleIdentifier: lrID).first,
      !lrApp.isHidden
    else {
      lastRect = nil
      missCount = 0
      return nil
    }
    if let front = NSWorkspace.shared.frontmostApplication {
      let frontID = front.bundleIdentifier ?? ""
      let selfID = Bundle.main.bundleIdentifier ?? ""
      let isLrOrSelf =
        frontID == lrID || frontID.hasPrefix(lrID + ".") || frontID == selfID || NSApp.isActive
      // Hide only when the user genuinely switches to another regular desktop app,
      // ignoring transient IME, menu bar extras, Spotlight, and Adobe helper processes.
      if !isLrOrSelf && front.activationPolicy == .regular {
        lastRect = nil
        missCount = 0
        return nil
      }
    }
    guard
      let list = CGWindowListCopyWindowInfo(
        [.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]],
      let h = NSScreen.screens.first?.frame.height
    else {
      if let cached = lastRect, missCount < 4 {
        missCount += 1
        return cached
      }
      return nil
    }
    var bestRect: NSRect?
    var bestArea: CGFloat = 0
    for w in list {
      guard (w[kCGWindowOwnerPID as String] as? Int32) == lrApp.processIdentifier,
        (w[kCGWindowLayer as String] as? Int) == 0,
        let bounds = w[kCGWindowBounds as String] as? [String: CGFloat],
        let x = bounds["X"], let y = bounds["Y"], let width = bounds["Width"],
        let height = bounds["Height"],
        width >= 440, height >= 340
      else { continue }
      let area = width * height
      if area > bestArea {
        bestArea = area
        bestRect = NSRect(x: x, y: h - y - height, width: width, height: height)
      }
    }
    if let rect = bestRect {
      lastRect = rect
      missCount = 0
      return rect
    }
    // Tolerate brief CGWindow hiccups during Lightroom full-screen / popover / resize transitions.
    if let cached = lastRect, missCount < 4 {
      missCount += 1
      return cached
    }
    lastRect = nil
    return nil
  }
  private func sync() {
    if picking { return }
    guard let r = lightroomRect() else {
      for w in [rail!, drawer!, overlay!] as [NSWindow] where w.isVisible { w.orderOut(nil) }
      return
    }
    func place(_ w: NSWindow, _ frame: NSRect, alwaysFront: Bool = false) {
      let wasHidden = !w.isVisible
      if w.frame != frame { w.setFrame(frame, display: true) }
      if wasHidden || alwaysFront { w.orderFrontRegardless() }
    }
    if animation != nil { place(overlay, r) }
    if showing {
      loadRoom()
      let width = min(390, max(350, r.width * 0.25))
      let wasHidden = !drawer.isVisible
      place(
        drawer, NSRect(x: r.maxX - width - 51, y: r.minY + 12, width: width, height: r.height - 60))
      if wasHidden {
        drawer.makeKey()
        drawer.makeFirstResponder(browser)
      }
    } else if drawer.isVisible {
      drawer.orderOut(nil)
    }
    // Keep the rail button clamped inside Lightroom's right rail and always ordered above Lightroom & drawer.
    let minY = r.minY + 24
    let maxY = max(minY, r.maxY - 68)
    let clampedY = min(maxY, max(minY, r.maxY - offset - 34))
    let railWasHidden = !rail.isVisible
    place(rail, NSRect(x: r.maxX - 43, y: clampedY, width: 34, height: 34), alwaysFront: true)
    if railWasHidden { button.needsDisplay = true }
  }
  private func focusLightroom() {
    if let lr = NSRunningApplication.runningApplications(withBundleIdentifier: lrID).first {
      lr.activate(options: [])
    } else if let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: lrID) {
      NSWorkspace.shared.openApplication(at: url, configuration: .init())
    }
  }
  @objc func toggle() {
    showing.toggle()
    button.isActive = showing
    if showing { focusLightroom() }
    sync()
  }
  @objc func up() {
    offset = max(65, offset - 16)
    saveOffset()
  }
  @objc func down() {
    offset = min(1000, offset + 16)
    saveOffset()
  }
  func saveOffset() {
    UserDefaults.standard.set(offset, forKey: "railOffset")
    sync()
  }
  @objc func quit() { NSApp.terminate(nil) }
  func applicationWillTerminate(_ notification: Notification) {
    engine.terminationHandler = nil
    try? input.fileHandleForWriting.close()
  }
  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool
  {
    focusLightroom()
    if !showing { toggle() }
    return true
  }
}
MainActor.assumeIsolated {
  let app = NSApplication.shared
  let delegate = RoomDelegate()
  app.delegate = delegate
  app.run()
}
