import AppKit
import Foundation
import UniformTypeIdentifiers

private enum ClaudePalette {
    static let bgIvory = NSColor(srgbRed: 250 / 255, green: 249 / 255, blue: 245 / 255, alpha: 1)
    static let cardWhite = NSColor.white
    static let bannerGreenBg = NSColor(srgbRed: 238 / 255, green: 247 / 255, blue: 241 / 255, alpha: 1)
    static let bannerGreenBorder = NSColor(srgbRed: 194 / 255, green: 226 / 255, blue: 205 / 255, alpha: 1)
    static let bannerGreenText = NSColor(srgbRed: 34 / 255, green: 108 / 255, blue: 62 / 255, alpha: 1)
    static let bannerAmberBg = NSColor(srgbRed: 253 / 255, green: 245 / 255, blue: 233 / 255, alpha: 1)
    static let bannerAmberBorder = NSColor(srgbRed: 242 / 255, green: 214 / 255, blue: 170 / 255, alpha: 1)
    static let bannerAmberText = NSColor(srgbRed: 148 / 255, green: 92 / 255, blue: 24 / 255, alpha: 1)
    static let border = NSColor(srgbRed: 230 / 255, green: 225 / 255, blue: 215 / 255, alpha: 1)
    static let headerLine = NSColor(srgbRed: 234 / 255, green: 230 / 255, blue: 221 / 255, alpha: 1)
    static let inkPrimary = NSColor(srgbRed: 31 / 255, green: 29 / 255, blue: 26 / 255, alpha: 1)
    static let inkSecondary = NSColor(srgbRed: 107 / 255, green: 101 / 255, blue: 94 / 255, alpha: 1)
    static let inkMuted = NSColor(srgbRed: 150 / 255, green: 143 / 255, blue: 134 / 255, alpha: 1)
    static let terracotta = NSColor(srgbRed: 217 / 255, green: 119 / 255, blue: 87 / 255, alpha: 1)
    static let terracottaHover = NSColor(srgbRed: 199 / 255, green: 102 / 255, blue: 70 / 255, alpha: 1)
    static let pillBg = NSColor(srgbRed: 253 / 255, green: 241 / 255, blue: 236 / 255, alpha: 1)
    static let pillBorder = NSColor(srgbRed: 241 / 255, green: 206 / 255, blue: 193 / 255, alpha: 1)
    static let pillText = NSColor(srgbRed: 184 / 255, green: 90 / 255, blue: 58 / 255, alpha: 1)
    static let progressTrack = NSColor(srgbRed: 239 / 255, green: 235 / 255, blue: 227 / 255, alpha: 1)
    static let progressSuccess = NSColor(srgbRed: 39 / 255, green: 145 / 255, blue: 88 / 255, alpha: 1)
    static let logBg = NSColor(srgbRed: 246 / 255, green: 243 / 255, blue: 236 / 255, alpha: 1)
}

private final class CardBoxView: NSView {
    var fillColor: NSColor = ClaudePalette.cardWhite { didSet { needsDisplay = true } }
    var borderColor: NSColor = ClaudePalette.border { didSet { needsDisplay = true } }
    var cornerRadius: CGFloat = 12 { didSet { needsDisplay = true } }

    override func draw(_ dirtyRect: NSRect) {
        let rect = bounds.insetBy(dx: 0.5, dy: 0.5)
        let path = NSBezierPath(roundedRect: rect, xRadius: cornerRadius, yRadius: cornerRadius)
        fillColor.setFill()
        path.fill()
        borderColor.setStroke()
        path.lineWidth = 1.0
        path.stroke()
    }
}

private final class WarmProgressBar: NSView {
    var progress: Int = 0 { didSet { needsDisplay = true } }
    var isSuccess = false { didSet { needsDisplay = true } }

