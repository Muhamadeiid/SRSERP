<?php

namespace App\Http\Controllers;

use App\Models\Prf;
use App\Models\PurchaseOrder;
use App\Models\PurchaseOrderItem;
use App\Models\PurchaseOrderApproval;
use App\Services\PrfProgress;
use App\Models\ProcurementQuotation;
use App\Models\ProcurementSupplier;
use App\Models\ProcurementBudgetPlan;
use App\Models\Notification;
use App\Services\ProcurementSopPolicy;
use App\Services\TrackingNumber;
use Illuminate\Validation\ValidationException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;

class PurchaseOrderController extends Controller
{
    // ── allowed roles ────────────────────────────────────────────────────────
    private function canAccess(): bool
    {
        $role = auth()->user()?->role;
        // The Material Controller is the Logistics Manager in the PO approval cycle.
        return in_array($role, ['admin', 'depot_manager', 'material_controller', 'procurement', 'purchasing'], true)
            || auth()->user()?->isAdmin();
    }

    private function canManage(): bool
    {
        $user = auth()->user();
        return $user && ($user->isAdmin() || in_array($user->role, ['procurement', 'purchasing'], true));
    }

    /** Procurement and the Depot Manager create a PO, submit it, and edit it at every stage (2026-12-28 and 2026-12-29). */
    private function canEdit(): bool
    {
        $user = auth()->user();
        return $user && ($user->isAdmin() || in_array($user->role, ['procurement', 'purchasing', 'depot_manager'], true));
    }

    /** What the approvers signed: a change here sends an approved PO back to the Depot Manager. */
    private function commercialSnapshot(PurchaseOrder $po): array
    {
        $fields = collect($po->only([
            'date', 'category', 'vendor', 'vat_rate', 'withholding_type', 'delivery_terms', 'delivery_period',
            'payment_terms', 'receipt_location', 'comments', 'sole_supplier', 'sole_supplier_justification',
            'direct_order', 'direct_order_reason', 'budget_plan_id', 'selected_quotation_id',
        ]))->map(fn ($value) => $value === null ? null : (string) $value)->all();
        $items = $po->items()->orderBy('id')->get()->map(fn ($item) => [
            $item->id, $item->prf_item_id, $item->item_description, (float) $item->qty, $item->unit,
            $item->unit_price === null ? null : (float) $item->unit_price, $item->remark,
        ])->all();

        return [$fields, $items];
    }

    // ─────────────────────────────────────────────────────────────
    //  LIST  — optionally filtered by prf_id
    // ─────────────────────────────────────────────────────────────
    public function index(Request $request): JsonResponse
    {
        // The Depot Manager reads the PO Master List too; changes stay with canManage().
        if (! $this->canAccess()) {
            return response()->json(['success' => false, 'message' => 'Unauthorized'], 403);
        }

        // Dashboard counters need receipt totals, not approvals or full PO details.
        $summary = $request->boolean('summary');
        // ?list=1 (master list): what a table row needs, no signatures.
        $relations = $summary
            ? ['prf:id,prf_number', 'items:id,po_id,qty', 'igi:id,po_id']
            : ($request->boolean('list')
            ? ['prf:id,prf_number,requested_by', 'prf.requester:id,name', 'creator:id,name', 'items:id,po_id,qty,total',
               'igi:id,igi_number,status,approval_status,po_id,date', 'igis:id,igi_number,status,approval_status,po_id,date',
               'selectedQuotation:id,supplier_id', 'selectedQuotation.supplier:id,company_name']
            : ['prf:id,prf_number', 'creator:id,name', 'items', 'igi:id,igi_number,status,po_id', 'igis:id,igi_number,status,po_id,date', 'approvals.approver:id,name', 'selectedQuotation.supplier']);
        $query = PurchaseOrder::with($relations)->orderByDesc('created_at');
        if ($summary) {
            $query->select(['id', 'prf_id', 'po_number', 'vendor', 'status', 'created_at']);
        }

        if ($request->filled('prf_id')) {
            $query->where('prf_id', $request->prf_id);
        }
        if ($request->filled('status')) {
            $query->where('status', $request->status);
        }

        $pos = $query->get();
        $this->attachReceived($pos);
        if ($request->boolean('list')) {
            $pos->each(fn ($po) => $po->setAttribute('awaiting_requester',
                collect($po->delivery_batches ?? [])->contains('status', 'pending')));
        }

        return response()->json(['success' => true, 'data' => $pos]);
    }

    /**
     * Adds received_qty to every item and remaining_qty to every PO, from all
     * non-rejected IGIs (a PO can be received over several deliveries).
     */
    private function attachReceived($pos): void
    {
        $itemIds = $pos->flatMap(fn ($po) => $po->items->pluck('id'))->all();
        $received = $itemIds ? \App\Models\IgiItem::query()
            ->join('incoming_goods_inspections as g', 'g.id', '=', 'igi_items.igi_id')
            ->where('g.status', '!=', 'rejected')
            ->whereIn('igi_items.po_item_id', $itemIds)
            ->groupBy('igi_items.po_item_id')
            ->selectRaw('igi_items.po_item_id, SUM(COALESCE(igi_items.qty_received, 0)) as qty')
            ->pluck('qty', 'po_item_id') : collect();
        foreach ($pos as $po) {
            $remaining = 0.0;
            foreach ($po->items as $item) {
                $got = (float) ($received[$item->id] ?? 0);
                $item->setAttribute('received_qty', $got);
                $remaining += max(0, (float) $item->qty - $got);
            }
            $po->setAttribute('remaining_qty', round($remaining, 3));
        }
    }

