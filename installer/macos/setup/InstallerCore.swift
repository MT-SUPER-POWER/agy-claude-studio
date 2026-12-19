import AppKit
import Foundation

struct InstallerOptions {
    var uninstall = false
    var silent = false
    var statusOnly = false
    var noAutostart = false
    var noKillLegacy = false
    var desktopShortcut = true
    var noDesktopShortcut = false
    var addDockIcon = false
    var noDockAdd = false
    var installDir: String?
    var antigravityApp: String?
    var cdpPort: Int?
    var outFile: String?
    var showHelp = false
}

struct AntigravityDetectResult {
    var appPath: String = ""
    var version: String = ""
    var isRunning = false
}

struct LegacyDetectSummary {
    var hasLegacyPlist = false
    var hasEnabledUpstreamStylePlugin = false
    var upstreamStylePluginDir = ""
    var items: [String] = []
}

struct OperationResult: Encodable {
    var ok = false
    var mode = ""
    var installType = "native-plugin"
    var installerVersion = PluginManifest.unknownVersion
    var installed = false
    var installedVersion: String?
    var headline = ""
    var detail = ""
    var installDir = ""
    var pluginDataDir = ""
    var launcherAppPath: String?
    var desktopLauncherAppPath: String?
    var dockUpdated = false
    var dockAction: String?
    var antigravityApp: String?
    var antigravityVersion: String?
    var antigravityRunning = false
    var antigravityRunningWithoutCdp = false
    var hostPluginEnabled = false
    var cdpPort: Int?
    var cleanedPages: [String] = []
    var cleanedLegacyItems: [String] = []
    var preservedExistingConfig = false
    var migratedConfigFrom: String?
    var configSummary: String?
    var error: String?
}

struct HostPluginStateSnapshot {
    var fileExisted = false
    var originalData: Data?
}

enum PluginIdentityKind {
    case none
    case studio
    case foreign
}

enum InstallerError: LocalizedError {
    case message(String)

    var errorDescription: String? {
        switch self {
        case .message(let msg):
            return msg
        }
    }
}

enum InstallerCore {
    static let pluginId = "agy-claude-studio"
    static let legacyStyleId = "agy-claude-style"
    static let launcherBundleName = "Antigravity (Claude Studio).app"
    static let launcherBundleId = "dev.agy.claude-studio.launcher"
    static let antigravityBundleId = "com.google.antigravity"
    static let legacyPlistNames = [
        "com.agy.claude-style.plist",
        "com.agy.claude-studio.plist",
    ]

    static let embeddedVersion: String = readEmbeddedVersion() ?? PluginManifest.unknownVersion

    static func testSystemRoot() -> String? {
        guard let raw = ProcessInfo.processInfo.environment["AGY_CS_TEST_SYSTEM_ROOT"]?.trimmingCharacters(in: .whitespacesAndNewlines),
              !raw.isEmpty
        else {
            return nil
        }
        return (raw as NSString).standardizingPath
    }

    static func userHomeDir() -> String {
        if let root = testSystemRoot() {
            return (root as NSString).appendingPathComponent("Home")
        }
        return FileManager.default.homeDirectoryForCurrentUser.path
    }

    static func defaultInstallDir() -> String {
        return (((userHomeDir() as NSString)
            .appendingPathComponent(".gemini") as NSString)
            .appendingPathComponent("config/plugins") as NSString)
            .appendingPathComponent(pluginId)
    }

    static func pluginDataDir() -> String {
        return (((userHomeDir() as NSString)
            .appendingPathComponent(".gemini") as NSString)
            .appendingPathComponent("antigravity/plugin_data") as NSString)
            .appendingPathComponent(pluginId)
    }

    static func legacyStylePluginDataDir() -> String {
        return (((userHomeDir() as NSString)
            .appendingPathComponent(".gemini") as NSString)
            .appendingPathComponent("antigravity/plugin_data") as NSString)
            .appendingPathComponent(legacyStyleId)
    }

    static func legacyStylePluginDir() -> String {
        return (((userHomeDir() as NSString)
            .appendingPathComponent(".gemini") as NSString)
            .appendingPathComponent("config/plugins") as NSString)
            .appendingPathComponent(legacyStyleId)
    }

    static func hostConfigPath() -> String {
        if let raw = ProcessInfo.processInfo.environment["AGY_CLAUDE_STUDIO_ANTIGRAVITY_CONFIG"]?
            .trimmingCharacters(in: .whitespacesAndNewlines),
           !raw.isEmpty
        {
            return (raw as NSString).standardizingPath
        }
        return ((userHomeDir() as NSString)
            .appendingPathComponent(".gemini/config") as NSString)
            .appendingPathComponent("config.json")
    }

    static func launchAgentsDir() -> String {
        return (userHomeDir() as NSString).appendingPathComponent("Library/LaunchAgents")
    }

    static func applicationsLauncherPath() -> String {
        if testSystemRoot() == nil, FileManager.default.isWritableFile(atPath: "/Applications") {
            return ("/Applications" as NSString).appendingPathComponent(launcherBundleName)
        }
        return ((userHomeDir() as NSString)
            .appendingPathComponent("Applications") as NSString)
            .appendingPathComponent(launcherBundleName)
    }

    static func allCandidateApplicationsLauncherPaths() -> [String] {
        var candidates: [String] = [
            applicationsLauncherPath(),
            ((userHomeDir() as NSString)
                .appendingPathComponent("Applications") as NSString)
                .appendingPathComponent(launcherBundleName),
        ]
        if testSystemRoot() == nil {
            candidates.append(("/Applications" as NSString).appendingPathComponent(launcherBundleName))
        }
        var seen = Set<String>()
        var result: [String] = []
        for path in candidates {
            let std = (path as NSString).standardizingPath
            if seen.insert(std).inserted {
                result.append(std)
            }
        }
        return result
    }

    static func desktopLauncherPath() -> String {
        return ((userHomeDir() as NSString)
            .appendingPathComponent("Desktop") as NSString)
            .appendingPathComponent(launcherBundleName)
    }

    static func isStudioLauncherBundle(_ bundlePath: String) -> Bool {
        let infoPlist = (bundlePath as NSString).appendingPathComponent("Contents/Info.plist")
        guard let dict = NSDictionary(contentsOfFile: infoPlist),
              let bundleId = dict["CFBundleIdentifier"] as? String
        else {
            return false
        }
        return bundleId.trimmingCharacters(in: .whitespacesAndNewlines) == launcherBundleId
    }

    static func createDesktopLauncherShortcut(at deskLauncher: String, pointingTo targetApp: String) throws {
        let fm = FileManager.default
        let desktopDir = (deskLauncher as NSString).deletingLastPathComponent
        try fm.createDirectory(atPath: desktopDir, withIntermediateDirectories: true)
        if isSymlink(deskLauncher) {
            try fm.removeItem(atPath: deskLauncher)
        } else if fm.fileExists(atPath: deskLauncher) {
            if isStudioLauncherBundle(deskLauncher) {
                try fm.removeItem(atPath: deskLauncher)
            } else {
                throw InstallerError.message("桌面路径已存在其他文件或应用，已拒绝覆盖: \(deskLauncher)")
            }
        }
        try fm.createSymbolicLink(atPath: deskLauncher, withDestinationPath: targetApp)
    }

