package net.demipech.budget.domain

import net.demipech.budget.data.Kind
import net.demipech.budget.data.Operation
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import kotlin.math.abs

/**
 * Une ligne de relevé lue dans un CSV ; [amountCents] est signé (négatif = dépense).
 * [checkAllAccounts] : achat payé par carte via PayPal, peut-être déjà enregistré sur le
 * compte de la carte ; ses doublons se cherchent sur tous les comptes.
 */
data class ImportRow(
    val date: LocalDate,
    val label: String,
    val amountCents: Long,
    val checkAllAccounts: Boolean = false,
) {
    val kind: Kind get() = if (amountCents < 0) Kind.EXPENSE else Kind.INCOME
    val absCents: Long get() = abs(amountCents)
}

/** Résultat de la lecture d'un fichier : format reconnu, lignes, lignes ignorées. */
data class ImportResult(
    val format: String?,
    val rows: List<ImportRow>,
    val skipped: Int = 0,
    val error: String? = null,
)

/**
 * Lecture des relevés CSV : séparateur (« ; » ou « , ») et format détectés d'après
 * l'en-tête. Formats connus : Boursorama, Fortuneo, PayPal, et un format générique
 * (une colonne de date, un libellé, un montant ou deux colonnes débit / crédit).
 */
object CsvImport {
    /** Les colonnes à lire dans un format. */
    private class Columns(
        val name: String,
        val date: Int,
        val label: Int,
        val amount: Int? = null,
        val debit: Int? = null,
        val credit: Int? = null,
        /** Libellé de secours quand [label] est vide (ex. le type d'opération PayPal). */
        val labelFallback: Int? = null,
        /** Lignes à écarter ou à comparer à tous les comptes, d'après l'ensemble du fichier. */
        val rules: (List<List<String>>) -> Rules = { Rules() },
    )

    /** Index (hors en-tête) des lignes exclues et de celles à comparer à tous les comptes. */
    private class Rules(val excluded: Set<Int> = emptySet(), val allAccounts: Set<Int> = emptySet())

    private const val PAYPAL_BANK = "virement bancaire sur le compte paypal"
    private const val PAYPAL_CREDIT = "approvisionnement de paiement par credit des acheteurs paypal"
    private const val PAYPAL_CARD = "depot sur carte standard"

    /**
     * PayPal écrit après un achat la ligne qui le finance. Elle n'est jamais importée, et
     * elle renseigne sur l'achat qui la précède : financé par le crédit PayPal, c'est un
     * paiement en plusieurs fois (exclu lui aussi) ; financé par carte, il peut déjà être
     * enregistré sur un autre compte.
     */
    private fun paypalRules(records: List<List<String>>, type: Int): Rules {
        val types = records.map { Analytics.normalize(it.getOrNull(type).orEmpty()) }
        val funding = setOf(PAYPAL_BANK, PAYPAL_CREDIT, PAYPAL_CARD)
        val excluded = types.indices.filter { types[it] in funding }.toMutableSet()
        val allAccounts = mutableSetOf<Int>()
        types.forEachIndexed { i, t ->
            if (t != PAYPAL_CREDIT && t != PAYPAL_CARD) return@forEachIndexed
            // L'achat : la première ligne au-dessus qui n'est pas elle-même un financement.
            val purchase = (i - 1 downTo 0).firstOrNull { types[it] !in funding } ?: return@forEachIndexed
            if (t == PAYPAL_CREDIT) excluded += purchase else allAccounts += purchase
        }
        return Rules(excluded, allAccounts)
    }

    fun parse(text: String): ImportResult {
        val clean = text.removePrefix("\uFEFF")
        val lines = clean.lines().filter { it.isNotBlank() }
        if (lines.isEmpty()) return ImportResult(null, emptyList(), error = "Le fichier est vide.")
        val delimiter = detectDelimiter(lines.first())
        val records = split(clean, delimiter).filter { r -> r.any { it.isNotBlank() } }
        val header = records.first().map { Analytics.normalize(it) }
        val columns = detect(header) ?: return ImportResult(
            null, emptyList(),
            error = "Format non reconnu : il faut au moins une colonne de date, un libellé et un montant " +
                "(ou des colonnes débit / crédit).",
        )
        var skipped = 0
        val body = records.drop(1)
        val rules = columns.rules(body)
        val rows = body.mapIndexedNotNull { i, r ->
            val row = if (i in rules.excluded) null else read(r, columns)
            if (row == null) skipped++
            row?.copy(checkAllAccounts = i in rules.allAccounts)
        }
        return ImportResult(columns.name, rows, skipped)
    }