    // ─────────────────────────────────────────────────────────────
    //  SHOW
    // ─────────────────────────────────────────────────────────────
    public function show(PurchaseOrder $po): JsonResponse
    {
        if (! $this->canAccess()) {
            abort_unless((int) $po->prf?->requested_by === (int) auth()->id() && $po->delivery_batches, 403);
            $po->load('items:id,po_id,item_description,qty,unit');
            $this->attachReceived(collect([$po]));
            return response()->json(['data' => $po->only(['id', 'prf_id', 'po_number', 'status', 'dispatched_at', 'delivery_batches', 'items'])
                + ['prf_number' => $po->prf->prf_number, 'receipt_only' => true]]);
        }

        $po->load(['prf.requester:id,name,e_signature', 'creator:id,name,e_signature', 'items', 'igi:id,igi_number,status,po_id', 'igis:id,igi_number,status,approval_status,po_id,date', 'approvals.approver:id,name,e_signature', 'selectedQuotation.supplier']);
        $this->attachReceived(collect([$po]));
        // Same fallback as the PRF: the signature HR saved on the employee record.
        \App\Services\ApproverSignatures::fill($po->approvals->pluck('approver'));
        $po->makeVisible('delivery_batches');

        return response()->json(['success' => true, 'data' => $po]);
    }

    // ─────────────────────────────────────────────────────────────
    //  STORE  — creates a PO from an approved PRF
    // ─────────────────────────────────────────────────────────────
    public function recordDelivery(Request $request, PurchaseOrder $po): JsonResponse
    {
        abort_unless($this->canManage(), 403);
        $data = $request->validate([
            'items' => 'required|array|min:1|max:200',
            'items.*.id' => 'required|integer|distinct',
            'items.*.qty' => 'required|numeric|min:0.001|decimal:0,3',
        ]);
        return DB::transaction(function () use ($po, $data) {
            $po = PurchaseOrder::with(['items', 'prf'])->lockForUpdate()->findOrFail($po->id);
            abort_unless($po->approval_status === 'approved' && in_array($po->status, ['issued', 'received'], true) && $po->dispatched_at && $po->prf?->requested_by, 422, 'The PO must be approved, dispatched and linked to a requester');
            $this->attachReceived(collect([$po]));
            $batches = $po->delivery_batches ?? [];
            foreach ($data['items'] as $line) {
                $item = $po->items->find($line['id']);
                $reserved = collect($batches)->where('status', 'pending')->flatMap(fn ($batch) => $batch['items'])
                    ->where('id', $line['id'])->sum('qty');
                abort_unless($item && round($line['qty'] + $reserved + $item->received_qty - $item->qty, 3) <= 0, 422, 'Delivery exceeds the outstanding quantity');
            }
            $batchId = (string) \Illuminate\Support\Str::uuid();
            $lines = array_map(fn ($line) => $line + ['description' => $po->items->find($line['id'])->item_description], $data['items']);
            $batches[] = ['id' => $batchId, 'status' => 'pending', 'items' => $lines, 'created_at' => now()->toISOString(), 'created_by' => auth()->id()];
            $po->delivery_batches = $batches;
            $po->offsetUnset('remaining_qty'); // worked out by attachReceived(), not a column
            $po->save();
            Notification::notifyUser($po->prf->requested_by, 'po_delivery', 'Delivery awaiting acceptance',
                "Review delivery for {$po->po_number}.", ['path' => "/purchase-order/{$po->id}"], true);
            return response()->json(['batch_id' => $batchId], 201);
        });
    }

    public function decideDelivery(Request $request, PurchaseOrder $po, string $batchId): JsonResponse
    {
        $data = $request->validate([
            'accepted' => 'present|array',
            'accepted.*' => 'integer|distinct',
        ]);
        return DB::transaction(function () use ($po, $batchId, $data) {
            $po = PurchaseOrder::with(['items', 'prf'])->lockForUpdate()->findOrFail($po->id);
            abort_unless((int) $po->prf?->requested_by === (int) auth()->id(), 403);
            abort_unless($po->approval_status === 'approved' && in_array($po->status, ['issued', 'received'], true), 422);
            $batches = $po->delivery_batches ?? [];
            $index = array_search($batchId, array_column($batches, 'id'), true);
            abort_if($index === false, 404);
            $batch = $batches[$index];
            abort_unless($batch['status'] === 'pending', 409, 'This batch has already been reviewed');
            $accepted = array_map('intval', $data['accepted']);
            abort_if(array_diff($accepted, array_column($batch['items'], 'id')), 422, 'Invalid delivery item');
            $igi = null;
            $this->attachReceived(collect([$po]));
            foreach ($batch['items'] as $key => $line) {
                $ok = in_array((int) $line['id'], $accepted, true);
                $batch['items'][$key]['decision'] = $ok ? 'accepted' : 'rejected';
                if (!$ok) continue;
                $item = $po->items->find($line['id']);
                abort_unless($item && round($line['qty'] + $item->received_qty - $item->qty, 3) <= 0, 422, 'Delivery exceeds the outstanding quantity');
                $igi ??= \App\Models\IncomingGoodsInspection::create([
                    'igi_number' => \App\Models\IncomingGoodsInspection::generateNumber(), 'po_id' => $po->id,
                    'created_by' => auth()->id(), 'date' => now()->toDateString(), 'supplier_name' => $po->vendor,
                    'status' => 'draft', 'approval_status' => 'draft',
                ]);
                $igi->items()->create(['po_item_id' => $item->id, 'no' => $key + 1, 'description' => $item->item_description,
                    'qty_received' => $line['qty'], 'unit' => $item->unit]);
            }
            $batch['status'] = 'reviewed';
            $batch['igi_id'] = $igi?->id;
            $batch['reviewed_at'] = now()->toISOString();
            $batches[$index] = $batch;
            $po->delivery_batches = $batches;
            $po->offsetUnset('remaining_qty'); // worked out by attachReceived(), not a column
            if ($igi) $po->status = 'received';
            $po->save();
            // Everything accepted: the PO is Completed.
            PrfProgress::syncPurchaseOrder($po);
            Notification::notifyRole('procurement', 'po_delivery_reviewed', 'Delivery reviewed',
                "{$po->po_number}: review accepted items and follow up on any rejected items.",
                ['path' => "/purchase-order/{$po->id}"], true);
            return response()->json(['igi_id' => $igi?->id]);
        });
    }

