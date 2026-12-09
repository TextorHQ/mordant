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
    // Who reads a ramble to pull the ideas out, if the server has anyone. People are told before they write.
    @State private var reader: Reader?
    @State private var ideas: [Idea] = []
    @State private var note: String?

    private var mine: [Channel] { who.channels.filter { $0.memberIds.contains(who.me.id) && $0.kind != "public" } }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Muted("Think out loud. Each ramble is kept whole, as an episode: what you said, when, and who was there.")
                    Muted(reader.map { "Then \($0.model), run by \($0.provider), reads it and pulls out the ideas, each as a memory of its own. Your ramble's text is sent to \($0.provider) for that." }
                        ?? "Your next connected agent pulls the ideas out of it, each as a memory of its own.")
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
                    if let note { Muted(note) }
                }
                .threadRow()

                if !ideas.isEmpty {
                    Section("What came out of it") {
                        ForEach(ideas) { idea in
                            NavigationLink(value: MemoryRoute(id: idea.id)) {
                                Knot(status: idea.status, text: idea.content, meta: Kind.name(idea.kind), dye: Family.of(idea.kind).dye)
                            }
                            .buttonStyle(.plain)
                            ForEach(idea.associated) { linked in
                                // Starts at the same edge as the idea's text: past the stitch and its gap.
                                NavigationLink(value: MemoryRoute(id: linked.id)) { Muted("Brings to mind: \(linked.content)").padding(.leading, 15) }
                                    .buttonStyle(.plain)
                            }
                        }
                    }
                    .threadRow()
                }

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
            reader = try await api.reader()
        }
    }

    private func keep() {
        busy = true
        Task {
            defer { busy = false }
            let said = text.trimmingCharacters(in: .whitespacesAndNewlines)
            var made: String?
            error = await store.attempt { api in
                made = try await api.remember(said, kind: "episode", channelId: channelId, payload: .object(["mode": .string("ramble")]), verbatim: true)
            }
            guard let keptId = made else { return }
            text = ""
            justKept = keptId
            kept += 1
            ideas = []
            store.changed()
            guard reader != nil else {
                note = "Kept. Your next connected agent will pull the ideas out of it."
                return
            }
            note = "Kept. Pulling the ideas out of it…"
            // The ramble is already kept. If the model fails, an agent can still do this.
            var found: [Idea] = []
            let failed = await store.attempt { api in found = try await api.reflect(channelId: channelId, episodeId: keptId) }
            ideas = found
            if let failed {
                note = "Kept. The ideas were not pulled out: \(failed) An agent can still do it."
            } else {
                note = found.isEmpty ? "Kept. Nothing in it needed a memory of its own." : nil
                if !found.isEmpty { store.changed() }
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