    private fun read(r: List<String>, c: Columns): ImportRow? {
        val date = parseDate(r.getOrNull(c.date)) ?: return null
        val cents = when {
            c.amount != null -> parseAmount(r.getOrNull(c.amount))
            else -> {
                val credit = parseAmount(r.getOrNull(c.credit ?: -1))?.let { abs(it) } ?: 0
                val debit = parseAmount(r.getOrNull(c.debit ?: -1))?.let { abs(it) } ?: 0
                (credit - debit).takeIf { credit != 0L || debit != 0L }
            }
        } ?: return null
        if (cents == 0L) return null
        val label = r.getOrNull(c.label)?.trim().orEmpty()
            .ifBlank { c.labelFallback?.let { r.getOrNull(it)?.trim() }.orEmpty() }
        return ImportRow(date, label.replace(Regex("\\s+"), " "), cents)
    }

    /** Reconnaît le format d'après l'en-tête (noms normalisés : minuscules, sans accents). */
    private fun detect(h: List<String>): Columns? {
        fun idx(name: String) = h.indexOf(name).takeIf { it >= 0 }
        fun first(vararg parts: String) = h.indexOfFirst { col -> parts.any { col.contains(it) } }.takeIf { it >= 0 }

        // Boursorama : « Date Opération », « Libellé Suggéré » et le premier « Solde » (le montant).
        if (idx("date operation") != null && idx("libelle suggere") != null && idx("solde") != null) {
            return Columns("Boursorama", idx("date operation")!!, idx("libelle suggere")!!, amount = idx("solde"))
        }
        // PayPal : « Date », « Nom », « Net » ; les lignes de financement suivent paypalRules.
        if (idx("fuseau horaire") != null && idx("nom") != null && idx("net") != null && idx("date") != null) {
            val type = idx("type")
            return Columns(
                "PayPal", idx("date")!!, idx("nom")!!, amount = idx("net"), labelFallback = type,
                rules = { records -> if (type != null) paypalRules(records, type) else Rules() },
            )
        }
        // Fortuneo : « Date », « Libellé », « Montant (EUR) » (le type est ignoré).
        if (idx("montant (eur)") != null && idx("date") != null && idx("libelle") != null) {
            return Columns("Fortuneo", idx("date")!!, idx("libelle")!!, amount = idx("montant (eur)"))
        }
        // Générique.
        val date = first("date") ?: return null
        val label = first("libelle", "label", "description", "intitule", "nom", "detail") ?: return null
        val amount = first("montant", "amount", "net", "valeur")
        if (amount != null) return Columns("Générique", date, label, amount = amount)
        val debit = first("debit")
        val credit = first("credit")
        if (debit != null || credit != null) return Columns("Générique", date, label, debit = debit, credit = credit)
        return null
    }

    private fun detectDelimiter(headerLine: String): Char {
        var inQuotes = false
        var semicolons = 0
        var commas = 0
        var tabs = 0
        for (ch in headerLine) {
            when {
                ch == '"' -> inQuotes = !inQuotes
                inQuotes -> Unit
                ch == ';' -> semicolons++
                ch == ',' -> commas++
                ch == '\t' -> tabs++
            }
        }
        return when {
            tabs > semicolons && tabs > commas -> '\t'
            semicolons >= commas -> ';'
            else -> ','
        }
    }

