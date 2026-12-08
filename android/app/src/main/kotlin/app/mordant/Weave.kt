// The weave's arithmetic: strength, subjects and brackets. The same rules as src/http/public/weave.js.
package app.mordant

import java.time.Duration
import java.time.Instant

/**
 * Strength, 1 to 4: how often and how recently a memory was recalled.
 * The cut-offs are a first guess (docs/design.md says they need real recall data).
 */
fun strength(m: Memory, now: Instant = Instant.now()): Int {
    if (m.status == "faded" || m.recallCount == 0) return 1
    val recent = m.lastRecalledAt?.let { Duration.between(it, now) < Duration.ofDays(1) } ?: false
    if (m.recallCount >= 10 || recent) return 4
    return if (m.recallCount >= 3) 3 else 2
}

/** Subjects that appear on these memories, most recalled first. */
fun subjectsOf(memories: List<Memory>): List<String> {
    data class Seen(var recalls: Int = 0, var count: Int = 0)
    val seen = LinkedHashMap<String, Seen>()
    for (m in memories) for (id in m.subjectIds) {
        val s = seen.getOrPut(id) { Seen() }
        s.recalls += m.recallCount
        s.count += 1
    }
    return seen.entries.sortedWith(compareByDescending<Map.Entry<String, Seen>> { it.value.recalls }.thenByDescending { it.value.count }).map { it.key }
}

/** One group of linked memories: the rows it joins, from first to last, and the lane it is drawn in. */
data class Bracket(val lane: Int, val from: Int, val to: Int, val rows: Set<Int>)

data class Brackets(val groups: List<Bracket>, val lanes: Int)

/** How one lane passes one row. `tie` is true when the row belongs to the bracket. */
enum class LanePart { First, Through, Last }

data class LaneMark(val part: LanePart, val tie: Boolean)

/**
 * Brackets: each group of linked memories, as the rows it joins and a lane to draw it in.
 * Two memories are linked when one was built from the other or replaced it.
 */
fun brackets(memories: List<Memory>): Brackets {
    val row = memories.withIndex().associate { (i, m) -> m.id to i }
    val parent = IntArray(memories.size) { it }
    fun find(i: Int): Int {
        var r = i
        while (parent[r] != r) r = parent[r]
        var c = i
        while (parent[c] != r) { val next = parent[c]; parent[c] = r; c = next }
        return r
    }
    fun join(a: Int, b: Int?) { if (b != null) parent[find(a)] = find(b) }
    memories.forEachIndexed { i, m ->
        for (id in m.derivedFrom) join(i, row[id])
        m.supersededBy?.let { join(i, row[it]) }
    }
    val groups = LinkedHashMap<Int, MutableList<Int>>()
    memories.indices.forEach { i -> groups.getOrPut(find(i)) { mutableListOf() }.add(i) }

    // Give each group the first lane that is free over its rows.
    val lanes = mutableListOf<Int>()
    val out = mutableListOf<Bracket>()
    for (rows in groups.values.filter { it.size > 1 }.sortedBy { it.first() }) {
        val from = rows.first()
        val to = rows.last()
        var lane = lanes.indexOfFirst { freeFrom -> freeFrom <= from }
        if (lane < 0) { lane = lanes.size; lanes.add(0) }
        lanes[lane] = to + 1
        out.add(Bracket(lane, from, to, rows.toSet()))
    }
    return Brackets(out, lanes.size)
}

/** What to draw in each lane beside row `i`. Null where no bracket passes. */
fun Brackets.marksAt(i: Int): List<LaneMark?> = List(lanes) { lane ->
    val g = groups.firstOrNull { it.lane == lane && it.from <= i && i <= it.to } ?: return@List null
    LaneMark(if (g.from == i) LanePart.First else if (g.to == i) LanePart.Last else LanePart.Through, i in g.rows)
}
