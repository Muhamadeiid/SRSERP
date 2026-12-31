<?php

namespace App\Http\Controllers;

use App\Models\IgiItem;
use App\Models\IncomingGoodsInspection;
use App\Models\Prf;
use App\Models\PrfItem;
use App\Models\ProcurementBudgetPlan;
use App\Models\ProcurementMasterLegacyRow;
use App\Models\ProcurementQuotation;
use App\Models\ProcurementQuotationItem;
use App\Models\ProcurementRejectedGood;
use App\Models\PurchaseOrderItem;
use App\Models\User;
use App\Services\TrackingNumber;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;

/**
 * SRS-PRC-P01-F09 Master List PR PO Control Sheet.
 *
 * One row per PRF item, keyed by the column letters of the Excel sheet. Only the
 * input columns are sent; the calculated columns (J, Z, AD-AH, AJ-AS) are worked
 * out by the page and written as the same formulas in the Excel export.
 * Rows from the pre-system Excel are imported once and come first.
 */
class ProcurementMasterController extends Controller
{
    /** Input columns of the sheet (everything that is not a formula). */
    public const INPUT_COLUMNS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z', 'AA', 'AB', 'AC', 'AI'];

    /** PRFs that reached procurement. Pending, rejected and rescheduled ones are not in the sheet. */
    private const STATUSES = ['approved', 'completed', 'closed', 'cancelled'];

    /** Fixed values of every system line (2026-12-31). */
    private const MOQ = 1;
    private const EXPECTED_LEAD_WEEKS = 1;

    private function canRead(): bool
    {
        $user = auth()->user();
        return $user && ($user->isAdmin() || in_array($user->role, ['depot_manager', 'procurement', 'purchasing'], true));
    }

    private function canEdit(): bool
    {
        $user = auth()->user();
        return $user && ($user->isAdmin() || in_array($user->role, ['procurement', 'purchasing'], true));
    }

    public function index(): JsonResponse
    {
        if (! $this->canRead()) {
            return response()->json(['success' => false, 'message' => 'Forbidden'], 403);
        }

        $legacy = ProcurementMasterLegacyRow::orderBy('row_no')->get()
            ->map(fn ($r) => ['source' => 'legacy', 'id' => "L{$r->id}", 'prf_id' => null, 'data' => $r->data])->all();
        $next = (int) collect($legacy)->max(fn ($r) => (int) ($r['data']['A'] ?? 0));

        // A PRF already in the old Excel stays as it was there (no double counting).
        $legacyPrfs = collect($legacy)->pluck('data.E')->filter()->map(fn ($n) => mb_strtoupper(TrackingNumber::normalize((string) $n)))->flip();
        $rows = [];
        foreach ($this->systemRows() as $row) {
            if (isset($legacyPrfs[mb_strtoupper((string) $row['data']['E'])])) {
                continue;
            }
            $row['data']['A'] = ++$next;
            $rows[] = $row;
        }

        return response()->json(['success' => true, 'data' => [
            'rows' => array_merge($legacy, $rows),
            'legacy_count' => count($legacy),
            'budget' => $this->budgetRows(),
            'can_edit' => $this->canEdit(),
            'can_import' => auth()->user()->isAdmin(),
        ]]);
    }