    static func locatePayloadZip() -> String? {
        if let resUrl = Bundle.main.url(forResource: "AGY_PAYLOAD", withExtension: "zip"),
           FileManager.default.fileExists(atPath: resUrl.path)
        {
            return resUrl.path
        }
        if let exeUrl = Bundle.main.executableURL {
            let macOsDir = exeUrl.deletingLastPathComponent()
            let contentsDir = macOsDir.deletingLastPathComponent()
            let bundleRes = contentsDir.appendingPathComponent("Resources/AGY_PAYLOAD.zip")
            if FileManager.default.fileExists(atPath: bundleRes.path) {
                return bundleRes.path
            }
            let sibling = macOsDir.appendingPathComponent("AGY_PAYLOAD.zip")
            if FileManager.default.fileExists(atPath: sibling.path) {
                return sibling.path
            }
        }
        return nil
    }

    static func locateAppIconIcns() -> String? {
        if let resUrl = Bundle.main.url(forResource: "AppIcon", withExtension: "icns"),
           FileManager.default.fileExists(atPath: resUrl.path)
        {
            return resUrl.path
        }
        if let exeUrl = Bundle.main.executableURL {
            let candidate = exeUrl.deletingLastPathComponent()
                .deletingLastPathComponent()
                .appendingPathComponent("Resources/AppIcon.icns")
            if FileManager.default.fileExists(atPath: candidate.path) {
                return candidate.path
            }
        }
        return nil
    }

    static func readEmbeddedVersion() -> String? {
        guard let zipPath = locatePayloadZip() else { return nil }
        let res = runProcess("/usr/bin/unzip", ["-p", zipPath, "manifest.json"], captureData: true)
        guard res.exitCode == 0, let data = res.stdoutData else { return nil }
        return PluginManifest.readVersionOptional(fromJsonData: data)
    }

    static func isSymlink(_ path: String) -> Bool {
        var st = stat()
        if lstat(path, &st) != 0 { return false }
        return (st.st_mode & S_IFMT) == S_IFLNK
    }

    static func hasSymlinkInExistingAncestors(of targetPath: String) -> String? {
        let normalized = (targetPath as NSString).standardizingPath
        var current = normalized
        while !current.isEmpty, current != "/" {
            if isSymlink(current) {
                return current
            }
            let parent = (current as NSString).deletingLastPathComponent
            if parent == current { break }
            current = parent
        }
        return nil
    }

    static func readPluginIdentity(_ dir: String) -> PluginIdentityKind {
        let fm = FileManager.default
        var isDir: ObjCBool = false
        guard fm.fileExists(atPath: dir, isDirectory: &isDir), isDir.boolValue else {
            return .none
        }
        let pluginJson = (dir as NSString).appendingPathComponent("plugin.json")
        if fm.fileExists(atPath: pluginJson),
           let data = fm.contents(atPath: pluginJson),
           let obj = try? JSONSerialization.jsonObject(with: data, options: []) as? [String: Any],
           let name = obj["name"] as? String
        {
            return name.trimmingCharacters(in: .whitespacesAndNewlines) == pluginId ? .studio : .foreign
        }
        let sidecarMain = (dir as NSString).appendingPathComponent("sidecars/studio/main.mjs")
        if fm.fileExists(atPath: sidecarMain) {
            return .studio
        }
        return .foreign
    }

    static func isNativePluginInstalled(_ installDir: String) -> Bool {
        let fm = FileManager.default
        return fm.fileExists(atPath: (installDir as NSString).appendingPathComponent("plugin.json"))
            && fm.fileExists(atPath: (installDir as NSString).appendingPathComponent("sidecars/studio/main.mjs"))
    }

    static func validateStudioInstallTarget(_ rawDir: String) throws -> String {
        let expanded = (rawDir as NSString).expandingTildeInPath
        let clean = ((expanded as NSString).standardizingPath as NSString).resolvingSymlinksInPath
        let rawStandardized = (expanded as NSString).standardizingPath
        if isSymlink(rawStandardized) {
            throw InstallerError.message("目标目录为符号链接，已中止安装以防路径穿越: \(rawStandardized)")
        }
        // Check ancestor components above existing dir excluding system /var -> /private/var symlink
        if FileManager.default.fileExists(atPath: rawStandardized),
           let sym = hasSymlinkInExistingAncestors(of: rawStandardized),
           sym == rawStandardized
        {
            throw InstallerError.message("目标目录为符号链接，已中止安装以防路径穿越: \(sym)")
        }
        let target = rawStandardized
        let fm = FileManager.default
        var isDir: ObjCBool = false
        if fm.fileExists(atPath: target, isDirectory: &isDir) {
            if !isDir.boolValue {
                throw InstallerError.message("安装目标路径已存在同名文件: \(target)")
            }
            if readPluginIdentity(target) == .foreign {
                throw InstallerError.message("目标目录包含非 Claude Studio 插件文件，已拒绝覆盖: \(target)")
            }
        } else {
            // Ensure parent chain down from userHome doesn't contain a symlink
            let parent = (target as NSString).deletingLastPathComponent
            if isSymlink(parent) {
                throw InstallerError.message("目标父目录为符号链接，已中止安装: \(parent)")
            }
        }
        _ = clean
        return target
    }

    static func validateStudioUninstallTarget(_ rawDir: String) throws -> String {
        let expanded = ((rawDir as NSString).expandingTildeInPath as NSString).standardizingPath
        if isSymlink(expanded) {
            throw InstallerError.message("目标目录为符号链接，已拒绝卸载操作: \(expanded)")
        }
        if FileManager.default.fileExists(atPath: expanded), readPluginIdentity(expanded) == .foreign {
            throw InstallerError.message("目标目录属于其他插件而非 Claude Studio，已拒绝卸载删除: \(expanded)")
        }
        return expanded
    }

    static func preValidateArchiveEntries(zipPath: String) throws -> [String] {
        let res = runProcess("/usr/bin/unzip", ["-Z1", zipPath], captureData: true)
        guard res.exitCode == 0, let data = res.stdoutData, let listing = String(data: data, encoding: .utf8) else {
            throw InstallerError.message("无法读取内嵌插件归档清单 (AGY_PAYLOAD.zip)")
        }
        var entries: [String] = []
        for rawLine in listing.components(separatedBy: .newlines) {
            let line = rawLine.trimmingCharacters(in: CharacterSet(charactersIn: "\r"))
            if line.isEmpty { continue }
            if line.hasPrefix("/") || line.contains("\\") || line.contains("\0") {
                throw InstallerError.message("内嵌归档包含非法路径条目: \(line)")
            }
            let components = line.split(separator: "/").map(String.init)
            if components.contains("..") || components.contains(".") {
                throw InstallerError.message("内嵌归档包含路径穿越条目: \(line)")
            }
            entries.append(line)
        }
        if entries.isEmpty {
            throw InstallerError.message("内嵌插件归档为空")
        }
        return entries
    }

