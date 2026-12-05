// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "HuaYueHelper",
    platforms: [.macOS(.v14)],
    targets: [
        .executableTarget(name: "HuaYueHelper"),
        .testTarget(name: "HuaYueHelperTests", dependencies: ["HuaYueHelper"]),
    ]
)
