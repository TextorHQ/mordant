// The parts every screen shares (docs/design.md): the dyes, the stitch, a memory in a thread, and how dates are written.
import SwiftUI

extension Color {
    static let paper = Color("LoomPaper")
    static let raised = Color("LoomRaised")
    static let line = Color("LoomLine")
    static let ink = Color("LoomInk")
    static let muted = Color("LoomMuted")
    static let bad = Color("LoomBad")
}

extension Family {
    /// The dye of this family. A dye colours thread only: a stitch, or a cell of the weave.
    var dye: Color {
        switch self {
        case .experience: Color("DyeExperience")
        case .knowledge: Color("DyeKnowledge")
        case .capability: Color("DyeCapability")
        case .identity: Color("DyeSelf")
        case .future: Color("DyeFuture")
        }
    }
}

extension Date {
    var dayWords: String { formatted(date: .complete, time: .omitted) }
    var timeWords: String { formatted(date: .omitted, time: .shortened) }
    var whenWords: String { formatted(date: .abbreviated, time: .shortened) }
}

/// A stitch down the leading edge: a hairline, and over it a length of thread in the memory's dye.
/// Solid for a current memory, dashed for one that is waiting, undyed for one that was replaced, pale for a faded one.
struct Stitch: View {
    let dye: Color
    let status: String

    var body: some View {
        ZStack {
            Rectangle().fill(Color.line).frame(width: 1)
            switch status {
            case "archived", "tombstoned":
                EmptyView()
            case "candidate":
                Line().stroke(dye, style: StrokeStyle(lineWidth: 3, dash: [4, 4]))
            case "faded":
                Rectangle().fill(dye.opacity(0.25))
            default:
                Rectangle().fill(dye)
            }
        }
        .frame(width: 3)
        .accessibilityHidden(true)
    }

    private struct Line: Shape {
        func path(in rect: CGRect) -> Path {
            Path { p in
                p.move(to: CGPoint(x: rect.midX, y: rect.minY))
                p.addLine(to: CGPoint(x: rect.midX, y: rect.maxY))
            }
        }
    }
}

/// One memory in a thread: a stitch as tall as the memory, a meta line, then the memory itself.
struct Knot: View {
    let status: String
    let text: String
    let meta: String
    let dye: Color

    init(memory: Memory, meta: String, dye: Color? = nil) {
        self.init(status: memory.status, text: memory.text, meta: meta, dye: dye ?? memory.family.dye)
    }

    /// A knot for anything that is a memory in a thread, whatever shape the server sent it in.
    init(status: String, text: String, meta: String, dye: Color) {
        self.status = status
        self.text = text
        self.meta = meta
        self.dye = dye
    }

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Stitch(dye: dye, status: status)
            VStack(alignment: .leading, spacing: 4) {
                Text(status == "active" ? meta : "\(meta) · \(MemoryState.word(status))")
                    .font(.footnote)
                    .foregroundStyle(Color.muted)
                Text(text)
                    .font(.body)
                    .fontDesign(.serif)
                    .foregroundStyle(quiet ? Color.muted : Color.ink)
                    .strikethrough(status == "archived")
                    .lineLimit(3)
                    .multilineTextAlignment(.leading)
            }
            .padding(.vertical, 8)
            Spacer(minLength: 0)
        }
        .frame(minHeight: 44)
        .fixedSize(horizontal: false, vertical: true)
        .contentShape(Rectangle())
    }

    private var quiet: Bool { status == "archived" || status == "faded" }
}

extension View {
    /// A row of ours in a list: no system cell behind it, no separators, paper showing through.
    func threadRow() -> some View {
        listRowBackground(Color.paper)
            .listRowSeparator(.hidden)
            .listRowInsets(EdgeInsets(top: 0, leading: 16, bottom: 0, trailing: 16))
    }

    /// A list on paper, with the system's own background hidden.
    func onPaper() -> some View {
        listStyle(.plain)
            .navigationLinkIndicatorVisibility(.hidden)
            .scrollContentBackground(.hidden)
            .background(Color.paper)
    }

    /// The main button: ink fill, paper text. One to a screen.
    func mainButton() -> some View {
        buttonStyle(.borderedProminent).tint(Color.ink)
    }
}

struct Muted: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View { Text(text).font(.subheadline).foregroundStyle(Color.muted) }
}

struct ErrorText: View {
    let text: String?
    init(_ text: String?) { self.text = text }
    var body: some View {
        if let text, !text.isEmpty { Text(text).font(.subheadline).foregroundStyle(Color.bad) }
    }
}