    static func isHostPluginEnabled(_ id: String) -> Bool {
        let cfgPath = hostConfigPath()
        guard let data = FileManager.default.contents(atPath: cfgPath),
              let root = try? JSONSerialization.jsonObject(with: data, options: []) as? [String: Any],
              let plugins = root["plugins"] as? [String: Any],
              let entry = plugins[id] as? [String: Any],
              let enabled = entry["enabled"] as? Bool
        else {
            return false
        }
        return enabled
    }

    static func detectLegacyInstalls(_ installDir: String) -> LegacyDetectSummary {
        var summary = LegacyDetectSummary()
        let fm = FileManager.default
        let laDir = launchAgentsDir()
        for plistName in legacyPlistNames {
            let path = (laDir as NSString).appendingPathComponent(plistName)
            if fm.fileExists(atPath: path) {
                summary.hasLegacyPlist = true
                summary.items.append("LaunchAgent: \(path)")
            }
        }
        let upstreamDir = legacyStylePluginDir()
        if fm.fileExists(atPath: upstreamDir), isHostPluginEnabled(legacyStyleId) {
            summary.hasEnabledUpstreamStylePlugin = true
            summary.upstreamStylePluginDir = upstreamDir
            summary.items.append("旧版插件已启用: \(legacyStyleId)")
        }
        _ = installDir
        return summary
    }

    static func detectAntigravityApp(overridePath: String? = nil) -> AntigravityDetectResult {
        var result = AntigravityDetectResult()
        let fm = FileManager.default
        let home = userHomeDir()
        var candidates: [String] = []
        if let ov = overridePath?.trimmingCharacters(in: .whitespacesAndNewlines), !ov.isEmpty {
            candidates.append((ov as NSString).expandingTildeInPath)
        }
        candidates.append((home as NSString).appendingPathComponent("Applications/Antigravity.app"))
        candidates.append("/Applications/Antigravity.app")
        candidates.append((home as NSString).appendingPathComponent("Applications/Antigravity IDE.app"))
        candidates.append("/Applications/Antigravity IDE.app")

        if testSystemRoot() == nil,
           let bundleUrl = NSWorkspace.shared.urlForApplication(withBundleIdentifier: antigravityBundleId)
        {
            candidates.append(bundleUrl.path)
        }

        for cand in candidates {
            let clean = (cand as NSString).standardizingPath
            var isDir: ObjCBool = false
            if fm.fileExists(atPath: clean, isDirectory: &isDir), isDir.boolValue {
                let infoPlist = (clean as NSString).appendingPathComponent("Contents/Info.plist")
                if fm.fileExists(atPath: infoPlist) {
                    result.appPath = clean
                    if let dict = NSDictionary(contentsOfFile: infoPlist),
                       let ver = dict["CFBundleShortVersionString"] as? String
                    {
                        result.version = ver.trimmingCharacters(in: .whitespacesAndNewlines)
                    }
                    break
                }
            }
        }

        if testSystemRoot() == nil {
            let running = NSRunningApplication.runningApplications(withBundleIdentifier: antigravityBundleId)
            result.isRunning = !running.isEmpty
        }
        return result
    }

    private static func captureHostPluginState() -> HostPluginStateSnapshot {
        let cfgPath = hostConfigPath()
        let fm = FileManager.default
        if fm.fileExists(atPath: cfgPath) {
            return HostPluginStateSnapshot(
                fileExisted: true,
                originalData: fm.contents(atPath: cfgPath)
            )
        }
        return HostPluginStateSnapshot(fileExisted: false, originalData: nil)
    }

    private static func restoreHostPluginState(_ snapshot: HostPluginStateSnapshot) {
        let cfgPath = hostConfigPath()
        let fm = FileManager.default
        if snapshot.fileExisted, let data = snapshot.originalData {
            try? data.write(to: URL(fileURLWithPath: cfgPath), options: .atomic)
        } else if !snapshot.fileExisted {
            try? fm.removeItem(atPath: cfgPath)
        }
    }

    @discardableResult
    static func setHostPluginEnabled(enabled: Bool, disableLegacyStyle: Bool, log: (String) -> Void) -> Bool {
        let cfgPath = hostConfigPath()
        let fm = FileManager.default
        let parentDir = (cfgPath as NSString).deletingLastPathComponent
        do {
            try fm.createDirectory(atPath: parentDir, withIntermediateDirectories: true)
            var root: [String: Any] = [:]
            if fm.fileExists(atPath: cfgPath) {
                guard let existingData = fm.contents(atPath: cfgPath) else {
                    log("读取宿主 config.json 失败")
                    return false
                }
                let trimmed = String(data: existingData, encoding: .utf8)?
                    .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                if !trimmed.isEmpty {
                    guard let parsed = try JSONSerialization.jsonObject(with: existingData, options: []) as? [String: Any] else {
                        log("宿主 config.json 格式损坏，未覆盖修改")
                        return false
                    }
                    root = parsed
                }
            }

            var plugins = (root["plugins"] as? [String: Any]) ?? [:]
            var studioEntry = (plugins[pluginId] as? [String: Any]) ?? [:]
            studioEntry["enabled"] = enabled
            plugins[pluginId] = studioEntry

            if disableLegacyStyle, var legacyEntry = plugins[legacyStyleId] as? [String: Any] {
                legacyEntry["enabled"] = false
                plugins[legacyStyleId] = legacyEntry
                log("已在宿主 config.json 中停用旧版插件: \(legacyStyleId)")
            }

            root["plugins"] = plugins
            let serialized = try JSONSerialization.data(
                withJSONObject: root,
                options: [.prettyPrinted, .sortedKeys]
            )
            var finalData = serialized
            finalData.append(0x0A)
            try finalData.write(to: URL(fileURLWithPath: cfgPath), options: .atomic)
            log("已\(enabled ? "启用" : "停用")宿主原生插件配置: \(cfgPath)")
            return true
        } catch {
            log("更新宿主 config.json 失败: \(error.localizedDescription)")
            return false
        }
    }

    private static func stopProcessesInDirectory(_ dir: String, log: (String) -> Void) {
        let normalizedTarget = ((dir as NSString).standardizingPath as NSString).resolvingSymlinksInPath
        let rawTarget = (dir as NSString).standardizingPath
        let myPid = getpid()
        let parentPid = getppid()
        let res = runProcess("/bin/ps", ["-ww", "-axo", "pid=,args="], captureData: true)
        guard res.exitCode == 0,
              let data = res.stdoutData,
              let output = String(data: data, encoding: .utf8)
        else { return }

        for rawLine in output.components(separatedBy: .newlines) {
            let line = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
            if line.isEmpty { continue }
            guard let spaceIdx = line.firstIndex(where: { $0.isWhitespace }) else { continue }
            let pidStr = String(line[..<spaceIdx])
            let cmdArgs = String(line[spaceIdx...]).trimmingCharacters(in: .whitespacesAndNewlines)
            guard let pid = Int32(pidStr), pid > 0, pid != myPid, pid != parentPid else { continue }
            if cmdArgs.contains(normalizedTarget) || cmdArgs.contains(rawTarget) {
                log("终止插件关联进程 PID \(pid)")
                kill(pid, SIGTERM)
                usleep(200_000)
                if kill(pid, 0) == 0 {
                    kill(pid, SIGKILL)
                }
            }
        }
    }

