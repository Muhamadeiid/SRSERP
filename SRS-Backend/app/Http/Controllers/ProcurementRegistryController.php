<?php

namespace App\Http\Controllers;

use App\Models\ProcurementBudgetPlan;
use App\Models\ProcurementQuotation;
use App\Models\ProcurementQuotationItem;
use App\Models\PrfActivity;
use App\Models\Notification;
use App\Models\ProcurementRejectedGood;
use App\Models\ProcurementSupplier;
use App\Models\ProcurementVendorEvaluation;
use App\Models\Prf;
use App\Models\IncomingGoodsInspection;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use App\Services\ProcurementSopPolicy;

class ProcurementRegistryController extends Controller
{
    private const RATING_KEYS = ['c01','c02','c03','c04','c05','c06','c07','c08','c09','c10'];
    /** SRS-PRC-P01-F01: every criterion must hold for an approved supplier. */
    private const ASSESSMENT_CRITERIA = [
        'valid_commercial_registration', 'valid_tax_registration', 'technical_support_available',
        'timely_competitive_quotations', 'clear_payment_lead_time', 'clear_warranty_terms', 'ehs_compliant',
    ];
    /** Vendor details an import may set (SRS-PRC-P01-F01 / F03). */
    private const INFO_FIELDS = [
        'specialties' => 'nullable|string|max:2000', 'business_type' => 'nullable|string|max:255',
        'lead_time' => 'nullable|string|max:100', 'origin' => 'nullable|string|max:255',
        'interface_person' => 'nullable|string|max:255', 'contact_number' => 'nullable|string|max:100',
        'phone_email' => 'nullable|string|max:255', 'company_address' => 'nullable|string|max:2000',
    ];
    private const WEIGHTS = ['c01'=>15,'c02'=>15,'c03'=>10,'c04'=>10,'c05'=>5,'c06'=>10,'c07'=>5,'c08'=>10,'c09'=>5,'c10'=>15];

    private function canAccess(): bool
    {
        $user = auth()->user();
        return $user && ($user->isAdmin()
            || in_array($user->role, ['depot_manager', 'procurement', 'purchasing'], true)
            || $user->hasPermission('procurement.access'));
    }

    private function canItemQuote(): bool
    {
        return (bool) auth()->user()?->hasPermission('procurement.item_quotations');
    }

    /** Procurement and the Depot Manager run the records and the quotations (decision of 2026-12-29). */
    private function canManage(): bool
    {
        $user = auth()->user();
        return $user && ($user->isAdmin() || in_array($user->role, ['procurement', 'purchasing', 'depot_manager'], true));
    }

    public function suppliers(Request $request): JsonResponse
    {
        if (!$this->canAccess()) return response()->json(['message' => 'Forbidden'], 403);
        $q = ProcurementSupplier::query()->orderBy('company_name');
        if (!$request->boolean('summary')) {
            $q->with(['evaluations', 'evaluations.preparer:id,name,role']);
        }
        if ($request->filled('status')) $q->where('status', $request->status);
        if ($request->filled('search')) {
            $search = $request->search;
            $q->where(fn ($x) => $x->where('company_name', 'like', "%{$search}%")
                ->orWhere('supplier_number', 'like', "%{$search}%")
                ->orWhere('specialties', 'like', "%{$search}%"));
        }
        return response()->json(['success' => true, 'data' => $q->get()]);
    }

    public function storeSupplier(Request $request): JsonResponse
    {
        if (!$this->canManage()) return response()->json(['message' => 'Only Procurement can assess suppliers'], 403);
        $v = Validator::make($request->all(), [
            'company_name' => 'required|string|max:255', 'company_address' => 'nullable|string|max:2000',
            'interface_person' => 'nullable|string|max:255', 'business_type' => 'nullable|string|max:255',
            'phone_email' => 'nullable|string|max:255', 'locations_count' => 'nullable|integer|min:0',
            'specialties' => 'nullable|string|max:2000', 'lead_time' => 'nullable|string|max:100', 'origin' => 'nullable|string|max:255',
            'contact_number' => 'nullable|string|max:100',
            'is_contractor' => 'nullable|boolean', 'ohs_instructions_acknowledged_at' => 'nullable|date',
            'ohs_acknowledgement_reference' => 'nullable|string|max:255',
            'valid_commercial_registration' => 'required|boolean', 'valid_tax_registration' => 'required|boolean',
            'technical_support_available' => 'required|boolean', 'timely_competitive_quotations' => 'required|boolean',
            'clear_payment_lead_time' => 'required|boolean', 'clear_warranty_terms' => 'required|boolean',
            'ehs_compliant' => 'required|boolean',
        ]);
        if ($v->fails()) return response()->json(['errors' => $v->errors()], 422);

        return DB::transaction(function () use ($v) {
            $data = $v->validated();
            $criteria = [
                'valid_commercial_registration','valid_tax_registration','technical_support_available',
                'timely_competitive_quotations','clear_payment_lead_time','clear_warranty_terms','ehs_compliant',
            ];
            $approved = collect($criteria)->every(fn ($key) => (bool) $data[$key]);
            if (!empty($data['is_contractor'])) {
                $approved = $approved && filled($data['ohs_instructions_acknowledged_at'] ?? null)
                    && filled($data['ohs_acknowledgement_reference'] ?? null);
            }
            $next = ((int) ProcurementSupplier::lockForUpdate()->max('id')) + 1;
            $supplier = ProcurementSupplier::create($data + [
                'supplier_number' => 'NSA-EG1-' . now()->format('Y') . '-' . str_pad((string) $next, 4, '0', STR_PAD_LEFT),
                'prepared_by' => auth()->id(), 'status' => $approved ? 'approved' : 'pending',
            ]);
            return response()->json(['success' => true, 'data' => $supplier->load('preparer:id,name,e_signature')], 201);
        });
    }

