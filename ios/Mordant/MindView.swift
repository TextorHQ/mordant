// The mind: walk through every memory you may see, in any state. Ask lives in the search tab.
import SwiftUI

struct MindView: View {
    @Environment(Store.self) private var store
    let who: Who

    @State private var kind = ""
    @State private var state = ""
    @State private var weave = false
    @State private var memories: [Memory] = []
    @State private var counts: [KindCount] = []
    @State private var loaded = false
    @State private var error: String?

    private struct Query: Hashable {
        let kind: String
        let state: String
        let changes: Int
    }

    var body: some View {
        NavigationStack {
            Group {
                if weave { ScrollView { WeaveView(memories: memories, who: who).padding(.horizontal, 16) } } else { thread }
            }
            .background(Color.paper)
            .navigationTitle("Mind")
            .navigationDestination(for: MemoryRoute.self) { MemoryView(who: who, route: $0) }
            .toolbar {
                ToolbarItem(placement: .principal) {
                    Picker("View", selection: $weave) {
                        Text("Thread").tag(false)
                        Text("Weave").tag(true)
                    }
                    .pickerStyle(.segmented)
                    .fixedSize()
                }
                ToolbarItem(placement: .topBarTrailing) { filters }
            }
            .task(id: Query(kind: kind, state: state, changes: store.changes)) { await load() }
        }
    }

    private var thread: some View {
        List {
            if let k = Kind.named(kind) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("\(k.plural). \(k.says)").font(.subheadline)
                    Text(k.science).font(.caption).foregroundStyle(Color.muted)
                }
                .threadRow()
            }
            ErrorText(error).threadRow()
            if loaded && memories.isEmpty {
                Muted(kind.isEmpty && state.isEmpty ? "Nothing is remembered yet. Ramble to start." : "Nothing here matches.").threadRow()
            }
            ForEach(days, id: \.day) { group in
                Section(group.day) {
                    ForEach(group.memories) { m in
                        NavigationLink(value: MemoryRoute(id: m.id)) { Knot(memory: m, meta: meta(m)) }.buttonStyle(.plain)
                    }
                }
                .threadRow()
            }
        }
        .onPaper()
    }

    /// The kinds, with how many memories each holds, and the states. The menu is the system's.
    private var filters: some View {
        Menu {
            Picker("Kind", selection: $kind) {
                Text("All memory \(count(nil))").tag("")
                ForEach(Kind.all, id: \.id) { k in Text("\(k.plural) \(count(k.id))").tag(k.id) }
            }
            Picker("State", selection: $state) {
                ForEach(MemoryState.filters, id: \.id) { s in Text(s.name).tag(s.id) }
            }
        } label: {
            Label("Filter", systemImage: "line.3.horizontal.decrease")
        }
    }

    private func count(_ kind: String?) -> Int {
        counts.filter { (kind == nil || $0.kind == kind) && (state.isEmpty || $0.status == state) }.reduce(0) { $0 + $1.n }
    }

    private func meta(_ m: Memory) -> String {
        "\(m.recordedAt.timeWords) · \(Kind.name(m.kind))" + (m.audienceKind == "owner_only" ? "" : " · \(who.audience(m))")
    }

    /// The thread is in the order memories were made, newest first, under a label for each day.
    private var days: [(day: String, memories: [Memory])] {
        var out: [(day: String, memories: [Memory])] = []
        for m in memories {
            let d = m.recordedAt.dayWords
            if out.last?.day == d { out[out.count - 1].memories.append(m) } else { out.append((d, [m])) }
        }
        return out
    }

    private func load() async {
        error = await store.attempt { api in
            async let m = api.mind(kind: kind, state: state)
            async let c = api.summary()
            (memories, counts) = try await (m, c)
            loaded = true
        }
    }
}

/// Ask: the search tab. The answer is the memories that match, best first.
struct AskView: View {
    @Environment(Store.self) private var store
    let who: Who

    @State private var typed = ""
    @State private var asked = ""
    @State private var found: [Memory] = []
    @State private var error: String?

    var body: some View {
        NavigationStack {
            List {
                ErrorText(error).threadRow()
                if !asked.isEmpty {
                    Muted("\(found.count) \(found.count == 1 ? "memory matches" : "memories match") “\(asked)”, best match first.").threadRow()
                }
                ForEach(found) { m in
                    NavigationLink(value: MemoryRoute(id: m.id)) {
                        Knot(memory: m, meta: "\(m.recordedAt.whenWords) · \(Kind.name(m.kind))")
                    }
                    .buttonStyle(.plain)
                    .threadRow()
                }
            }
            .onPaper()
            .navigationTitle("Ask")
            .navigationDestination(for: MemoryRoute.self) { MemoryView(who: who, route: $0) }
            .searchable(text: $typed, prompt: "Ask your memory")
            .onSubmit(of: .search) { ask() }
            .onChange(of: typed) { if typed.isEmpty { asked = ""; found = [] } }
        }
    }

    private func ask() {
        let question = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !question.isEmpty else { return }
        Task {
            error = await store.attempt { api in
                found = try await api.mind(query: question)
                asked = question
            }
        }
    }
}

