<?php

namespace App\Http\Controllers;

use App\Models\InventoryItem;
use App\Support\FormulaSafeValueBinder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use PhpOffice\PhpSpreadsheet\Cell\Cell;
use PhpOffice\PhpSpreadsheet\Cell\Coordinate;
use PhpOffice\PhpSpreadsheet\IOFactory;
use PhpOffice\PhpSpreadsheet\Spreadsheet;
use PhpOffice\PhpSpreadsheet\Style\Fill;
use PhpOffice\PhpSpreadsheet\Writer\Xlsx;
use Symfony\Component\HttpFoundation\StreamedResponse;

/**
 * Items catalogue behind the Release Note item picker.
 *
 * Everybody can search it (that is how the item code fills itself in), but
 * only the Material Controller (and admin) can see the full list, change it
 * or upload the master-list Excel.
 */
class InventoryItemController extends Controller
{
    /** Same columns, same order as the SRS-INV-P01-F02 master-list sheets. */
    private const HEADERS = ['No.', 'Site Code', 'Category', 'Item Code', 'Item Description', 'HRC Part No.', 'Supplier Part No.', 'Unit'];

    private const SHEETS = [
        'Spare Part' => 'Spare Parts Master List',
        'Consumable' => 'Consumables Master List',
    ];

    public static function canManage($user): bool
    {
        if (!$user) {
            return false;
        }
        if (in_array(strtolower((string) $user->role), ['admin', 'material_controller'], true)) {
            return true;
        }
        $specialist = ReleaseNoteController::resolveInventorySpecialist();

        return $specialist && (int) $specialist->user_id === (int) $user->id;
    }

    private function forbidUnlessManager(): ?JsonResponse
    {
        return self::canManage(auth()->user())
            ? null
            : response()->json(['success' => false, 'message' => 'Only the Material Controller can manage the items list.'], 403);
    }

    /** GET /inventory-items/search?q=  — suggestions by item name or code. */
    public function search(Request $request): JsonResponse
    {
        $term = trim((string) $request->input('q', ''));
        if (mb_strlen($term) < 1) {
            return response()->json(['success' => true, 'data' => []]);
        }

        $like = '%' . addcslashes($term, '%_\\') . '%';
        $codeOnly = $request->input('field') === 'code';
        $items = InventoryItem::query()
            ->where(fn ($q) => $codeOnly
                ? $q->where('item_code', 'like', $like)
                : $q->where('description', 'like', $like)
                    ->orWhere('item_code', 'like', $like)
                    ->orWhere('hrc_part_no', 'like', $like)
                    ->orWhere('supplier_part_no', 'like', $like))
            ->orderByRaw('CASE WHEN item_code = ? THEN 0 WHEN item_code LIKE ? THEN 1 WHEN description LIKE ? THEN 2 ELSE 3 END', [
                $term, addcslashes($term, '%_\\') . '%', addcslashes($term, '%_\\') . '%',
            ])
            ->orderBy('description')
            ->limit(15)
            ->get(['id', 'category', 'item_code', 'description', 'unit', 'hrc_part_no', 'supplier_part_no']);

        return response()->json(['success' => true, 'data' => $items]);
    }

    /** GET /inventory-items — the full list, Material Controller only. */
    public function index(Request $request): JsonResponse
    {
        if ($denied = $this->forbidUnlessManager()) {
            return $denied;
        }

        $query = InventoryItem::query()->orderBy('category')->orderBy('item_code');
        if ($request->filled('category')) {
            $query->where('category', $request->category);
        }
        if ($request->filled('search')) {
            $like = '%' . addcslashes($request->search, '%_\\') . '%';
            $query->where(fn ($q) => $q->where('description', 'like', $like)
                ->orWhere('item_code', 'like', $like)
                ->orWhere('hrc_part_no', 'like', $like)
                ->orWhere('supplier_part_no', 'like', $like));
        }

        return response()->json([
            'success' => true,
            'counts'  => InventoryItem::query()->select('category', DB::raw('COUNT(*) as total'))->groupBy('category')->pluck('total', 'category'),
            'data'    => $query->get(),
        ]);
    }

    public function store(Request $request): JsonResponse
    {
        if ($denied = $this->forbidUnlessManager()) {
            return $denied;
        }
        $data = $request->validate($this->rules());
        $item = InventoryItem::create($data + ['created_by' => auth()->id(), 'updated_by' => auth()->id()]);

        return response()->json(['success' => true, 'data' => $item], 201);
    }

    public function update(Request $request, InventoryItem $inventoryItem): JsonResponse
    {
        if ($denied = $this->forbidUnlessManager()) {
            return $denied;
        }
        $data = $request->validate($this->rules($inventoryItem));
        $inventoryItem->update($data + ['updated_by' => auth()->id()]);

        return response()->json(['success' => true, 'data' => $inventoryItem]);
    }

