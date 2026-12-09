// One memory on its own screen, with its whole story. Nothing about it is hidden.
import SwiftUI

struct MemoryView: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    let who: Who
    let route: MemoryRoute

    @State private var story: MemoryStory?
    @State private var error: String?
    @State private var correcting = false
    @State private var correction = ""
    @State private var forgetting = false
    @State private var replacement: MemoryRoute?

    var body: some View {
        List {
            ErrorText(error).threadRow()
            if let story {
                let m = story.memory
                header(m).threadRow()
                actions(m).threadRow()
                Section("About this memory") { about(m) }.threadRow()
                if let cues = story.cues, !cues.isEmpty {
                    Section("The situation") {
                        ForEach(Cue.dimensions, id: \.id) { d in
                            let of = cues.filter { $0.dimension == d.id }
                            if !of.isEmpty { factRow(d.name) { situation(of) } }
                        }
                    }
                    .threadRow()
                }
                if let traces = story.traces, !traces.isEmpty {
                    Section("Also kept as") {
                        Muted("What you read above is the gist. An agent gets the gist, and asks for these when it needs them.")
                        ForEach(Array(traces.enumerated()), id: \.offset) { _, t in traceRow(t) }
                    }
                    .threadRow()
                }
                if story.versions.count > 1 { versions("How it changed", story.versions, current: m.id) }
                if !story.derivedFrom.isEmpty { versions("Built from", story.derivedFrom, current: nil) }
                if !story.derivedInto.isEmpty { versions("Built into", story.derivedInto, current: nil) }
                if let associated = story.associated, !associated.isEmpty { versions("Brings to mind", associated, current: nil, sayCurrent: false) }
                Section {
                    ForEach(Array(story.events.enumerated()), id: \.offset) { _, e in
                        Text("\(e.at.whenWords)  \(ledgerWords[e.op] ?? e.op)" + (e.actorId.map { " by \(who.nameOrYou($0))" } ?? "")).font(.subheadline)
                    }
                } header: {
                    Text("Record")
                } footer: {
                    Text("Every change is written to a ledger that can't be edited.")
                }
                .threadRow()
                if canForget(m) {
                    Section {
                        Muted("Forgetting erases this memory, its older versions and anything built from it. It can't be undone. If it is only wrong, correct it instead.")
                        Button("Forget this memory", role: .destructive) { forgetting = true }
                    }
                    .threadRow()
                }
            }
        }
        .onPaper()
        .navigationBarTitleDisplayMode(.inline)
        .navigationDestination(item: $replacement) { MemoryView(who: who, route: $0) }
        .task(id: store.changes) { await load() }
        .sheet(isPresented: $correcting) { correctSheet }
        .confirmationDialog("Forget this memory?", isPresented: $forgetting, titleVisibility: .visible) {
            Button("Yes, erase it", role: .destructive, action: forget)
            Button("Keep it", role: .cancel) {}
        } message: {
            Text("It will be erased, with its older versions and anything built from it. This can't be undone.")
        }
    }

    // A correction keeps the same audience, so it is written in the channel with the same people.
    private func channel(for m: Memory) -> Channel? {
        who.channels.first { $0.kind == m.audienceKind && ($0.kind == "public" || Set($0.memberIds) == Set(m.audienceMemberIds ?? [])) }
    }

    private func mine(_ m: Memory) -> Bool { m.ownerId == who.me.id }
    private func canCorrect(_ m: Memory) -> Bool { mine(m) && m.status == "active" && Kind.writable.contains(m.kind) && channel(for: m) != nil }
    private func canForget(_ m: Memory) -> Bool { mine(m) && m.status == "active" && channel(for: m) != nil }

    private func header(_ m: Memory) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Stitch(dye: m.family.dye, status: m.status)
            VStack(alignment: .leading, spacing: 6) {
                Text("\(Kind.name(m.kind)) · \(m.recordedAt.whenWords)" + (m.status == "active" ? "" : " · \(MemoryState.word(m.status))"))
                    .font(.footnote)
                    .foregroundStyle(Color.muted)
                Text(m.text)
                    .font(.title2)
                    .fontDesign(.serif)
                    .foregroundStyle(m.status == "archived" || m.status == "faded" ? Color.muted : Color.ink)
                    .strikethrough(m.status == "archived")
                    .textSelection(.enabled)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(.vertical, 8)
    }

    @ViewBuilder
    private func actions(_ m: Memory) -> some View {
        if let newer = m.supersededBy {
            Muted("A newer memory replaced this one.")
            NavigationLink("See what replaced it", value: MemoryRoute(id: newer))
        }
        if m.status == "candidate", who.me.role != "member" {
            let ofSelf = Family.of(m.kind) == .identity && m.agentId != nil
            let agent = m.agentId.map(who.name) ?? ""
            Button(ofSelf ? "Make it part of \(agent)" : "Trust it") {
                Task {
                    error = await store.attempt { try await $0.promote(m.id) }
                    store.changed()
                }
            }
            .mainButton()
            Muted(ofSelf
                ? "\(agent) proposed this about itself. Once you agree, it reads this as part of who it is" + (m.kind == "narrative" ? ", in place of its story so far." : ".")
                : "Agents will be able to recall it.")
        }
        if canCorrect(m) {
            Button("Correct it") {
                correction = m.text
                correcting = true
            }
        }
    }

    @ViewBuilder
    private func about(_ m: Memory) -> some View {
        fact("Kind", Kind.name(m.kind) + (Kind.named(m.kind).map { ", \($0.science)" } ?? ""))
        fact("State", "\(MemoryState.word(m.status)). \(MemoryState.says(m.status))")
        fact("Recorded", m.recordedAt.whenWords)
        if let from = m.validFrom { fact("True from", from.whenWords) }
        if let to = m.validTo { fact("True until", to.whenWords) }
        fact("Who was there", who.audience(m))
        if !m.subjects.isEmpty {
            // The subject chosen in the weave is marked in bold, not in colour.
            factRow("About") {
                m.subjects.enumerated().reduce(Text("")) { text, s in
                    text + Text(s.offset > 0 ? ", " : "") + Text(who.nameOrYou(s.element)).fontWeight(s.element == route.marked ? .bold : .regular)
                }
            }
        }
        fact("Came from", (sourceWords[m.sourceType ?? ""] ?? m.sourceType ?? "")
            + (m.agentId.map { ", written by \(who.name($0))" } ?? "")
            + (m.sourceRefs ?? []).map { " \($0.resourceServer):\($0.resourceId)" }.joined())
        if let c = m.classification { fact("Sensitivity", c) }
        if let c = m.confidence { fact("Confidence", "\(Int((c * 100).rounded()))%") }
        fact("Recalled", m.recalls == 0 ? "never"
            : "\(m.recalls) \(m.recalls == 1 ? "time" : "times")" + (m.lastRecalledAt.map { ", last \($0.whenWords)" } ?? ""))
    }

    private func fact(_ label: String, _ value: String) -> some View { factRow(label) { Text(value) } }

    private func factRow(_ label: String, @ViewBuilder value: () -> Text) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).font(.footnote).foregroundStyle(Color.muted)
            value().font(.subheadline)
        }
        .accessibilityElement(children: .combine)
    }

    /// The cues of one part of the situation on one line: each value, then how it is known, more quietly.
    private func situation(_ cues: [Cue]) -> Text {
        cues.enumerated().reduce(Text(verbatim: "")) { line, c in
            let known = Text(verbatim: c.element.known).foregroundStyle(Color.muted)
            let comma = Text(verbatim: c.offset > 0 ? ", " : "")
            return Text("\(line)\(comma)\(Text(verbatim: c.element.value)) \(known)")
        }
    }

    /// One other form of the memory. It has no dye and no state word: it shares its memory's. Exact words are shown whole.
    private func traceRow(_ t: Trace) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Stitch(dye: Color.line, status: "archived")
            VStack(alignment: .leading, spacing: 4) {
                Text("\(Text(verbatim: t.name).foregroundStyle(Color.ink)) \(Text(verbatim: t.detail))").font(.footnote).foregroundStyle(Color.muted)
                if t.fidelity == "pointer" {
                    Text("Not held here. \(Text(t.place ?? "").monospaced())").font(.subheadline)
                } else {
                    Text(t.content ?? "").font(.body).fontDesign(.serif).textSelection(.enabled)
                }
            }
            .padding(.vertical, 8)
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    /// A thread of versions or sources. Their stitches are undyed: only the memory at the top of the screen is dyed.
    private func versions(_ title: String, _ list: [Memory], current: String?, sayCurrent: Bool = true) -> some View {
        Section(title) {
            ForEach(list) { v in
                let row = HStack(alignment: .top, spacing: 12) {
                    Stitch(dye: Color.line, status: "archived")
                    VStack(alignment: .leading, spacing: 4) {
                        Text(v.recordedAt.whenWords + (sayCurrent || v.status != "active" ? " · \(MemoryState.word(v.status))" : "") + (v.id == current ? " · this one" : ""))
                            .font(.footnote)
                            .foregroundStyle(Color.muted)
                        if v.status == "tombstoned" { Muted("Forgotten. Its content was erased.") } else { Text(v.text).font(.body).fontDesign(.serif) }
                    }
                    .padding(.vertical, 8)
                }
                .fixedSize(horizontal: false, vertical: true)
                if v.id == current || v.status == "tombstoned" { row } else { NavigationLink(value: MemoryRoute(id: v.id)) { row }.buttonStyle(.plain) }
            }
        }
        .threadRow()
    }

    private var correctSheet: some View {
        NavigationStack {
            Form {
                Section {
                    TextEditor(text: $correction).font(.body).fontDesign(.serif).frame(minHeight: 160).accessibilityLabel("The correction")
                } footer: {
                    Text("The correction takes this memory's place. This one stays in your mind, marked replaced.")
                }
            }
            .navigationTitle("Correct it")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { correcting = false } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Replace with this", action: replace)
                        .disabled(correction.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || correction == story?.memory.text)
                }
            }
        }
    }

    private func load() async {
        let failed = await store.attempt { story = try await $0.story(route.id) }
        if let failed { error = failed }
    }

    private func replace() {
        guard let m = story?.memory, let channel = channel(for: m) else { return }
        correcting = false
        Task {
            var made: String?
            error = await store.attempt { api in
                made = try await api.remember(correction.trimmingCharacters(in: .whitespacesAndNewlines), kind: m.kind, channelId: channel.id,
                                              supersedes: m.id, classification: m.classification, payload: m.payload)
            }
            if let made {
                store.changed()
                replacement = MemoryRoute(id: made)
            }
        }
    }

    private func forget() {
        guard let m = story?.memory, let channel = channel(for: m) else { return }
        Task {
            error = await store.attempt { try await $0.forget(m.id, channelId: channel.id) }
            if error == nil {
                dismiss()
                store.changed()
            }
        }
    }
}
