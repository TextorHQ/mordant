// Ramble: say what is on your mind and keep it. Each ramble is stored whole, as an episode.
import SwiftUI

/// Where a tap on a memory leads: the memory, and the subject to mark on it when it was chosen in the weave.
struct MemoryRoute: Hashable {
    let id: String
    var marked: String?
}

struct RambleView: View {
    @Environment(Store.self) private var store
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let who: Who

    @State private var text = ""
    @State private var channelId = ""
    @State private var error: String?
    @State private var busy = false
    @State private var lately: [Memory] = []
    @State private var justKept: String?
    @State private var kept = 0

    private var mine: [Channel] { who.channels.filter { $0.memberIds.contains(who.me.id) && $0.kind != "public" } }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Muted("Think out loud. Each ramble is kept whole, as an episode: what you said, when, and who was there.")
                    TextEditor(text: $text)
                        .font(.body)
                        .fontDesign(.serif)
                        .frame(minHeight: 180)
                        .scrollContentBackground(.hidden)
                        .padding(8)
                        .background(Color.raised, in: RoundedRectangle(cornerRadius: 8))
                        .accessibilityLabel("Your ramble")
                    if mine.count > 1 {
                        Picker("Who was there", selection: $channelId) {
                            ForEach(mine) { c in Text(c.kind == "owner_only" ? "Just me" : c.name).tag(c.id) }
                        }
                    }
                    ErrorText(error)
                    Button("Keep it", action: keep)
                        .mainButton()
                        .disabled(busy || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || channelId.isEmpty)
                }
                .threadRow()

                if !lately.isEmpty {
                    Section("Lately") {
                        ForEach(lately) { m in
                            NavigationLink(value: MemoryRoute(id: m.id)) {
                                let meta = "\(m.recordedAt.dayWords), \(m.recordedAt.timeWords)"
                                if m.id == justKept { KeptKnot(memory: m, meta: meta, animate: !reduceMotion) } else { Knot(memory: m, meta: meta) }
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .threadRow()
                }
            }
            .onPaper()
            .navigationTitle("Ramble")
            .navigationDestination(for: MemoryRoute.self) { MemoryView(who: who, route: $0) }
            .sensoryFeedback(.success, trigger: kept)
            .task(id: store.changes) { await load() }
            .onAppear {
                if channelId.isEmpty { channelId = (mine.first { $0.kind == "owner_only" } ?? mine.first)?.id ?? "" }
            }
        }
    }

    private func load() async {
        await store.attempt { api in
            lately = Array(try await api.mind(kind: "episode", limit: 100).filter { $0.isRamble && $0.writerId == who.me.id }.prefix(12))
        }
    }

    private func keep() {
        busy = true
        Task {
            defer { busy = false }
            let said = text.trimmingCharacters(in: .whitespacesAndNewlines)
            var made: String?
            error = await store.attempt { api in
                made = try await api.remember(said, kind: "episode", channelId: channelId, payload: .object(["mode": .string("ramble")]))
            }
            if let made {
                text = ""
                justKept = made
                kept += 1
                store.changed()
            }
        }
    }
}

/// A ramble that was just kept: its stitch takes its dye over 220ms. With Reduce Motion on, it changes at once.
private struct KeptKnot: View {
    let memory: Memory
    let meta: String
    let animate: Bool
    @State private var dyed = false

    var body: some View {
        Knot(memory: memory, meta: meta, dye: dyed ? memory.family.dye : Color.line)
            .onAppear {
                if animate { withAnimation(.easeOut(duration: 0.22)) { dyed = true } } else { dyed = true }
            }
    }
}
