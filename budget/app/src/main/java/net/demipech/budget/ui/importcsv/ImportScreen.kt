package net.demipech.budget.ui.importcsv

import android.content.Context
import android.net.Uri
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import net.demipech.budget.data.Account
import net.demipech.budget.data.BudgetRepository
import net.demipech.budget.data.Category
import net.demipech.budget.data.Operation
import net.demipech.budget.domain.CsvImport
import net.demipech.budget.domain.Duplicates
import net.demipech.budget.domain.ImportRow
import net.demipech.budget.domain.Money
import net.demipech.budget.ui.components.CategoryBadge
import net.demipech.budget.ui.components.CategoryGrid
import net.demipech.budget.ui.components.DayFormat
import net.demipech.budget.ui.components.FormTopBar
import net.demipech.budget.ui.components.Selector
import net.demipech.budget.ui.components.WarningColor
import net.demipech.budget.ui.components.emojiOf
import net.demipech.budget.ui.components.fullName
import net.demipech.budget.ui.repository
import net.demipech.budget.ui.theme.amountColor
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.Charset
import java.nio.charset.CodingErrorAction

/** Une ligne à importer, modifiable : libellé, catégorie, à importer ou non. */
class ImportLine(val row: ImportRow, label: String, categoryId: Long?, val duplicate: Operation?) {
    var label by mutableStateOf(label)
    var categoryId by mutableStateOf(categoryId)
    var checked by mutableStateOf(duplicate == null)
}

class ImportViewModel(private val repo: BudgetRepository, presetAccountId: Long?) : ViewModel() {
    val accounts: StateFlow<List<Account>?> =
        repo.accounts().stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), null)
    val categories: StateFlow<List<Category>> =
        repo.categories().stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())

    var accountId by mutableStateOf(presetAccountId)
        private set
    var fileName by mutableStateOf<String?>(null)
        private set
    var format by mutableStateOf<String?>(null)
        private set
    var skipped by mutableStateOf(0)
        private set
    var error by mutableStateOf<String?>(null)
        private set
    var busy by mutableStateOf(false)
        private set
    val lines = mutableStateListOf<ImportLine>()
    private var parsed: List<ImportRow> = emptyList()

    fun selectAccount(id: Long) {
        accountId = id
        rebuild()
    }

    fun load(name: String?, text: String) {
        val result = CsvImport.parse(text)
        fileName = name
        format = result.format
        skipped = result.skipped
        error = result.error ?: if (result.format != null && result.rows.isEmpty()) {
            "Aucune opération à importer dans ce fichier (${result.skipped} ligne(s) ignorée(s))."
        } else null
        parsed = result.rows
        lines.clear()
        rebuild()
    }

    /** Recalcule doublons et catégories proposées (au chargement ou au changement de compte). */
    private fun rebuild() {
        val account = accountId ?: return
        if (parsed.isEmpty()) return
        val previous = lines.toList()
        viewModelScope.launch {
            busy = true
            val (own, others) = repo.allOperations().partition { it.accountId == account }
            val duplicates = Duplicates.find(parsed, own, others)
            val hints = repo.categoryHints()
            val byId = categories.value.associateBy { it.id }
            lines.clear()
            parsed.forEachIndexed { i, row ->
                val old = previous.getOrNull(i)?.takeIf { it.row == row }
                val hint = hints[row.label.trim().lowercase()]?.takeIf { byId[it]?.kind == row.kind }
                lines += ImportLine(row, old?.label ?: row.label, old?.categoryId ?: hint, duplicates[i])
            }
            busy = false
        }
    }

    /** Catégorie d'une ligne, et si demandé de toutes les lignes de même libellé (et de même sens). */
    fun setCategory(line: ImportLine, categoryId: Long?, sameLabel: Boolean) {
        line.categoryId = categoryId
        if (sameLabel) {
            lines.filter { it !== line && it.row.kind == line.row.kind && it.label.trim().equals(line.label.trim(), ignoreCase = true) }
                .forEach { it.categoryId = categoryId }
        }
    }

    fun sameLabelCount(line: ImportLine): Int =
        lines.count { it !== line && it.row.kind == line.row.kind && it.label.trim().equals(line.label.trim(), ignoreCase = true) }

    fun checkAll(checked: Boolean) = lines.forEach { it.checked = checked }

    fun importChecked(onDone: (Int) -> Unit) {
        val account = accounts.value?.find { it.id == accountId } ?: return
        val items = lines.filter { it.checked }.map { line ->
            Operation(
                accountId = account.id,
                categoryId = line.categoryId,
                kind = line.row.kind,
                amountCents = line.row.absCents,
                date = line.row.date,
                note = line.label.trim(),
            )
        }
        viewModelScope.launch {
            busy = true
            val n = repo.importOperations(account, items)
            busy = false
            onDone(n)
        }
    }
}