    public function updateSupplier(Request $request, ProcurementSupplier $supplier): JsonResponse
    {
        if (!$this->canManage()) return response()->json(['message' => 'Only Procurement can update suppliers'], 403);
        $allowed = $request->validate([
            'company_name' => 'sometimes|string|max:255', 'company_address' => 'nullable|string|max:2000',
            'interface_person' => 'nullable|string|max:255', 'business_type' => 'nullable|string|max:255',
            'phone_email' => 'nullable|string|max:255', 'locations_count' => 'nullable|integer|min:0',
            'specialties' => 'nullable|string|max:2000', 'lead_time' => 'nullable|string|max:100', 'origin' => 'nullable|string|max:255',
            'contact_number' => 'nullable|string|max:100', 'status' => 'nullable|in:pending,approved,re_evaluation,suspended',
            'is_contractor' => 'sometimes|boolean', 'ohs_instructions_acknowledged_at' => 'nullable|date',
            'ohs_acknowledgement_reference' => 'nullable|string|max:255',
            'valid_commercial_registration' => 'sometimes|boolean', 'valid_tax_registration' => 'sometimes|boolean',
            'technical_support_available' => 'sometimes|boolean', 'timely_competitive_quotations' => 'sometimes|boolean',
            'clear_payment_lead_time' => 'sometimes|boolean', 'clear_warranty_terms' => 'sometimes|boolean',
            'ehs_compliant' => 'sometimes|boolean', 'successful_deliveries' => 'sometimes|integer|min:0',
        ]);
        if (($allowed['status'] ?? null) === 'approved') {
            $candidate = array_merge($supplier->toArray(), $allowed);
            $criteria = [
                'valid_commercial_registration','valid_tax_registration','technical_support_available',
                'timely_competitive_quotations','clear_payment_lead_time','clear_warranty_terms','ehs_compliant',
            ];
            $eligible = collect($criteria)->every(fn ($key) => !empty($candidate[$key]));
            if (!empty($candidate['is_contractor'])) {
                $eligible = $eligible && filled($candidate['ohs_instructions_acknowledged_at'] ?? null)
                    && filled($candidate['ohs_acknowledgement_reference'] ?? null);
            }
            if (!$eligible) return response()->json(['message' => 'Supplier eligibility and contractor OH&S requirements must be complete before approval'], 422);
        }
        // Completing the assessment of a Pending supplier approves it, exactly
        // as a complete assessment does when the supplier is first added; an
        // approved supplier that no longer meets it goes back to Pending.
        // Re-evaluation / suspension come from vendor evaluations and stay.
        if (!array_key_exists('status', $allowed) && in_array($supplier->status, ['pending', 'approved'], true)) {
            $candidate = array_merge($supplier->toArray(), $allowed);
            $eligible = collect(self::ASSESSMENT_CRITERIA)->every(fn ($key) => !empty($candidate[$key]));
            if (!empty($candidate['is_contractor'])) {
                $eligible = $eligible && filled($candidate['ohs_instructions_acknowledged_at'] ?? null)
                    && filled($candidate['ohs_acknowledgement_reference'] ?? null);
            }
            $allowed['status'] = $eligible ? 'approved' : 'pending';
        }
        $supplier->update($allowed);
        return response()->json(['success' => true, 'data' => $supplier->fresh(['preparer:id,name,e_signature','evaluations'])]);
    }

