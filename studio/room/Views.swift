import AppKit
import CoreGraphics
import Foundation
import Network
import WebKit

// MARK: - Models

struct CursorPacket: Decodable {
    let type: String?
    let ts: Double?
    let agentId: String
    let agentName: String?
    let color: String?
    let x: Double
    let y: Double
    let label: String?
    let detail: String?
    let section: String?
    let action: String?
    let pulse: Bool?
}

final class SpringCursorState {
    let agentId: String
    var agentName: String
    var color: NSColor
    var targetNormX: CGFloat
    var targetNormY: CGFloat
    var currentNormX: CGFloat
    var currentNormY: CGFloat
    var velX: CGFloat = 0
    var velY: CGFloat = 0
    var label: String = ""
    var detail: String = ""
    var section: String = ""
    var lastUpdateTime: CFAbsoluteTime = 0
    var pulseStartTime: CFAbsoluteTime = 0
    var opacity: CGFloat = 0

    init(agentId: String, agentName: String, hexColor: String, startX: CGFloat, startY: CGFloat) {
        self.agentId = agentId
        self.agentName = agentName
        self.color = NSColor.fromHex(hexColor)
        self.targetNormX = startX
        self.targetNormY = startY
        self.currentNormX = startX
        self.currentNormY = startY
    }
}

extension NSColor {
    static func fromHex(_ hex: String) -> NSColor {
        let cleaned = hex.trimmingCharacters(in: CharacterSet.alphanumerics.inverted)
        var rgb: UInt64 = 0
        Scanner(string: cleaned).scanHexInt64(&rgb)
        let r = CGFloat((rgb & 0xFF0000) >> 16) / 255.0
        let g = CGFloat((rgb & 0x00FF00) >> 8) / 255.0
        let b = CGFloat(rgb & 0x0000FF) / 255.0
        return NSColor(srgbRed: r, green: g, blue: b, alpha: 1.0)
    }
}

// MARK: - 120Hz Smooth Click-Through Cursor Overlay View

final class CursorOverlayView: NSView {
    private var cursors: [String: SpringCursorState] = [
        "codex": SpringCursorState(agentId: "codex", agentName: "Codex", hexColor: "#10A37F", startX: 0.82, startY: 0.25),
        "claude": SpringCursorState(agentId: "claude", agentName: "Claude Code", hexColor: "#D97757", startX: 0.82, startY: 0.48),
        "gemini": SpringCursorState(agentId: "gemini", agentName: "Gemini", hexColor: "#4285F4", startX: 0.82, startY: 0.65),
        "antigravity": SpringCursorState(agentId: "antigravity", agentName: "Antigravity", hexColor: "#8B5CF6", startX: 0.82, startY: 0.80),
    ]

    override var isFlipped: Bool { true }
    override var isOpaque: Bool { false }

    func applyPacket(_ packet: CursorPacket) {
        let now = CFAbsoluteTimeGetCurrent()
        let key = packet.agentId.lowercased()
        let state: SpringCursorState
        if let existing = cursors[key] {
            state = existing
        } else {
            let created = SpringCursorState(
                agentId: key,
                agentName: packet.agentName ?? key,
                hexColor: packet.color ?? "#8B5CF6",
                startX: CGFloat(packet.x),
                startY: CGFloat(packet.y)
            )
            cursors[key] = created
            state = created
        }

        if let name = packet.agentName, !name.isEmpty { state.agentName = name }
        if let hex = packet.color, !hex.isEmpty { state.color = NSColor.fromHex(hex) }

        let nx = max(0.01, min(0.99, CGFloat(packet.x)))
        let ny = max(0.01, min(0.99, CGFloat(packet.y)))

        if state.opacity < 0.05 {
            state.currentNormX = nx
            state.currentNormY = ny
            state.velX = 0
            state.velY = 0
        }

        state.targetNormX = nx
        state.targetNormY = ny
        state.label = packet.label ?? ""
        state.detail = packet.detail ?? ""
        state.section = packet.section ?? ""
        state.lastUpdateTime = now
        if packet.pulse == true {
            state.pulseStartTime = now
        }
    }