    public function store(Request $request): JsonResponse
    {
        if (! $this->canEdit()) {
            return response()->json(['success' => false, 'message' => 'Only Procurement, the Depot Manager or an Admin can create purchase orders'], 403);
        }

        abort_if($request->filled('po_number'), 422, 'The PO number is assigned after the last approval');
        $v = Validator::make($request->all(), [
            'prf_id'           => 'required|exists:prfs,id',
            'date'             => 'nullable|date',
            'category'         => 'nullable|string|max:255',
            'vendor'           => 'nullable|string|max:500',
            'supplier_id'      => 'nullable|exists:procurement_suppliers,id',
            'tax'              => 'nullable|numeric|min:0',
            'withholding_tax'  => 'nullable|numeric|min:0',
            'withholding_tax_additive' => 'nullable|boolean',
            'vat_rate'         => 'nullable|numeric|in:' . PurchaseOrder::VAT_RATE,
            'withholding_type' => 'nullable|in:' . implode(',', array_keys(PurchaseOrder::WITHHOLDING_RATES)),
            'delivery_terms'   => 'nullable|string|max:500',
            'delivery_period'  => 'nullable|string|max:255',
            'payment_terms'    => 'nullable|string|max:255',
            'receipt_location' => 'nullable|string|max:255',
            'comments'         => 'nullable|string|max:2000',
            'sole_supplier'    => 'nullable|boolean',
            'sole_supplier_justification' => 'nullable|string|max:3000',
            'direct_order'     => 'nullable|boolean',
            'direct_order_reason' => 'nullable|string|max:3000',
            'budget_plan_id'    => 'nullable|exists:procurement_budget_plans,id',
            'selected_quotation_id' => 'nullable|exists:procurement_quotations,id',
            'items'            => 'required|array|min:1',
            'items.*.prf_item_id'      => 'nullable|exists:prf_items,id',
            'items.*.item_description' => 'required|string|max:500',
            'items.*.stock'            => 'nullable|string|max:255',
            'items.*.average_con'      => 'nullable|string|max:255',
            'items.*.qty'              => 'required|numeric|min:0',
            'items.*.unit'             => 'nullable|string|max:50',
            'items.*.unit_price'       => 'nullable|numeric|min:0',
            'items.*.remark'           => 'nullable|string|max:500',
        ]);

        if ($v->fails()) {
            return response()->json(['success' => false, 'errors' => $v->errors()], 422);
        }

        $data = $v->validated();
        $prf  = Prf::findOrFail($data['prf_id']);

        $quote = null;
        if (!empty($data['selected_quotation_id'])) {
            $quote = ProcurementQuotation::with(['items', 'supplier'])->whereKey($data['selected_quotation_id'])
                ->where('prf_id', $prf->id)->first();
            if (!$quote) {
                return response()->json(['success' => false, 'message' => 'Selected quotation does not belong to this PRF'], 422);
            }
        }
        $supplier = $quote?->supplier ?? (!empty($data['supplier_id'])
            ? ProcurementSupplier::find($data['supplier_id']) : null);
        if ($supplier && $supplier->status !== 'approved') {
            return response()->json(['success' => false, 'message' => 'Only approved vendors can be selected'], 422);
        }
        if (!$supplier && !empty($data['vendor']) && ProcurementSupplier::query()
            ->where('company_name', trim($data['vendor']))->where('status', 'suspended')->exists()) {
            return response()->json(['success' => false, 'message' => 'This vendor is suspended'], 422);
        }
        // An item-level quotation becomes its own PO, holding only its items.
        $itemQuote = $quote && $quote->items->isNotEmpty();
        if ($itemQuote) {
            $allowed = $quote->items->pluck('prf_item_id')->map(fn ($id) => (int) $id)->all();
            foreach ($data['items'] as $row) {
                if (!empty($row['prf_item_id']) && !in_array((int) $row['prf_item_id'], $allowed, true)) {
                    return response()->json(['success' => false, 'message' => 'This PO can only hold the items of its quotation'], 422);
                }
            }
        }

        return DB::transaction(function () use ($data, $prf, $quote, $itemQuote, $supplier) {
            $prf = Prf::query()->lockForUpdate()->findOrFail($prf->id);

            // The PRF completes itself once every item is quoted, so the POs of
            // a split PRF can still be made while it is Completed.
            $allowedStatuses = $itemQuote ? ['approved', 'completed'] : ['approved'];
            if (!in_array($prf->status, $allowedStatuses, true)) {
                return response()->json([
                    'success' => false,
                    'message' => 'A PO can only be created for a fully approved PRF',
                ], 422);
            }

            if ($itemQuote) {
                if ($quote->purchaseOrders()->where('status', '!=', 'cancelled')->exists()) {
                    return response()->json([
                        'success' => false,
                        'message' => 'A Purchase Order already exists for this quotation',
                    ], 422);
                }
            } elseif ($prf->purchaseOrder()->exists()) {
                return response()->json([
                    'success' => false,
                    'message' => 'A Purchase Order already exists for this PRF',
                ], 422);
            }

            // VAT is always 14% (2026-12-31); withholding tax chosen from the list.
            $vatRate = (float) PurchaseOrder::VAT_RATE;
            $withholdingType = $data['withholding_type'] ?? 'none';

            $po = PurchaseOrder::create([
                'po_number'        => null, // given at the last approval
                'prf_id'           => $prf->id,
                'created_by'       => auth()->id(),
                'date'             => $data['date'] ?? now()->toDateString(),
                'category'         => $data['category']         ?? null,
                'vendor'           => $supplier?->company_name ?? $data['vendor'] ?? null,
                'supplier_id'      => $supplier?->id,
                ...PurchaseOrder::vendorDetails($quote, $supplier),
                'tax'              => 0,
                'vat_rate'         => $vatRate,
                'withholding_tax'  => 0,
                'withholding_type' => $withholdingType,
                'withholding_rate' => PurchaseOrder::WITHHOLDING_RATES[$withholdingType] ?? 0,
                'withholding_tax_additive' => false,
                'delivery_terms'   => $data['delivery_terms']   ?? null,
                'delivery_period'  => $data['delivery_period']  ?? 'Week',
                'payment_terms'    => $data['payment_terms']    ?? '100% After Received',
                'receipt_location' => $data['receipt_location'] ?? 'Company Warehouse',
                'comments'         => $data['comments']         ?? 'Banking Transfer',
                'status'           => 'draft',
                'approval_status'  => 'draft',
                'sole_supplier'    => $data['sole_supplier'] ?? false,
                'sole_supplier_justification' => $data['sole_supplier_justification'] ?? null,
                'direct_order'     => $data['direct_order'] ?? false,
                'direct_order_reason' => $data['direct_order_reason'] ?? null,
                'budget_plan_id'    => $data['budget_plan_id'] ?? null,
                'selected_quotation_id' => $data['selected_quotation_id'] ?? null,
            ]);

            foreach ($data['items'] as $i => $row) {
                $qty        = (float) $row['qty'];
                $unit_price = isset($row['unit_price']) ? (float) $row['unit_price'] : null;
                $total      = ($unit_price !== null) ? round($qty * $unit_price, 2) : null;

                PurchaseOrderItem::create([
                    'po_id'            => $po->id,
                    'prf_item_id'      => $row['prf_item_id'] ?? null,
                    'no'               => $i + 1,
                    'item_description' => $row['item_description'],
                    'stock'            => $row['stock']       ?? null,
                    'average_con'      => $row['average_con'] ?? null,
                    'qty'              => $qty,
                    'unit'             => $row['unit']        ?? 'pcs',
                    'unit_price'       => $unit_price,
                    'total'            => $total,
                    'remark'           => $row['remark']      ?? null,
                ]);
            }

            $po->refreshTaxAmounts();
            PrfProgress::sync($prf, auth()->id());

            return response()->json([
                'success' => true,
                'data'    => $po->fresh(['prf.requester', 'creator', 'items']),
            ], 201);
        });
    }