    public function destroy(InventoryItem $inventoryItem): JsonResponse
    {
        if ($denied = $this->forbidUnlessManager()) {
            return $denied;
        }
        $inventoryItem->delete();

        return response()->json(['success' => true]);
    }

    /**
     * POST /inventory-items/import — the master-list workbook. Every
     * "… Master List" sheet is read (or, failing that, any sheet with an
     * Item Code and Item Description header). Rows are matched on category
     * + item code: new ones are added, existing ones updated. Nothing is
     * ever deleted by an upload.
     */
    public function import(Request $request): JsonResponse
    {
        if ($denied = $this->forbidUnlessManager()) {
            return $denied;
        }
        // Checked by name, not content: a protected (encrypted) workbook should
        // reach the friendly message below instead of a "wrong type" error.
        $request->validate(['file' => 'required|file|max:20480']);
        if (!in_array(strtolower($request->file('file')->getClientOriginalExtension()), ['xlsx', 'xls'], true)) {
            return response()->json(['success' => false, 'message' => 'Upload an Excel file (.xlsx or .xls).'], 422);
        }

        try {
            $reader = IOFactory::createReaderForFile($request->file('file')->getRealPath());
            $reader->setReadDataOnly(true);
            $book = $reader->load($request->file('file')->getRealPath());
        } catch (\Throwable $e) {
            return response()->json([
                'success' => false,
                'message' => 'The file could not be read. If it is protected (ShadowCube), open it in Excel, '
                    . 'copy the rows into the template and upload the template instead.',
            ], 422);
        }

        $sheets = collect($book->getWorksheetIterator())->all();
        $masters = array_filter($sheets, fn ($s) => str_contains(strtolower($s->getTitle()), 'master list'));
        $sheets = $masters ?: $sheets;

        $created = $updated = $unchanged = $skipped = 0;
        $read = [];
        $userId = auth()->id();

        DB::transaction(function () use ($sheets, $userId, &$created, &$updated, &$unchanged, &$skipped, &$read) {
            foreach ($sheets as $sheet) {
                $map = null;
                $headerRow = 0;
                $lastRow = $sheet->getHighestDataRow();

                for ($r = 1; $r <= min(15, $lastRow); $r++) {
                    $map = $this->columnMap($sheet, $r);
                    if ($map) {
                        $headerRow = $r;
                        break;
                    }
                }
                if (!$map) {
                    continue;
                }

                $title = $sheet->getTitle();
                $fallbackCategory = str_contains(strtolower($title), 'consum') ? 'Consumable' : 'Spare Part';
                $count = 0;

                for ($r = $headerRow + 1; $r <= $lastRow; $r++) {
                    $get = fn (string $key) => isset($map[$key]) ? $this->clean($sheet->getCell([$map[$key], $r])) : null;

                    $code = $get('code');
                    $description = $get('description');
                    if ($code === null && $description === null) {
                        continue;
                    }
                    if ($code === null || $description === null) {
                        $skipped++;
                        continue;
                    }

                    $category = $this->category($get('category')) ?? $fallbackCategory;
                    $values = [
                        'description'      => mb_substr($description, 0, 500),
                        'site_code'        => $get('site'),
                        'hrc_part_no'      => $get('hrc'),
                        'supplier_part_no' => $get('supplier'),
                        'unit'             => $get('unit'),
                    ];

                    $item = InventoryItem::firstOrNew(['category' => $category, 'item_code' => mb_substr($code, 0, 100)]);
                    if (!$item->exists) {
                        $item->fill($values + ['created_by' => $userId, 'updated_by' => $userId])->save();
                        $created++;
                    } else {
                        $item->fill($values);
                        if ($item->isDirty()) {
                            $item->updated_by = $userId;
                            $item->save();
                            $updated++;
                        } else {
                            $unchanged++;
                        }
                    }
                    $count++;
                }
                $read[] = ['sheet' => $title, 'rows' => $count];
            }
        });

        if (!$read) {
            return response()->json([
                'success' => false,
                'message' => 'No sheet with "Item Code" and "Item Description" columns was found. Use the template.',
            ], 422);
        }

        return response()->json([
            'success'   => true,
            'sheets'    => $read,
            'created'   => $created,
            'updated'   => $updated,
            'unchanged' => $unchanged,
            'skipped'   => $skipped,
        ]);
    }

    /** GET /inventory-items/template — the empty workbook, same layout as the master list. */
    public function template(): StreamedResponse|JsonResponse
    {
        if ($denied = $this->forbidUnlessManager()) {
            return $denied;
        }

        return $this->download(collect(), 'Items_Master_List_Template.xlsx');
    }

