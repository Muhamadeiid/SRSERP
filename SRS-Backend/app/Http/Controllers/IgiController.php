<?php

namespace App\Http\Controllers;

use App\Models\IgiItem;
use App\Models\IncomingGoodsInspection;
use App\Models\PurchaseOrder;
use App\Models\ProcurementSupplier;
use App\Models\IncomingGoodsInspectionApproval;
use App\Models\Notification;
use App\Models\User;
use App\Services\PrfProgress;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;

class IgiController extends Controller
{
    private function canAccess($user): bool
    {
        return $user->isAdmin()
            || in_array($user->role, ['depot_manager', 'procurement', 'purchasing'], true);
    }

    // ─────────────────────────────────────────────────────────────
    //  LIST
    // ─────────────────────────────────────────────────────────────
    public function index(Request $request): JsonResponse
    {
        $user = auth()->user();
        if (!$this->canAccess($user)) {
            return response()->json(['success' => false, 'message' => 'Forbidden'], 403);
        }

        $relations = [
            'creator:id,name,role',
            'po:id,po_number,prf_id,vendor,vendor_address,vendor_contact,vendor_phone_email,date',
            'po.prf:id,prf_number,requested_by',
            'po.prf.requester:id,name',
        ];
        // ?list=1 (master list): item counts instead of items, no signatures.
        $query = $request->boolean('list')
            ? IncomingGoodsInspection::with($relations)->withCount('items')
            : IncomingGoodsInspection::with(array_merge($relations, ['items', 'approvals.approver:id,name,role,department,e_signature']));
        $query->orderByDesc('created_at');

        if ($request->filled('status')) {
            $query->where('status', $request->status);
        }

        return response()->json(['success' => true, 'data' => $query->get()]);
    }

    // ─────────────────────────────────────────────────────────────
    //  SHOW
    // ─────────────────────────────────────────────────────────────
    public function show(IncomingGoodsInspection $igi): JsonResponse
    {
        $user = auth()->user();
        $igi->loadMissing('po.prf');
        $isRequester = $igi->po?->prf?->requested_by === $user->id;
        $department = strtolower((string) $user->department);
        $isInspector = in_array($user->role, ['ehs','store_staff'], true)
            || str_contains($department, 'quality') || $department === 'qc'
            || str_contains($department, 'inventory') || str_contains($department, 'store');
        if (!$this->canAccess($user) && !$isRequester && !$isInspector) {
            return response()->json(['success' => false, 'message' => 'Forbidden'], 403);
        }

        $igi->load([
            'creator:id,name,role',
            'po:id,po_number,prf_id,vendor,vendor_address,vendor_contact,vendor_phone_email,date,status',
            'po.prf:id,prf_number,requested_by',
            'po.prf.requester:id,name',
            'items',
            'approvals.approver:id,name,role,department,e_signature',
        ]);

        return response()->json(['success' => true, 'data' => $igi]);
    }

