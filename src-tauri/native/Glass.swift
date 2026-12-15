import AppKit
import SwiftUI

// Only control geometry and presentation cross this boundary. WebKit retains
// focus, hit testing, shortcuts, tooltips and the accessibility tree.
private struct Box: Decodable {
    let x, y, width, height: CGFloat
}

private struct Item: Decodable {
    let box: Box
    let symbol, text: String
    let selected, disabled, hovered, pressed: Bool
}

private struct Group: Decodable, Identifiable {
    let id: Int
    let box: Box
    let segmented: Bool
    let items: [Item]
}

private struct SceneState: Decodable {
    let clear, dark, reducedMotion: Bool
    let groups: [Group]
}

@available(macOS 26, *)
private struct GlassGroup: View {
    let group: Group
    let clear: Bool
    let motion: Bool

    private var spring: Animation? {
        motion ? .spring(duration: 0.26, bounce: 0.24) : nil
    }

    private var pressed: Bool { group.items.contains(where: \.pressed) }

    @ViewBuilder
    private func label(_ item: Item) -> some View {
        if item.symbol == "divider" {
            Rectangle().fill(.primary.opacity(0.17)).frame(width: 1, height: 15)
        } else {
            HStack(spacing: 3) {
                if !item.text.isEmpty {
                    Text(verbatim: item.text).font(.system(size: 12, weight: .medium))
                        .monospacedDigit().lineLimit(1).minimumScaleFactor(0.8)
                }
                if !item.symbol.isEmpty {
                    Image(systemName: item.symbol)
                        .font(.system(size: item.text.isEmpty ? 15 : 10, weight: .medium))
                }
            }
            .foregroundStyle(item.selected && !group.segmented ? Color.accentColor : Color.primary)
            .frame(width: item.box.width, height: item.box.height)
            .background {
                if item.selected && !group.segmented {
                    Capsule().fill(Color.accentColor.opacity(0.15))
                } else if item.hovered && !item.disabled && !group.segmented {
                    Capsule().fill(.primary.opacity(item.pressed ? 0.15 : 0.07))
                }
            }
            .opacity(item.disabled ? 0.35 : 1)
            .scaleEffect(item.pressed ? 0.91 : 1)
            .animation(spring, value: item.pressed)
        }
    }

    private var contents: some View {
        ZStack(alignment: .topLeading) {
            if group.segmented, let selected = group.items.first(where: \.selected) {
                // GlassEffectContainer elevates glass above its siblings. The
                // selected label must be inside the moving glass, not behind it.
                label(selected)
                    .glassEffect(.regular.interactive(), in: .capsule)
                    .scaleEffect(pressed ? 1.09 : 1)
                    .position(x: selected.box.x, y: selected.box.y)
                    .animation(spring, value: selected.box.x)
                    .animation(spring, value: pressed)
            }
            ForEach(group.items.indices, id: \.self) { index in
                let item = group.items[index]
                if !group.segmented || !item.selected {
                    label(item).position(x: item.box.x, y: item.box.y)
                }
            }
        }
        .frame(width: group.box.width, height: group.box.height)
    }

    var body: some View {
        if group.segmented {
            contents
        } else {
            let radius: CGFloat = min(23, group.box.height / 2)
            let shape = RoundedRectangle(cornerRadius: radius)
            contents
                .glassEffect((clear ? Glass.clear : Glass.regular).interactive(), in: shape)
                .scaleEffect(x: pressed ? 1.015 : 1, y: pressed ? 1.055 : 1)
                .animation(spring, value: pressed)
        }
    }
}

@available(macOS 26, *)
private struct GlassLayer: View {
    let state: SceneState

    var body: some View {
        GlassEffectContainer(spacing: 0) {
            ZStack(alignment: .topLeading) {
                Color.clear
                ForEach(state.groups) { group in
                    GlassGroup(group: group, clear: state.clear,
                               motion: !state.reducedMotion)
                        .position(x: group.box.x, y: group.box.y)
                }
            }
        }
        .environment(\.colorScheme, state.dark ? .dark : .light)
        .ignoresSafeArea()
        .accessibilityHidden(true)
    }
}

@available(macOS 26, *)
private final class GlassHost: NSHostingView<GlassLayer> {
    override func hitTest(_ point: NSPoint) -> NSView? { nil }
    override var acceptsFirstResponder: Bool { false }
}

@MainActor
@_cdecl("sr_update_glass")
public func updateGlass(_ pointer: UnsafeRawPointer, _ bytes: UnsafeRawPointer, _ count: Int) -> Bool {
    guard #available(macOS 26, *), Thread.isMainThread else { return false }
    let window = Unmanaged<NSWindow>.fromOpaque(pointer).takeUnretainedValue()
    guard let parent = window.contentView else { return false }
    let existing = parent.subviews.first { $0 is GlassHost } as? GlassHost
    guard let state = try? JSONDecoder().decode(SceneState.self, from: Data(bytes: bytes, count: count)) else {
        existing?.removeFromSuperview()
        return false
    }
    let material: NSVisualEffectView.Material = state.clear ? .popover : .underWindowBackground
    if let backdrop = parent.subviews.first(where: { $0.identifier?.rawValue == "ReaderBackdrop" }) as? NSVisualEffectView,
       backdrop.material != material {
        backdrop.material = material
    }
    if state.groups.isEmpty {
        existing?.removeFromSuperview()
    } else if let existing {
        existing.rootView = GlassLayer(state: state)
    } else {
        let host = GlassHost(rootView: GlassLayer(state: state))
        host.sizingOptions = []
        host.frame = parent.bounds
        host.autoresizingMask = [.width, .height]
        host.identifier = NSUserInterfaceItemIdentifier("ReaderGlass")
        parent.addSubview(host, positioned: .above, relativeTo: nil)
    }
    return true
}