    /**
     * Bulk add vendors from the Vendor Master List (SRS-PRC-P01-F03) Excel.
     * New vendors are created with their F01 assessment answers; a vendor that
     * already exists (same name) only gets its empty details filled. A row with
     * all ten C-01..C-10 ratings also records that vendor evaluation (F02).
     */
    public function importSuppliers(Request $request): JsonResponse
    {
        if (!$this->canManage()) return response()->json(['message' => 'Only Procurement can import suppliers'], 403);
        $rules = [
            'rows' => 'required|array|min:1|max:1000',
            'rows.*.company_name' => 'required|string|max:255',
            'rows.*.evaluation_date' => 'nullable|date',
            'rows.*.ratings' => 'nullable|array',
        ];
        foreach (self::INFO_FIELDS as $key => $rule) $rules["rows.*.{$key}"] = $rule;
        foreach (self::ASSESSMENT_CRITERIA as $key) $rules["rows.*.{$key}"] = 'nullable|boolean';
        foreach (self::RATING_KEYS as $key) $rules["rows.*.ratings.{$key}"] = 'nullable|integer|between:1,5';
        $data = $request->validate($rules);

        return DB::transaction(function () use ($data) {
            $result = ['created' => 0, 'updated' => 0, 'unchanged' => 0, 'evaluations' => 0, 'rows' => []];
            foreach ($data['rows'] as $i => $row) {
                $name = trim(preg_replace('/\s+/', ' ', $row['company_name']));
                $info = collect(self::INFO_FIELDS)->keys()
                    ->mapWithKeys(fn ($k) => [$k => is_string($row[$k] ?? null) ? (trim($row[$k]) ?: null) : ($row[$k] ?? null)])
                    ->filter(fn ($v) => $v !== null)->all();

                $supplier = ProcurementSupplier::query()->lockForUpdate()
                    ->whereRaw('LOWER(TRIM(company_name)) = ?', [mb_strtolower($name)])->first();
                if ($supplier) {
                    // Never overwrite what is already in the system: only fill blanks.
                    $fill = collect($info)->filter(fn ($v, $k) => blank($supplier->{$k}))->all();
                    if ($fill) $supplier->update($fill);
                    $action = $fill ? 'updated' : 'unchanged';
                } else {
                    $criteria = collect(self::ASSESSMENT_CRITERIA)->mapWithKeys(fn ($k) => [$k => (bool) ($row[$k] ?? false)])->all();
                    $next = ((int) ProcurementSupplier::lockForUpdate()->max('id')) + 1;
                    $supplier = ProcurementSupplier::create(['company_name' => $name] + $info + $criteria + [
                        'supplier_number' => 'NSA-EG1-' . now()->format('Y') . '-' . str_pad((string) $next, 4, '0', STR_PAD_LEFT),
                        'prepared_by' => auth()->id(),
                        'status' => collect($criteria)->every(fn ($v) => $v) ? 'approved' : 'pending',
                    ]);
                    $action = 'created';
                }
                $result[$action]++;

                $evaluated = false;
                $ratings = array_filter($row['ratings'] ?? [], fn ($v) => $v !== null);
                if (count(array_intersect_key($ratings, array_flip(self::RATING_KEYS))) === count(self::RATING_KEYS)) {
                    $evaluated = $this->importEvaluation($supplier, $ratings, $row['evaluation_date'] ?? null);
                    if ($evaluated) $result['evaluations']++;
                }
                $result['rows'][] = ['row' => $i + 1, 'company_name' => $name, 'supplier_number' => $supplier->supplier_number,
                    'action' => $action, 'evaluation' => $evaluated, 'status' => $supplier->fresh()->status];
            }
            return response()->json(['success' => true, 'data' => $result]);
        });
    }

    /** Records a past evaluation once (same vendor + date is skipped). */
    private function importEvaluation(ProcurementSupplier $supplier, array $ratings, ?string $date): bool
    {
        $date = $date ? \Illuminate\Support\Carbon::parse($date)->startOfDay() : today();
        if ($supplier->evaluations()->whereDate('evaluation_date', $date)->exists()) return false;
        $ratings = collect(self::RATING_KEYS)->mapWithKeys(fn ($k) => [$k => (int) $ratings[$k]])->all();
        $percentage = 0;
        foreach (self::WEIGHTS as $key => $weight) $percentage += ($ratings[$key] / 5) * $weight;
        $percentage = round($percentage, 2);
        $previous = $supplier->evaluations()->whereDate('evaluation_date', '<', $date)->first();
        $outcome = ProcurementSopPolicy::vendorEvaluationOutcome($percentage, $previous?->percentage);

        $next = ((int) ProcurementVendorEvaluation::lockForUpdate()->max('id')) + 1;
        ProcurementVendorEvaluation::create([
            'evaluation_number' => 'VE-EG1-' . $date->format('Y') . '-' . str_pad((string) $next, 4, '0', STR_PAD_LEFT),
            'supplier_id' => $supplier->id, 'evaluation_date' => $date->toDateString(),
            'ratings' => $ratings, 'grand_total' => array_sum($ratings), 'percentage' => $percentage,
            'outcome' => $outcome, 'notes' => 'Imported from the Vendor Master List (SRS-PRC-P01-F03)',
            'prepared_by' => auth()->id(),
        ]);

        // Only the newest evaluation drives the vendor's current standing.
        if ($supplier->last_evaluated_at && $supplier->last_evaluated_at->gt($date)) return true;
        $eligible = collect(self::ASSESSMENT_CRITERIA)->every(fn ($k) => (bool) $supplier->{$k});
        $needsImprovement = $outcome === 're_evaluation';
        $supplier->update([
            'latest_performance_percentage' => $percentage,
            // A Pending vendor with an incomplete F01 assessment stays Pending whatever
            // the score; a vendor already approved in the system keeps its standing.
            'status' => ($eligible || $supplier->status !== 'pending') ? $outcome : 'pending',
            'last_evaluated_at' => $date,
            'next_evaluation_at' => $needsImprovement ? $date->copy()->addDays(30) : $date->copy()->addMonthsNoOverflow(6),
            'improvement_requested_at' => $needsImprovement ? $date : null,
            'improvement_due_at' => $needsImprovement ? $date->copy()->addDays(30) : null,
            // Being evaluated means the 3-delivery gate was already passed.
            'successful_deliveries' => max((int) $supplier->successful_deliveries, 3),
        ]);
        return true;
    }

