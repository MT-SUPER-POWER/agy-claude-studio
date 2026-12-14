import Foundation

struct CdpPageInfo {
    let id: String
    let title: String
    let url: String
    let type: String
    let webSocketDebuggerUrl: String
}

final class PluginManifest {
    static let unknownVersion = "0.0.0"

    let version: String
    let styleId: String
    let settingBinding: String
    let removeExpression: String
    let defaultConfig: [String: Any]

    init(
        version: String = PluginManifest.unknownVersion,
        styleId: String = "ag-claude-studio-css",
        settingBinding: String = "__agClaudeStudioSetting",
        removeExpression: String = "",
        defaultConfig: [String: Any] = [:]
    ) {
        self.version = version
        self.styleId = styleId
        self.settingBinding = settingBinding
        self.removeExpression = removeExpression
        self.defaultConfig = defaultConfig
    }

    static func readVersionOptional(fromJsonData data: Data) -> String? {
        guard let raw = try? JSONSerialization.jsonObject(with: data, options: []) as? [String: Any] else {
            return nil
        }
        if let ver = raw["version"] as? String {
            let trimmed = ver.trimmingCharacters(in: .whitespacesAndNewlines)
            return trimmed.isEmpty ? unknownVersion : trimmed
        }
        return unknownVersion
    }