    // ─────────────────────────────────────────────────────────────
    //  STORE
    // ─────────────────────────────────────────────────────────────
    public function store(Request $request): JsonResponse
    {
        $user = auth()->user();
        if (!$this->canAccess($user)) {
            return response()->json(['success' => false, 'message' => 'Forbidden'], 403);
        }

        $v = Validator::make($request->all(), [
            'po_id'                     => 'required|exists:purchase_orders,id',
            'date'                      => 'nullable|date',
            'supplier_name'             => 'nullable|string|max:255',
            'delivery_note_no'          => 'nullable|string|max:100',
            'photos_notes'              => 'nullable|string|max:2000',
            'photos'                    => 'nullable|array',
            'photos.*'                  => 'nullable|string',
            'items'                     => 'required|array|min:1',
            'items.*.description'       => 'nullable|string|max:500',
            'items.*.system'            => 'nullable|string|max:255',
            'items.*.batch_no'          => 'nullable|string|max:255',
            'items.*.qty_received'      => 'nullable|numeric|min:0',
            'items.*.unit'              => 'nullable|string|max:50',
            'items.*.shelf_life'        => 'nullable|numeric|min:0',
            'items.*.compliant_po'      => 'nullable|boolean',
            'items.*.compliant_technical' => 'nullable|boolean',
            'items.*.compliant_ehs'     => 'nullable|boolean',
            'items.*.remarks'           => 'nullable|string|max:1000',
            'items.*.po_item_id'        => 'nullable|exists:purchase_order_items,id',
        ]);

        if ($v->fails()) {
            return response()->json(['success' => false, 'errors' => $v->errors()], 422);
        }

        $data = $v->validated();

        $po = PurchaseOrder::find($data['po_id']);
        if (!$po) {
            return response()->json(['success' => false, 'message' => 'PO not found'], 404);
        }

        // PO must be received before an IGI can be created
        if ($po->status !== 'received') {
            return response()->json(['success' => false, 'message' => 'IGI can only be created for a received PO'], 422);
        }

        // A PO can arrive in several deliveries: one IGI per delivery, as long as
        // each item stays within the quantity still not received.
        $po = PurchaseOrder::whereKey($po->id)->lockForUpdate()->first();
        if ($error = $this->quantityError($po, $data['items'])) {
            return response()->json(['success' => false, 'message' => $error], 422);
        }

        return DB::transaction(function () use ($data, $user, $po) {
            $po = PurchaseOrder::whereKey($po->id)->lockForUpdate()->firstOrFail();
            abort_if($po->delivery_batches, 422, 'An IGI is created from the accepted delivery batch');
            $igi = IncomingGoodsInspection::create([
                'igi_number'      => IncomingGoodsInspection::generateNumber(),
                'po_id'           => $po->id,
                'created_by'      => $user->id,
                'date'            => $data['date'] ?? now()->toDateString(),
                'supplier_name'   => $data['supplier_name'] ?? $po->vendor,
                'delivery_note_no'=> $data['delivery_note_no'] ?? null,
                'photos_notes'    => $data['photos_notes'] ?? null,
                'photos'          => $data['photos']       ?? [],
                'status'          => 'draft',
                'approval_status' => 'draft',
            ]);

            foreach ($data['items'] as $i => $row) {
                IgiItem::create([
                    'igi_id'             => $igi->id,
                    'po_item_id'         => $row['po_item_id'] ?? null,
                    'no'                 => $i + 1,
                    'description'        => $row['description'] ?? null,
                    'system'             => $row['system'] ?? null,
                    'batch_no'           => $row['batch_no'] ?? null,
                    'qty_received'       => $row['qty_received'] ?? null,
                    'unit'               => $row['unit'] ?? null,
                    'shelf_life'         => $row['shelf_life'] ?? null,
                    'compliant_po'       => $row['compliant_po'] ?? null,
                    'compliant_technical'=> $row['compliant_technical'] ?? null,
                    'compliant_ehs'      => $row['compliant_ehs'] ?? null,
                    'remarks'            => $row['remarks'] ?? null,
                ]);
            }

            $igi->load([
                'creator:id,name,role',
                'po:id,po_number,prf_id,vendor,vendor_address,vendor_contact,vendor_phone_email,date',
                'po.prf:id,prf_number,requested_by',
                'po.prf.requester:id,name',
                'items',
                'approvals.approver:id,name,role,department,e_signature',
            ]);

            return response()->json(['success' => true, 'data' => $igi], 201);
        });
    }

    /** Rejects quantities above what is still due on the PO, or an IGI that receives nothing. */
    private function quantityError(PurchaseOrder $po, array $items, ?int $exceptIgiId = null): ?string
    {
        $remaining = $po->remainingQtyByItem($exceptIgiId);
        if ($remaining && array_sum($remaining) <= 0) {
            return 'Every item of this PO has already been received';
        }
        $asked = [];
        foreach ($items as $row) {
            if (! empty($row['po_item_id'])) {
                $asked[$row['po_item_id']] = ($asked[$row['po_item_id']] ?? 0) + (float) ($row['qty_received'] ?? 0);
            }
        }
        foreach ($asked as $itemId => $qty) {
            if (! array_key_exists($itemId, $remaining)) {
                return 'An item does not belong to this PO';
            }
            if ($qty > $remaining[$itemId] + 0.0001) {
                return "Received quantity is more than the {$remaining[$itemId]} still due for an item";
            }
        }
        return null;
    }

    // ─────────────────────────────────────────────────────────────
    //  UPDATE
    // ─────────────────────────────────────────────────────────────
    public function update(Request $request, IncomingGoodsInspection $igi): JsonResponse
    {
        return DB::transaction(fn () => $this->updateLocked($request, IncomingGoodsInspection::whereKey($igi->id)->lockForUpdate()->firstOrFail()));
    }

