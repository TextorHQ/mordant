package app.mordant

import java.time.Duration
import java.time.Instant
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

private val NOW: Instant = Instant.parse("2026-12-08T12:00:00Z")

private fun memory(
    id: String,
    status: String = "active",
    recalls: Int = 0,
    lastRecalled: Instant? = null,
    subjects: List<String> = emptyList(),
    derivedFrom: List<String> = emptyList(),
    supersededBy: String? = null,
) = Memory(
    id = id, kind = "fact", status = status, content = id, payload = null, classification = "internal", sourceType = "user_stated",
    sourceRefs = emptyList(), recordedAt = NOW, validFrom = null, validTo = null, supersededBy = supersededBy, derivedFrom = derivedFrom,
    subjectIds = subjects, ownerId = "me", agentId = null, writerId = "me", confidence = null, recallCount = recalls,
    lastRecalledAt = lastRecalled, audienceKind = "owner_only", audienceMemberIds = listOf("me"),
)

class WeaveTest {
    private val longAgo = NOW - Duration.ofDays(30)

    @Test
    fun `strength rises with how often a memory is recalled`() {
        assertEquals(1, strength(memory("a"), NOW))
        assertEquals(2, strength(memory("a", recalls = 2, lastRecalled = longAgo), NOW))
        assertEquals(3, strength(memory("a", recalls = 3, lastRecalled = longAgo), NOW))
        assertEquals(4, strength(memory("a", recalls = 10, lastRecalled = longAgo), NOW))
    }

    @Test
    fun `a memory recalled in the last day is at full strength`() {
        assertEquals(4, strength(memory("a", recalls = 1, lastRecalled = NOW - Duration.ofHours(2)), NOW))
    }

    @Test
    fun `a faded memory is at the lowest strength however often it was recalled`() {
        assertEquals(1, strength(memory("a", status = "faded", recalls = 50, lastRecalled = NOW), NOW))
    }

    @Test
    fun `subjects come most recalled first, then most mentioned`() {
        val memories = listOf(
            memory("a", subjects = listOf("ana", "ben")),
            memory("b", subjects = listOf("ben"), recalls = 5),
            memory("c", subjects = listOf("cy", "ana")),
        )
        assertEquals(listOf("ben", "ana", "cy"), subjectsOf(memories))
    }

    @Test
    fun `a memory built from two others is bracketed with them`() {
        val b = brackets(listOf(memory("fact", derivedFrom = listOf("e1", "e2")), memory("other"), memory("e1"), memory("e2")))
        assertEquals(listOf(Bracket(lane = 0, from = 0, to = 3, rows = setOf(0, 2, 3))), b.groups)
        assertEquals(1, b.lanes)
        assertEquals(listOf(LaneMark(LanePart.First, tie = true)), b.marksAt(0))
        assertEquals(listOf(LaneMark(LanePart.Through, tie = false)), b.marksAt(1))
        assertEquals(listOf(LaneMark(LanePart.Last, tie = true)), b.marksAt(3))
    }

    @Test
    fun `a replaced memory is bracketed with the one that replaced it`() {
        val b = brackets(listOf(memory("new"), memory("old", status = "archived", supersededBy = "new")))
        assertEquals(setOf(0, 1), b.groups.single().rows)
    }

    @Test
    fun `brackets that overlap take separate lanes and reuse a lane once it is free`() {
        val b = brackets(
            listOf(
                memory("a1"), memory("b1"), memory("a2", derivedFrom = listOf("a1")), memory("b2", derivedFrom = listOf("b1")),
                memory("c1"), memory("c2", derivedFrom = listOf("c1")),
            ),
        )
        assertEquals(listOf(0, 1, 0), b.groups.map { it.lane })
        assertEquals(2, b.lanes)
        assertNull(b.marksAt(4)[1])
    }

    @Test
    fun `a link to a memory that is not shown draws no bracket`() {
        assertEquals(0, brackets(listOf(memory("a", derivedFrom = listOf("gone")), memory("b"))).lanes)
    }
}