    // ─────────────────────────────────────────────────────────────
    //  UPDATE  — edit vendor, prices, items, etc.
    // ─────────────────────────────────────────────────────────────
    public function update(Request $request, PurchaseOrder $po): JsonResponse
    {
        return DB::transaction(fn () => $this->updateLocked($request, PurchaseOrder::whereKey($po->id)->lockForUpdate()->firstOrFail()));
    }

    private function updateLocked(Request $request, PurchaseOrder $po): JsonResponse
    {
        abort_if($po->status === 'cancelled', 422, 'Cancelled purchase orders cannot be changed');
        if (! $this->canEdit()) {
            return response()->json(['success' => false, 'message' => 'Unauthorized'], 403);
        }
        // The Depot Manager edits the PO data; status, dispatch and payment stay with Procurement.
        if (! $this->canManage() && array_intersect(array_keys($request->all()), [
            'status', 'payment_status', 'payment_method', 'payment_reference', 'dispatched_at', 'dispatched_to', 'dispatch_reference',
        ])) {
            return response()->json(['success' => false, 'message' => 'Only Procurement can change the PO status, dispatch or payment'], 403);
        }

        if ($request->filled('po_number')) {
            abort_if(! $po->po_number, 422, 'The PO number is assigned after the last approval');
            $request->merge(['po_number' => TrackingNumber::normalize((string) $request->input('po_number'))]);
        }
        $v = Validator::make($request->all(), [
            'po_number'        => "nullable|string|max:64|unique:purchase_orders,po_number,{$po->id}",
            'date'             => 'nullable|date',
            'category'         => 'nullable|string|max:255',
            'vendor'           => 'nullable|string|max:500',
            'tax'              => 'nullable|numeric|min:0',
            'withholding_tax'  => 'nullable|numeric|min:0',
            'withholding_tax_additive' => 'nullable|boolean',
            'vat_rate'         => 'nullable|numeric|in:' . PurchaseOrder::VAT_RATE,
            'withholding_type' => 'nullable|in:' . implode(',', array_keys(PurchaseOrder::WITHHOLDING_RATES)),
            'delivery_terms'   => 'nullable|string|max:500',
            'delivery_period'  => 'nullable|string|max:255',
            'payment_terms'    => 'nullable|string|max:255',
            'receipt_location' => 'nullable|string|max:255',
            'comments'         => 'nullable|string|max:2000',
            'status'           => 'nullable|in:draft,issued,received,cancelled',
            'sole_supplier'    => 'nullable|boolean',
            'sole_supplier_justification' => 'nullable|string|max:3000',
            'direct_order'     => 'nullable|boolean',
            'direct_order_reason' => 'nullable|string|max:3000',
            'budget_plan_id'    => 'nullable|exists:procurement_budget_plans,id',
            'selected_quotation_id' => 'nullable|exists:procurement_quotations,id',
            'payment_status'   => 'nullable|in:unpaid,processing,paid',
            'payment_method'   => 'nullable|in:cash,check,bank_transfer',
            'payment_reference'=> 'nullable|string|max:255',
            'dispatched_at'    => 'nullable|date',
            'dispatched_to'    => 'nullable|string|max:255',
            'dispatch_reference' => 'nullable|string|max:255',
            'items'            => 'sometimes|array|min:1',
            'items.*.id'               => 'nullable|integer',
            'items.*.prf_item_id'      => 'nullable|exists:prf_items,id',
            'items.*.item_description' => 'required_with:items|string|max:500',
            'items.*.stock'            => 'nullable|string|max:255',
            'items.*.average_con'      => 'nullable|string|max:255',
            'items.*.qty'              => 'required_with:items|numeric|min:0',
            'items.*.unit'             => 'nullable|string|max:50',
            'items.*.unit_price'       => 'nullable|numeric|min:0',
            'items.*.remark'           => 'nullable|string|max:500',
        ]);

        if ($v->fails()) {
            return response()->json(['success' => false, 'errors' => $v->errors()], 422);
        }

        $data = $v->validated();

        // Compare commercial data so an edit can invalidate earlier approvals.
        $approvalBefore = $po->approval_status;
        $signedBefore = $this->commercialSnapshot($po);
        if (collect($po->delivery_batches ?? [])->contains('status', 'pending')) {
            abort_if(isset($data['items']) || ($data['status'] ?? null) === 'cancelled', 422, 'Review outstanding deliveries first');
        }
        // A PO made from an item-level quotation stays tied to that quotation.
        $quotationChanged = array_key_exists('selected_quotation_id', $data)
            && (int) ($data['selected_quotation_id'] ?? 0) !== (int) $po->selected_quotation_id;
        $nextQuote = null;
        if ($quotationChanged) {
            $current = $po->selected_quotation_id ? ProcurementQuotation::withCount('items')->find($po->selected_quotation_id) : null;
            $next = !empty($data['selected_quotation_id']) ? ProcurementQuotation::withCount('items')->with('supplier')->find($data['selected_quotation_id']) : null;
            if (($current && $current->items_count > 0) || ($next && $next->items_count > 0)
                || ($next && (int) $next->prf_id !== (int) $po->prf_id)) {
                return response()->json(['message' => 'The quotation of this PO cannot be changed'], 422);
            }
            if ($next && $next->supplier?->status !== 'approved') {
                return response()->json(['message' => 'Only approved vendors can be selected'], 422);
            }
            $nextQuote = $next;
        }

        if (isset($data['status']) && $data['status'] !== $po->status) {
            $allowedTransition = match ($data['status']) {
                // A received PO has goods in the store; it cannot be cancelled.
                'cancelled' => !in_array($po->status, ['received', 'completed'], true),
                'issued' => $po->approval_status === 'approved',
                'received' => false, // Receipt is recorded and confirmed by delivery batch.
                'draft' => in_array($po->approval_status, ['draft', 'rejected'], true),
                default => false,
            };
            if (!$allowedTransition) {
                return response()->json(['message' => 'Invalid PO status transition. An approved and dispatched PO is required before receipt'], 422);
            }
        }
        if (($data['payment_status'] ?? null) === 'paid') {
            if (!in_array($po->status, ['received', 'completed'], true)) {
                return response()->json(['message' => 'Payment can only be completed after the PO is received'], 422);
            }
            if (empty($data['payment_method']) || empty($data['payment_reference'])) {
                return response()->json(['message' => 'Payment method and reference are required'], 422);
            }
        }
        if (!empty($data['dispatched_at'])) {
            if ($po->approval_status !== 'approved' || $po->status !== 'issued') {
                return response()->json(['message' => 'Only an approved and issued PO can be dispatched to the vendor'], 422);
            }
            if (empty($data['dispatched_to']) || empty($data['dispatch_reference'])) {
                return response()->json(['message' => 'Dispatch recipient and reference are required'], 422);
            }
        }

        return DB::transaction(function () use ($po, $data, $quotationChanged, $nextQuote, $approvalBefore, $signedBefore) {
            $cancellingNow = ($data['status'] ?? null) === 'cancelled'
                && $po->status !== 'cancelled';

            $po->update(array_filter([
                'po_number'        => $data['po_number']        ?? null,
                'date'             => $data['date']             ?? null,
                'category'         => $data['category']         ?? null,
                'vendor'           => $data['vendor']           ?? null,
                'tax'              => $data['tax']              ?? null,
                'withholding_tax'  => $data['withholding_tax']  ?? null,
                'withholding_tax_additive' => $data['withholding_tax_additive'] ?? null,
                'delivery_terms'   => $data['delivery_terms']   ?? null,
                'delivery_period'  => $data['delivery_period']  ?? null,
                'payment_terms'    => $data['payment_terms']    ?? null,
                'receipt_location' => $data['receipt_location'] ?? null,
                'comments'         => $data['comments']         ?? null,
                'status'           => $data['status']           ?? null,
                'sole_supplier'    => $data['sole_supplier']    ?? null,
                'sole_supplier_justification' => $data['sole_supplier_justification'] ?? null,
                'direct_order'     => $data['direct_order']     ?? null,
                'direct_order_reason' => $data['direct_order_reason'] ?? null,
                'budget_plan_id'    => $data['budget_plan_id']    ?? null,
                'selected_quotation_id' => $data['selected_quotation_id'] ?? null,
                'payment_status'   => $data['payment_status']   ?? null,
                'payment_method'   => $data['payment_method']   ?? null,
                'payment_reference'=> $data['payment_reference']?? null,
                'paid_at'          => ($data['payment_status'] ?? null) === 'paid' ? now() : null,
                'dispatched_at'    => $data['dispatched_at']    ?? null,
                'dispatched_to'    => $data['dispatched_to']    ?? null,
                'dispatch_reference' => $data['dispatch_reference'] ?? null,
            ], fn($v) => $v !== null));

            if ($quotationChanged) {
                $supplier = $nextQuote?->supplier;
                $po->update([
                    'selected_quotation_id' => $nextQuote?->id,
                    'supplier_id' => $supplier?->id,
                    'vendor' => $supplier?->company_name ?? ($data['vendor'] ?? $po->vendor),
                    ...PurchaseOrder::vendorDetails($nextQuote, $supplier),
                ]);
            }

            // Cancelling a PO cancels only that PO (decision of 2026-12-23): the
            // PRF stays as it is, so its items can get a corrected quotation or
            // a new PO, and the PO number is released for the next PO.
            if ($cancellingNow && $po->po_number) {
                $po->update(['po_number' => PurchaseOrder::voidNumber($po->po_number, $po->id)]);
            }

            if (isset($data['items'])) {
                // Rows keep their ids so IGIs stay linked to the PO lines they received.
                $existingItems = $po->items()->get()->keyBy('id');
                $keptIds = [];
                foreach ($data['items'] as $i => $row) {
                    $qty        = (float) $row['qty'];
                    $unit_price = isset($row['unit_price']) ? (float) $row['unit_price'] : null;
                    $total      = ($unit_price !== null) ? round($qty * $unit_price, 2) : null;

                    $values = [
                        'prf_item_id'      => $row['prf_item_id'] ?? null,
                        'no'               => $i + 1,
                        'item_description' => $row['item_description'],
                        'stock'            => $row['stock']       ?? null,
                        'average_con'      => $row['average_con'] ?? null,
                        'qty'              => $qty,
                        'unit'             => $row['unit']        ?? 'pcs',
                        'unit_price'       => $unit_price,
                        'total'            => $total,
                        'remark'           => $row['remark']      ?? null,
                    ];
                    $itemId = $row['id'] ?? null;
                    if ($itemId !== null) {
                        $item = $existingItems->get((int) $itemId);
                        if (! $item || in_array($item->id, $keptIds, true)) {
                            throw ValidationException::withMessages(['items' => 'An item does not belong to this PO.']);
                        }
                        $item->update($values);
                        $keptIds[] = $item->id;
                    } else {
                        $keptIds[] = PurchaseOrderItem::create(['po_id' => $po->id] + $values)->id;
                    }
                }
                $removedIds = $existingItems->keys()->diff($keptIds)->values();
                if ($removedIds->isNotEmpty()) {
                    if (\App\Models\IgiItem::whereIn('po_item_id', $removedIds)->exists()) {
                        throw ValidationException::withMessages(['items' => 'An item already received in an IGI cannot be removed.']);
                    }
                    $po->items()->whereIn('id', $removedIds)->delete();
                }
            }

            $ratesGiven = array_key_exists('vat_rate', $data) || array_key_exists('withholding_type', $data);
            if ($ratesGiven) {
                // Switching a PO to the rate choices (or changing them).
                $type = $data['withholding_type'] ?? ($po->withholding_type ?: 'none');
                $po->update([
                    'vat_rate'         => isset($data['vat_rate'])
                        ? (float) $data['vat_rate']
                        // An older PO made without VAT keeps its total until VAT is applied to it.
                        : ($po->vat_rate ?? ((float) $po->tax > 0 ? PurchaseOrder::VAT_RATE : 0)),
                    'withholding_type' => $type,
                    'withholding_rate' => PurchaseOrder::WITHHOLDING_RATES[$type] ?? 0,
                ]);
            }

            if ($po->vat_rate !== null) {
                if ($ratesGiven || isset($data['items'])) {
                    $po->refreshTaxAmounts();
                }
            } else {
                // POs from before the rate choices keep their stored amounts.
                $withholdingTaxAdditive = array_key_exists('withholding_tax_additive', $data)
                    ? (bool) $data['withholding_tax_additive']
                    : (bool) $po->withholding_tax_additive;

                if (array_key_exists('withholding_tax_additive', $data)
                    || ($withholdingTaxAdditive && (isset($data['items']) || array_key_exists('withholding_tax', $data)))) {
                    $po->update([
                        'withholding_tax' => $withholdingTaxAdditive ? round((float) $po->items()->sum('total') * 0.14, 2) : 0,
                        'withholding_tax_additive' => $withholdingTaxAdditive,
                    ]);
                }
            }

            $po->refresh();
            if (in_array($approvalBefore, ['pending_logistics', 'pending_depot', 'pending_management', 'approved'], true)
                && $this->commercialSnapshot($po) !== $signedBefore) {
                $this->restartApproval($po);
            }

            // A cancelled PO or changed items can move the PRF back or forward.
            PrfProgress::sync($po->prf, auth()->id());

            return response()->json([
                'success' => true,
                'data'    => $po->fresh(['prf.requester', 'creator', 'items']),
            ]);
        });
    }