    /** Why a new evaluation cannot be recorded now, or null. */
    private function evaluationBlocked(ProcurementSupplier $supplier): ?string
    {
        if ($supplier->successful_deliveries < ProcurementSopPolicy::FIRST_EVALUATION_AFTER) {
            return 'Vendor evaluation starts after 3 completed transactions (now ' . (int) $supplier->successful_deliveries . ')';
        }
        if ($supplier->last_evaluated_at && $supplier->next_evaluation_at
            && $supplier->next_evaluation_at->isAfter(now()->addDays(ProcurementSopPolicy::EVALUATION_OPENS_DAYS_BEFORE))) {
            return 'The next vendor evaluation is due on ' . $supplier->next_evaluation_at->format('d/m/Y');
        }
        return null;
    }

    /** Scores the system can work out for the next evaluation; the others are rated by hand. */
    public function evaluationSuggestion(ProcurementSupplier $supplier): JsonResponse
    {
        if (!$this->canManage()) return response()->json(['message' => 'Only Procurement can evaluate suppliers'], 403);
        return response()->json(['success' => true, 'data' => \App\Services\VendorScorecard::for($supplier) + [
            'blocked' => $this->evaluationBlocked($supplier), 'next_number' => ProcurementVendorEvaluation::nextNumber(),
        ]]);
    }

    public function evaluateSupplier(Request $request, ProcurementSupplier $supplier): JsonResponse
    {
        if (!$this->canManage()) return response()->json(['message' => 'Only Procurement can evaluate suppliers'], 403);
        // The number can be typed to follow the paper forms; the next ones go on from it.
        $rules = ['evaluation_date' => 'nullable|date', 'notes' => 'nullable|string|max:2000',
            'evaluation_number' => ['nullable', 'regex:/^VEF-EG1-\d{3,6}$/', 'unique:procurement_vendor_evaluations,evaluation_number']];
        foreach (self::RATING_KEYS as $key) $rules["ratings.{$key}"] = 'required|integer|between:1,5';
        $data = $request->validate($rules, [
            'evaluation_number.regex' => 'Write the VE number like VEF-EG1-006',
            'evaluation_number.unique' => 'This VE number is already used',
        ]);
        if ($blocked = $this->evaluationBlocked($supplier)) return response()->json(['message' => $blocked], 422);
        $ratings = $data['ratings'];
        $total = array_sum($ratings);
        $percentage = 0;
        foreach (self::WEIGHTS as $key => $weight) $percentage += ($ratings[$key] / 5) * $weight;
        $percentage = round($percentage, 2);
        $previous = $supplier->evaluations()->first();
        // SOP: a weak result first triggers an improvement/re-evaluation cycle.
        // Suspension is only applied when a subsequent score is still below 65%.
        $outcome = ProcurementSopPolicy::vendorEvaluationOutcome($percentage, $previous?->percentage);

        return DB::transaction(function () use ($supplier, $data, $ratings, $total, $percentage, $outcome) {
            $evaluation = ProcurementVendorEvaluation::create([
                'evaluation_number' => $data['evaluation_number'] ?? ProcurementVendorEvaluation::nextNumber(),
                'supplier_id' => $supplier->id, 'evaluation_date' => $data['evaluation_date'] ?? now()->toDateString(),
                'ratings' => $ratings, 'grand_total' => $total, 'percentage' => $percentage,
                'outcome' => $outcome, 'notes' => $data['notes'] ?? null, 'prepared_by' => auth()->id(),
            ]);
            $needsImprovement = $outcome === 're_evaluation';
            $supplier->update([
                'latest_performance_percentage' => $percentage, 'status' => $outcome,
                'last_evaluated_at' => now(),
                'next_evaluation_at' => $needsImprovement ? now()->addDays(30) : now()->addMonthsNoOverflow(6),
                'improvement_requested_at' => $needsImprovement ? now() : null,
                'improvement_due_at' => $needsImprovement ? now()->addDays(30) : null,
            ]);
            return response()->json(['success' => true, 'data' => $evaluation->load('preparer:id,name,role')], 201);
        });
    }

