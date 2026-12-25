package net.demipech.budget.domain

import net.demipech.budget.data.Kind
import net.demipech.budget.data.Operation
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.LocalDate

class CsvImportTest {
    private val bourso = """
        "Date Opération";"Date Valeur";Libellé;"Libellé Suggéré";Catégorie;"Catégorie Parente";Solde;Commentaire;"Numéro Compte";"Libellé Compte";Solde;Pointage
        2026-12-24;2026-12-24;"PRLV SEPA PayPal Europe S.a.r.l. et Cie";PayPal;"Vie Quotidienne - Autres";"Vie quotidienne";-28,44;;xxx;BoursoBank;-591.47;Non
        2026-12-21;2026-12-21;"CARTE 18/12/26 PATHE WILSON CB*0000";Pathé;"Divertissement";"Loisirs et sorties";-17,48;;xxx;BoursoBank;-444.97;Non
        2026-12-20;2026-12-20;"VIR SALAIRE";Employeur;"Salaire";"Revenus";2 437,52;;xxx;BoursoBank;100.00;Non
    """.trimIndent()

    private val fortuneo = "Date;Type;Libellé;Montant (EUR)\r\n" +
        "20/12/2026;\"CARTE\";\"GETAROUND* RESER 75002 PARIS 02\";-50,00\r\n" +
        "11/12/2026;\"CARTE\";\"CHEZ DONOVAN LAVAUR\";-6,00\r\n"

    private val paypal = "\uFEFF\"Date\",\"Heure\",\"Fuseau horaire\",\"Nom\",\"Type\",\"État\",\"Devise\",\"Avant commission\",\"Commission\",\"Net\"\n" +
        "\"01/12/2026\",\"03:39:35\",\"CET\",\"Boutique de cartes\",\"Paiement Express Checkout\",\"Terminé\",\"EUR\",\"-55,68\",\"0,00\",\"-55,68\"\n" +
        "\"01/12/2026\",\"03:39:35\",\"CET\",\"\",\"Approvisionnement de paiement\",\"Terminé\",\"EUR\",\"55,68\",\"0,00\",\"55,68\"\n" +
        "\"02/12/2026\",\"10:00:00\",\"CET\",\"\",\"Virement bancaire sur le compte PayPal\",\"Terminé\",\"EUR\",\"20,00\",\"0,00\",\"20,00\"\n"

    @Test
    fun boursoramaUsesDateOperationSuggestedLabelAndFirstSolde() {
        val result = CsvImport.parse(bourso)
        assertEquals("Boursorama", result.format)
        assertEquals(
            listOf(
                ImportRow(LocalDate.of(2026, 12, 24), "PayPal", -2844),
                ImportRow(LocalDate.of(2026, 12, 21), "Pathé", -1748),
                ImportRow(LocalDate.of(2026, 12, 20), "Employeur", 243752),
            ),
            result.rows,
        )
        assertEquals(Kind.INCOME, result.rows[2].kind)
    }

    @Test
    fun fortuneoIgnoresTheType() {
        val result = CsvImport.parse(fortuneo)
        assertEquals("Fortuneo", result.format)
        assertEquals(ImportRow(LocalDate.of(2026, 12, 20), "GETAROUND* RESER 75002 PARIS 02", -5000), result.rows.first())
        assertEquals(2, result.rows.size)
    }

    @Test
    fun paypalUsesNameAndNetAndSkipsBankTopUps() {
        val result = CsvImport.parse(paypal)
        assertEquals("PayPal", result.format)
        assertEquals(2, result.rows.size)
        assertEquals(1, result.skipped)
        assertEquals(ImportRow(LocalDate.of(2026, 12, 1), "Boutique de cartes", -5568), result.rows[0])
        // Nom vide : le type sert de libellé.
        assertEquals("Approvisionnement de paiement", result.rows[1].label)
    }

    @Test
    fun genericFormatWithDebitAndCreditColumns() {
        val text = "Date,Description,Débit,Crédit\n05/11/2026,Courses,\"42,10\",\n06/11/2026,Remboursement,,15\n"
        val result = CsvImport.parse(text)
        assertEquals("Générique", result.format)
        assertEquals(listOf(-4210L, 1500L), result.rows.map { it.amountCents })
    }

    @Test
    fun unknownFormat() {
        val result = CsvImport.parse("a;b;c\n1;2;3\n")
        assertNull(result.format)
        assertNotNull(result.error)
    }