    /** Prior approvals apply to the old commercial data. */
    private function restartApproval(PurchaseOrder $po): void
    {
        $user = auth()->user();
        PurchaseOrderApproval::where('po_id', $po->id)
            ->where('action', 'approve')
            ->update(['action' => 'superseded']);
        PurchaseOrderApproval::create([
            'po_id' => $po->id, 'stage' => 'procurement', 'action' => 'changed', 'approver_id' => $user->id,
            'comment' => 'Commercial data changed; approval restarted.', 'acted_at' => now(),
        ]);
        $po->update(['approval_status' => 'pending_procurement']);
        Notification::resolveFor('purchase_order_id', $po->id);
        Notification::notifyRole('procurement', 'po_approval_required', 'Purchase Order changed — approval needed',
            "{$user->name} changed {$po->label()}. It needs your approval again.",
            ['purchase_order_id' => $po->id, 'path' => "/purchase-order/{$po->id}"], true);
    }

    private function fromItemQuotation(PurchaseOrder $po): bool
    {
        return $po->selected_quotation_id
            && \App\Models\ProcurementQuotationItem::where('quotation_id', $po->selected_quotation_id)->exists();
    }

    private function calculateAdditiveWithholdingTax(array $items): float
    {
        $subtotal = collect($items)->sum(function (array $item): float {
            return (float) $item['qty'] * (float) ($item['unit_price'] ?? 0);
        });

        return round($subtotal * 0.14, 2);
    }