    public function quotations(Request $request, Prf $prf): JsonResponse
    {
        if (!$this->canAccess()) return response()->json(['message' => 'Forbidden'], 403);
        $quotes = ProcurementQuotation::with(['supplier', 'items', 'purchaseOrders:id,po_number,status,approval_status,selected_quotation_id'])
            ->where('prf_id', $prf->id)->orderBy('id')->get();
        return response()->json(['success' => true, 'data' => $quotes]);
    }

    /**
     * Add the chosen supplier quotation for some (or all) of the PRF items.
     * Each PRF item can be quoted once; the rest wait for another quotation,
     * which later becomes its own PO. The PRF turns Completed by itself once
     * every item is covered.
     */
    public function storeQuotation(Request $request, Prf $prf): JsonResponse
    {
        if (!$this->canManage()) return response()->json(['message' => 'Only Procurement can record quotations'], 403);
        // Item quotations need the permission (Settings → Permission Matrix);
        // a role without it keeps the older whole-PRF quotation.
        if (!$request->has('items')) return $this->storeWholeQuotation($request, $prf);
        if (!$this->canItemQuote()) {
            return response()->json(['message' => 'Item quotations are not enabled for your role yet'], 403);
        }
        $data = $request->validate([
            'supplier_id' => 'required|exists:procurement_suppliers,id',
            'supplier_address' => 'nullable|string|max:1000',
            'supplier_phone' => 'nullable|string|max:100',
            'supplier_contact' => 'nullable|string|max:255',
            'supplier_email' => 'nullable|string|max:255',
            'reference' => 'nullable|string|max:100',
            'requested_date' => 'nullable|date|before_or_equal:received_date',
            'received_date' => 'required|date',
            'expiry_date' => 'nullable|date|after_or_equal:received_date',
            'delivery_time' => 'nullable|string|max:255',
            'lead_time_days' => 'nullable|integer|min:0|max:3650',
            'minimum_order_quantity' => 'nullable|numeric|min:0',
            'notes' => 'nullable|string|max:2000',
            'items' => 'required|array|min:1',
            'items.*.prf_item_id' => 'required|integer|distinct',
            'items.*.unit_price' => 'required|numeric|min:0',
        ]);
        $supplier = ProcurementSupplier::findOrFail($data['supplier_id']);
        if ($supplier->status !== 'approved') {
            return response()->json(['message' => 'Only approved vendors can be quoted'], 422);
        }

        return DB::transaction(function () use ($data, $prf, $supplier) {
            $prf = Prf::query()->lockForUpdate()->findOrFail($prf->id);
            if (!in_array($prf->status, ['approved', 'completed'], true)) {
                return response()->json(['message' => 'Quotations can only be added to an approved PRF'], 422);
            }

            $prfItems = $prf->items()->get()->keyBy('id');
            $taken = ProcurementQuotationItem::whereIn('prf_item_id', $prfItems->keys())->pluck('prf_item_id')->all();
            $rows = [];
            foreach ($data['items'] as $row) {
                $item = $prfItems->get((int) $row['prf_item_id']);
                if (!$item) {
                    return response()->json(['message' => 'An item does not belong to this PRF'], 422);
                }
                if (in_array($item->id, $taken, true)) {
                    return response()->json(['message' => "Item \"{$item->description}\" is already in another quotation"], 422);
                }
                $price = round((float) $row['unit_price'], 2);
                $rows[] = [
                    'prf_item_id' => $item->id,
                    'description' => $item->description,
                    'qty' => $item->quantity,
                    'unit' => $item->unit,
                    'unit_price' => $price,
                    'total' => round($price * (float) $item->quantity, 2),
                ];
            }

            $quote = ProcurementQuotation::create([
                'prf_id' => $prf->id,
                'supplier_id' => $supplier->id,
                'supplier_address' => $data['supplier_address'] ?? $supplier->company_address,
                'supplier_phone' => $data['supplier_phone'] ?? ($supplier->contact_number ?: $supplier->phone_email),
                'supplier_contact' => $data['supplier_contact'] ?? $supplier->interface_person,
                'supplier_email' => $data['supplier_email'] ?? null,
                'reference' => $data['reference'] ?? null,
                'requested_date' => $data['requested_date'] ?? null,
                'received_date' => $data['received_date'],
                'expiry_date' => $data['expiry_date'] ?? null,
                'delivery_time' => $data['delivery_time'] ?? null,
                'lead_time_days' => $data['lead_time_days'] ?? null,
                'minimum_order_quantity' => $data['minimum_order_quantity'] ?? null,
                'price_before_vat' => round(collect($rows)->sum('total'), 2),
                'vat' => 0,
                'technical_compliant' => true,
                'ehs_compliant' => true,
                'selected' => true,
                'notes' => $data['notes'] ?? null,
                'created_by' => auth()->id(),
            ]);
            $quote->items()->createMany($rows);

            // Details typed here that the vendor record was missing are kept for next time; nothing is overwritten.
            $missing = collect([
                'company_address' => $data['supplier_address'] ?? null, 'contact_number' => $data['supplier_phone'] ?? null,
                'interface_person' => $data['supplier_contact'] ?? null, 'phone_email' => $data['supplier_email'] ?? null,
            ])->filter(fn ($value, $key) => filled($value) && blank($supplier->{$key}))->all();
            if ($missing) $supplier->update($missing);

            $this->syncQuotedCompletion($prf);

            return response()->json([
                'success' => true,
                'data' => $quote->load(['supplier', 'items', 'purchaseOrders:id,po_number,status,approval_status,selected_quotation_id']),
                'prf_status' => $prf->fresh()->status,
            ], 201);
        });
    }