    private function updateLocked(Request $request, IncomingGoodsInspection $igi): JsonResponse
    {
        $user = auth()->user();
        if ($request->has('status') || $request->has('approval_status')) {
            return response()->json(['message' => 'IGI status can only change through the approval or rejected-goods workflow'], 422);
        }
        $department = strtolower((string) $user->department);
        $canManage = $this->canAccess($user);
        $canConfirmLabels = $canManage || $user->role === 'store_staff'
            || str_contains($department, 'inventory') || str_contains($department, 'store');
        $onlyLabelConfirmation = count(array_diff(array_keys($request->all()), ['labels_applied_at'])) === 0;
        if ((!$onlyLabelConfirmation && !$canManage) || ($onlyLabelConfirmation && !$canConfirmLabels)) {
            return response()->json(['success' => false, 'message' => 'Forbidden'], 403);
        }

        $v = Validator::make($request->all(), [
            'date'                        => 'nullable|date',
            'supplier_name'               => 'nullable|string|max:255',
            'delivery_note_no'            => 'nullable|string|max:100',
            'photos_notes'                => 'nullable|string|max:2000',
            'photos'                      => 'nullable|array',
            'photos.*'                    => 'nullable|string',
            'labels_applied_at'           => 'nullable|date',
            'items'                       => 'nullable|array',
            'items.*.description'         => 'nullable|string|max:500',
            'items.*.system'              => 'nullable|string|max:255',
            'items.*.batch_no'            => 'nullable|string|max:255',
            'items.*.qty_received'        => 'nullable|numeric|min:0',
            'items.*.unit'                => 'nullable|string|max:50',
            'items.*.shelf_life'          => 'nullable|numeric|min:0',
            'items.*.compliant_po'        => 'nullable|boolean',
            'items.*.compliant_technical' => 'nullable|boolean',
            'items.*.compliant_ehs'       => 'nullable|boolean',
            'items.*.remarks'             => 'nullable|string|max:1000',
            'items.*.po_item_id'          => 'nullable|exists:purchase_order_items,id',
        ]);

        if ($v->fails()) {
            return response()->json(['success' => false, 'errors' => $v->errors()], 422);
        }

        $data = $v->validated();

        if ($igi->approval_status !== 'draft') {
            $onlyLabelConfirmation = count(array_diff(array_keys($data), ['labels_applied_at'])) === 0;
            if (!$onlyLabelConfirmation) {
                return response()->json(['message' => 'IGI contents are locked after submission'], 422);
            }
        }

        if (isset($data['items']) && collect($igi->po?->delivery_batches ?? [])->contains('igi_id', $igi->id)) {
            $quantities = static fn ($items) => collect($items)->map(fn ($item) => [
                (int) ($item['po_item_id'] ?? 0), (float) ($item['qty_received'] ?? 0),
            ])->sort()->values()->all();
            abort_unless($quantities($igi->items) === $quantities($data['items']), 422, 'Accepted delivery items and quantities cannot be changed');
        }

        if (! empty($data['items']) && $igi->po && ($error = $this->quantityError($igi->po, $data['items'], $igi->id))) {
            return response()->json(['success' => false, 'message' => $error], 422);
        }

        return DB::transaction(function () use ($igi, $data) {
            $igi->update(array_filter([
                'date'            => $data['date']            ?? null,
                'supplier_name'   => $data['supplier_name']   ?? null,
                'delivery_note_no'=> $data['delivery_note_no']?? null,
                'photos_notes'    => $data['photos_notes']    ?? null,
                'photos'          => $data['photos']          ?? null,
                'labels_applied_at'=> $data['labels_applied_at'] ?? null,
            ], fn($v) => $v !== null));

            if (!empty($data['items'])) {
                $igi->items()->delete();
                foreach ($data['items'] as $i => $row) {
                    IgiItem::create([
                        'igi_id'             => $igi->id,
                        'po_item_id'         => $row['po_item_id'] ?? null,
                        'no'                 => $i + 1,
                        'description'        => $row['description'] ?? null,
                        'system'             => $row['system'] ?? null,
                        'batch_no'           => $row['batch_no'] ?? null,
                        'qty_received'       => $row['qty_received'] ?? null,
                        'unit'               => $row['unit'] ?? null,
                        'shelf_life'         => $row['shelf_life'] ?? null,
                        'compliant_po'       => $row['compliant_po'] ?? null,
                        'compliant_technical'=> $row['compliant_technical'] ?? null,
                        'compliant_ehs'      => $row['compliant_ehs'] ?? null,
                        'remarks'            => $row['remarks'] ?? null,
                    ]);
                }
            }

            $igi->load([
                'creator:id,name,role',
                'po:id,po_number,prf_id,vendor,vendor_address,vendor_phone_email,vendor_contact,date',
                'po.prf:id,prf_number,requested_by',
                'po.prf.requester:id,name',
                'items',
                'approvals.approver:id,name,role,department,e_signature',
            ]);

            return response()->json(['success' => true, 'data' => $igi]);
        });
    }