    public function submitForApproval(PurchaseOrder $po): JsonResponse
    {
        return DB::transaction(fn () => $this->submitLocked(PurchaseOrder::whereKey($po->id)->lockForUpdate()->firstOrFail()));
    }

    private function submitLocked(PurchaseOrder $po): JsonResponse
    {
        abort_if($po->status === 'cancelled', 422, 'Cancelled purchase orders cannot be submitted');
        if (! $this->canEdit()) return response()->json(['message' => 'Only Procurement or the Depot Manager can submit a PO for approval'], 403);
        if ($po->approval_status !== 'draft' && $po->approval_status !== 'rejected') {
            return response()->json(['message' => 'PO is already in the approval cycle'], 422);
        }
        $quotes = ProcurementQuotation::with('supplier')->where('prf_id', $po->prf_id)->get();
        if ($po->sole_supplier) {
            if (!filled($po->sole_supplier_justification)) {
                return response()->json(['message' => 'Sole supplier justification is required'], 422);
            }
        } elseif ($po->direct_order) {
            if (!filled($po->direct_order_reason)) {
                return response()->json(['message' => 'Direct order justification is required'], 422);
            }
            $approvedBudgetsExist = ProcurementBudgetPlan::where('status', 'approved')->exists();
            if ($approvedBudgetsExist && (!$po->budget_plan_id || !ProcurementBudgetPlan::whereKey($po->budget_plan_id)->where('status', 'approved')->exists())) {
                return response()->json(['message' => 'Direct orders must reference an approved monthly budget plan'], 422);
            }
            if (!ProcurementSopPolicy::directOrderCategoryAllowed(
                $po->category,
                config('srs.direct_order_categories', [])
            )) {
                return response()->json(['message' => 'Direct orders are limited to urgent stationary, office supplies, or transportation'], 422);
            }
        } elseif (!$this->fromItemQuotation($po) && ProcurementSopPolicy::distinctSupplierCount($quotes) < 3) {
            // The older whole-PRF flow still needs 3 suppliers; a PO made from an
            // item quotation (trial) does not (decision of 2026-12-09).
            return response()->json(['message' => 'Quotations from at least 3 different approved suppliers are required'], 422);
        }
        $selected = $quotes->firstWhere('id', $po->selected_quotation_id);
        if (!$po->direct_order && !$po->sole_supplier) {
            if (!$selected) {
                return response()->json(['message' => 'Select the approved quotation before submitting the PO'], 422);
            }
            if (!ProcurementSopPolicy::quotationCanBeSelected($selected->technical_compliant, $selected->ehs_compliant, $selected->expiry_date)) {
                return response()->json(['message' => 'The selected quotation must be technically and EHS compliant and must not be expired'], 422);
            }
            if ($selected->supplier?->status !== 'approved') {
                return response()->json(['message' => 'The selected vendor is not currently approved'], 422);
            }
            $po->update(['vendor' => $selected->supplier->company_name]);
        }
        $po->update(['approval_status' => 'pending_procurement']);
        Notification::notifyRole('procurement', 'po_approval_required', 'Purchase Order awaiting approval', "{$po->label()} is ready for Procurement approval.", ['purchase_order_id'=>$po->id,'path'=>"/purchase-order/{$po->id}"], true);
        return response()->json(['success' => true, 'data' => $po->fresh(['approvals.approver','selectedQuotation.supplier'])]);
    }