    /** @return array<int, array> */
    private function systemRows(): array
    {
        $prfs = Prf::with(['requester:id,name,department', 'items'])
            ->whereIn('status', self::STATUSES)
            // Cancelled counts only after the final approval; one withdrawn or merged before it never reached procurement.
            ->where(fn ($q) => $q->where('status', '!=', 'cancelled')
                ->orWhereHas('approvals', fn ($a) => $a->where('role', 'depot_manager')->where('action', 'approved'))
                ->orWhereHas('purchaseOrders'))
            ->get()
            ->sortBy(fn ($p) => [$this->prfSeq($p->prf_number), $p->id])
            ->values();
        if ($prfs->isEmpty()) {
            return [];
        }

        $prfItemIds = $prfs->flatMap(fn ($p) => $p->items->pluck('id'))->all();

        // PO lines per PRF item. A PO cancelled after its approval shows as Cancelled
        // until the item gets a new PO; one cancelled before approval is left out.
        $poItems = PurchaseOrderItem::with('po:id,po_number,date,status,selected_quotation_id,prf_id,vendor')
            ->whereIn('prf_item_id', $prfItemIds)
            ->whereHas('po', fn ($q) => $q->where('status', '!=', 'cancelled')->orWhere('approval_status', 'approved'))
            ->orderBy('id')
            ->get()
            ->sortBy(fn ($l) => $l->po->status === 'cancelled' ? [1, -$l->id] : [0, $l->id])
            ->groupBy('prf_item_id');

        // Item-level quotations, then the selected whole-PRF quotation (one without item lines) as a fallback.
        $quoteItems = ProcurementQuotationItem::whereIn('prf_item_id', $prfItemIds)->orderBy('id')->get()->keyBy('prf_item_id');
        $quoteIds = $quoteItems->pluck('quotation_id')
            ->merge($poItems->flatten()->pluck('po.selected_quotation_id'))->filter()->unique()->all();
        $quotes = ProcurementQuotation::with('supplier')->whereIn('id', $quoteIds)->get()->keyBy('id');
        $selectedByPrf = ProcurementQuotation::with('supplier')->whereIn('prf_id', $prfs->pluck('id'))
            ->where('selected', true)->whereDoesntHave('items')->get()->keyBy('prf_id');

        // IGI lines per PO line, from IGIs that were not rejected.
        $poItemIds = $poItems->flatten()->pluck('id')->all();
        $igiItems = $poItemIds ? IgiItem::with('igi:id,igi_number,date,status')
            ->whereIn('po_item_id', $poItemIds)
            ->whereHas('igi', fn ($q) => $q->where('status', '!=', 'rejected'))
            ->get()->groupBy('po_item_id') : collect();
        $igiIds = $igiItems->flatten()->pluck('igi_id')->unique()->all();
        $rejected = $igiIds ? ProcurementRejectedGood::whereIn('igi_id', $igiIds)->get()
            ->groupBy(fn ($r) => $r->igi_id . '|' . mb_strtolower(trim($r->item_description))) : collect();

        $responsible = $this->procurementResponsible();
        $rows = [];
        foreach ($prfs as $prf) {
            foreach ($prf->items->sortBy('sn') as $item) {
                $poLine = optional($poItems->get($item->id))->first();
                $po = $poLine?->po;
                $cancelled = $prf->status === 'cancelled' || $po?->status === 'cancelled';
                $qItem = $quoteItems->get($item->id);
                $quote = ($qItem ? $quotes->get($qItem->quotation_id) : null)
                    ?? ($po?->selected_quotation_id ? $quotes->get($po->selected_quotation_id) : null)
                    ?? $selectedByPrf->get($prf->id);
                $supplier = $quote?->supplier;

                $lines = $poLine ? $igiItems->get($poLine->id, collect()) : collect();
                $rejectedOf = fn ($set) => (float) $set->sum(fn ($l) => $rejected->get($l->igi_id . '|' . mb_strtolower(trim((string) $l->description)), collect())->sum('quantity_affected'));
                $rejectedQty = $rejectedOf($lines);
                // Accepted only once the IGI has its final approval (2026-12-31).
                $approvedLines = $lines->filter(fn ($l) => $l->igi?->status === 'approved');
                $accepted = round(max(0, (float) $approvedLines->sum('qty_received') - $rejectedOf($approvedLines)), 3);
                $igis = $lines->pluck('igi')->filter()->unique('id')->sortBy('id');
                $lastIgi = $igis->where('status', 'approved')->last() ?? $igis->last();
                $origin = $supplier?->origin;

                $rows[] = [
                    'source' => 'system',
                    'id' => "S{$item->id}",
                    'prf_id' => $prf->id,
                    'po_id' => $po?->id,
                    'has_quotation' => (bool) $quote?->received_date,
                    'data' => [
                        'B' => $item->description,
                        'C' => implode(', ', (array) $prf->material_category),
                        'D' => $prf->requester?->name,
                        'E' => preg_replace('/-VOID.*$/', '', (string) $prf->prf_number),
                        'F' => $this->date($prf->date),
                        'G' => $this->date($item->required_by_date),
                        // Requested on the MRF date; received is the date on the quotation (2026-12-31),
                        // or the date typed in the sheet while the item has no quotation.
                        'H' => $this->date($prf->date),
                        'I' => $this->date($quote?->received_date ?? $item->quotation_received_date),
                        'K' => $supplier?->company_name ?? $po?->vendor,
                        // Egypt / Local unless the vendor is registered with another origin (2026-12-28).
                        'L' => $this->isLocal($origin) ? 'Egypt' : trim($origin),
                        'M' => $this->isLocal($origin) ? 'Local' : 'Foreign',
                        'N' => $po?->po_number,
                        'O' => $this->date($po?->date),
                        'P' => $prf->department ?: $this->departmentOf($prf->requester?->department),
                        'Q' => (float) $item->quantity,
                        'R' => $item->unit,
                        'S' => $poLine?->unit_price ?? $qItem?->unit_price,
                        'T' => 'EGP',
                        'U' => self::MOQ,
                        'V' => self::EXPECTED_LEAD_WEEKS,
                        'W' => $responsible,
                        'X' => $igis->pluck('igi_number')->implode(', ') ?: null,
                        'Y' => $this->date($lastIgi?->date),
                        'AA' => $cancelled ? null : $accepted,
                        'AB' => $cancelled || $rejectedQty == 0.0 ? null : $rejectedQty,
                        'AC' => $cancelled ? null : round(max(0, (float) $item->quantity - $accepted), 3),
                        'AI' => $poLine?->remark,
                        'AS' => $supplier?->status ? ucwords(str_replace('_', ' ', $supplier->status)) : null,
                    ],
                ];
            }
        }
        return $rows;
    }