    public function submitForApproval(IncomingGoodsInspection $igi): JsonResponse
    {
        return DB::transaction(fn () => $this->submitLocked(IncomingGoodsInspection::whereKey($igi->id)->lockForUpdate()->firstOrFail()));
    }

    private function submitLocked(IncomingGoodsInspection $igi): JsonResponse
    {
        $user = auth()->user();
        if (!$this->canAccess($user)) return response()->json(['message'=>'Forbidden'],403);
        if ($igi->approval_status !== 'draft') return response()->json(['message'=>'IGI is already in approval or closed'],422);
        $igi->loadMissing('items');
        if ($igi->items->isEmpty()) return response()->json(['message'=>'At least one inspected item is required'],422);
        if ($igi->items->contains(fn ($item) => $item->compliant_po === null || $item->compliant_technical === null || $item->compliant_ehs === null)) {
            return response()->json(['message'=>'PO, technical, and EHS compliance must be recorded for every item'],422);
        }
        $igi->update(['status'=>'submitted','approval_status'=>'pending_requester']);
        $igi->loadMissing('po.prf');
        if ($igi->po?->prf?->requested_by) {
            Notification::notifyUser($igi->po->prf->requested_by, 'igi_approval_required', 'Incoming goods inspection awaiting your approval', "IGI {$igi->igi_number} requires requester confirmation.", ['igi_id'=>$igi->id,'path'=>"/goods-inspection/{$igi->id}"], true);
        }
        return response()->json(['success'=>true,'data'=>$igi->fresh(['approvals.approver'])]);
    }

    public function decide(Request $request, IncomingGoodsInspection $igi): JsonResponse
    {
        return DB::transaction(fn () => $this->decideLocked($request, IncomingGoodsInspection::whereKey($igi->id)->lockForUpdate()->firstOrFail()));
    }

    private function decideLocked(Request $request, IncomingGoodsInspection $igi): JsonResponse
    {
        $user=auth()->user();
        $data=$request->validate(['action'=>'required|in:approve,reject','comment'=>'nullable|string|max:2000']);
        $igi->loadMissing('po.prf');
        $department=strtolower((string)$user->department);
        $stages=[
            'pending_requester'=>['stage'=>'requester','next'=>'pending_inventory','allowed'=>$user->isAdmin() || $igi->po?->prf?->requested_by===$user->id],
            'pending_inventory'=>['stage'=>'inventory','next'=>'pending_ehs','allowed'=>$user->isAdmin() || $user->role==='store_staff' || str_contains($department,'inventory') || str_contains($department,'store')],
            'pending_ehs'=>['stage'=>'ehs','next'=>'pending_quality','allowed'=>$user->isAdmin() || $user->role==='ehs'],
            'pending_quality'=>['stage'=>'quality_control','next'=>'pending_procurement','allowed'=>$user->isAdmin() || str_contains($department,'quality') || $department==='qc'],
            'pending_procurement'=>['stage'=>'procurement','next'=>'pending_management','allowed'=>$user->isAdmin() || in_array($user->role,['procurement','purchasing'],true)],
            'pending_management'=>['stage'=>'management','next'=>'approved','allowed'=>$user->isAdmin() || $user->role==='depot_manager'],
        ];
        $stage=$stages[$igi->approval_status]??null;
        if(!$stage) return response()->json(['message'=>'IGI is not awaiting approval'],422);
        if(!$stage['allowed']) return response()->json(['message'=>'You cannot approve this IGI stage'],403);
        if ($data['action'] === 'approve') {
            $igi->loadMissing('items');
            if ($igi->items->contains(fn ($item) => !$item->compliant_po || !$item->compliant_technical || !$item->compliant_ehs)) {
                return response()->json(['message'=>'Non-compliant goods cannot be approved. Create the Rejected Goods Form (F08) instead'],422);
            }
            if ($stage['stage'] === 'management' && !$igi->labels_applied_at) {
                return response()->json(['message'=>'Confirm that IGI tracking labels and shelf-life labels were applied before final approval'],422);
            }
        }
        return DB::transaction(function() use($igi,$user,$data,$stage){
            IncomingGoodsInspectionApproval::create(['igi_id'=>$igi->id,'stage'=>$stage['stage'],'action'=>$data['action'],'approver_id'=>$user->id,'comment'=>$data['comment']??null,'acted_at'=>now()]);
            Notification::resolveFor('igi_id', $igi->id);
            if($data['action']==='reject') {
                $igi->update(['status'=>'rejected','approval_status'=>'rejected']);
                if ($igi->created_by) {
                    $reason = !empty($data['comment']) ? ": {$data['comment']}" : '.';
                    Notification::notifyUser($igi->created_by, 'igi_rejected', "IGI {$igi->igi_number} rejected", "Rejected by {$user->name}{$reason}", ['igi_id'=>$igi->id,'path'=>"/goods-inspection/{$igi->id}"], true, ['priority' => 'warn']);
                }
            }
            else {
                $values=['approval_status'=>$stage['next']];
                if($stage['next']==='approved') $values['status']='approved';
                $igi->update($values);
                if($stage['next']==='approved') $this->incrementSupplierDelivery($igi);
                $this->notifyNextIgiStage($igi, $stage['next']);
            }
            // An approved IGI can close the PRF once everything is received.
            PrfProgress::sync($igi->po?->prf, $user->id);
            return response()->json(['success'=>true,'data'=>$igi->fresh(['creator:id,name,role','po.prf.requester:id,name,e_signature','items','approvals.approver:id,name,role,department,e_signature'])]);
        });
    }