    private static func cleanupLegacyLaunchAgents(log: (String) -> Void) -> [String] {
        var cleaned: [String] = []
        let fm = FileManager.default
        let laDir = launchAgentsDir()
        let uid = getuid()
        for plistName in legacyPlistNames {
            let path = (laDir as NSString).appendingPathComponent(plistName)
            guard fm.fileExists(atPath: path) else { continue }
            if testSystemRoot() == nil {
                _ = runProcess("/bin/launchctl", ["bootout", "gui/\(uid)", path], captureData: false)
                _ = runProcess("/bin/launchctl", ["unload", "-w", path], captureData: false)
            }
            do {
                try fm.removeItem(atPath: path)
                cleaned.append("LaunchAgent: \(plistName)")
                log("已清理旧版 LaunchAgent: \(path)")
            } catch {
                log("清理旧版 LaunchAgent 失败 (\(plistName)): \(error.localizedDescription)")
            }
        }
        return cleaned
    }

    private static func preserveOrMigrateUserConfig(result: inout OperationResult, log: (String) -> Void) {
        let fm = FileManager.default
        let dataDir = pluginDataDir()
        try? fm.createDirectory(atPath: dataDir, withIntermediateDirectories: true)
        let currentCfg = (dataDir as NSString).appendingPathComponent("config.json")
        if fm.fileExists(atPath: currentCfg) {
            result.preservedExistingConfig = true
            log("已保留现有插件用户配置: \(currentCfg)")
            return
        }
        let legacyCfg = (legacyStylePluginDataDir() as NSString).appendingPathComponent("config.json")
        if fm.fileExists(atPath: legacyCfg) {
            do {
                try fm.copyItem(atPath: legacyCfg, toPath: currentCfg)
                result.migratedConfigFrom = legacyCfg
                log("已从旧版插件迁移用户配置: \(legacyCfg)")
            } catch {
                log("迁移旧版配置失败: \(error.localizedDescription)")
            }
        }
    }

    private static func deployPayloadArchive(zipPath: String, installDir: String, log: (String) -> Void) throws {
        let fm = FileManager.default
        let tmpStage = (NSTemporaryDirectory() as NSString)
            .appendingPathComponent("agy-cs-stage-\(UUID().uuidString)")
        try fm.createDirectory(atPath: tmpStage, withIntermediateDirectories: true)
        defer { try? fm.removeItem(atPath: tmpStage) }

        let unzipRes = runProcess("/usr/bin/unzip", ["-o", "-q", zipPath, "-d", tmpStage], captureData: true)
        guard unzipRes.exitCode == 0 else {
            throw InstallerError.message("解压内嵌插件包失败 (unzip exit \(unzipRes.exitCode))")
        }

        // Reject any symlinks inside extracted staging tree
        if let enumerator = fm.enumerator(atPath: tmpStage) {
            while let rel = enumerator.nextObject() as? String {
                let full = (tmpStage as NSString).appendingPathComponent(rel)
                if isSymlink(full) {
                    throw InstallerError.message("检测到内嵌归档包含不安全符号链接: \(rel)")
                }
            }
        }

        try fm.createDirectory(atPath: installDir, withIntermediateDirectories: true)
        if isSymlink(installDir) {
            throw InstallerError.message("目标目录为符号链接，已中止部署: \(installDir)")
        }

        guard let enumerator = fm.enumerator(atPath: tmpStage) else {
            throw InstallerError.message("无法遍历解压临时目录")
        }
        while let rel = enumerator.nextObject() as? String {
            let srcPath = (tmpStage as NSString).appendingPathComponent(rel)
            var isDir: ObjCBool = false
            guard fm.fileExists(atPath: srcPath, isDirectory: &isDir) else { continue }
            let destPath = (installDir as NSString).appendingPathComponent(rel)
            if isDir.boolValue {
                try fm.createDirectory(atPath: destPath, withIntermediateDirectories: true)
                continue
            }
            if rel.hasPrefix("scripts/ops/") && fm.fileExists(atPath: destPath) {
                continue
            }
            let destParent = (destPath as NSString).deletingLastPathComponent
            try fm.createDirectory(atPath: destParent, withIntermediateDirectories: true)
            if fm.fileExists(atPath: destPath) {
                try fm.removeItem(atPath: destPath)
            }
            try fm.copyItem(atPath: srcPath, toPath: destPath)
        }
        log("已部署完整原生插件至: \(installDir)")
    }

