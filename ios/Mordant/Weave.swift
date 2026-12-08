// The weave's arithmetic: strength, subjects and brackets. The same rules as src/http/public/weave.js.
import Foundation

enum Weave {
    /// Strength, 1 to 4: how often and how recently a memory was recalled.
    /// The cut-offs are a first guess (docs/design.md says they need real recall data).
    static func strength(_ m: Memory, now: Date = .now) -> Int {
        if m.status == "faded" || m.recalls == 0 { return 1 }
        let recent = m.lastRecalledAt.map { now.timeIntervalSince($0) < 24 * 60 * 60 } ?? false
        if m.recalls >= 10 || recent { return 4 }
        return m.recalls >= 3 ? 3 : 2
    }

    /// Subjects that appear on these memories, most recalled first.
    static func subjects(of memories: [Memory]) -> [String] {
        var order: [String] = []
        var seen: [String: (recalls: Int, count: Int)] = [:]
        for m in memories {
            for id in m.subjects {
                if seen[id] == nil { order.append(id) }
                let s = seen[id] ?? (0, 0)
                seen[id] = (s.recalls + m.recalls, s.count + 1)
            }
        }
        // A stable sort, so subjects that tie keep the order they were first seen in.
        return order.enumerated().sorted { a, b in
            let x = seen[a.element]!, y = seen[b.element]!
            if x.recalls != y.recalls { return x.recalls > y.recalls }
            if x.count != y.count { return x.count > y.count }
            return a.offset < b.offset
        }.map(\.element)
    }

    /// One group of linked memories: the rows it joins, from first to last, and the lane it is drawn in.
    struct Bracket: Equatable {
        let lane: Int
        let from: Int
        let to: Int
        let rows: Set<Int>
    }

    enum LanePart: Equatable { case first, through, last }

    /// How one lane passes one row. `tie` is true when the row belongs to the bracket.
    struct LaneMark: Equatable {
        let part: LanePart
        let tie: Bool
    }

    struct Brackets: Equatable {
        let groups: [Bracket]
        let lanes: Int

        /// What to draw in each lane beside row `i`. Nil where no bracket passes.
        func marks(at i: Int) -> [LaneMark?] {
            (0..<lanes).map { lane in
                guard let g = groups.first(where: { $0.lane == lane && $0.from <= i && i <= $0.to }) else { return nil }
                return LaneMark(part: g.from == i ? .first : g.to == i ? .last : .through, tie: g.rows.contains(i))
            }
        }
    }

    /// Brackets: each group of linked memories, as the rows it joins and a lane to draw it in.
    /// Two memories are linked when one was built from the other or replaced it.
    static func brackets(_ memories: [Memory]) -> Brackets {
        let row = Dictionary(memories.enumerated().map { ($0.element.id, $0.offset) }, uniquingKeysWith: { a, _ in a })
        var parent = Array(memories.indices)
        func find(_ i: Int) -> Int {
            var r = i
            while parent[r] != r { r = parent[r] }
            return r
        }
        func join(_ a: Int, _ b: Int?) {
            guard let b else { return }
            let ra = find(a), rb = find(b)
            if ra != rb { parent[ra] = rb }
        }
        for (i, m) in memories.enumerated() {
            for id in m.derivedFrom ?? [] { join(i, row[id]) }
            if let by = m.supersededBy { join(i, row[by]) }
        }
        var groups: [Int: [Int]] = [:]
        for i in memories.indices { groups[find(i), default: []].append(i) }

        // Give each group the first lane that is free over its rows.
        var lanes: [Int] = []
        var out: [Bracket] = []
        for rows in groups.values.filter({ $0.count > 1 }).sorted(by: { $0[0] < $1[0] }) {
            let from = rows[0], to = rows[rows.count - 1]
            var lane = lanes.firstIndex { $0 <= from } ?? -1
            if lane < 0 { lane = lanes.count; lanes.append(0) }
            lanes[lane] = to + 1
            out.append(Bracket(lane: lane, from: from, to: to, rows: Set(rows)))
        }
        return Brackets(groups: out, lanes: lanes.count)
    }
}