    private function budgetRows(): array
    {
        $rows = [];
        foreach (ProcurementBudgetPlan::orderBy('year')->orderBy('month')->get() as $plan) {
            foreach ((array) $plan->items as $it) {
                $rows[] = [
                    'date' => sprintf('%04d-%02d-01', $plan->year, $plan->month),
                    'description' => $it['description'] ?? null,
                    'category' => $it['category'] ?? null,
                    'delivery_term' => $it['delivery_term'] ?? null,
                    'stock' => $it['stock'] ?? null,
                    'average_usage' => $it['average_usage'] ?? null,
                    'unit_price' => $it['unit_price'] ?? null,
                    'quantity' => $it['quantity'] ?? null,
                    'unit' => $it['unit'] ?? null,
                    'tracking' => sprintf('BUD-%04d-%02d', $plan->year, $plan->month),
                ];
            }
        }
        return $rows;
    }

    /** One-time import of the pre-system Excel rows (replaces any earlier import). */
    public function import(Request $request): JsonResponse
    {
        if (! auth()->user()?->isAdmin()) {
            return response()->json(['success' => false, 'message' => 'Forbidden'], 403);
        }
        $v = Validator::make($request->all(), [
            'rows' => 'required|array|min:1|max:20000',
            'rows.*' => 'array',
        ]);
        if ($v->fails()) {
            return response()->json(['success' => false, 'errors' => $v->errors()], 422);
        }

        $clean = [];
        foreach ($request->input('rows') as $i => $row) {
            $data = [];
            foreach (self::INPUT_COLUMNS as $col) {
                $value = $row[$col] ?? null;
                if (is_string($value)) {
                    $value = trim($value) === '' ? null : mb_substr(trim($value), 0, 1000);
                } elseif (! is_null($value) && ! is_int($value) && ! is_float($value)) {
                    $value = null;
                }
                $data[$col] = $value;
            }
            if (($data['B'] ?? null) === null && ($data['E'] ?? null) === null) {
                continue; // empty line
            }
            $clean[] = ['row_no' => $i + 1, 'data' => json_encode($data, JSON_UNESCAPED_UNICODE), 'created_at' => now(), 'updated_at' => now()];
        }

        DB::transaction(function () use ($clean) {
            ProcurementMasterLegacyRow::query()->delete();
            foreach (array_chunk($clean, 500) as $chunk) {
                ProcurementMasterLegacyRow::insert($chunk);
            }
        });

        return response()->json(['success' => true, 'data' => ['imported' => count($clean)]]);
    }