    func stepPhysics(dt: CGFloat) {
        let now = CFAbsoluteTimeGetCurrent()
        let clampedDt = min(dt, 1.0 / 30.0)
        let stiffness: CGFloat = 340.0
        let damping: CGFloat = 32.0
        var needsRedraw = false

        for state in cursors.values {
            let age = now - state.lastUpdateTime
            let targetOpacity: CGFloat
            if state.lastUpdateTime == 0 {
                targetOpacity = 0.0
            } else if age < 8.0 {
                targetOpacity = 1.0
            } else if age < 10.0 {
                targetOpacity = CGFloat(max(0.0, 1.0 - (age - 8.0) / 2.0))
            } else {
                targetOpacity = 0.0
            }

            if abs(state.opacity - targetOpacity) > 0.004 {
                state.opacity += (targetOpacity - state.opacity) * min(1.0, clampedDt * 18.0)
                needsRedraw = true
            } else {
                state.opacity = targetOpacity
            }

            if state.opacity > 0.005 {
                let dx = state.targetNormX - state.currentNormX
                let dy = state.targetNormY - state.currentNormY
                let ax = stiffness * dx - damping * state.velX
                let ay = stiffness * dy - damping * state.velY
                state.velX += ax * clampedDt
                state.velY += ay * clampedDt
                state.currentNormX += state.velX * clampedDt
                state.currentNormY += state.velY * clampedDt

                if abs(dx) > 0.0002 || abs(dy) > 0.0002 || abs(state.velX) > 0.0005 || abs(state.velY) > 0.0005 {
                    needsRedraw = true
                }
                if now - state.pulseStartTime < 0.75 {
                    needsRedraw = true
                }
            }
        }

        if needsRedraw {
            needsDisplay = true
        }
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        ctx.clear(bounds)
        let now = CFAbsoluteTimeGetCurrent()
        let w = bounds.width
        let h = bounds.height

        for state in cursors.values where state.opacity > 0.01 {
            let px = state.currentNormX * w
            let py = state.currentNormY * h

            ctx.saveGState()
            ctx.setAlpha(state.opacity)

            let pulseElapsed = now - state.pulseStartTime
            if pulseElapsed >= 0 && pulseElapsed < 0.7 {
                let progress = CGFloat(pulseElapsed / 0.7)
                let radius = 6.0 + progress * 24.0
                let ringAlpha = (1.0 - progress) * 0.65
                ctx.setStrokeColor(state.color.withAlphaComponent(ringAlpha).cgColor)
                ctx.setLineWidth(2.2 * (1.0 - progress * 0.5))
                ctx.strokeEllipse(in: CGRect(x: px - radius, y: py - radius, width: radius * 2, height: radius * 2))
            }

            ctx.setFillColor(state.color.withAlphaComponent(0.28).cgColor)
            ctx.fillEllipse(in: CGRect(x: px - 5, y: py - 5, width: 10, height: 10))

            let arrow = CGMutablePath()
            arrow.move(to: CGPoint(x: px, y: py))
            arrow.addLine(to: CGPoint(x: px + 1.5, y: py + 19.5))
            arrow.addLine(to: CGPoint(x: px + 6.4, y: py + 14.8))
            arrow.addLine(to: CGPoint(x: px + 13.8, y: py + 14.2))
            arrow.closeSubpath()

            ctx.setShadow(offset: CGSize(width: 0, height: 2), blur: 5, color: NSColor.black.withAlphaComponent(0.55).cgColor)
            ctx.addPath(arrow)
            ctx.setFillColor(state.color.cgColor)
            ctx.fillPath()

            ctx.setShadow(offset: .zero, blur: 0, color: nil)
            ctx.addPath(arrow)
            ctx.setStrokeColor(NSColor.white.withAlphaComponent(0.92).cgColor)
            ctx.setLineWidth(1.4)
            ctx.strokePath()

            let pillText: String
            if !state.detail.isEmpty {
                pillText = "\(state.agentName) · \(state.label) (\(state.detail))"
            } else if !state.label.isEmpty {
                pillText = "\(state.agentName) · \(state.label)"
            } else {
                pillText = state.agentName
            }

            let attrs: [NSAttributedString.Key: Any] = [
                .font: NSFont.systemFont(ofSize: 11, weight: .semibold),
                .foregroundColor: NSColor.white,
            ]
            let attrStr = NSAttributedString(string: pillText, attributes: attrs)
            let textSize = attrStr.size()
            let padX: CGFloat = 8
            let padY: CGFloat = 4
            let pillW = textSize.width + padX * 2
            let pillH = textSize.height + padY * 2

            var pillX = px + 15
            var pillY = py + 16
            if pillX + pillW > w - 10 { pillX = max(10, px - pillW - 10) }
            if pillY + pillH > h - 10 { pillY = max(10, py - pillH - 10) }

            let pillRect = CGRect(x: pillX, y: pillY, width: pillW, height: pillH)
            let pillPath = CGPath(roundedRect: pillRect, cornerWidth: pillH / 2, cornerHeight: pillH / 2, transform: nil)

            ctx.setShadow(offset: CGSize(width: 0, height: 2), blur: 8, color: NSColor.black.withAlphaComponent(0.45).cgColor)
            ctx.addPath(pillPath)
            ctx.setFillColor(state.color.withAlphaComponent(0.94).cgColor)
            ctx.fillPath()

            ctx.setShadow(offset: .zero, blur: 0, color: nil)
            ctx.addPath(pillPath)
            ctx.setStrokeColor(NSColor.white.withAlphaComponent(0.28).cgColor)
            ctx.setLineWidth(0.8)
            ctx.strokePath()

            attrStr.draw(at: CGPoint(x: pillX + padX, y: pillY + padY - 0.5))

            ctx.restoreGState()
        }
    }
}