    /** GET /inventory-items/export — the current list, ready to edit and upload again. */
    public function export(): StreamedResponse|JsonResponse
    {
        if ($denied = $this->forbidUnlessManager()) {
            return $denied;
        }

        $items = InventoryItem::query()->orderBy('item_code')->get();

        return $this->download($items, 'Items_Master_List_' . now()->format('Y-m-d') . '.xlsx');
    }

    // ── helpers ──────────────────────────────────────────────────────────────

    private function rules(?InventoryItem $item = null): array
    {
        $category = request('category');

        return [
            'category'         => ['required', Rule::in(InventoryItem::CATEGORIES)],
            'item_code'        => ['required', 'string', 'max:100',
                Rule::unique('inventory_items', 'item_code')->where('category', $category)->ignore($item?->id)],
            'description'      => 'required|string|max:500',
            'site_code'        => 'nullable|string|max:50',
            'hrc_part_no'      => 'nullable|string|max:255',
            'supplier_part_no' => 'nullable|string|max:255',
            'unit'             => 'nullable|string|max:50',
        ];
    }

    /** Column numbers (1-based) of the known headers on this row, or null when it is not the header row. */
    private function columnMap($sheet, int $row): ?array
    {
        $lastColumn = min(60, Coordinate::columnIndexFromString($sheet->getHighestDataColumn()));
        $map = [];
        for ($c = 1; $c <= $lastColumn; $c++) {
            $text = strtolower(preg_replace('/\s+/', ' ', trim((string) $sheet->getCell([$c, $row])->getValue())));
            $key = match (true) {
                $text === 'item code' || $text === 'code'                   => 'code',
                $text === 'item description' || $text === 'description'
                    || $text === 'item name'                                => 'description',
                $text === 'category'                                        => 'category',
                $text === 'site code'                                       => 'site',
                str_starts_with($text, 'hrc part')                          => 'hrc',
                str_starts_with($text, 'supplier part')                     => 'supplier',
                $text === 'unit' || $text === 'uom'                         => 'unit',
                default                                                     => null,
            };
            if ($key && !isset($map[$key])) {
                $map[$key] = $c;
            }
        }

        return isset($map['code'], $map['description']) ? $map : null;
    }

    /** Trimmed text of a cell; blanks, "-" and Excel errors count as empty. */
    private function clean(Cell $cell): ?string
    {
        $value = trim(preg_replace('/\s+/u', ' ', (string) $cell->getValue()));
        if ($value === '' || $value === '-' || str_starts_with($value, '#') || str_starts_with($value, '=')) {
            return null;
        }

        return $value;
    }

    private function category(?string $value): ?string
    {
        $value = strtolower((string) $value);

        return match (true) {
            str_contains($value, 'consum') => 'Consumable',
            str_contains($value, 'spare')  => 'Spare Part',
            default                        => null,
        };
    }

    private function download($items, string $filename): StreamedResponse
    {
        $book = new Spreadsheet();
        $book->removeSheetByIndex(0);

        foreach (self::SHEETS as $category => $title) {
            $sheet = $book->createSheet();
            $sheet->setTitle($title);
            foreach (self::HEADERS as $i => $header) {
                $sheet->setCellValue([$i + 1, 1], $header);
            }
            $sheet->getStyle('A1:H1')->applyFromArray([
                'font' => ['bold' => true, 'color' => ['argb' => 'FFFFFFFF']],
                'fill' => ['fillType' => Fill::FILL_SOLID, 'startColor' => ['argb' => 'FF1F3864']],
            ]);
            $sheet->freezePane('A2');

            $row = 2;
            foreach ($items->where('category', $category)->values() as $i => $item) {
                $values = [$i + 1, $item->site_code ?? 'EG1', $category, $item->item_code, $item->description,
                    $item->hrc_part_no ?? '-', $item->supplier_part_no ?? '-', $item->unit];
                foreach ($values as $c => $value) {
                    $sheet->setCellValueExplicit([$c + 1, $row], $value, is_int($value)
                        ? \PhpOffice\PhpSpreadsheet\Cell\DataType::TYPE_NUMERIC
                        : \PhpOffice\PhpSpreadsheet\Cell\DataType::TYPE_STRING);
                }
                $row++;
            }
            foreach ([6, 10, 12, 14, 50, 20, 22, 8] as $c => $width) {
                $sheet->getColumnDimensionByColumn($c + 1)->setWidth($width);
            }
        }
        $book->setActiveSheetIndex(0);

        $writer = new Xlsx($book);

        return response()->streamDownload(fn () => $writer->save('php://output'), $filename, [
            'Content-Type' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        ]);
    }
}