    private function incrementSupplierDelivery(IncomingGoodsInspection $igi): void
    {
        $locked = IncomingGoodsInspection::whereKey($igi->id)->lockForUpdate()->first();
        if (!$locked || $locked->supplier_delivery_counted_at) return;
        // One PO is one transaction with the vendor, however many IGIs it arrives in.
        $po = PurchaseOrder::whereKey($igi->po_id)->lockForUpdate()->first();
        if (!$po || IncomingGoodsInspection::where('po_id', $po->id)->whereNotNull('supplier_delivery_counted_at')->exists()) return;
        $supplierId = \App\Models\ProcurementQuotation::whereKey($po->selected_quotation_id)->value('supplier_id') ?? $po->supplier_id;
        if ($supplierId) {
            ProcurementSupplier::whereKey($supplierId)->increment('successful_deliveries');
            $locked->update(['supplier_delivery_counted_at' => now()]);
        }
    }

    private function notifyNextIgiStage(IncomingGoodsInspection $igi, string $status): void
    {
        $path = ['igi_id' => $igi->id, 'path' => "/goods-inspection/{$igi->id}"];
        $title = "IGI {$igi->igi_number} awaiting approval";
        if ($status === 'pending_inventory') {
            User::where('is_active', true)->where(function ($query) {
                $query->where('role', 'store_staff')->orWhere('department', 'like', '%inventory%')->orWhere('department', 'like', '%store%');
            })->pluck('id')->each(fn ($id) => Notification::notifyUser($id, 'igi_approval_required', $title, 'Inventory confirmation is required.', $path, true));
        } elseif ($status === 'pending_ehs') {
            Notification::notifyRole('ehs', 'igi_approval_required', $title, 'EHS confirmation is required.', $path, true);
        } elseif ($status === 'pending_quality') {
            User::where('is_active', true)->where(function ($query) {
                $query->where('department', 'like', '%quality%')->orWhere('department', 'qc');
            })->pluck('id')->each(fn ($id) => Notification::notifyUser($id, 'igi_approval_required', $title, 'Quality Control confirmation is required.', $path, true));
        } elseif ($status === 'pending_procurement') {
            Notification::notifyRole('procurement', 'igi_approval_required', $title, 'Procurement confirmation is required.', $path, true);
        } elseif ($status === 'pending_management') {
            Notification::notifyRole('depot_manager', 'igi_approval_required', $title, 'Management confirmation is required.', $path, true);
        } elseif ($status === 'approved') {
            Notification::notifyUser($igi->created_by, 'igi_approved', "IGI {$igi->igi_number} approved", 'The incoming goods inspection is fully approved.', $path, true);
        }
    }
}