    private function storeWholeQuotation(Request $request, Prf $prf): JsonResponse
    {
        if (!$this->canManage()) return response()->json(['message' => 'Only Procurement can record quotations'], 403);
        $data = $request->validate([
            'supplier_id' => 'required|exists:procurement_suppliers,id', 'reference' => 'nullable|string|max:100',
            'requested_date' => 'nullable|date', 'received_date' => 'nullable|date', 'expiry_date' => 'nullable|date', 'incoterm' => 'nullable|string|max:255',
            'lead_time_days' => 'nullable|integer|min:0', 'price_before_vat' => 'required|numeric|min:0',
            'available_quantity' => 'nullable|numeric|min:0', 'minimum_order_quantity' => 'nullable|numeric|min:0',
            'vat' => 'nullable|numeric|min:0', 'technical_compliant' => 'required|boolean',
            'ehs_compliant' => 'required|boolean', 'selected' => 'nullable|boolean', 'notes' => 'nullable|string|max:2000',
            'supporting_documents' => 'nullable|string|max:5000',
        ]);
        $supplier = ProcurementSupplier::findOrFail($data['supplier_id']);
        if ($supplier->status !== 'approved') {
            return response()->json(['message' => 'Only approved vendors can be quoted'], 422);
        }
        if (!empty($data['selected'])) {
            if (!$data['technical_compliant'] || !$data['ehs_compliant']) {
                return response()->json(['message' => 'A non-compliant quotation cannot be selected'], 422);
            }
            if (!empty($data['expiry_date']) && $data['expiry_date'] < now()->toDateString()) {
                return response()->json(['message' => 'An expired quotation cannot be selected'], 422);
            }
        }
        return DB::transaction(function () use ($data, $prf) {
            if (!empty($data['selected'])) ProcurementQuotation::where('prf_id', $prf->id)->update(['selected' => false]);
            $quote = ProcurementQuotation::create($data + ['prf_id' => $prf->id, 'created_by' => auth()->id()]);
            return response()->json(['success' => true, 'data' => $quote->load('supplier')], 201);
        });
    }

    /** Remove a quotation entered by mistake, as long as no PO was made from it. */
    public function destroyQuotation(Prf $prf, ProcurementQuotation $quotation): JsonResponse
    {
        if (!$this->canManage() || !$this->canItemQuote()) return response()->json(['message' => 'Only Procurement can remove quotations'], 403);
        if ((int) $quotation->prf_id !== (int) $prf->id) abort(404);
        if (!$quotation->items()->exists()) {
            return response()->json(['message' => 'Only item quotations can be removed'], 422);
        }

        return DB::transaction(function () use ($prf, $quotation) {
            $prf = Prf::query()->lockForUpdate()->findOrFail($prf->id);
            if ($prf->status === 'closed') {
                return response()->json(['message' => 'This PRF is closed'], 422);
            }
            if ($quotation->purchaseOrders()->where('status', '!=', 'cancelled')->exists()) {
                return response()->json(['message' => 'A PO was made from this quotation, so it cannot be removed'], 422);
            }
            $quotation->delete();
            $this->syncQuotedCompletion($prf, true);
            return response()->json(['success' => true, 'prf_status' => $prf->fresh()->status]);
        });
    }

    /** The PRF status follows its POs and IGIs, not its quotations. */
    private function syncQuotedCompletion(Prf $prf, bool $afterRemoval = false): void
    {
        \App\Services\PrfProgress::sync($prf, auth()->id());
    }