/** UTF-8 si le fichier en est, sinon Windows-1252 (exports bancaires plus anciens). */
private fun decode(bytes: ByteArray): String = try {
    Charsets.UTF_8.newDecoder()
        .onMalformedInput(CodingErrorAction.REPORT)
        .onUnmappableCharacter(CodingErrorAction.REPORT)
        .decode(ByteBuffer.wrap(bytes)).toString()
} catch (e: CharacterCodingException) {
    String(bytes, Charset.forName("windows-1252"))
}

private suspend fun readFile(context: Context, uri: Uri): Pair<String?, String> = withContext(Dispatchers.IO) {
    val bytes = context.contentResolver.openInputStream(uri)?.use { it.readBytes() }
        ?: throw IllegalStateException("Impossible de lire le fichier.")
    uri.lastPathSegment?.substringAfterLast('/') to decode(bytes)
}

@Composable
fun ImportScreen(presetAccountId: Long?, onBack: () -> Unit) {
    val repo = repository()
    val vm = viewModel(key = "import-$presetAccountId") { ImportViewModel(repo, presetAccountId) }
    val accounts by vm.accounts.collectAsStateWithLifecycle()
    val categories by vm.categories.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var editing by remember { mutableStateOf<ImportLine?>(null) }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) scope.launch {
            runCatching { readFile(context, uri) }
                .onSuccess { (name, text) -> vm.load(name, text) }
                .onFailure { Toast.makeText(context, it.message ?: "Fichier illisible.", Toast.LENGTH_LONG).show() }
        }
    }

    val checkedLines = vm.lines.filter { it.checked }
    Scaffold(
        topBar = { FormTopBar("Importer un relevé", onBack) },
        bottomBar = {
            if (vm.lines.isNotEmpty()) {
                Surface(tonalElevation = 3.dp, shadowElevation = 8.dp) {
                    Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(16.dp)) {
                        Text(
                            "${checkedLines.size} sur ${vm.lines.size} · total ${Money.formatSigned(checkedLines.sumOf { it.row.amountCents })}",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        Button(
                            onClick = {
                                // Le bandeau « N opérations importées · Annuler » s'affiche au retour.
                                vm.importChecked { onBack() }
                            },
                            enabled = checkedLines.isNotEmpty() && vm.accountId != null && !vm.busy,
                            modifier = Modifier.fillMaxWidth(),
                        ) { Text("Importer ${checkedLines.size} opération" + if (checkedLines.size > 1) "s" else "") }
                    }
                }
            }
        },
    ) { padding ->
        val accountList = accounts ?: return@Scaffold
        val account = accountList.find { it.id == vm.accountId }
        LazyColumn(Modifier.padding(padding), contentPadding = PaddingValues(bottom = 24.dp)) {
            item(key = "header") {
                Column(
                    Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surface).padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Selector(
                        label = "Importer sur le compte",
                        options = accountList,
                        selected = account,
                        optionLabel = { "${it.icon} ${it.name}" },
                        onSelect = { vm.selectAccount(it.id) },
                    )
                    OutlinedButton(onClick = { picker.launch(arrayOf("*/*")) }, modifier = Modifier.fillMaxWidth()) {
                        Text(if (vm.fileName == null) "Choisir un fichier CSV" else "Choisir un autre fichier")
                    }
                    Text(
                        "Formats reconnus : Boursorama, Fortuneo, PayPal, et tout CSV avec une date, un libellé et " +
                            "un montant (ou débit / crédit). Montant négatif = dépense, positif = rentrée.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    vm.error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                    if (vm.format != null && vm.lines.isNotEmpty()) {
                        val duplicates = vm.lines.count { it.duplicate != null }
                        Text(
                            "Format ${vm.format} · ${vm.lines.size} opération(s)" +
                                (if (duplicates > 0) " · $duplicates doublon(s) possible(s), décoché(s)" else "") +
                                (if (vm.skipped > 0) " · ${vm.skipped} ligne(s) ignorée(s)" else ""),
                            style = MaterialTheme.typography.bodyMedium,
                        )
                        account?.let { a ->
                            val rules = listOfNotNull(
                                "les dépenses suivront le débit différé du compte".takeIf { a.deferredDebit },
                                accountList.find { it.id == a.fallbackAccountId }?.let { "le compte de secours ${it.name} complétera si besoin" },
                            )
                            if (rules.isNotEmpty()) {
                                Text(
                                    "Règles de ${a.name} : " + rules.joinToString(" ; ") + ".",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                        }
                        Row {
                            TextButton(onClick = { vm.checkAll(true) }) { Text("Tout cocher") }
                            TextButton(onClick = { vm.checkAll(false) }) { Text("Tout décocher") }
                        }
                    } else if (vm.format != null && vm.accountId == null) {
                        Text("Choisissez le compte pour voir les opérations et les doublons.", color = WarningColor)
                    }
                }
                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            }
            itemsIndexed(vm.lines, key = { i, _ -> "line-$i" }) { _, line ->
                // Doublon trouvé sur un autre compte (achat PayPal payé par carte) : on dit lequel.
                val otherAccount = line.duplicate?.takeIf { it.accountId != vm.accountId }
                    ?.let { dup -> accountList.find { it.id == dup.accountId }?.name }
                LineRow(line, categories, otherAccount) { editing = line }
            }
        }
    }

    editing?.let { line ->
        CategoryPicker(
            line = line,
            categories = categories,
            sameLabelCount = vm.sameLabelCount(line),
            onPick = { id, sameLabel ->
                vm.setCategory(line, id, sameLabel)
                editing = null
            },
            onDismiss = { editing = null },
        )
    }
}