/// The weave: rows are memories, columns are the people and agents they are about. A dyed cell marks where a
/// memory is about a subject, and its depth is the memory's strength. A bracket in the leading margin joins
/// memories that were built from, or replaced by, one another. The memory column stays put; subjects scroll sideways.
struct WeaveView: View {
    let memories: [Memory]
    let who: Who

    @State private var subject = ""
    @State private var heights: [Int: CGFloat] = [:]

    private let column: CGFloat = 72
    private let lane: CGFloat = 8
    private let cell: CGFloat = 12
    private let head: CGFloat = 44

    var body: some View {
        let subjects = Weave.subjects(of: memories)
        let shown = subject.isEmpty ? memories : memories.filter { $0.subjects.contains(subject) }
        let links = Weave.brackets(shown)

        VStack(alignment: .leading, spacing: 12) {
            if memories.isEmpty { Muted("Nothing here matches.") }
            if subjects.isEmpty && !memories.isEmpty {
                Muted("No memory here says who it is about yet, so there are no columns. An agent names the people a memory is about when it consolidates.")
            }
            if links.lanes > 0 { Muted("A bracket on the left joins memories that were built from, or replaced by, one another.") }

            HStack(alignment: .top, spacing: 0) {
                // The memory column, with its bracket lanes. Each row reports its height so the cells beside it can match.
                VStack(alignment: .leading, spacing: 0) {
                    if !subjects.isEmpty { Text("Memory").font(.footnote).foregroundStyle(Color.muted).frame(height: head) }
                    ForEach(Array(shown.enumerated()), id: \.element.id) { i, m in
                        HStack(spacing: 0) {
                            ForEach(Array(links.marks(at: i).enumerated()), id: \.offset) { _, mark in
                                BracketMark(mark: mark).frame(width: lane)
                            }
                            NavigationLink(value: MemoryRoute(id: m.id)) {
                                Knot(memory: m, meta: "\(m.recordedAt.timeWords) · \(Kind.name(m.kind))")
                            }
                            .buttonStyle(.plain)
                        }
                        .background(GeometryReader { g in Color.clear.preference(key: RowHeights.self, value: [i: g.size.height]) })
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)

                if !subjects.isEmpty {
                    ScrollView(.horizontal) {
                        VStack(alignment: .leading, spacing: 0) {
                            HStack(spacing: 0) {
                                ForEach(subjects, id: \.self) { id in
                                    Button { subject = subject == id ? "" : id } label: {
                                        Text(id == who.me.id ? "You" : who.name(id))
                                            .font(.footnote)
                                            .fontWeight(subject == id ? .semibold : .regular)
                                            .lineLimit(1)
                                            .frame(width: column, height: head)
                                    }
                                    .buttonStyle(.plain)
                                    .foregroundStyle(subject == id ? Color.ink : Color.muted)
                                    .accessibilityHint(subject == id ? "Shows every memory" : "Shows only memories about \(who.name(id))")
                                    .accessibilityAddTraits(subject == id ? .isSelected : [])
                                }
                            }
                            ForEach(Array(shown.enumerated()), id: \.element.id) { i, m in
                                HStack(spacing: 0) {
                                    ForEach(subjects, id: \.self) { id in
                                        cellView(m, about: id).frame(width: column, height: heights[i] ?? 44)
                                    }
                                }
                            }
                        }
                    }
                    .frame(maxWidth: min(CGFloat(subjects.count) * column, 160))
                }
            }
            .onPreferenceChange(RowHeights.self) { heights = $0 }
        }
        .padding(.vertical, 12)
    }

    /// One crossing of a memory and a subject. The column's hairline runs through it; a cell sits on it when the memory is about the subject.
    @ViewBuilder
    private func cellView(_ m: Memory, about id: String) -> some View {
        let depth = Weave.strength(m)
        ZStack {
            Rectangle().fill(Color.line).frame(width: 1)
            if m.subjects.contains(id) {
                NavigationLink(value: MemoryRoute(id: m.id, marked: id)) {
                    Rectangle()
                        .fill(Color.paper)
                        .overlay(Rectangle().fill(m.family.dye.opacity(Double(depth) / 4)))
                        .overlay(Rectangle().strokeBorder(m.family.dye, lineWidth: 1))
                        .frame(width: cell, height: cell)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("About \(who.name(id)), strength \(depth) of 4")
            }
        }
    }
}

private struct RowHeights: PreferenceKey {
    static let defaultValue: [Int: CGFloat] = [:]
    static func reduce(value: inout [Int: CGFloat], nextValue: () -> [Int: CGFloat]) {
        value.merge(nextValue()) { _, new in new }
    }
}

/// A hairline bracket: it runs down its lane, and turns in toward each memory it joins.
private struct BracketMark: View {
    let mark: Weave.LaneMark?

    var body: some View {
        GeometryReader { g in
            if let mark {
                Path { p in
                    let mid = g.size.height / 2
                    p.move(to: CGPoint(x: 0.5, y: mark.part == .first ? mid : 0))
                    p.addLine(to: CGPoint(x: 0.5, y: mark.part == .last ? mid : g.size.height))
                    if mark.tie {
                        p.move(to: CGPoint(x: 0.5, y: mid))
                        p.addLine(to: CGPoint(x: g.size.width, y: mid))
                    }
                }
                .stroke(Color.muted, lineWidth: 1)
            }
        }
        .accessibilityHidden(true)
    }
}
