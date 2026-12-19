import Foundation

func parseArgs(_ args: [String]) -> InstallerOptions {
    var opts = InstallerOptions()
    var i = 1
    while i < args.count {
        let arg = args[i]
        switch arg {
        case "--uninstall":
            opts.uninstall = true
        case "--silent":
            opts.silent = true
        case "--status":
            opts.statusOnly = true
        case "--no-autostart":
            opts.noAutostart = true
        case "--no-kill-legacy":
            opts.noKillLegacy = true
        case "--no-desktop-shortcut":
            opts.noDesktopShortcut = true
            opts.desktopShortcut = false
        case "--desktop-shortcut":
            opts.desktopShortcut = true
            opts.noDesktopShortcut = false
        case "--no-add-to-dock", "--no-dock-replace":
            opts.noDockAdd = true
            opts.addDockIcon = false
        case "--add-to-dock", "--replace-dock-icon":
            opts.addDockIcon = true
            opts.noDockAdd = false
        case "--install-dir":
            if i + 1 < args.count {
                i += 1
                opts.installDir = args[i]
            }
        case "--antigravity-app":
            if i + 1 < args.count {
                i += 1
                opts.antigravityApp = args[i]
            }
        case "--cdp-port":
            if i + 1 < args.count {
                i += 1
                opts.cdpPort = Int(args[i])
            }
        case "--out":
            if i + 1 < args.count {
                i += 1
                opts.outFile = args[i]
            }
        case "-h", "--help":
            opts.showHelp = true
        default:
            break
        }
        i += 1
    }
    return opts
}

func emitJson(_ result: OperationResult, outFile: String?) {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
    guard let data = try? encoder.encode(result) else { return }
    if let outFile, !outFile.isEmpty {
        try? data.write(to: URL(fileURLWithPath: outFile), options: .atomic)
    }
    if let text = String(data: data, encoding: .utf8) {
        print(text)
    }
}

func printUsage() {
    print("""
    Claude Studio macOS Installer v\(InstallerCore.embeddedVersion)

    Usage:
      Claude Studio Installer [options]

    Options:
      --status                  Query current install status as JSON
      --silent                  Run install/uninstall headlessly and emit JSON result
      --uninstall               Uninstall native plugin (preserves personal plugin_data)
      --install-dir <path>      Override target plugin directory
      --antigravity-app <path>  Override Antigravity.app path
      --cdp-port <port>         Override CDP port for live teardown/probe
      --no-autostart            Skip creating Antigravity (Claude Studio).app launchers
      --no-desktop-shortcut     Skip creating Desktop shortcut symlink (launcher bundle still installs to Applications)
      --add-to-dock             Pin Antigravity (Claude Studio).app as a new Dock entry (opt-in; never replaces stock Antigravity)
      --no-add-to-dock          Keep the macOS Dock untouched (default)
      --no-kill-legacy          Skip legacy LaunchAgent cleanup
      --out <path>              Also write JSON result to file
      -h, --help                Show help
    """)
}

let opts = parseArgs(CommandLine.arguments)

if opts.showHelp {
    printUsage()
    exit(0)
}

if opts.statusOnly {
    let status = InstallerCore.runStatus(opts: opts)
    emitJson(status, outFile: opts.outFile)
    exit(0)
}

if opts.silent {
    do {
        let result = opts.uninstall
            ? try InstallerCore.runUninstall(opts: opts)
            : try InstallerCore.runInstall(opts: opts)
        emitJson(result, outFile: opts.outFile)
        exit(result.ok ? 0 : 1)
    } catch {
        var errResult = OperationResult()
        errResult.ok = false
        errResult.mode = opts.uninstall ? "uninstall" : "install"
        errResult.installerVersion = InstallerCore.embeddedVersion
        errResult.error = error.localizedDescription
        errResult.headline = opts.uninstall ? "卸载失败" : "安装失败"
        emitJson(errResult, outFile: opts.outFile)
        exit(1)
    }
}

InstallerAppRunner.runGui(opts: opts)