    static func createDirectAntigravityLauncher(
        at launcherAppPath: String,
        antigravityApp: String,
        iconIcnsPath: String?
    ) throws {
        let fm = FileManager.default
        let contentsDir = (launcherAppPath as NSString).appendingPathComponent("Contents")
        let macOsDir = (contentsDir as NSString).appendingPathComponent("MacOS")
        let resDir = (contentsDir as NSString).appendingPathComponent("Resources")

        if isSymlink(launcherAppPath) {
            try fm.removeItem(atPath: launcherAppPath)
        } else if fm.fileExists(atPath: launcherAppPath) {
            try fm.removeItem(atPath: launcherAppPath)
        }
        try fm.createDirectory(atPath: macOsDir, withIntermediateDirectories: true)
        try fm.createDirectory(atPath: resDir, withIntermediateDirectories: true)

        let escapedTarget = antigravityApp.replacingOccurrences(of: "'", with: "'\\''")
        let launchScript = """
        #!/bin/sh
        APP_PATH='\(escapedTarget)'
        if [ ! -d "$APP_PATH" ]; then
          APP_PATH="/Applications/Antigravity.app"
        fi
        APP_PATH="${APP_PATH%/}"
        EXEC_DIR="$APP_PATH/Contents/MacOS/"
        BUNDLE_EXEC=""
        if [ -f "$APP_PATH/Contents/Info.plist" ]; then
          BUNDLE_EXEC="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$APP_PATH/Contents/Info.plist" 2>/dev/null || true)"
        fi
        TARGET_EXEC=""
        if [ -n "$BUNDLE_EXEC" ]; then
          TARGET_EXEC="$EXEC_DIR$BUNDLE_EXEC"
        fi
        find_target_pids() {
          /bin/ps -ww -axo pid=,args= | /usr/bin/awk -v exec_path="$TARGET_EXEC" -v exec_dir="$EXEC_DIR" '
            {
              pid = $1
              sub(/^[[:space:]]*[0-9]+[[:space:]]+/, "")
              if (exec_path != "") {
                if ($0 == exec_path || index($0, exec_path " ") == 1) print pid
              } else {
                if (index($0, exec_dir) == 1) print pid
              }
            }
          '
        }
        PORT_FILE="$HOME/Library/Application Support/Antigravity/DevToolsActivePort"
        PIDS="$(find_target_pids)"
        if [ -n "$PIDS" ]; then
          NEED_RESTART=1
          if [ -f "$PORT_FILE" ]; then
            PORT="$(head -n 1 "$PORT_FILE" | tr -d '[:space:]')"
            if [ -n "$PORT" ] && curl -fsS --max-time 1 "http://127.0.0.1:${PORT}/json/version" >/dev/null 2>&1; then
              NEED_RESTART=0
            fi
          fi
          if [ "$NEED_RESTART" -eq 1 ]; then
            for pid in $PIDS; do
              kill -TERM "$pid" >/dev/null 2>&1 || true
            done
            i=0
            while [ $i -lt 30 ] && [ -n "$(find_target_pids)" ]; do
              sleep 0.2
              i=$((i + 1))
            done
            if [ -n "$(find_target_pids)" ]; then
              /usr/bin/osascript -e 'display dialog "Antigravity 未能在超时时间内自动退出（可能存在未保存的内容或确认弹窗）。请先手动退出 Antigravity（⌘Q），再重新点击「Antigravity (Claude Studio)」启动。" buttons {"确定"} default button 1 with icon caution with title "Antigravity (Claude Studio)"' >/dev/null 2>&1 || true
              echo "Antigravity did not exit gracefully within timeout. Please quit Antigravity manually and relaunch." >&2
              exit 1
            fi
            rm -f "$PORT_FILE"
            sleep 0.25
          fi
        fi
        exec /usr/bin/open -a "$APP_PATH" --args --remote-debugging-port=0 "$@"
        """

        let execPath = (macOsDir as NSString).appendingPathComponent("launch")
        try launchScript.write(toFile: execPath, atomically: true, encoding: .utf8)
        try fm.setAttributes([.posixPermissions: NSNumber(value: Int16(0o755))], ofItemAtPath: execPath)

        if let iconIcnsPath, fm.fileExists(atPath: iconIcnsPath) {
            let destIcon = (resDir as NSString).appendingPathComponent("AppIcon.icns")
            try? fm.copyItem(atPath: iconIcnsPath, toPath: destIcon)
        }

        let plistDict: [String: Any] = [
            "CFBundleDevelopmentRegion": "zh_CN",
            "CFBundleExecutable": "launch",
            "CFBundleIdentifier": launcherBundleId,
            "CFBundleInfoDictionaryVersion": "6.0",
            "CFBundleName": "Antigravity (Claude Studio)",
            "CFBundleDisplayName": "Antigravity (Claude Studio)",
            "CFBundlePackageType": "APPL",
            "CFBundleShortVersionString": embeddedVersion,
            "CFBundleVersion": embeddedVersion,
            "CFBundleIconFile": "AppIcon",
            "LSMinimumSystemVersion": "13.0",
            "LSUIElement": true,
            "NSHighResolutionCapable": true,
        ]
        let plistPath = (contentsDir as NSString).appendingPathComponent("Info.plist")
        let plistData = try PropertyListSerialization.data(fromPropertyList: plistDict, format: .xml, options: 0)
        try plistData.write(to: URL(fileURLWithPath: plistPath), options: .atomic)

        if testSystemRoot() == nil {
            _ = runProcess("/usr/bin/codesign", ["--force", "--deep", "--sign", "-", launcherAppPath], captureData: false)
        }
    }

    private struct DockRestoreState: Codable {
        var originalAppPath: String
        var replacedInPlace: Bool
    }

    static func dockPlistPath() -> String {
        return ((userHomeDir() as NSString)
            .appendingPathComponent("Library/Preferences") as NSString)
            .appendingPathComponent("com.apple.dock.plist")
    }

    static func dockRestoreStatePath() -> String {
        return (pluginDataDir() as NSString).appendingPathComponent("dock-restore.json")
    }

    private static func readDockPlist() -> [String: Any]? {
        let fm = FileManager.default
        if testSystemRoot() != nil {
            let path = dockPlistPath()
            guard fm.fileExists(atPath: path), let data = fm.contents(atPath: path) else {
                return nil
            }
            return (try? PropertyListSerialization.propertyList(from: data, options: [], format: nil)) as? [String: Any]
        }

        let exported = runProcess("/usr/bin/defaults", ["export", "com.apple.dock", "-"], captureData: true)
        if exported.exitCode == 0,
           let data = exported.stdoutData,
           !data.isEmpty,
           let parsed = (try? PropertyListSerialization.propertyList(from: data, options: [], format: nil)) as? [String: Any]
        {
            return parsed
        }

        let path = dockPlistPath()
        guard fm.fileExists(atPath: path), let data = fm.contents(atPath: path) else {
            return nil
        }
        return (try? PropertyListSerialization.propertyList(from: data, options: [], format: nil)) as? [String: Any]
    }

    private static func writeDockPlist(_ plist: [String: Any]) -> Bool {
        guard let data = try? PropertyListSerialization.data(fromPropertyList: plist, format: .binary, options: 0) else {
            return false
        }
        let fm = FileManager.default
        if testSystemRoot() != nil {
            let path = dockPlistPath()
            let parent = (path as NSString).deletingLastPathComponent
            try? fm.createDirectory(atPath: parent, withIntermediateDirectories: true)
            do {
                try data.write(to: URL(fileURLWithPath: path), options: .atomic)
                return true
            } catch {
                return false
            }
        }

        let tmpUrl = fm.temporaryDirectory.appendingPathComponent("agy-cs-dock-\(UUID().uuidString).plist")
        defer { try? fm.removeItem(at: tmpUrl) }
        do {
            try data.write(to: tmpUrl, options: .atomic)
        } catch {
            return false
        }
        let imp = runProcess("/usr/bin/defaults", ["import", "com.apple.dock", tmpUrl.path], captureData: false)
        guard imp.exitCode == 0 else {
            return false
        }
        _ = runProcess("/usr/bin/killall", ["Dock"], captureData: false)
        return true
    }