    static func load(fromDir baseDir: String) -> PluginManifest {
        let manifestPath = (baseDir as NSString).appendingPathComponent("manifest.json")
        guard let data = FileManager.default.contents(atPath: manifestPath),
              let raw = try? JSONSerialization.jsonObject(with: data, options: []) as? [String: Any]
        else {
            return PluginManifest()
        }
        let verRaw = (raw["version"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let version = verRaw.isEmpty ? unknownVersion : verRaw
        let styleId = (raw["styleId"] as? String) ?? "ag-claude-studio-css"
        let settingBinding = (raw["settingBinding"] as? String) ?? "__agClaudeStudioSetting"
        let removeExpression = (raw["removeExpression"] as? String) ?? ""
        let defaultConfig = (raw["defaultConfig"] as? [String: Any]) ?? [:]
        return PluginManifest(
            version: version,
            styleId: styleId,
            settingBinding: settingBinding,
            removeExpression: removeExpression,
            defaultConfig: defaultConfig
        )
    }
}

enum CdpHelper {
    static func portFileCandidates(homeDir: String) -> [String] {
        let appSupport = (homeDir as NSString).appendingPathComponent("Library/Application Support")
        return [
            (appSupport as NSString).appendingPathComponent("Antigravity/DevToolsActivePort"),
            (appSupport as NSString).appendingPathComponent("Antigravity IDE/DevToolsActivePort"),
        ]
    }

    static func readPort(overridePort: Int?, homeDir: String) -> Int? {
        if let overridePort, overridePort > 0, overridePort <= 65535 {
            return overridePort
        }
        if let envPort = ProcessInfo.processInfo.environment["AG_CDP_PORT"]?.trimmingCharacters(in: .whitespacesAndNewlines),
           let parsed = Int(envPort), parsed > 0, parsed <= 65535
        {
            return parsed
        }
        for candidate in portFileCandidates(homeDir: homeDir) {
            guard FileManager.default.fileExists(atPath: candidate),
                  let content = try? String(contentsOfFile: candidate, encoding: .utf8)
            else { continue }
            let firstLine = content.components(separatedBy: .newlines).first?
                .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            if let port = Int(firstLine), port > 0, port <= 65535 {
                return port
            }
        }
        return nil
    }

    static func listPages(port: Int, timeout: TimeInterval = 2.0) -> [CdpPageInfo]? {
        guard let url = URL(string: "http://127.0.0.1:\(port)/json/list") else { return nil }
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = timeout
        config.timeoutIntervalForResource = timeout
        let session = URLSession(configuration: config)
        defer { session.invalidateAndCancel() }

        let sem = DispatchSemaphore(value: 0)
        var resultPages: [CdpPageInfo]?
        var request = URLRequest(url: url)
        request.timeoutInterval = timeout

        let task = session.dataTask(with: request) { data, response, error in
            defer { sem.signal() }
            guard error == nil,
                  let http = response as? HTTPURLResponse,
                  (200 ... 299).contains(http.statusCode),
                  let data,
                  let arr = try? JSONSerialization.jsonObject(with: data, options: []) as? [[String: Any]]
            else {
                return
            }
            var pages: [CdpPageInfo] = []
            for item in arr {
                let id = (item["id"] as? String) ?? ""
                let title = (item["title"] as? String) ?? ""
                let pageUrl = (item["url"] as? String) ?? ""
                let type = (item["type"] as? String) ?? ""
                let wsUrl = (item["webSocketDebuggerUrl"] as? String) ?? ""
                pages.append(CdpPageInfo(
                    id: id,
                    title: title,
                    url: pageUrl,
                    type: type,
                    webSocketDebuggerUrl: wsUrl
                ))
            }
            resultPages = pages
        }
        task.resume()
        _ = sem.wait(timeout: .now() + timeout + 0.5)
        return resultPages
    }

    static func evaluateOnPages(port: Int, expression: String, timeout: TimeInterval = 2.5) -> [String] {
        guard !expression.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              let pages = listPages(port: port, timeout: 2.0)
        else {
            return []
        }

        let targets = pages.filter { page in
            page.type == "page"
                && !page.url.hasPrefix("devtools://")
                && !page.webSocketDebuggerUrl.isEmpty
        }

        var evaluated: [String] = []
        for page in targets {
            if evaluateSinglePage(wsUrlString: page.webSocketDebuggerUrl, expression: expression, timeout: timeout) {
                evaluated.append(page.id.isEmpty ? page.url : page.id)
            }
        }
        return evaluated
    }

    private static func evaluateSinglePage(wsUrlString: String, expression: String, timeout: TimeInterval) -> Bool {
        guard let url = URL(string: wsUrlString) else { return false }
        let payloadObj: [String: Any] = [
            "id": 1,
            "method": "Runtime.evaluate",
            "params": [
                "expression": expression,
                "returnByValue": true,
            ],
        ]
        guard let payloadData = try? JSONSerialization.data(withJSONObject: payloadObj, options: []),
              let payloadText = String(data: payloadData, encoding: .utf8)
        else {
            return false
        }

        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = timeout
        config.timeoutIntervalForResource = timeout
        let session = URLSession(configuration: config)
        defer { session.invalidateAndCancel() }

        let task = session.webSocketTask(with: url)
        task.resume()

        let sem = DispatchSemaphore(value: 0)
        var ok = false

        task.send(.string(payloadText)) { sendErr in
            if sendErr != nil {
                sem.signal()
                return
            }
            task.receive { result in
                if case .success = result {
                    ok = true
                }
                sem.signal()
            }
        }

        _ = sem.wait(timeout: .now() + timeout)
        task.cancel(with: .goingAway, reason: nil)
        return ok
    }

    static func readConfigSummary(pluginDataDir: String, manifest: PluginManifest) -> String {
        var cfg = manifest.defaultConfig
        let cfgPath = (pluginDataDir as NSString).appendingPathComponent("config.json")
        if let data = FileManager.default.contents(atPath: cfgPath),
           let parsed = try? JSONSerialization.jsonObject(with: data, options: []) as? [String: Any]
        {
            for (k, v) in parsed {
                cfg[k] = v
            }
        }
        let lang = (cfg["language"] as? String) ?? "zh-CN"
        let palette = (cfg["palette"] as? String) ?? "claude"
        let ring = (cfg["ringMode"] as? String) ?? "quota"
        let effort = (cfg["effortSliderStyle"] as? String) ?? "chatgpt"
        return "语言=\(lang) | 配色=\(palette) | 圆环=\(ring) | 思考滑块=\(effort)"
    }
}