    /** Department of a PRF: defaults to the requester's, editable by Procurement. */
    public function updateDepartment(Request $request, Prf $prf): JsonResponse
    {
        if (! $this->canEdit()) {
            return response()->json(['success' => false, 'message' => 'Forbidden'], 403);
        }
        $data = $request->validate(['department' => 'nullable|string|max:64']);
        $prf->update(['department' => $data['department'] !== null && trim($data['department']) !== '' ? trim($data['department']) : null]);

        return response()->json(['success' => true, 'data' => ['id' => $prf->id, 'department' => $prf->department]]);
    }

    /** "Quotation Recived Date" of a sheet line that has no quotation in the system. */
    public function updateQuotationReceived(Request $request, PrfItem $item): JsonResponse
    {
        if (! $this->canEdit()) {
            return response()->json(['success' => false, 'message' => 'Forbidden'], 403);
        }
        $data = $request->validate(['date' => 'present|nullable|date_format:Y-m-d']);
        if (ProcurementQuotationItem::where('prf_item_id', $item->id)->exists()) {
            return response()->json(['success' => false, 'message' => 'This date comes from the quotation of the item'], 422);
        }
        $requested = $this->date($item->prf?->date);
        if ($data['date'] && $requested && $data['date'] < $requested) {
            return response()->json(['success' => false, 'message' => 'The quotation cannot be received before its request date (MRF date)'], 422);
        }
        $item->update(['quotation_received_date' => $data['date']]);

        return response()->json(['success' => true, 'data' => ['id' => $item->id, 'date' => $data['date']]]);
    }

    /** "Procurement Responsible" is always the purchasing person, whoever created the PO (2026-12-31). */
    private function procurementResponsible(): ?string
    {
        return User::where('is_active', true)->whereIn('role', ['procurement', 'purchasing'])
            ->orderByRaw("role = 'procurement' desc")->orderBy('id')->value('name');
    }

    private function prfSeq(?string $number): int
    {
        $p = TrackingNumber::parse($number);
        return $p ? $p['year'] * 100000 + $p['sequence'] : PHP_INT_MAX;
    }

    private function date($value): ?string
    {
        return $value ? \Illuminate\Support\Carbon::parse($value)->toDateString() : null;
    }

    private function isLocal(?string $origin): bool
    {
        $o = mb_strtolower(trim((string) $origin));
        return $o === '' || in_array($o, ['egypt', 'egyptian', 'eg', 'local', 'مصر'], true);
    }

    /** Maps a user department to the sheet's department codes (PM, CM, HM, QC, EHS, HR, INV...). */
    private function departmentOf(?string $department): ?string
    {
        $d = mb_strtolower(trim((string) $department));
        $map = [
            'pm' => 'PM', 'cm' => 'CM', 'hm' => 'HM', 'qc' => 'QC', 'quality' => 'QC', 'ehs' => 'EHS',
            'hr' => 'HR', 'human_resources' => 'HR', 'inventory' => 'INV', 'store' => 'INV', 'it' => 'IT',
            'procurement' => 'PRC', 'admin' => 'ADM', 'control' => 'Material control', 'material_control' => 'Material control',
            'warranty' => 'WAR', 'welding' => 'WLD', 'maintenance' => 'Maintenance',
        ];
        if ($d === '' || $d === 'all') {
            return null;
        }
        return $map[$d] ?? ucwords(str_replace('_', ' ', $d));
    }
}
