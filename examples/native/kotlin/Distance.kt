import kotlin.math.hypot

fun main() {
    val values = readLine()!!.trim().removeSurrounding("[", "]")
        .split(",").map { it.trim().toDouble() }
    println(hypot(values[0], values[1]))
}