    override func draw(_ dirtyRect: NSRect) {
        let track = NSBezierPath(roundedRect: bounds, xRadius: bounds.height / 2, yRadius: bounds.height / 2)
        ClaudePalette.progressTrack.setFill()
        track.fill()

        let pct = max(0, min(100, progress))
        if pct > 0 {
            let fillWidth = max(bounds.height, bounds.width * CGFloat(pct) / 100.0)
            let fillRect = NSRect(x: 0, y: 0, width: min(bounds.width, fillWidth), height: bounds.height)
            let fillPath = NSBezierPath(roundedRect: fillRect, xRadius: bounds.height / 2, yRadius: bounds.height / 2)
            (isSuccess ? ClaudePalette.progressSuccess : ClaudePalette.terracotta).setFill()
            fillPath.fill()
        }
    }
}

private final class ActionButton: NSButton {
    enum Style {
        case primary
        case secondary
        case dark
    }

    var buttonStyle: Style = .secondary
    private var isHovered = false
    private var trackingAreaRef: NSTrackingArea?

    convenience init(title: String, style: Style, target: AnyObject?, action: Selector?) {
        self.init(frame: .zero)
        self.title = title
        self.buttonStyle = style
        self.target = target
        self.action = action
        self.isBordered = false
        self.focusRingType = .none
        self.font = NSFont.systemFont(ofSize: 12.5, weight: style == .secondary ? .regular : .semibold)
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let existing = trackingAreaRef {
            removeTrackingArea(existing)
        }
        let area = NSTrackingArea(rect: bounds, options: [.mouseEnteredAndExited, .activeInKeyWindow], owner: self, userInfo: nil)
        addTrackingArea(area)
        trackingAreaRef = area
    }

    override func mouseEntered(with event: NSEvent) {
        isHovered = true
        needsDisplay = true
    }

    override func mouseExited(with event: NSEvent) {
        isHovered = false
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        let rect = bounds.insetBy(dx: 0.5, dy: 0.5)
        let path = NSBezierPath(roundedRect: rect, xRadius: 9, yRadius: 9)

        let fill: NSColor
        let border: NSColor
        let textColor: NSColor

        switch buttonStyle {
        case .primary:
            if !isEnabled {
                fill = NSColor(srgbRed: 232 / 255, green: 200 / 255, blue: 189 / 255, alpha: 1)
                border = NSColor(srgbRed: 224 / 255, green: 194 / 255, blue: 183 / 255, alpha: 1)
                textColor = NSColor(srgbRed: 250 / 255, green: 245 / 255, blue: 242 / 255, alpha: 1)
            } else {
                fill = isHovered ? ClaudePalette.terracottaHover : ClaudePalette.terracotta
                border = NSColor(srgbRed: 204 / 255, green: 106 / 255, blue: 74 / 255, alpha: 1)
                textColor = .white
            }
        case .dark:
            fill = isHovered ? NSColor(srgbRed: 52 / 255, green: 48 / 255, blue: 43 / 255, alpha: 1) : ClaudePalette.inkPrimary
            border = fill
            textColor = ClaudePalette.bgIvory
        case .secondary:
            fill = isHovered && isEnabled
                ? NSColor(srgbRed: 244 / 255, green: 240 / 255, blue: 232 / 255, alpha: 1)
                : .white
            border = ClaudePalette.border
            textColor = isEnabled ? ClaudePalette.inkPrimary : ClaudePalette.inkMuted
        }

        fill.setFill()
        path.fill()
        border.setStroke()
        path.lineWidth = 1.0
        path.stroke()

        let attrs: [NSAttributedString.Key: Any] = [
            .font: font ?? NSFont.systemFont(ofSize: 12.5, weight: .medium),
            .foregroundColor: textColor,
        ]
        let size = title.size(withAttributes: attrs)
        let textRect = NSRect(
            x: (bounds.width - size.width) / 2,
            y: (bounds.height - size.height) / 2,
            width: size.width,
            height: size.height
        )
        title.draw(in: textRect, withAttributes: attrs)
    }
}

final class InstallerWindowController: NSWindowController, NSApplicationDelegate {
    private let opts: InstallerOptions
    private var activeInstallDir: String
    private var detectedAntigravityApp: String = ""
    private var busy = false