// MARK: - Lightroom Right-Rail Icon Button (sits right below the 3-dots '...' button)

final class RailToggleButtonView: NSView {
    var isActive: Bool = false { didSet { needsDisplay = true } }
    var isHovered: Bool = false { didSet { needsDisplay = true } }
    var onClick: (() -> Void)?

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        let area = NSTrackingArea(
            rect: bounds,
            options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect],
            owner: self,
            userInfo: nil
        )
        addTrackingArea(area)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func mouseEntered(with event: NSEvent) { isHovered = true }
    override func mouseExited(with event: NSEvent) { isHovered = false }
    override func mouseDown(with event: NSEvent) { onClick?() }

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        ctx.clear(bounds)

        let bgRect = bounds.insetBy(dx: 3, dy: 3)
        let path = CGPath(roundedRect: bgRect, cornerWidth: 6, cornerHeight: 6, transform: nil)

        if isActive {
            ctx.addPath(path)
            ctx.setFillColor(NSColor.fromHex("#3B82F6").withAlphaComponent(0.28).cgColor)
            ctx.fillPath()
            ctx.addPath(path)
            ctx.setStrokeColor(NSColor.fromHex("#60A5FA").withAlphaComponent(0.75).cgColor)
            ctx.setLineWidth(1.1)
            ctx.strokePath()
        } else if isHovered {
            ctx.addPath(path)
            ctx.setFillColor(NSColor.white.withAlphaComponent(0.11).cgColor)
            ctx.fillPath()
        } else {
            ctx.addPath(path)
            ctx.setFillColor(NSColor.fromHex("#252527").withAlphaComponent(0.92).cgColor)
            ctx.fillPath()
        }

        // A rounded speech bubble with a four-point glint, drawn at rail scale.
        let ink = isActive ? NSColor.fromHex("#B4D8FF") : NSColor(white: 0.88, alpha: 1)
        ctx.setStrokeColor(ink.cgColor)
        ctx.setLineWidth(1.65)
        ctx.setLineJoin(.round)
        ctx.setLineCap(.round)
        ctx.move(to: CGPoint(x: 16, y: 10))
        ctx.addLine(to: CGPoint(x: 11, y: 7))
        ctx.addLine(to: CGPoint(x: 11.6, y: 11.2))
        ctx.addCurve(to: CGPoint(x: 8, y: 17.5), control1: CGPoint(x: 9, y: 12.5), control2: CGPoint(x: 8, y: 14.5))
        ctx.addCurve(to: CGPoint(x: 17, y: 25), control1: CGPoint(x: 8, y: 22), control2: CGPoint(x: 12, y: 25))
        ctx.addCurve(to: CGPoint(x: 26, y: 17.5), control1: CGPoint(x: 22, y: 25), control2: CGPoint(x: 26, y: 22))
        ctx.addCurve(to: CGPoint(x: 16, y: 10), control1: CGPoint(x: 26, y: 13), control2: CGPoint(x: 22, y: 10))
        ctx.strokePath()
        ctx.setFillColor(ink.cgColor)
        ctx.translateBy(x: 17, y: 17.5)
        ctx.move(to: CGPoint(x: 0, y: 4.8))
        for _ in 0..<4 {
            ctx.addQuadCurve(to: CGPoint(x: -4.8, y: 0), control: CGPoint(x: -0.8, y: 0.8))
            ctx.rotate(by: .pi / 2)
        }
        ctx.fillPath()
    }
}

// MARK: - Key-Accepting Docked Chat Panel

final class DockedChatPanel: NSPanel {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }
}