@Composable
private fun LineRow(line: ImportLine, categories: List<Category>, otherAccount: String?, onPickCategory: () -> Unit) {
    val category = categories.find { it.id == line.categoryId }
    Column(
        Modifier
            .background(
                if (line.checked) MaterialTheme.colorScheme.surface
                else MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.35f)
            )
            .padding(end = 16.dp, top = 6.dp, bottom = 10.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Checkbox(checked = line.checked, onCheckedChange = { line.checked = it })
            Text(
                line.row.date.format(DayFormat),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.weight(1f),
            )
            Text(
                Money.formatSigned(line.row.amountCents),
                color = amountColor(line.row.amountCents),
                fontWeight = FontWeight.SemiBold,
            )
        }
        Column(Modifier.padding(start = 48.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            OutlinedTextField(
                value = line.label,
                onValueChange = { line.label = it },
                singleLine = true,
                textStyle = MaterialTheme.typography.bodyMedium,
                placeholder = { Text("Libellé") },
                modifier = Modifier.fillMaxWidth(),
            )
            Row(
                Modifier
                    .clip(RoundedCornerShape(16.dp))
                    .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.6f))
                    .clickable(onClick = onPickCategory)
                    .padding(horizontal = 10.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                CategoryBadge(category?.let { categories.emojiOf(it) }, category?.color, size = 24)
                Spacer(Modifier.width(8.dp))
                Text(
                    category?.let { categories.fullName(it) } ?: "Choisir une catégorie",
                    style = MaterialTheme.typography.bodyMedium,
                    color = if (category == null) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            line.duplicate?.let { dup ->
                Text(
                    "⚠ Doublon possible : « ${dup.note.ifBlank { "sans libellé" }} » du ${dup.date.format(DayFormat)} " +
                        "(${Money.format(dup.amountCents)}), déjà enregistré" + (otherAccount?.let { " sur $it" } ?: "") + ".",
                    style = MaterialTheme.typography.bodySmall,
                    color = WarningColor,
                )
            }
        }
    }
    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
}

/** Choix de la catégorie d'une ligne, avec l'option de l'appliquer aux lignes de même libellé. */
@Composable
private fun CategoryPicker(
    line: ImportLine,
    categories: List<Category>,
    sameLabelCount: Int,
    onPick: (Long?, Boolean) -> Unit,
    onDismiss: () -> Unit,
) {
    var selected by remember(line) { mutableStateOf(line.categoryId) }
    var sameLabel by remember(line) { mutableStateOf(true) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(line.label.ifBlank { "Catégorie" }, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                CategoryGrid(categories, line.row.kind, selected, { selected = it })
                if (sameLabelCount > 0) {
                    Row(Modifier.clickable { sameLabel = !sameLabel }, verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(checked = sameLabel, onCheckedChange = null)
                        Text(
                            "Appliquer aussi aux $sameLabelCount autre(s) ligne(s) « ${line.label.trim()} »",
                            style = MaterialTheme.typography.bodyMedium,
                            modifier = Modifier.padding(start = 8.dp),
                        )
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = { onPick(selected, sameLabel && sameLabelCount > 0) }) { Text("OK") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Annuler") } },
    )
}