    public function decide(Request $request, PurchaseOrder $po): JsonResponse
    {
        $expectedStage = $request->input('expected_stage', $po->approval_status);
        return DB::transaction(function () use ($request, $po, $expectedStage) {
            $locked = PurchaseOrder::whereKey($po->id)->lockForUpdate()->firstOrFail();
            abort_if($locked->approval_status !== $expectedStage, 409, 'The approval stage changed. Refresh the PO and try again.');
            return $this->decideLocked($request, $locked);
        }, 3);
    }

    private function decideLocked(Request $request, PurchaseOrder $po): JsonResponse
    {
        abort_if($po->status === 'cancelled', 422, 'Cancelled purchase orders cannot be approved');
        $user = auth()->user();
        $data = $request->validate(['action' => 'required|in:approve,reject', 'comment' => 'nullable|string|max:2000']);
        // Procurement -> Logistics Manager (the Material Controller account) -> Depot
        // Manager, who is the last approval: the MD has no account (decision of 2026-12-28).
        $stages = [
            'pending_procurement' => ['stage'=>'procurement','next'=>'pending_logistics','allowed'=>fn()=> $user->isAdmin() || in_array($user->role,['procurement','purchasing'],true)],
            'pending_logistics' => ['stage'=>'logistics_manager','next'=>'pending_depot','allowed'=>fn()=> $user->isAdmin() || $user->role==='material_controller'],
            'pending_depot' => ['stage'=>'depot_manager','next'=>'approved','allowed'=>fn()=> $user->isAdmin() || $user->role==='depot_manager'],
            // Only POs already waiting for the old MD stage when it was removed.
            'pending_management' => ['stage'=>'managing_director','next'=>'approved','allowed'=>fn()=> $user->isAdmin()],
        ];
        $stage = $stages[$po->approval_status] ?? null;
        if (!$stage) return response()->json(['message'=>'PO is not awaiting approval'],422);
        if (!$stage['allowed']()) return response()->json(['message'=>'You cannot approve this PO stage'],403);

        return DB::transaction(function () use ($po,$user,$data,$stage) {
            PurchaseOrderApproval::create([
                'po_id'=>$po->id,'stage'=>$stage['stage'],'action'=>$data['action'],
                'approver_id'=>$user->id,'comment'=>$data['comment'] ?? null,'acted_at'=>now(),
            ]);
            Notification::resolveFor('purchase_order_id', $po->id);
            if ($data['action']==='reject') {
                $po->update(['approval_status'=>'rejected']);
                Notification::notifyUser($po->created_by, 'po_rejected', 'Purchase Order rejected', "{$po->label()} was rejected.", ['purchase_order_id'=>$po->id,'path'=>"/purchase-order/{$po->id}"], true);
            }
            else {
                $values=['approval_status'=>$stage['next']];
                // A PO approved again after a change keeps its delivery status.
                if ($stage['next']==='approved' && $po->status === 'draft') $values['status']='issued';
                // The number is given once, at the last approval; a PO approved again keeps it.
                if ($stage['next']==='approved' && !$po->po_number) $values['po_number']=PurchaseOrder::generateNumber($po->date?->year);
                $po->update($values);
                if ($stage['next'] === 'pending_logistics') {
                    Notification::notifyRole('material_controller', 'po_approval_required', 'Purchase Order awaiting Logistics approval', "{$po->label()} requires your approval as Logistics Manager.", ['purchase_order_id'=>$po->id,'path'=>"/purchase-order/{$po->id}"], true);
                } elseif ($stage['next'] === 'pending_depot') {
                    Notification::notifyRole('depot_manager', 'po_approval_required', 'Purchase Order awaiting Depot approval', "{$po->label()} requires your approval.", ['purchase_order_id'=>$po->id,'path'=>"/purchase-order/{$po->id}"], true);
                } elseif ($stage['next'] === 'approved') {
                    Notification::notifyUser($po->created_by, 'po_approved', 'Purchase Order approved', "{$po->label()} is approved and ready to dispatch.", ['purchase_order_id'=>$po->id,'path'=>"/purchase-order/{$po->id}"], true);
                }
            }
            return response()->json(['success'=>true,'data'=>$po->fresh(['approvals.approver:id,name,e_signature','selectedQuotation.supplier'])]);
        });
    }
}
