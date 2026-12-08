import Foundation
import Testing
@testable import Mordant

private let now = Date(timeIntervalSince1970: 1_800_000_000)
private let longAgo = now.addingTimeInterval(-30 * 24 * 60 * 60)

private func memory(_ id: String, status: String = "active", recalls: Int = 0, lastRecalled: Date? = nil,
                    subjects: [String] = [], derivedFrom: [String] = [], supersededBy: String? = nil) -> Memory {
    Memory(id: id, kind: "fact", status: status, content: id, recordedAt: now, supersededBy: supersededBy, derivedFrom: derivedFrom,
           subjectIds: subjects, recallCount: recalls, lastRecalledAt: lastRecalled)
}

@Suite struct WeaveTests {
    @Test func strengthRisesWithHowOftenAMemoryIsRecalled() {
        #expect(Weave.strength(memory("a"), now: now) == 1)
        #expect(Weave.strength(memory("a", recalls: 2, lastRecalled: longAgo), now: now) == 2)
        #expect(Weave.strength(memory("a", recalls: 3, lastRecalled: longAgo), now: now) == 3)
        #expect(Weave.strength(memory("a", recalls: 10, lastRecalled: longAgo), now: now) == 4)
    }

    @Test func aMemoryRecalledInTheLastDayIsAtFullStrength() {
        #expect(Weave.strength(memory("a", recalls: 1, lastRecalled: now.addingTimeInterval(-7200)), now: now) == 4)
    }

    @Test func aFadedMemoryIsAtTheLowestStrength() {
        #expect(Weave.strength(memory("a", status: "faded", recalls: 50, lastRecalled: now), now: now) == 1)
    }

    @Test func subjectsComeMostRecalledFirstThenMostMentioned() {
        let memories = [
            memory("a", subjects: ["ana", "ben"]),
            memory("b", recalls: 5, subjects: ["ben"]),
            memory("c", subjects: ["cy", "ana"]),
        ]
        #expect(Weave.subjects(of: memories) == ["ben", "ana", "cy"])
    }

    @Test func aMemoryBuiltFromTwoOthersIsBracketedWithThem() {
        let b = Weave.brackets([memory("fact", derivedFrom: ["e1", "e2"]), memory("other"), memory("e1"), memory("e2")])
        #expect(b.groups == [Weave.Bracket(lane: 0, from: 0, to: 3, rows: [0, 2, 3])])
        #expect(b.marks(at: 0) == [Weave.LaneMark(part: .first, tie: true)])
        #expect(b.marks(at: 1) == [Weave.LaneMark(part: .through, tie: false)])
        #expect(b.marks(at: 3) == [Weave.LaneMark(part: .last, tie: true)])
    }

    @Test func aReplacedMemoryIsBracketedWithTheOneThatReplacedIt() {
        let b = Weave.brackets([memory("new"), memory("old", status: "archived", supersededBy: "new")])
        #expect(b.groups.first?.rows == [0, 1])
    }

    @Test func overlappingBracketsTakeSeparateLanesAndReuseAFreeOne() {
        let b = Weave.brackets([
            memory("a1"), memory("b1"), memory("a2", derivedFrom: ["a1"]), memory("b2", derivedFrom: ["b1"]),
            memory("c1"), memory("c2", derivedFrom: ["c1"]),
        ])
        #expect(b.groups.map(\.lane) == [0, 1, 0])
        #expect(b.lanes == 2)
        #expect(b.marks(at: 4)[1] == nil)
    }

    @Test func aLinkToAMemoryThatIsNotShownDrawsNoBracket() {
        #expect(Weave.brackets([memory("a", derivedFrom: ["gone"]), memory("b")]).lanes == 0)
    }
}