    private let appPathField = NSTextField()
    private let browseBtn: ActionButton
    private let envBanner = CardBoxView()
    private let envBannerLabel = NSTextField(labelWithString: "")
    private let shortcutCheck = NSButton(checkboxWithTitle: "", target: nil, action: nil)
    private let dockCheck = NSButton(checkboxWithTitle: "", target: nil, action: nil)
    private let dockHintLabel = NSTextField(wrappingLabelWithString: "说明：勾选后会重启一次 Dock 并在末尾新增启动入口（不改动原版 Antigravity 图标）；运行时 Dock 右侧仍会出现原版图标，卸载时自动移除。")

    private let statusDot = NSView()
    private let statusHeadline = NSTextField(labelWithString: "")
    private let statusDetail = NSTextField(wrappingLabelWithString: "")
    private let metaLabel = NSTextField(labelWithString: "")
    private let progressBar = WarmProgressBar()

    private let logTextView = NSTextView()
    private let installBtn: ActionButton
    private let uninstallBtn: ActionButton
    private let openDirBtn: ActionButton
    private let launchBtn: ActionButton
    private let closeBtn: ActionButton

    init(opts: InstallerOptions) {
        self.opts = opts
        let rawDir = (opts.installDir?.isEmpty == false) ? opts.installDir! : InstallerCore.defaultInstallDir()
        self.activeInstallDir = ((rawDir as NSString).expandingTildeInPath as NSString).standardizingPath

        let window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 640, height: 670),
            styleMask: [.titled, .closable, .miniaturizable],
            backing: .buffered,
            defer: false
        )
        window.appearance = NSAppearance(named: .aqua)
        window.title = "Claude Studio 安装程序"
        window.backgroundColor = ClaudePalette.bgIvory
        window.isReleasedWhenClosed = false
        window.center()

        browseBtn = ActionButton(title: "浏览...", style: .secondary, target: nil, action: nil)
        installBtn = ActionButton(title: "一键安装", style: .primary, target: nil, action: nil)
        uninstallBtn = ActionButton(title: "卸载插件", style: .secondary, target: nil, action: nil)
        openDirBtn = ActionButton(title: "打开目录", style: .secondary, target: nil, action: nil)
        launchBtn = ActionButton(title: "启动 Antigravity", style: .dark, target: nil, action: nil)
        closeBtn = ActionButton(title: "完成", style: .secondary, target: nil, action: nil)

        super.init(window: window)
        buildLayout(window: window)
        refreshInitialState()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        return true
    }

    private static func makeCheckboxTitle(_ text: String) -> NSAttributedString {
        return NSAttributedString(string: text, attributes: [
            .font: NSFont.systemFont(ofSize: 11.5),
            .foregroundColor: ClaudePalette.inkPrimary,
        ])
    }

    private static func compareSemver(_ lhs: String, _ rhs: String) -> ComparisonResult {
        func parse(_ raw: String) -> (core: [Int], prerelease: [String]) {
            var s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            if s.hasPrefix("v") || s.hasPrefix("V") {
                s.removeFirst()
            }
            if let plusIdx = s.firstIndex(of: "+") {
                s = String(s[..<plusIdx])
            }
            let coreStr: String
            let preParts: [String]
            if let dashIdx = s.firstIndex(of: "-") {
                coreStr = String(s[..<dashIdx])
                let preStr = String(s[s.index(after: dashIdx)...])
                preParts = preStr.isEmpty ? [] : preStr.split(separator: ".", omittingEmptySubsequences: false).map(String.init)
            } else {
                coreStr = s
                preParts = []
            }
            let coreNums = coreStr.split(separator: ".").map { Int($0) ?? 0 }
            let major = coreNums.count > 0 ? coreNums[0] : 0
            let minor = coreNums.count > 1 ? coreNums[1] : 0
            let patch = coreNums.count > 2 ? coreNums[2] : 0
            return ([major, minor, patch], preParts)
        }

        let a = parse(lhs)
        let b = parse(rhs)

        for i in 0 ..< 3 {
            if a.core[i] != b.core[i] {
                return a.core[i] < b.core[i] ? .orderedAscending : .orderedDescending
            }
        }

        if a.prerelease.isEmpty && b.prerelease.isEmpty {
            return .orderedSame
        }
        if a.prerelease.isEmpty {
            return .orderedDescending
        }
        if b.prerelease.isEmpty {
            return .orderedAscending
        }

        let sharedCount = min(a.prerelease.count, b.prerelease.count)
        for i in 0 ..< sharedCount {
            let idA = a.prerelease[i]
            let idB = b.prerelease[i]
            if idA == idB { continue }
            let numA = idA.allSatisfy({ $0.isASCII && $0.isNumber }) ? Int(idA) : nil
            let numB = idB.allSatisfy({ $0.isASCII && $0.isNumber }) ? Int(idB) : nil
            if let nA = numA, let nB = numB {
                return nA < nB ? .orderedAscending : .orderedDescending
            }
            return idA < idB ? .orderedAscending : .orderedDescending
        }

        if a.prerelease.count == b.prerelease.count {
            return .orderedSame
        }
        return a.prerelease.count < b.prerelease.count ? .orderedAscending : .orderedDescending
    }

    private func setInstallButtonTitle(_ title: String) {
        installBtn.title = title
        installBtn.needsDisplay = true
    }

    private func buildLayout(window: NSWindow) {
        let root = NSView(frame: NSRect(x: 0, y: 0, width: 640, height: 670))
        root.wantsLayer = true
        root.layer?.backgroundColor = ClaudePalette.bgIvory.cgColor
        window.contentView = root

        // Header (y: 586..670)
        let headerDivider = NSView(frame: NSRect(x: 0, y: 586, width: 640, height: 1))
        headerDivider.wantsLayer = true
        headerDivider.layer?.backgroundColor = ClaudePalette.headerLine.cgColor
        root.addSubview(headerDivider)

        let iconCard = CardBoxView(frame: NSRect(x: 22, y: 605, width: 46, height: 46))
        iconCard.cornerRadius = 11
        root.addSubview(iconCard)
        if let iconPath = InstallerCore.locateAppIconIcns(), let img = NSImage(contentsOfFile: iconPath) {
            let iv = NSImageView(frame: NSRect(x: 7, y: 7, width: 32, height: 32))
            iv.image = img
            iv.imageScaling = .scaleProportionallyUpOrDown
            iconCard.addSubview(iv)
        }

        let titleLabel = NSTextField(labelWithString: "Claude Studio")
        titleLabel.frame = NSRect(x: 80, y: 624, width: 146, height: 26)
        titleLabel.font = NSFont.systemFont(ofSize: 19, weight: .bold)
        titleLabel.textColor = ClaudePalette.inkPrimary
        root.addSubview(titleLabel)

        let verPill = CardBoxView(frame: NSRect(x: 222, y: 626, width: 102, height: 22))
        verPill.fillColor = ClaudePalette.pillBg
        verPill.borderColor = ClaudePalette.pillBorder
        verPill.cornerRadius = 11
        let verLabel = NSTextField(labelWithString: "v\(InstallerCore.embeddedVersion)")
        verLabel.alignment = .center
        verLabel.font = NSFont.monospacedSystemFont(ofSize: 11, weight: .semibold)
        verLabel.textColor = ClaudePalette.pillText
        verLabel.frame = NSRect(x: 4, y: 3, width: 94, height: 16)
        verPill.addSubview(verLabel)
        root.addSubview(verPill)

        let subtitleLabel = NSTextField(labelWithString: "Antigravity 原生界面插件 · 自动清理旧版守护并保留个人配置")
        subtitleLabel.frame = NSRect(x: 80, y: 602, width: 520, height: 18)
        subtitleLabel.font = NSFont.systemFont(ofSize: 12)
        subtitleLabel.textColor = ClaudePalette.inkSecondary
        root.addSubview(subtitleLabel)

        // Card 1: Antigravity path + legacy check + launcher toggles (y: 382..572)
        let card1 = CardBoxView(frame: NSRect(x: 22, y: 382, width: 596, height: 190))
        root.addSubview(card1)

        let pathTitle = NSTextField(labelWithString: "Antigravity 客户端路径")
        pathTitle.font = NSFont.systemFont(ofSize: 12.5, weight: .semibold)
        pathTitle.textColor = ClaudePalette.inkPrimary
        pathTitle.frame = NSRect(x: 16, y: 160, width: 180, height: 18)
        card1.addSubview(pathTitle)

        let pathHint = NSTextField(labelWithString: "用于创建带 --remote-debugging-port=0 参数的启动入口")
        pathHint.font = NSFont.systemFont(ofSize: 11)
        pathHint.textColor = ClaudePalette.inkMuted
        pathHint.frame = NSRect(x: 166, y: 160, width: 410, height: 16)
        card1.addSubview(pathHint)

        appPathField.frame = NSRect(x: 16, y: 126, width: 486, height: 26)
        appPathField.font = NSFont.monospacedSystemFont(ofSize: 11.5, weight: .regular)
        appPathField.textColor = ClaudePalette.inkPrimary
        appPathField.backgroundColor = ClaudePalette.bgIvory
        appPathField.drawsBackground = true
        appPathField.isBezeled = true
        appPathField.bezelStyle = .roundedBezel
        card1.addSubview(appPathField)

        browseBtn.frame = NSRect(x: 510, y: 125, width: 70, height: 28)
        browseBtn.target = self
        browseBtn.action = #selector(onBrowseApp)
        card1.addSubview(browseBtn)

        envBanner.frame = NSRect(x: 16, y: 95, width: 564, height: 24)
        envBanner.cornerRadius = 6
        envBannerLabel.frame = NSRect(x: 10, y: 4, width: 544, height: 16)
        envBannerLabel.font = NSFont.systemFont(ofSize: 11.5)
        envBanner.addSubview(envBannerLabel)
        card1.addSubview(envBanner)

        shortcutCheck.frame = NSRect(x: 14, y: 70, width: 566, height: 20)
        shortcutCheck.attributedTitle = Self.makeCheckboxTitle("在桌面创建「Antigravity (Claude Studio)」快捷方式（启动器本体始终安装于应用程序目录）")
        shortcutCheck.state = (opts.desktopShortcut && !opts.noDesktopShortcut) ? .on : .off
        card1.addSubview(shortcutCheck)

        dockCheck.frame = NSRect(x: 14, y: 47, width: 566, height: 20)
        dockCheck.attributedTitle = Self.makeCheckboxTitle("在 Dock 栏新增「Antigravity (Claude Studio)」启动入口（可选，不替换原版图标）")
        dockCheck.state = (opts.addDockIcon && !opts.noDockAdd && !opts.noAutostart) ? .on : .off
        card1.addSubview(dockCheck)

        dockHintLabel.frame = NSRect(x: 34, y: 8, width: 546, height: 36)
        dockHintLabel.font = NSFont.systemFont(ofSize: 10.5)
        dockHintLabel.textColor = ClaudePalette.inkSecondary
        card1.addSubview(dockHintLabel)

        // Card 2: Status & Progress (y: 230..368)
        let card2 = CardBoxView(frame: NSRect(x: 22, y: 230, width: 596, height: 138))
        root.addSubview(card2)

        statusDot.frame = NSRect(x: 16, y: 111, width: 10, height: 10)
        statusDot.wantsLayer = true
        statusDot.layer?.cornerRadius = 5
        card2.addSubview(statusDot)

        statusHeadline.frame = NSRect(x: 34, y: 106, width: 546, height: 20)
        statusHeadline.font = NSFont.systemFont(ofSize: 13.5, weight: .semibold)
        statusHeadline.textColor = ClaudePalette.inkPrimary
        card2.addSubview(statusHeadline)

        statusDetail.frame = NSRect(x: 16, y: 60, width: 564, height: 42)
        statusDetail.font = NSFont.systemFont(ofSize: 11.5)
        statusDetail.textColor = ClaudePalette.inkSecondary
        card2.addSubview(statusDetail)

        metaLabel.frame = NSRect(x: 16, y: 36, width: 564, height: 16)
        metaLabel.font = NSFont.monospacedSystemFont(ofSize: 10.5, weight: .regular)
        metaLabel.textColor = ClaudePalette.inkMuted
        card2.addSubview(metaLabel)

        progressBar.frame = NSRect(x: 16, y: 14, width: 564, height: 8)
        card2.addSubview(progressBar)

        // Log area (y: 74..216)
        let logScroll = NSScrollView(frame: NSRect(x: 22, y: 74, width: 596, height: 142))
        logScroll.hasVerticalScroller = true
        logScroll.borderType = .bezelBorder
        logScroll.backgroundColor = ClaudePalette.logBg
        logTextView.isEditable = false
        logTextView.isSelectable = true
        logTextView.backgroundColor = ClaudePalette.logBg
        logTextView.textColor = ClaudePalette.inkPrimary
        logTextView.font = NSFont.monospacedSystemFont(ofSize: 11, weight: .regular)
        logTextView.textContainerInset = NSSize(width: 8, height: 8)
        logScroll.documentView = logTextView
        root.addSubview(logScroll)

        // Bottom Action Bar (y: 20..56)
        installBtn.frame = NSRect(x: 22, y: 20, width: 132, height: 36)
        installBtn.target = self
        installBtn.action = #selector(onInstall)
        root.addSubview(installBtn)

        uninstallBtn.frame = NSRect(x: 164, y: 20, width: 98, height: 36)
        uninstallBtn.target = self
        uninstallBtn.action = #selector(onUninstall)
        root.addSubview(uninstallBtn)

        openDirBtn.frame = NSRect(x: 272, y: 20, width: 96, height: 36)
        openDirBtn.target = self
        openDirBtn.action = #selector(onOpenDir)
        root.addSubview(openDirBtn)

        launchBtn.frame = NSRect(x: 378, y: 20, width: 144, height: 36)
        launchBtn.target = self
        launchBtn.action = #selector(onLaunchAntigravity)
        root.addSubview(launchBtn)

        closeBtn.frame = NSRect(x: 532, y: 20, width: 86, height: 36)
        closeBtn.target = self
        closeBtn.action = #selector(onClose)
        root.addSubview(closeBtn)
    }

    private func refreshInitialState() {
        let installed = InstallerCore.isNativePluginInstalled(activeInstallDir)
        let ag = InstallerCore.detectAntigravityApp(overridePath: opts.antigravityApp)
        detectedAntigravityApp = ag.appPath
        appPathField.stringValue = ag.appPath

        let legacy = InstallerCore.detectLegacyInstalls(activeInstallDir)
        if legacy.hasLegacyPlist || legacy.hasEnabledUpstreamStylePlugin {
            envBanner.fillColor = ClaudePalette.bannerAmberBg
            envBanner.borderColor = ClaudePalette.bannerAmberBorder
            envBannerLabel.textColor = ClaudePalette.bannerAmberText
            envBannerLabel.stringValue = "检测到旧版残留（\(legacy.items.joined(separator: "、"))），安装时将自动安全迁移"
        } else {
            envBanner.fillColor = ClaudePalette.bannerGreenBg
            envBanner.borderColor = ClaudePalette.bannerGreenBorder
            envBannerLabel.textColor = ClaudePalette.bannerGreenText
            envBannerLabel.stringValue = "环境整洁 · 未发现旧版守护冲突，个人配置与自定义脚本将完整保留"
        }

        if installed {
            let ver = PluginManifest.load(fromDir: activeInstallDir).version
            let cmp = Self.compareSemver(ver, InstallerCore.embeddedVersion)
            switch cmp {
            case .orderedAscending:
                setStatus(
                    color: ClaudePalette.progressSuccess,
                    headline: "已安装 Claude Studio 原生插件 (v\(ver))",
                    detail: "当前已安装 v\(ver)，点击下方「更新插件」即可无损升级至 v\(InstallerCore.embeddedVersion)（完整保留个人配置），或点击「卸载插件」干净移除。",
                    pct: 0,
                    success: false
                )
                setInstallButtonTitle("更新插件")
            case .orderedSame:
                setStatus(
                    color: ClaudePalette.progressSuccess,
                    headline: "已安装 Claude Studio 原生插件 (v\(ver))",
                    detail: "当前已是与本安装包相同的 v\(ver)，个人配置保留完整。如需修复或覆盖文件可点击「重新安装」，或点击「卸载插件」干净移除。",
                    pct: 0,
                    success: false
                )
                setInstallButtonTitle("重新安装")
            case .orderedDescending:
                setStatus(
                    color: ClaudePalette.progressSuccess,
                    headline: "已安装更高版本的 Claude Studio 原生插件 (v\(ver))",
                    detail: "本安装包为 v\(InstallerCore.embeddedVersion)。点击「重新安装」将覆盖为 v\(InstallerCore.embeddedVersion)（完整保留个人配置），或点击「卸载插件」干净移除。",
                    pct: 0,
                    success: false
                )
                setInstallButtonTitle("重新安装")
            }
        } else {
            setStatus(
                color: ClaudePalette.terracotta,
                headline: "准备安装 Claude Studio 原生插件 (v\(InstallerCore.embeddedVersion))",
                detail: "将部署三栏控制室、8 渠道手机推送与内置技能至 Antigravity 原生插件目录，不修改客户端安装包。",
                pct: 0,
                success: false
            )
            setInstallButtonTitle("一键安装")
        }
        metaLabel.stringValue = "插件目录: \(activeInstallDir)"
        uninstallBtn.isEnabled = installed
        launchBtn.isEnabled = !ag.appPath.isEmpty
    }

    private func setStatus(color: NSColor, headline: String, detail: String, pct: Int, success: Bool) {
        statusDot.layer?.backgroundColor = color.cgColor
        statusHeadline.stringValue = headline
        statusDetail.stringValue = detail
        progressBar.progress = pct
        progressBar.isSuccess = success
    }

    private func appendLog(_ message: String) {
        let formatter = DateFormatter()
        formatter.dateFormat = "HH:mm:ss"
        let ts = formatter.string(from: Date())
        let line = "[\(ts)] \(message)\n"
        logTextView.textStorage?.append(NSAttributedString(string: line, attributes: [
            .font: NSFont.monospacedSystemFont(ofSize: 11, weight: .regular),
            .foregroundColor: ClaudePalette.inkPrimary,
        ]))
        logTextView.scrollToEndOfDocument(nil)
    }

    private func setBusy(_ isBusy: Bool) {
        busy = isBusy
        installBtn.isEnabled = !isBusy
        browseBtn.isEnabled = !isBusy
        uninstallBtn.isEnabled = !isBusy && InstallerCore.isNativePluginInstalled(activeInstallDir)
    }

    @objc private func onBrowseApp() {
        let panel = NSOpenPanel()
        panel.title = "选择 Antigravity.app"
        panel.allowedContentTypes = [.applicationBundle]
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        panel.directoryURL = URL(fileURLWithPath: "/Applications")
        if panel.runModal() == .OK, let url = panel.url {
            appPathField.stringValue = url.path
            detectedAntigravityApp = url.path
            launchBtn.isEnabled = true
        }
    }

    @objc private func onInstall() {
        guard !busy else { return }
        logTextView.string = ""
        setBusy(true)
        var runOpts = opts
        runOpts.installDir = activeInstallDir
        let typedApp = appPathField.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        if !typedApp.isEmpty {
            runOpts.antigravityApp = typedApp
        }
        runOpts.desktopShortcut = (shortcutCheck.state == .on)
        runOpts.noDesktopShortcut = (shortcutCheck.state != .on)
        runOpts.addDockIcon = (dockCheck.state == .on)
        runOpts.noDockAdd = (dockCheck.state != .on)

        DispatchQueue.global(qos: .userInitiated).async {
            do {
                let res = try InstallerCore.runInstall(opts: runOpts) { pct, msg in
                    DispatchQueue.main.async {
                        self.progressBar.progress = pct
                        self.progressBar.isSuccess = false
                        self.appendLog("[✓] \(msg)")
                    }
                }
                DispatchQueue.main.async {
                    self.setBusy(false)
                    if res.ok {
                        self.setStatus(
                            color: ClaudePalette.progressSuccess,
                            headline: res.headline,
                            detail: res.detail,
                            pct: 100,
                            success: true
                        )
                        self.setInstallButtonTitle("重新安装")
                        self.uninstallBtn.isEnabled = true
                        self.launchBtn.isEnabled = !(res.antigravityApp ?? self.detectedAntigravityApp).isEmpty
                    } else {
                        self.setStatus(
                            color: ClaudePalette.terracotta,
                            headline: res.headline,
                            detail: res.error ?? res.detail,
                            pct: 100,
                            success: false
                        )
                    }
                }
            } catch {
                DispatchQueue.main.async {
                    self.setBusy(false)
                    self.appendLog("[!] 安装失败: \(error.localizedDescription)")
                    self.setStatus(
                        color: ClaudePalette.terracotta,
                        headline: "安装中止",
                        detail: error.localizedDescription,
                        pct: 0,
                        success: false
                    )
                }
            }
        }
    }

    @objc private func onUninstall() {
        guard !busy else { return }
        let alert = NSAlert()
        alert.messageText = "卸载 Claude Studio 原生插件？"
        alert.informativeText = "将关闭宿主插件开关、删除插件目录并清理启动入口（如曾新增 Dock 栏图标将自动移除）。\n\n您的个人配置 (plugin_data) 与自定义脚本将完整保留。"
        alert.addButton(withTitle: "确认卸载")
        alert.addButton(withTitle: "取消")
        if alert.runModal() != .alertFirstButtonReturn { return }

        logTextView.string = ""
        setBusy(true)
        var runOpts = opts
        runOpts.installDir = activeInstallDir

        DispatchQueue.global(qos: .userInitiated).async {
            do {
                let res = try InstallerCore.runUninstall(opts: runOpts) { pct, msg in
                    DispatchQueue.main.async {
                        self.progressBar.progress = pct
                        self.appendLog("[✓] \(msg)")
                    }
                }
                DispatchQueue.main.async {
                    self.setBusy(false)
                    self.setStatus(
                        color: ClaudePalette.progressSuccess,
                        headline: res.headline,
                        detail: res.detail,
                        pct: 100,
                        success: true
                    )
                    self.setInstallButtonTitle("一键安装")
                    self.uninstallBtn.isEnabled = false
                }
            } catch {
                DispatchQueue.main.async {
                    self.setBusy(false)
                    self.appendLog("[!] 卸载失败: \(error.localizedDescription)")
                }
            }
        }
    }

    @objc private func onOpenDir() {
        let fm = FileManager.default
        let target = fm.fileExists(atPath: activeInstallDir)
            ? activeInstallDir
            : (activeInstallDir as NSString).deletingLastPathComponent
        try? fm.createDirectory(atPath: target, withIntermediateDirectories: true)
        NSWorkspace.shared.open(URL(fileURLWithPath: target))
    }

    @objc private func onLaunchAntigravity() {
        let app = appPathField.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        let targetApp = app.isEmpty ? detectedAntigravityApp : app
        guard !targetApp.isEmpty else { return }
        appendLog("[✓] 正在启动 Antigravity (--remote-debugging-port=0)...")
        DispatchQueue.global(qos: .userInitiated).async {
            let launched = InstallerCore.launchAntigravityWithCdp(appPath: targetApp, overrideCdpPort: self.opts.cdpPort)
            if !launched {
                DispatchQueue.main.async {
                    self.appendLog("[!] Antigravity 未能在超时时间内自动退出，请先手动退出（⌘Q）后再重新启动。")
                    let alert = NSAlert()
                    alert.messageText = "请先手动退出 Antigravity"
                    alert.informativeText = "Antigravity 未能在超时时间内自动退出（可能存在未保存的内容或确认弹窗）。请手动按 ⌘Q 退出后，再点击「启动 Antigravity」。"
                    alert.addButton(withTitle: "确定")
                    alert.runModal()
                }
            }
        }
    }

    @objc private func onClose() {
        NSApplication.shared.terminate(nil)
    }
}

enum InstallerAppRunner {
    static func runGui(opts: InstallerOptions) {
        let app = NSApplication.shared
        app.setActivationPolicy(.regular)
        let controller = InstallerWindowController(opts: opts)
        app.delegate = controller
        controller.showWindow(nil)
        controller.window?.makeKeyAndOrderFront(nil)
        controller.window?.makeFirstResponder(nil)
        app.activate(ignoringOtherApps: true)
        app.run()
    }
}