    @Test
    fun amounts() {
        assertEquals(-2844L, CsvImport.parseAmount("-28,44"))
        assertEquals(-59147L, CsvImport.parseAmount("-591.47"))
        assertEquals(123456L, CsvImport.parseAmount("1.234,56"))
        assertEquals(123456L, CsvImport.parseAmount("1,234.56"))
        assertEquals(1200L, CsvImport.parseAmount("+12 €"))
        assertNull(CsvImport.parseAmount(""))
    }

    @Test
    fun duplicatesMatchAmountAndNearbyDateOnlyOnce() {
        fun existing(id: Long, cents: Long, date: LocalDate, kind: Kind = Kind.EXPENSE) =
            Operation(id = id, accountId = 1, categoryId = null, kind = kind, amountCents = cents, date = date)
        val rows = listOf(
            ImportRow(LocalDate.of(2026, 12, 22), "Pandora", -4530), // saisie le 21 : doublon
            ImportRow(LocalDate.of(2026, 12, 22), "PayPal", -499),
            ImportRow(LocalDate.of(2026, 12, 18), "PayPal", -499), // une seule saisie de 4,99 : un seul doublon
            ImportRow(LocalDate.of(2026, 12, 10), "Cinéma", -900), // saisie le 1er : trop loin
            ImportRow(LocalDate.of(2026, 12, 20), "Remboursement", 4530), // sens opposé : pas un doublon
        )
        val ops = listOf(
            existing(1, 4530, LocalDate.of(2026, 12, 21)),
            existing(2, 499, LocalDate.of(2026, 12, 21)),
            existing(3, 900, LocalDate.of(2026, 12, 1)),
        )
        val dup = Duplicates.find(rows, ops)
        assertEquals(1L, dup[0]?.id)
        assertEquals(2L, dup[1]?.id) // le plus proche en date (21 → 22 plutôt que 21 → 18)
        assertNull(dup[2])
        assertNull(dup[3])
        assertNull(dup[4])
    }

    private fun paypalFile(vararg lines: Triple<String, String, String>) =
        "\"Date\",\"Fuseau horaire\",\"Nom\",\"Type\",\"Net\"\n" +
            lines.joinToString("\n") { (name, type, net) -> "\"01/12/2026\",\"CET\",\"$name\",\"$type\",\"$net\"" }

    @Test
    fun paypalCreditExcludesTheFundingLineAndThePurchaseBefore() {
        val result = CsvImport.parse(
            paypalFile(
                Triple("Jeux", "Paiement Express Checkout", "-10,00"),
                Triple("Cartes", "Paiement Express Checkout", "-55,68"),
                Triple("", "Approvisionnement de paiement par Crédit des acheteurs PayPal", "55,68"),
                Triple("Musique", "Paiement Express Checkout", "-4,99"),
            )
        )
        assertEquals(listOf("Jeux", "Musique"), result.rows.map { it.label })
        assertEquals(2, result.skipped)
        assertEquals(listOf(false, false), result.rows.map { it.checkAllAccounts })
    }

    @Test
    fun paypalCardDepositIsExcludedAndThePurchaseBeforeIsCheckedOnAllAccounts() {
        val result = CsvImport.parse(
            paypalFile(
                Triple("Jeux", "Paiement Express Checkout", "-10,00"),
                Triple("Livraison", "Paiement Express Checkout", "-34,99"),
                Triple("", "Dépôt sur carte standard", "34,99"),
            )
        )
        assertEquals(listOf("Jeux", "Livraison"), result.rows.map { it.label })
        assertEquals(listOf(false, true), result.rows.map { it.checkAllAccounts })
    }

    @Test
    fun otherAccountsAreOnlyUsedForFlaggedRows() {
        fun op(id: Long, account: Long, cents: Long) = Operation(
            id = id, accountId = account, categoryId = null, kind = Kind.EXPENSE, amountCents = cents, date = LocalDate.of(2026, 12, 1),
        )
        val day = LocalDate.of(2026, 12, 1)
        val rows = listOf(
            ImportRow(day, "Carte", -3499, checkAllAccounts = true),
            ImportRow(day, "Solde PayPal", -1000),
            ImportRow(day, "Carte aussi", -500, checkAllAccounts = true),
        )
        val dup = Duplicates.find(rows, existing = listOf(op(3, 1, 500)), others = listOf(op(1, 2, 3499), op(2, 2, 1000), op(4, 2, 500)))
        assertEquals(1L, dup[0]?.id)
        assertNull(dup[1]) // ligne normale : les autres comptes ne comptent pas
        assertEquals(3L, dup[2]?.id) // à date égale, le compte choisi d'abord
    }
}