    /** Découpe le CSV en enregistrements (guillemets, "" échappés, retours à la ligne entre guillemets). */
    fun split(text: String, delimiter: Char): List<List<String>> {
        val records = mutableListOf<List<String>>()
        var fields = mutableListOf<String>()
        val field = StringBuilder()
        var inQuotes = false
        var i = 0
        while (i < text.length) {
            val ch = text[i]
            when {
                inQuotes && ch == '"' && text.getOrNull(i + 1) == '"' -> { field.append('"'); i++ }
                ch == '"' -> inQuotes = !inQuotes
                !inQuotes && ch == delimiter -> { fields += field.toString(); field.clear() }
                !inQuotes && (ch == '\n' || ch == '\r') -> {
                    if (ch == '\r' && text.getOrNull(i + 1) == '\n') i++
                    fields += field.toString(); field.clear()
                    records += fields
                    fields = mutableListOf()
                }
                else -> field.append(ch)
            }
            i++
        }
        if (field.isNotEmpty() || fields.isNotEmpty()) {
            fields += field.toString()
            records += fields
        }
        return records
    }

    private val dateFormats = listOf(
        DateTimeFormatter.ISO_LOCAL_DATE,
        DateTimeFormatter.ofPattern("dd/MM/yyyy"),
        DateTimeFormatter.ofPattern("d/M/yyyy"),
        DateTimeFormatter.ofPattern("dd/MM/yy"),
        DateTimeFormatter.ofPattern("dd-MM-yyyy"),
        DateTimeFormatter.ofPattern("dd.MM.yyyy"),
    )

    fun parseDate(text: String?): LocalDate? {
        val t = text?.trim()?.take(10)?.takeIf { it.isNotEmpty() } ?: return null
        return dateFormats.firstNotNullOfOrNull { runCatching { LocalDate.parse(t, it) }.getOrNull() }
    }

    /**
     * Montant en centimes : « -28,44 », « -591.47 », « 1 234,56 », « 1.234,56 »,
     * « +12 € ». Null si illisible.
     */
    fun parseAmount(text: String?): Long? {
        var t = text?.trim()?.replace("\u00A0", "")?.replace("\u202F", "")?.replace(" ", "")
            ?.replace("€", "")?.replace("EUR", "", ignoreCase = true)?.removePrefix("+")
            ?.replace('\u2212', '-') ?: return null
        if (t.isEmpty()) return null
        if (t.contains('.') && t.contains(',')) {
            // Le premier des deux est le séparateur des milliers.
            t = if (t.indexOf('.') < t.indexOf(',')) t.replace(".", "") else t.replace(",", "")
        }
        return Money.parse(t)
    }
}

/** Repérage des opérations déjà enregistrées parmi celles d'un relevé importé. */
object Duplicates {
    /** Écart de dates toléré (date de paiement par carte et date de passage en banque). */
    const val TOLERANCE_DAYS = 3L

    /**
     * Pour chaque ligne importée (par index), l'opération existante du compte qui lui
     * correspond probablement : même sens, même montant, dates à [TOLERANCE_DAYS] jours
     * près. Une opération existante ne sert qu'une fois, la plus proche en date.
     * [others] : opérations des autres comptes, regardées seulement pour les lignes
     * [ImportRow.checkAllAccounts] ; à date égale, le compte choisi passe d'abord.
     */
    fun find(rows: List<ImportRow>, existing: List<Operation>, others: List<Operation> = emptyList()): Map<Int, Operation> {
        val own = existing.map { it.id }.toSet()
        // Toutes les paires possibles, associées des plus proches en date aux plus éloignées.
        val pairs = rows.withIndex().flatMap { (index, row) ->
            (if (row.checkAllAccounts) existing + others else existing)
                .filter { it.kind == row.kind && it.amountCents == row.absCents }
                .map { op -> Triple(index, op, abs(ChronoUnit.DAYS.between(op.date, row.date))) }
                .filter { it.third <= TOLERANCE_DAYS }
        }.sortedWith(compareBy({ it.third }, { it.second.id !in own }, { it.first }))
        val usedOps = mutableSetOf<Long>()
        val matches = mutableMapOf<Int, Operation>()
        for ((index, op, _) in pairs) {
            if (index in matches || op.id in usedOps) continue
            matches[index] = op
            usedOps += op.id
        }
        return matches
    }
}