    public function budgets(): JsonResponse
    {
        if (!$this->canAccess()) return response()->json(['message' => 'Forbidden'], 403);
        return response()->json(['success' => true, 'data' => ProcurementBudgetPlan::with(['preparer:id,name,e_signature','depotApprover:id,name,e_signature','managementApprover:id,name,e_signature'])->orderByDesc('year')->orderByDesc('month')->get()]);
    }

    public function storeBudget(Request $request): JsonResponse
    {
        if (!$this->canManage()) return response()->json(['message' => 'Only Procurement can prepare the budget'], 403);
        $data = $request->validate([
            'year' => 'required|integer|between:2020,2100', 'month' => 'required|integer|between:1,12',
            'items' => 'required|array|min:1', 'items.*.category' => 'required|string|max:100',
            'items.*.description' => 'required|string|max:500', 'items.*.delivery_term' => 'nullable|string|max:255',
            'items.*.stock' => 'nullable|numeric|min:0', 'items.*.average_usage' => 'nullable|numeric|min:0',
            'items.*.quantity' => 'required|numeric|min:0', 'items.*.unit' => 'nullable|string|max:50',
            'items.*.unit_price' => 'required|numeric|min:0', 'items.*.vat_rate' => 'nullable|numeric|min:0|max:100',
            'items.*.withholding_rate' => 'nullable|numeric|min:0|max:100', 'items.*.notes' => 'nullable|string|max:1000',
        ]);
        $subtotal = $vat = $withholding = 0;
        foreach ($data['items'] as &$item) {
            $line = round((float) $item['quantity'] * (float) $item['unit_price'], 2);
            $item['total'] = $line; $subtotal += $line;
            $vat += $line * ((float) ($item['vat_rate'] ?? 0) / 100);
            $withholding += $line * ((float) ($item['withholding_rate'] ?? 0) / 100);
        }
        unset($item);
        $existing = ProcurementBudgetPlan::where(['year'=>$data['year'],'month'=>$data['month']])->first();
        if ($existing?->status === 'approved') {
            return response()->json(['message'=>'An approved budget plan is locked and cannot be overwritten'], 422);
        }
        $plan = ProcurementBudgetPlan::updateOrCreate(['year'=>$data['year'],'month'=>$data['month']], [
            'items'=>$data['items'], 'subtotal'=>$subtotal, 'vat_total'=>round($vat,2),
            'withholding_total'=>round($withholding,2), 'grand_total'=>round($subtotal+$vat-$withholding,2),
            'status'=>'pending_depot', 'prepared_by'=>auth()->id(), 'rejection_reason'=>null,
        ]);
        return response()->json(['success' => true, 'data' => $plan->load('preparer:id,name,e_signature')], 201);
    }

    public function approveBudget(Request $request, ProcurementBudgetPlan $budget): JsonResponse
    {
        $user = auth()->user();
        $action = $request->validate(['action'=>'required|in:approve,reject','reason'=>'nullable|string|max:1000']);
        if ($budget->status === 'pending_depot' && ($user->isAdmin() || $user->role === 'depot_manager')) {
            $budget->update($action['action'] === 'approve'
                ? ['status'=>'pending_management','depot_approved_by'=>$user->id,'depot_approved_at'=>now()]
                : ['status'=>'rejected','rejection_reason'=>$action['reason'] ?? null]);
        } elseif ($budget->status === 'pending_management' && $user->isAdmin()) {
            $budget->update($action['action'] === 'approve'
                ? ['status'=>'approved','management_approved_by'=>$user->id,'management_approved_at'=>now()]
                : ['status'=>'rejected','rejection_reason'=>$action['reason'] ?? null]);
        } else return response()->json(['message'=>'You cannot act on this budget stage'], 403);
        return response()->json(['success'=>true,'data'=>$budget->fresh()]);
    }

    public function rejectedGoods(): JsonResponse
    {
        if (!$this->canAccess()) return response()->json(['message'=>'Forbidden'], 403);
        return response()->json(['success'=>true,'data'=>ProcurementRejectedGood::with(['igi.po:id,po_number','requester:id,name,e_signature','materialController:id,name,e_signature'])->latest()->get()]);
    }