    private static func dockEntryBundleId(_ item: [String: Any]) -> String {
        guard let tileData = item["tile-data"] as? [String: Any],
              let bundleId = tileData["bundle-identifier"] as? String
        else {
            return ""
        }
        return bundleId.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func dockEntryPath(_ item: [String: Any]) -> String {
        guard let tileData = item["tile-data"] as? [String: Any],
              let fileData = tileData["file-data"] as? [String: Any],
              let raw = fileData["_CFURLString"] as? String,
              !raw.isEmpty
        else {
            return ""
        }
        let decoded = URL(string: raw)?.path ?? raw
        let trimmed = decoded.count > 1 && decoded.hasSuffix("/") ? String(decoded.dropLast()) : decoded
        return (trimmed as NSString).standardizingPath
    }

    private static func isStockAntigravityDockEntry(_ item: [String: Any], targetAppPath: String) -> Bool {
        let bundleId = dockEntryBundleId(item).lowercased()
        if bundleId == "com.google.antigravity-ide" || bundleId.contains("antigravity-ide") {
            return false
        }
        if bundleId == antigravityBundleId.lowercased() {
            return true
        }
        if bundleId.isEmpty {
            let entryPath = dockEntryPath(item)
            let normalizedTarget = (targetAppPath as NSString).standardizingPath
            let base = (entryPath as NSString).lastPathComponent.lowercased()
            return (!normalizedTarget.isEmpty && entryPath == normalizedTarget) || base == "antigravity.app"
        }
        return false
    }

    private static func isStudioLauncherDockEntry(_ item: [String: Any], launcherPaths: [String]) -> Bool {
        let bundleId = dockEntryBundleId(item).lowercased()
        if bundleId == launcherBundleId.lowercased() {
            return true
        }
        let entryPath = dockEntryPath(item)
        let base = (entryPath as NSString).lastPathComponent.lowercased()
        if base == launcherBundleName.lowercased() {
            return true
        }
        for launcherPath in launcherPaths {
            let normalizedLauncher = (launcherPath as NSString).standardizingPath
            if !normalizedLauncher.isEmpty && entryPath == normalizedLauncher {
                return true
            }
        }
        return false
    }

    private static func makeDockAppTile(
        appPath: String,
        bundleId: String,
        label: String,
        existingItem: [String: Any]?
    ) -> [String: Any] {
        var item = existingItem ?? [:]
        item["tile-type"] = "file-tile"

        var tileData = (item["tile-data"] as? [String: Any]) ?? [:]
        tileData.removeValue(forKey: "book")
        tileData.removeValue(forKey: "file-mod-date")
        tileData.removeValue(forKey: "parent-mod-date")
        tileData["bundle-identifier"] = bundleId
        tileData["dock-extra"] = false
        tileData["file-label"] = label
        tileData["file-type"] = 41
        tileData["is-beta"] = false

        let appUrl = URL(fileURLWithPath: appPath, isDirectory: true)
        tileData["file-data"] = [
            "_CFURLString": appUrl.absoluteString,
            "_CFURLStringType": 15,
        ]
        if FileManager.default.fileExists(atPath: appPath),
           let bookmark = try? appUrl.bookmarkData(options: [], includingResourceValuesForKeys: nil, relativeTo: nil)
        {
            tileData["book"] = bookmark
        }

        item["tile-data"] = tileData
        return item
    }

    private static func saveDockRestoreState(_ state: DockRestoreState) {
        let path = dockRestoreStatePath()
        let parent = (path as NSString).deletingLastPathComponent
        try? FileManager.default.createDirectory(atPath: parent, withIntermediateDirectories: true)
        if let data = try? JSONEncoder().encode(state) {
            try? data.write(to: URL(fileURLWithPath: path), options: .atomic)
        }
    }

    private static func loadDockRestoreState() -> DockRestoreState? {
        let path = dockRestoreStatePath()
        guard let data = FileManager.default.contents(atPath: path) else {
            return nil
        }
        return try? JSONDecoder().decode(DockRestoreState.self, from: data)
    }

    private static func removeDockRestoreState() {
        let path = dockRestoreStatePath()
        if FileManager.default.fileExists(atPath: path) {
            try? FileManager.default.removeItem(atPath: path)
        }
    }

    static func syncDockLauncherOnInstall(
        launcherPath: String,
        antigravityApp: String,
        log: (String) -> Void
    ) -> (Bool, String) {
        guard var plist = readDockPlist() else {
            return (false, "unchanged")
        }
        var apps = plist["persistent-apps"] as? [[String: Any]] ?? []
        let candidatePaths = allCandidateApplicationsLauncherPaths()

        if let existingIdx = apps.firstIndex(where: { isStudioLauncherDockEntry($0, launcherPaths: candidatePaths) }) {
            apps[existingIdx] = makeDockAppTile(
                appPath: launcherPath,
                bundleId: launcherBundleId,
                label: "Antigravity (Claude Studio)",
                existingItem: apps[existingIdx]
            )
            plist["persistent-apps"] = apps
            if writeDockPlist(plist) {
                if loadDockRestoreState() == nil {
                    saveDockRestoreState(DockRestoreState(originalAppPath: antigravityApp, replacedInPlace: false))
                }
                log("已更新 Dock 栏 Claude Studio 启动入口")
                return (true, "updated")
            }
            return (false, "unchanged")
        }

        apps.append(
            makeDockAppTile(
                appPath: launcherPath,
                bundleId: launcherBundleId,
                label: "Antigravity (Claude Studio)",
                existingItem: nil
            )
        )
        plist["persistent-apps"] = apps
        if writeDockPlist(plist) {
            saveDockRestoreState(DockRestoreState(originalAppPath: antigravityApp, replacedInPlace: false))
            log("已在 Dock 栏新增 Claude Studio 启动入口（未改动原版 Antigravity 图标，已重启 Dock，卸载时自动移除）")
            return (true, "added")
        }
        return (false, "unchanged")
    }

    static func restoreDockLauncherOnUninstall(log: (String) -> Void) -> (Bool, String) {
        let candidatePaths = allCandidateApplicationsLauncherPaths()
        guard let restoreState = loadDockRestoreState() else {
            return (false, "unchanged")
        }
        guard var plist = readDockPlist() else {
            removeDockRestoreState()
            return (false, "unchanged")
        }
        var apps = plist["persistent-apps"] as? [[String: Any]] ?? []
        let launcherIndices = apps.indices.filter { isStudioLauncherDockEntry(apps[$0], launcherPaths: candidatePaths) }
        guard !launcherIndices.isEmpty else {
            removeDockRestoreState()
            return (false, "unchanged")
        }

        let candidatePath = !restoreState.originalAppPath.isEmpty
            ? restoreState.originalAppPath
            : "/Applications/Antigravity.app"
        let hasStockElsewhere = apps.contains { isStockAntigravityDockEntry($0, targetAppPath: candidatePath) }
        let shouldRestoreInPlace = restoreState.replacedInPlace
            && !hasStockElsewhere
            && FileManager.default.fileExists(atPath: candidatePath)

        if shouldRestoreInPlace {
            let firstIdx = launcherIndices[0]
            apps[firstIdx] = makeDockAppTile(
                appPath: candidatePath,
                bundleId: antigravityBundleId,
                label: "Antigravity",
                existingItem: apps[firstIdx]
            )
            for idx in launcherIndices.dropFirst().reversed() {
                apps.remove(at: idx)
            }
            plist["persistent-apps"] = apps
            if writeDockPlist(plist) {
                removeDockRestoreState()
                log("已将 Dock 栏图标原位还原为原版 Antigravity")
                return (true, "restored")
            }
            return (false, "unchanged")
        }

        for idx in launcherIndices.reversed() {
            apps.remove(at: idx)
        }
        plist["persistent-apps"] = apps
        if writeDockPlist(plist) {
            removeDockRestoreState()
            log("已从 Dock 栏移除 Claude Studio 启动入口")
            return (true, "removed")
        }
        return (false, "unchanged")
    }

    @discardableResult
    static func launchAntigravityWithCdp(appPath: String, overrideCdpPort: Int? = nil) -> Bool {
        let home = userHomeDir()
        let activePort = CdpHelper.readPort(overridePort: overrideCdpPort, homeDir: home)
        let normalizedTarget = ((appPath as NSString).standardizingPath as NSString).resolvingSymlinksInPath
        let matchingApps = NSRunningApplication.runningApplications(withBundleIdentifier: antigravityBundleId).filter { app in
            guard let bundlePath = app.bundleURL?.standardizedFileURL.path else { return true }
            return ((bundlePath as NSString).standardizingPath as NSString).resolvingSymlinksInPath == normalizedTarget
        }
        if !matchingApps.isEmpty && activePort == nil {
            for app in matchingApps {
                app.terminate()
            }
            let deadline = Date().addingTimeInterval(5.0)
            while Date() < deadline {
                let stillRunning = NSRunningApplication.runningApplications(withBundleIdentifier: antigravityBundleId).filter { app in
                    guard let bundlePath = app.bundleURL?.standardizedFileURL.path else { return true }
                    return ((bundlePath as NSString).standardizingPath as NSString).resolvingSymlinksInPath == normalizedTarget
                }
                if stillRunning.isEmpty { break }
                usleep(150_000)
            }
            let remaining = NSRunningApplication.runningApplications(withBundleIdentifier: antigravityBundleId).filter { app in
                guard let bundlePath = app.bundleURL?.standardizedFileURL.path else { return true }
                return ((bundlePath as NSString).standardizingPath as NSString).resolvingSymlinksInPath == normalizedTarget
            }
            if !remaining.isEmpty {
                return false
            }
            for portFile in CdpHelper.portFileCandidates(homeDir: home) {
                try? FileManager.default.removeItem(atPath: portFile)
            }
        }
        _ = runProcess("/usr/bin/open", ["-a", appPath, "--args", "--remote-debugging-port=0"], captureData: false)
        return true
    }

    static func runStatus(opts: InstallerOptions) -> OperationResult {
        var result = OperationResult()
        result.ok = true
        result.mode = "status"
        result.installerVersion = embeddedVersion
        let rawDir = (opts.installDir?.isEmpty == false) ? opts.installDir! : defaultInstallDir()
        let cleanDir = ((rawDir as NSString).expandingTildeInPath as NSString).standardizingPath
        result.installDir = cleanDir
        result.pluginDataDir = pluginDataDir()
        result.installed = isNativePluginInstalled(cleanDir)
        if result.installed {
            result.installedVersion = PluginManifest.load(fromDir: cleanDir).version
        }
        result.hostPluginEnabled = isHostPluginEnabled(pluginId)
        let ag = detectAntigravityApp(overridePath: opts.antigravityApp)
        result.antigravityApp = ag.appPath.isEmpty ? nil : ag.appPath
        result.antigravityVersion = ag.version.isEmpty ? nil : ag.version
        result.antigravityRunning = ag.isRunning
        result.cdpPort = CdpHelper.readPort(overridePort: opts.cdpPort, homeDir: userHomeDir())
        result.headline = result.installed ? "Claude Studio 原生插件已安装" : "Claude Studio 原生插件未安装"
        return result
    }

    static func runInstall(opts: InstallerOptions, progress: ((Int, String) -> Void)? = nil) throws -> OperationResult {
        guard let zipPath = locatePayloadZip(), readEmbeddedVersion() != nil else {
            throw InstallerError.message("无法读取安装包内嵌的 AGY_PAYLOAD.zip / manifest.json，已取消安装。")
        }

        var result = OperationResult()
        result.mode = "install"
        result.installerVersion = embeddedVersion

        let rawInstallDir = (opts.installDir?.isEmpty == false) ? opts.installDir! : defaultInstallDir()
        let installDir = try validateStudioInstallTarget(rawInstallDir)
        _ = try preValidateArchiveEntries(zipPath: zipPath)
        result.installDir = installDir
        result.pluginDataDir = pluginDataDir()

        let report: (Int, String) -> Void = { pct, msg in
            progress?(pct, msg)
        }

        report(6, "准备安装 Claude Studio Antigravity 原生插件...")
        let ag = detectAntigravityApp(overridePath: opts.antigravityApp)
        result.antigravityApp = ag.appPath.isEmpty ? nil : ag.appPath
        result.antigravityVersion = ag.version.isEmpty ? nil : ag.version
        result.antigravityRunning = ag.isRunning

        if !ag.appPath.isEmpty {
            let verSuffix = ag.version.isEmpty ? "" : " (\(ag.version))"
            report(14, "已定位 Antigravity Desktop\(verSuffix): \(ag.appPath)")
        } else {
            report(14, "[!] 未自动检测到 Antigravity.app，将继续安装原生插件")
        }

        report(24, "正在检查并保护 / 迁移用户配置 (plugin_data)...")
        preserveOrMigrateUserConfig(result: &result) { report(28, $0) }

        if !opts.noKillLegacy {
            report(34, "正在清理旧版守护 LaunchAgent 与冲突进程...")
            stopProcessesInDirectory(installDir) { report(38, $0) }
            let cleaned = cleanupLegacyLaunchAgents { report(42, $0) }
            result.cleanedLegacyItems.append(contentsOf: cleaned)
        } else {
            report(36, "已按参数跳过旧版清理 (--no-kill-legacy)")
        }

        report(50, "正在部署完整原生插件文件至: \(installDir)")
        try deployPayloadArchive(zipPath: zipPath, installDir: installDir) { report(64, $0) }

        let targetCfg = (result.pluginDataDir as NSString).appendingPathComponent("config.json")
        if !FileManager.default.fileExists(atPath: targetCfg) {
            let exampleCfg = (installDir as NSString).appendingPathComponent("config.example.json")
            if FileManager.default.fileExists(atPath: exampleCfg) {
                try? FileManager.default.copyItem(atPath: exampleCfg, toPath: targetCfg)
            }
        }

        let hostSnapshot = captureHostPluginState()
        report(74, "正在启用 Antigravity 原生插件配置...")
        let hostConfigUpdated = setHostPluginEnabled(enabled: true, disableLegacyStyle: true) { report(78, $0) }
        result.hostPluginEnabled = hostConfigUpdated

        do {
            let manifest = PluginManifest.load(fromDir: installDir)
            result.installed = isNativePluginInstalled(installDir)
            result.installedVersion = manifest.version
            result.configSummary = CdpHelper.readConfigSummary(pluginDataDir: result.pluginDataDir, manifest: manifest)

            if !opts.noAutostart && !ag.appPath.isEmpty {
                report(86, "正在创建带 Gemini × Clawd 图标的启动入口...")
                let iconPath = locateAppIconIcns()
                let appsLauncher = applicationsLauncherPath()
                try createDirectAntigravityLauncher(at: appsLauncher, antigravityApp: ag.appPath, iconIcnsPath: iconPath)
                result.launcherAppPath = appsLauncher
                report(90, "已创建「应用程序」启动器本体: \(appsLauncher)")

                if opts.desktopShortcut && !opts.noDesktopShortcut {
                    let deskLauncher = desktopLauncherPath()
                    try createDesktopLauncherShortcut(at: deskLauncher, pointingTo: appsLauncher)
                    result.desktopLauncherAppPath = deskLauncher
                    report(93, "已创建桌面快捷方式: \(deskLauncher) -> \(appsLauncher)")
                }

                if opts.addDockIcon && !opts.noDockAdd {
                    let (dockOk, dockAct) = syncDockLauncherOnInstall(
                        launcherPath: appsLauncher,
                        antigravityApp: ag.appPath
                    ) { report(96, $0) }
                    result.dockUpdated = dockOk
                    result.dockAction = dockAct
                } else {
                    result.dockUpdated = false
                    result.dockAction = "unchanged"
                    report(96, "保持系统 Dock 栏不变（默认不添加到 Dock；如需新增请勾选或传入 --add-to-dock）")
                }
            } else if opts.noAutostart {
                report(88, "已按参数跳过启动器创建 (--no-autostart)")
            }
        } catch {
            if hostConfigUpdated {
                restoreHostPluginState(hostSnapshot)
            }
            throw error
        }

        let detectedPort = CdpHelper.readPort(overridePort: opts.cdpPort, homeDir: userHomeDir())
        var cdpReachable = false
        if let port = detectedPort {
            cdpReachable = CdpHelper.listPages(port: port, timeout: 1.5) != nil
        }
        result.cdpPort = cdpReachable ? detectedPort : nil
        result.antigravityRunningWithoutCdp = ag.isRunning && !cdpReachable

        if !hostConfigUpdated {
            result.ok = false
            result.error = "无法更新 Antigravity 宿主配置 (config.json)，请检查文件权限后重试。"
            result.headline = "安装未完全完成（宿主配置写入失败）"
            result.detail = "原生插件文件已部署，但未能写入宿主 config.json。请检查后重试或手动在 Antigravity 插件管理中启用 Claude Studio。"
            report(100, "[!] \(result.headline)")
            return result
        }

        result.ok = true
        if ag.isRunning {
            result.headline = "原生插件安装完成！重启 Antigravity 即可生效"
            result.detail = result.antigravityRunningWithoutCdp
                ? "已部署并启用原生插件（含三栏控制室、手机推送与内置技能）。请完全退出当前 Antigravity，再通过「Antigravity (Claude Studio)」启动即可。"
                : "已部署并启用原生插件，且已保留全部本地个人配置。请重启 Antigravity 加载侧边栏与技能。"
        } else if !ag.appPath.isEmpty {
            result.headline = "Claude Studio 原生插件安装成功！"
            result.detail = "已部署完整原生插件并自动启用，已生成带 Gemini × Clawd 图标的「Antigravity (Claude Studio)」启动入口，点击下方按钮即可启动！"
        } else {
            result.headline = "原生插件已部署完成（未检测到 Antigravity.app）"
            result.detail = "完整原生插件已部署到插件目录并启用。如 Antigravity 安装在自定义路径，请点击上方「浏览...」选择 .app。"
        }
        report(100, result.headline)
        return result
    }

    static func runUninstall(opts: InstallerOptions, progress: ((Int, String) -> Void)? = nil) throws -> OperationResult {
        var result = OperationResult()
        result.mode = "uninstall"
        result.installerVersion = embeddedVersion
        let rawInstallDir = (opts.installDir?.isEmpty == false) ? opts.installDir! : defaultInstallDir()
        let installDir = try validateStudioUninstallTarget(rawInstallDir)
        result.installDir = installDir
        result.pluginDataDir = pluginDataDir()

        let report: (Int, String) -> Void = { pct, msg in
            progress?(pct, msg)
        }

        report(15, "正在停止 Claude Studio 相关进程...")
        stopProcessesInDirectory(installDir) { report(22, $0) }

        let skipCdpForUpstream = FileManager.default.fileExists(atPath: legacyStylePluginDir())
            && isHostPluginEnabled(legacyStyleId)
        let port = CdpHelper.readPort(overridePort: opts.cdpPort, homeDir: userHomeDir())
        result.cdpPort = port

        if skipCdpForUpstream {
            report(42, "检测到正在使用独立上游插件 \(legacyStyleId)，已跳过实时 CDP 清理")
        } else if let port {
            report(38, "正在通过 CDP 恢复运行中的 Antigravity 原生界面...")
            let manifestPath = (installDir as NSString).appendingPathComponent("manifest.json")
            if FileManager.default.fileExists(atPath: manifestPath) {
                let manifest = PluginManifest.load(fromDir: installDir)
                if !manifest.removeExpression.isEmpty {
                    let cleaned = CdpHelper.evaluateOnPages(port: port, expression: manifest.removeExpression)
                    result.cleanedPages = cleaned
                    report(50, "已在 \(cleaned.count) 个页面完成原生界面无损还原")
                }
            }
        } else {
            report(45, "未检测到运行中的 CDP 调试端口，跳过在线页面还原")
        }

        report(60, "正在停用宿主配置与清理启动入口...")
        _ = setHostPluginEnabled(enabled: false, disableLegacyStyle: false) { report(64, $0) }
        result.hostPluginEnabled = isHostPluginEnabled(pluginId)

        let cleanedLa = cleanupLegacyLaunchAgents { report(70, $0) }
        result.cleanedLegacyItems.append(contentsOf: cleanedLa)

        let (dockOk, dockAct) = restoreDockLauncherOnUninstall { report(73, $0) }
        result.dockUpdated = dockOk
        result.dockAction = dockAct

        let fm = FileManager.default
        let launcherTargets = allCandidateApplicationsLauncherPaths() + [desktopLauncherPath()]
        for launcher in launcherTargets {
            if isSymlink(launcher) {
                try? fm.removeItem(atPath: launcher)
                report(76, "已移除启动快捷方式: \(launcher)")
            } else if fm.fileExists(atPath: launcher) {
                if isStudioLauncherBundle(launcher) {
                    try? fm.removeItem(atPath: launcher)
                    report(76, "已移除启动入口: \(launcher)")
                } else {
                    report(76, "跳过非 Claude Studio 启动入口: \(launcher)")
                }
            }
        }

        if fm.fileExists(atPath: installDir) {
            report(86, "正在删除原生插件目录: \(installDir)")
            try fm.removeItem(atPath: installDir)
        }

        let cfgPath = (result.pluginDataDir as NSString).appendingPathComponent("config.json")
        result.preservedExistingConfig = fm.fileExists(atPath: cfgPath)
        result.installed = isNativePluginInstalled(installDir)
        result.ok = true
        result.headline = "Claude Studio 原生插件已干净卸载"
        result.detail = "已停止插件进程、关闭宿主插件开关并移除插件目录与启动图标（个人数据 plugin_data 已完整保留）。"
        report(100, result.headline)
        return result
    }

    struct ProcessOutput {
        let exitCode: Int32
        let stdoutData: Data?
    }

    @discardableResult
    static func runProcess(_ launchPath: String, _ args: [String], captureData: Bool) -> ProcessOutput {
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: launchPath)
        proc.arguments = args
        let pipe = Pipe()
        if captureData {
            proc.standardOutput = pipe
            proc.standardError = FileHandle.nullDevice
        } else {
            proc.standardOutput = FileHandle.nullDevice
            proc.standardError = FileHandle.nullDevice
        }
        do {
            try proc.run()
            let data = captureData ? pipe.fileHandleForReading.readDataToEndOfFile() : nil
            proc.waitUntilExit()
            return ProcessOutput(exitCode: proc.terminationStatus, stdoutData: data)
        } catch {
            return ProcessOutput(exitCode: -1, stdoutData: nil)
        }
    }
}