    public function storeRejectedGood(Request $request): JsonResponse
    {
        $data = $request->validate([
            'igi_id'=>'required|exists:incoming_goods_inspections,id','delivery_date'=>'nullable|date',
            'item_description'=>'required|string|max:500','part_number'=>'nullable|string|max:100',
            'quantity_affected'=>'required|numeric|min:0.001','rejecting_date'=>'nullable|date','reason'=>'required|string|max:5000',
        ]);
        $igi = IncomingGoodsInspection::with('po.prf')->findOrFail($data['igi_id']);
        $user = auth()->user();
        $isRequester = $igi->po?->prf?->requested_by === $user->id;
        if (!$this->canManage() && !$isRequester) {
            return response()->json(['message'=>'Only the requester or Procurement can create the rejected goods form'], 403);
        }
        $next = ((int) ProcurementRejectedGood::max('id')) + 1;
        return DB::transaction(function () use ($data, $next, $igi) {
            $row = ProcurementRejectedGood::create($data + [
                'rejection_number'=>'RGF-EG1-'.now()->format('Y').'-'.str_pad((string)$next,4,'0',STR_PAD_LEFT),
                'rejecting_date'=>$data['rejecting_date'] ?? now()->toDateString(), 'requester_id'=>auth()->id(),
            ]);
            IncomingGoodsInspection::whereKey($data['igi_id'])->update([
                'status' => 'rejected',
                'approval_status' => 'rejected',
            ]);
            // Rejected goods are due again, so their PO is not Completed any more.
            if ($igi->po) \App\Services\PrfProgress::syncPurchaseOrder($igi->po);
            return response()->json(['success'=>true,'data'=>$row],201);
        });
    }

    public function updateRejectedGood(Request $request, ProcurementRejectedGood $rejectedGood): JsonResponse
    {
        if (!$this->canManage()) return response()->json(['message'=>'Only Procurement can update rejected goods'],403);
        $data=$request->validate(['status'=>'required|in:pending_return,supplier_acknowledged,returned,closed','material_controller_id'=>'nullable|exists:users,id']);
        if ($data['status']==='supplier_acknowledged') $data['supplier_acknowledged_at']=now();
        if (in_array($data['status'],['returned','closed'],true)) $data['returned_at']=now();
        $rejectedGood->update($data);
        return response()->json(['success'=>true,'data'=>$rejectedGood->fresh()]);
    }

    public function controlLog(Request $request): JsonResponse
    {
        if (!$this->canAccess()) return response()->json(['message'=>'Forbidden'],403);
        // One row per PO (a PRF split across quotations has several POs);
        // a PRF without a PO still gets one row.
        $summary = $request->boolean('summary');
        $relations = ['requester:id,name','items:id,prf_id,required_by_date','purchaseOrders.igi:id,po_id,igi_number,status,date'];
        if (!$summary) $relations[] = 'purchaseOrders.items:id,po_id,item_description,qty,unit';
        $query = Prf::with($relations)->latest();
        if ($request->filled('search')) {
            $term = trim((string) $request->input('search'));
            $query->where(function ($q) use ($term) {
                $q->where('prf_number', 'like', "%{$term}%")
                    ->orWhereHas('requester', fn ($u) => $u->where('name', 'like', "%{$term}%"))
                    ->orWhereHas('purchaseOrders', fn ($po) => $po->where('po_number', 'like', "%{$term}%")
                        ->orWhere('vendor', 'like', "%{$term}%"));
            });
        }
        $page = null;
        if ($request->filled('per_page')) {
            $perPage = min(100, max(1, (int) $request->input('per_page')));
            $page = $query->paginate($perPage);
            $prfs = $page->getCollection();
        } else {
            $prfs = $query->get();
        }
        $rows = $prfs->flatMap(function ($prf) use ($summary) {
                $pos = $prf->purchaseOrders->isEmpty() ? collect([null]) : $prf->purchaseOrders;
                return $pos->map(fn ($po) => [
                    'prf_id'=>$prf->id,'prf_number'=>$prf->prf_number,'requester'=>$prf->requester?->name,
                    'prf_date'=>$prf->date,'prf_status'=>$prf->status,'required_by_date'=>$prf->items->max('required_by_date'),
                    'po_id'=>$po?->id,'po_number'=>$po?->po_number,'supplier'=>$po?->vendor,'po_date'=>$po?->date,
                    'po_status'=>$po?->status,'approval_status'=>$po?->approval_status,
                    'dispatched_at'=>$po?->dispatched_at,'dispatched_to'=>$po?->dispatched_to,
                    'dispatch_reference'=>$po?->dispatch_reference,'payment_status'=>$po?->payment_status,
                    'payment_method'=>$po?->payment_method,'payment_reference'=>$po?->payment_reference,
                    'paid_at'=>$po?->paid_at,
                    'delivery_date'=>$po?->igi?->date,'igi_number'=>$po?->igi?->igi_number,'igi_status'=>$po?->igi?->status,
                    'delivered_items'=>$summary ? null : $po?->items?->map(fn ($item) => [
                        'description'=>$item->item_description,'quantity'=>$item->qty,'unit'=>$item->unit,
                    ])->values(),
                ]);
            })->values();
        return response()->json(['success'=>true,'data'=>$rows,
            'pagination'=>$page ? ['current_page'=>$page->currentPage(), 'last_page'=>$page->lastPage(), 'total'=>$page->total()] : null]);
    }
}
