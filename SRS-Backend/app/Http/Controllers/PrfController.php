<?php

namespace App\Http\Controllers;

use App\Mail\PrfApprovalRequested;
use App\Models\Notification;
use App\Models\Prf;
use App\Models\PrfApproval;
use App\Models\PrfActivity;
use App\Models\PrfItem;
use App\Models\User;
use App\Services\TrackingNumber;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class PrfController extends Controller
{
    private const MATERIAL_CATEGORIES = [
        'Components and Parts',
        'Safety Equipment',
        'Consumables',
        'Office Supply / Furniture',
        'Tools and Equipment',
        'IT Equipment',
        'Electronics',
        'Others',
    ];

    // ── Stage configuration (sequential pipeline) ───────────────
    // 'role' stays for notifications (who to email). 'permission' is the actual
    // authority check, so approval rights are managed from the Permission Matrix.
    private const PIPELINE = [
        'pending_material'    => ['role' => 'material_controller', 'permission' => 'prf.approve_material',    'next' => 'pending_procurement', 'label' => 'Material Controller'],
        'pending_procurement' => ['role' => 'procurement',   'permission' => 'prf.approve_procurement', 'next' => 'pending_ehs',    'label' => 'Procurement'],
        'pending_ehs'         => ['role' => 'ehs_manager',   'permission' => 'prf.approve_ehs',         'next' => 'pending_depot',  'label' => 'EHS Manager'],
        'pending_depot'       => ['role' => 'depot_manager', 'permission' => 'prf.approve_depot',       'next' => 'approved',       'label' => 'Depot Manager'],
    ];

    // Notes attachment: a base64 raster-image data URI only. The UI caps uploads
    // at 2 MB, which is about 2.8 MB once base64-encoded.
    private const NOTES_IMAGE_RULE = [
        'nullable', 'string', 'max:2900000',
        'regex:/^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+\/=\s]+$/',
    ];

    // Several note images per PRF; six fit the printed form on one page or two.
    private const MAX_NOTES_IMAGES = 6;

    // ─────────────────────────────────────────────────────────────
    //  LIST
    // ─────────────────────────────────────────────────────────────
    public function index(Request $request): JsonResponse
    {
        $user = auth()->user();
        if ($request->boolean('requester_dashboard')) {
            $rows = Prf::where('requested_by', $user->id)
                ->select(['id', 'prf_number', 'status', 'created_at', 'updated_at'])
                ->with('purchaseOrders:id,prf_id,status,approval_status,delivery_batches')
                ->withCount('items')
                ->latest()->get()->map(fn (Prf $prf) => [
                    'id' => $prf->id,
                    'prf_number' => $prf->prf_number,
                    'status' => $prf->status,
                    'created_at' => $prf->created_at,
                    'updated_at' => $prf->updated_at,
                    'items_count' => $prf->items_count,
                    'fully_received' => ($live = $prf->purchaseOrders->where('status', '!=', 'cancelled'))->isNotEmpty()
                        && $live->every(fn ($po) => $po->status === 'completed'),
                    // A PO is 'received' after its first accepted delivery and 'completed' once nothing is left.
                    'waiting_for_delivery' => $prf->purchaseOrders->contains(fn ($po) => $po->status === 'issued'
                        || ($po->status === 'received' && $po->delivery_batches)),
                    'pending_deliveries' => $prf->purchaseOrders->where('approval_status', 'approved')
                        ->whereIn('status', ['issued', 'received'])->flatMap(fn ($po) =>
                        collect($po->delivery_batches ?? [])->where('status', 'pending')->map(fn ($batch) => [
                            'po_id' => $po->id, 'batch_id' => $batch['id'],
                        ]))->values(),
                ]);
            return response()->json(['success' => true, 'data' => $rows]);
        }

        // List views never need e-signatures or the notes attachment; those are
        // returned only by show() for the single PRF being opened or printed.
        $summary = $request->boolean('summary');
        $query = $summary
            ? Prf::query()->select(['id', 'prf_number', 'requested_by', 'date', 'material_category',
                'notes', 'status', 'reapproval_return_status', 'igi_confirmed_at', 'created_at', 'updated_at'])
                ->with(['requester:id,name', 'approvals:id,prf_id,acted_at'])->withCount('items')
            : Prf::with(['requester:id,name,email,role', 'items', 'approvals.approver:id,name,role']);
        $forList = fn ($prfs) => $prfs->each->makeHidden(['notes_image', 'notes_images']);

        if ($request->boolean('mine')) {
            $query->where('requested_by', $user->id);
        }

        // Visibility rules
        if ($request->boolean('mine')) {
            // Explicit personal view always shows the signed-in user's requests only.
        } elseif ($user->isHmSupervisor()) {
            $query->whereIn('requested_by', $user->visibleHmRequestUserIds());
        } elseif ($user->isAdmin()) {
            // full visibility
        } elseif (
            in_array($user->role, ['material_controller', 'procurement', 'purchasing', 'ehs', 'ehs_manager', 'depot_manager'], true)
            || $user->hasPermission('prf.approve_material')
            || $user->hasPermission('prf.approve_procurement')
            || $user->hasPermission('prf.approve_ehs')
            || $user->hasPermission('prf.approve_depot')
        ) {
            // approvers see everything
        } else {
            // requester sees own only
            $query->where('requested_by', $user->id);
        }

        if ($request->filled('status')) {
            $query->where('status', $request->status);
        }
        if ($request->filled('from')) {
            $query->whereDate('created_at', '>=', $request->from);
        }
        if ($request->filled('to')) {
            $query->whereDate('created_at', '<=', $request->to);
        }

        $query->orderByDesc('created_at');

        if ($request->filled('per_page')) {
            $perPage = min(200, max(1, (int) $request->per_page));
            $page    = max(1, (int) $request->input('page', 1));
            $p = $query->paginate($perPage, ['*'], 'page', $page);
            $forList($p->getCollection());
            return response()->json([
                'success'    => true,
                'data'       => $p->items(),
                'pagination' => [
                    'current_page' => $p->currentPage(),
                    'last_page'    => $p->lastPage(),
                    'per_page'     => $p->perPage(),
                    'total'        => $p->total(),
                ],
            ]);
        }

        return response()->json(['success' => true, 'data' => $forList($query->get())]);
    }

    // ─────────────────────────────────────────────────────────────
    //  SHOW
    // ─────────────────────────────────────────────────────────────
    public function show(Prf $prf): JsonResponse
    {
        $user = auth()->user();
        if ($user->isHmSupervisor()
            && !in_array((int) $prf->requested_by, $user->visibleHmRequestUserIds(), true)) {
            return response()->json(['success' => false, 'message' => 'You cannot view this purchase request'], 403);
        }
        $canViewAll = $user->isAdmin()
            || in_array($user->role, ['material_controller', 'procurement', 'purchasing', 'ehs', 'ehs_manager', 'depot_manager'], true)
            || $user->hasPermission('procurement.access')
            || $user->hasPermission('prf.approve_material')
            || $user->hasPermission('prf.approve_procurement')
            || $user->hasPermission('prf.approve_ehs')
            || $user->hasPermission('prf.approve_depot');
        if (!$canViewAll && (int) $prf->requested_by !== (int) $user->id
            && !($user->isHmSupervisor() && in_array((int) $prf->requested_by, $user->visibleHmRequestUserIds(), true))) {
            return response()->json(['success' => false, 'message' => 'You cannot view this purchase request'], 403);
        }

        $prf->load([
            'requester:id,name,email,role,e_signature',
            'items',
            'approvals.approver:id,name,e_signature,role',
            'purchaseOrder:id,prf_id,po_number,status',
            'purchaseOrders:id,prf_id,po_number,status,selected_quotation_id',
            'activities.actor:id,name,role',
            'completer:id,name,role',
            'closer:id,name,role',
            'igiConfirmer:id,name,role',
            'rescheduler:id,name,role',
            'rescheduledFrom:id,prf_number,reschedule_date,reschedule_reason',
            'resubmission:id,prf_number,rescheduled_from_id,status',
        ]);

        // How far the PRF is: items on a PO and quantity received in approved IGIs.
        $prf->setAttribute('progress', \App\Services\PrfProgress::summary($prf));

        $signedApprovers = $prf->approvals
            ->where('role', '!=', 'material_controller')
            ->pluck('approver');
        \App\Services\ApproverSignatures::fill(collect([$prf->requester])->merge($signedApprovers));

        // Material Controller approval is an audit decision only. It must never
        // attach or expose an e-signature in the PRF approval flow. The same goes
        // for a stage the Depot Manager approved in someone's place. The approver is
        // copied because one person can hold several stages of the same PRF.
        $prf->approvals
            ->filter(fn ($approval) => $approval->approver && ($approval->role === 'material_controller' || $approval->on_behalf))
            ->each(fn ($approval) => $approval->setRelation('approver', (clone $approval->approver)->setAttribute('e_signature', null)));

        return response()->json(['success' => true, 'data' => $prf]);
    }

    // ─────────────────────────────────────────────────────────────
    //  STORE
    // ─────────────────────────────────────────────────────────────
    public function merge(Request $request): JsonResponse
    {
        $user = $request->user();
        abort_unless($user->isAdmin() || in_array($user->role, ['procurement', 'purchasing', 'depot_manager'], true), 403);
        $data = $request->validate([
            'ids' => 'required|array|min:2|max:30',
            'ids.*' => 'required|integer|distinct',
            'primary_id' => 'required|integer',
        ]);
        return DB::transaction(function () use ($data) {
            $rows = Prf::whereIn('id', $data['ids'])->orderBy('id')->lockForUpdate()->get();
            $primary = $rows->firstWhere('id', $data['primary_id']);
            abort_unless($primary && $rows->count() === count($data['ids']), 422, 'Select valid requests and a primary request');
            foreach ($rows as $row) {
                abort_unless(isset(self::PIPELINE[$row->status]) && !$row->reapproval_return_status
                    && !$row->purchaseOrders()->exists(), 422, 'Only requests awaiting initial final approval can be merged');
                $row->approvals()->where('action', 'approved')->update(['action' => 'superseded']);
            }
            $categories = $rows->flatMap(fn ($row) => $row->material_category ?? [])->unique()->values()->all();
            $sn = (int) $primary->items()->max('sn');
            $labels = $rows->map(fn ($row) => $row->prf_number ?: "#{$row->id}")->implode(', ');
            foreach ($rows as $row) {
                if ($row->id === $primary->id) continue;
                foreach ($row->items as $item) {
                    $primary->items()->save($item->replicate()->fill(['sn' => ++$sn]));
                }
                $row->update(['status' => 'cancelled', 'notes' => trim($row->notes . "\nMerged into PRF #{$primary->id}.")]);
                Notification::resolveFor('prf_id', $row->id);
            }
            $primary->update(['material_category' => $categories, 'status' => 'pending_material',
                'reapproval_return_status' => null, 'notes' => trim($primary->notes . "\nMerged PRFs: {$labels}.")]);
            Notification::resolveFor('prf_id', $primary->id);
            $this->notifyStageApprovers($primary, 'pending_material');
            return response()->json(['success' => true, 'data' => $primary->fresh(['items'])]);
        });
    }

    public function store(Request $request): JsonResponse
    {
        $v = Validator::make($request->all(), [
            'prf_number'                    => 'nullable|string|max:64|unique:prfs,prf_number',
            'date'                          => 'nullable|date',
            'delivery_location'             => 'nullable|in:Ganz depot,Tura workshop,Kozzika,Katamya',
            'delivery_contact'              => 'nullable|string|max:255',
            'requester_phone'               => 'nullable|string|max:50',
            'requester_email'               => 'nullable|email|max:255',
            'material_category'             => 'required|array|min:1|max:8',
            'material_category.*'           => ['required', 'string', 'max:100'],
            'notes'                         => 'required|string|max:2000',
            'notes_image'                   => self::NOTES_IMAGE_RULE,
            'notes_images'                  => 'nullable|array|max:' . self::MAX_NOTES_IMAGES,
            'notes_images.*'                => array_merge(['required'], array_slice(self::NOTES_IMAGE_RULE, 1)),
            'items'                         => 'required|array|min:1',
            'items.*.description'           => 'required|string|max:500',
            'items.*.technical_specifications' => 'nullable|string|max:2000',
            'items.*.quantity'              => 'required|numeric|min:0.01|decimal:0,2',
            'items.*.unit'                  => 'nullable|string|max:50',
            'items.*.ehs_requirements'      => 'nullable|in:SDS,No EHS Required',
            'items.*.required_by_date'      => 'nullable|date',
            'rescheduled_from_id'           => 'nullable|integer|exists:prfs,id',
        ]);

        $this->validateMaterialCategories($v, $request);
        if ($v->fails()) {
            return response()->json(['success' => false, 'errors' => $v->errors()], 422);
        }

        $data = $v->validated();
        $user = auth()->user();

        if (filled($data['rescheduled_from_id'] ?? null)) {
            $original = Prf::find($data['rescheduled_from_id']);
            if (!$original || $original->status !== 'rescheduled' || (int) $original->requested_by !== (int) $user->id) {
                return response()->json(['success' => false, 'message' => 'Only your own rescheduled PRF can be submitted again'], 422);
            }
        }

        abort_if(filled($data['prf_number'] ?? null), 422, 'Tracking is assigned after Depot approval');

        $prf = DB::transaction(function () use ($data, $user) {
            if (filled($data['rescheduled_from_id'] ?? null)) {
                Prf::query()->lockForUpdate()->findOrFail($data['rescheduled_from_id']);
                if (Prf::where('rescheduled_from_id', $data['rescheduled_from_id'])->exists()) {
                    throw ValidationException::withMessages(['rescheduled_from_id' => 'This rescheduled PRF was already submitted again']);
                }
            }

            $prf = Prf::create([
                'rescheduled_from_id' => $data['rescheduled_from_id'] ?? null,
                'prf_number'        => null,
                'requested_by'      => $user->id,
                'date'              => $data['date']              ?? now()->toDateString(),
                'delivery_location' => $data['delivery_location'] ?? null,
                'delivery_contact'  => $data['delivery_contact']  ?? null,
                'requester_phone'   => $data['requester_phone']   ?? $user->mobile_number,
                'requester_email'   => $data['requester_email']   ?? $user->company_email,
                'material_category' => $data['material_category'] ?? [],
                'notes'             => $data['notes']             ?? null,
                ...$this->notesImages($data),
                'status'            => 'pending_material',
            ]);

            foreach ($data['items'] as $i => $row) {
                PrfItem::create([
                    'prf_id'                   => $prf->id,
                    'sn'                       => $i + 1,
                    'description'              => $row['description'],
                    'technical_specifications' => $row['technical_specifications'] ?? null,
                    'quantity'                 => $row['quantity'],
                    'unit'                     => $row['unit'] ?? 'EA',
                    'ehs_requirements'         => $row['ehs_requirements'] ?? null,
                    'required_by_date'         => $row['required_by_date'] ?? null,
                ]);
            }

            return $prf;
        });

        // Notifications must never roll back an otherwise valid purchase request.
        try {
            $this->notifyStageApprovers($prf, 'pending_material');
            $this->notifyFutureStageApprovers($prf);
        } catch (\Throwable $exception) {
            report($exception);
        }

        return response()->json([
            'success' => true,
            'data'    => $prf->fresh(['requester', 'items', 'approvals.approver']),
        ], 201);
    }

    // ─────────────────────────────────────────────────────────────
    //  UPDATE / CANCEL — requester or Material Controller before first approval
    // ─────────────────────────────────────────────────────────────
    public function update(Request $request, Prf $prf): JsonResponse
    {
        $v = Validator::make($request->all(), [
            'date'                          => 'nullable|date',
            'delivery_location'             => 'nullable|in:Ganz depot,Tura workshop,Kozzika,Katamya',
            'delivery_contact'              => 'nullable|string|max:255',
            'requester_phone'               => 'nullable|string|max:50',
            'requester_email'               => 'nullable|email|max:255',
            'material_category'             => 'required|array|min:1|max:8',
            'material_category.*'           => ['required', 'string', 'max:100'],
            'notes'                         => 'required|string|max:2000',
            'notes_image'                   => self::NOTES_IMAGE_RULE,
            'notes_images'                  => 'nullable|array|max:' . self::MAX_NOTES_IMAGES,
            'notes_images.*'                => array_merge(['required'], array_slice(self::NOTES_IMAGE_RULE, 1)),
            'items'                         => 'required|array|min:1',
            'items.*.id'                    => 'nullable|integer',
            'items.*.description'           => 'required|string|max:500',
            'items.*.technical_specifications' => 'nullable|string|max:2000',
            'items.*.quantity'              => 'required|numeric|min:0.01|decimal:0,2',
            'items.*.unit'                  => 'nullable|string|max:50',
            'items.*.ehs_requirements'      => 'nullable|in:SDS,No EHS Required',
            'items.*.required_by_date'      => 'nullable|date',
        ]);

        $this->validateMaterialCategories($v, $request);
        if ($v->fails()) {
            return response()->json(['success' => false, 'errors' => $v->errors()], 422);
        }

        return DB::transaction(function () use ($prf, $v) {
            $lockedPrf = Prf::query()->lockForUpdate()->findOrFail($prf->id);
            $user = auth()->user();
            if (!$this->userCanModify($user, $lockedPrf)) {
                return response()->json([
                    'success' => false,
                    'message' => 'This purchase request can no longer be edited',
                ], 403);
            }

            $data = $v->validated();
            $before = $this->prfSnapshot($lockedPrf);
            $lockedPrf->update([
                'date'              => $data['date'] ?? $lockedPrf->date,
                'delivery_location' => $data['delivery_location'] ?? null,
                'delivery_contact'  => $data['delivery_contact'] ?? null,
                'requester_phone'   => $data['requester_phone'] ?? null,
                'requester_email'   => $data['requester_email'] ?? auth()->user()->company_email,
                'material_category' => $data['material_category'] ?? [],
                'notes'             => $data['notes'] ?? null,
                ...$this->notesImages($data),
            ]);

            $existingItems = $lockedPrf->items()->get()->keyBy('id');
            $keptIds = [];
            foreach ($data['items'] as $i => $row) {
                $itemId = $row['id'] ?? null;
                if ($itemId !== null && !$existingItems->has((int) $itemId)) {
                    throw ValidationException::withMessages(['items' => 'An item does not belong to this PRF.']);
                }
                $item = $itemId !== null ? $existingItems->get((int) $itemId) : null;
                $values = [
                    'sn'                       => $i + 1,
                    'description'              => $row['description'],
                    'technical_specifications' => $row['technical_specifications'] ?? null,
                    'quantity'                 => $row['quantity'],
                    'unit'                     => $row['unit'] ?? 'EA',
                    'ehs_requirements'         => $row['ehs_requirements'] ?? null,
                    'required_by_date'         => $row['required_by_date'] ?? null,
                ];
                if ($item) {
                    if (in_array($item->id, $keptIds, true)) {
                        throw ValidationException::withMessages(['items' => 'The same item was submitted twice.']);
                    }
                    $item->update($values);
                    $keptIds[] = $item->id;
                } else {
                    $keptIds[] = PrfItem::create(['prf_id' => $lockedPrf->id] + $values)->id;
                }
            }

            $removedIds = $existingItems->keys()->diff($keptIds)->values();
            if ($removedIds->isNotEmpty()) {
                $referenced = \App\Models\PurchaseOrderItem::whereIn('prf_item_id', $removedIds)->exists()
                    || \App\Models\ProcurementQuotationItem::whereIn('prf_item_id', $removedIds)->exists();
                if ($referenced) {
                    throw ValidationException::withMessages(['items' => 'An item linked to a quotation or PO cannot be removed.']);
                }
                $lockedPrf->items()->whereIn('id', $removedIds)->delete();
            }

            $lockedPrf->refresh()->load('items');
            $changes = $this->describePrfChanges($before, $this->prfSnapshot($lockedPrf));
            if ($changes !== []) {
                $needsDepotReview = in_array($user->role, ['procurement', 'purchasing'], true)
                    && in_array($lockedPrf->status, ['approved', 'completed', 'closed'], true);
                if ($needsDepotReview) {
                    $fromStatus = $lockedPrf->status;
                    $lockedPrf->update([
                        'status' => 'pending_depot',
                        'reapproval_return_status' => $fromStatus,
                    ]);
                    PrfApproval::create([
                        'prf_id' => $lockedPrf->id,
                        'role' => 'depot_manager',
                        'action' => 'superseded',
                        'approver_id' => $user->id,
                        'comment' => 'Procurement changed the approved PRF.',
                        'acted_at' => now(),
                    ]);
                    $changes['fields']['status'] = ['from' => $fromStatus, 'to' => 'pending_depot'];
                }
                PrfActivity::create([
                    'prf_id' => $lockedPrf->id,
                    'actor_id' => $user->id,
                    'action' => 'updated',
                    'changes' => $changes,
                ]);
                if ($needsDepotReview) {
                    Notification::resolveFor('prf_id', $lockedPrf->id);
                    $this->notifyDepotReapproval($lockedPrf, $user);
                } elseif (in_array($user->role, ['procurement', 'purchasing'], true)) {
                    $this->notifyDepotReapproval($lockedPrf, $user);
                } elseif ($lockedPrf->requested_by !== $user->id) {
                    Notification::notifyUser(
                        $lockedPrf->requested_by,
                        'prf_updated',
                        "PRF Updated — {$lockedPrf->prf_number}",
                        "{$user->name} updated your purchase request. Open it to review the changes.",
                        ['prf_id' => $lockedPrf->id, 'path' => "/purchase-request/{$lockedPrf->id}"],
                        true
                    );
                }
            }

            return response()->json([
                'success' => true,
                'message' => 'Purchase request updated',
                'data' => $lockedPrf->fresh(['requester', 'items', 'approvals.approver', 'activities.actor']),
            ]);
        });
    }

    public function updateEhsRequirements(Request $request, Prf $prf): JsonResponse
    {
        $validated = $request->validate([
            'items' => ['required', 'array', 'min:1'],
            'items.*.id' => ['required', 'integer'],
            'items.*.ehs_requirements' => ['required', Rule::in(['SDS', 'No EHS Required'])],
        ]);

        return DB::transaction(function () use ($prf, $validated) {
            $lockedPrf = Prf::query()->lockForUpdate()->findOrFail($prf->id);
            $user = auth()->user();
            $canEditSafety = $lockedPrf->status === 'pending_ehs'
                && ($user->isAdmin() || $user->hasPermission('prf.approve_ehs'));

            if (!$canEditSafety) {
                return response()->json([
                    'success' => false,
                    'message' => 'Safety requirements can only be edited by EHS during the EHS review stage',
                ], 403);
            }

            $before = $this->prfSnapshot($lockedPrf);
            $items = $lockedPrf->items()->lockForUpdate()->get()->keyBy('id');
            foreach ($validated['items'] as $row) {
                $item = $items->get($row['id']);
                if (!$item) {
                    return response()->json([
                        'success' => false,
                        'message' => 'One or more items do not belong to this purchase request',
                    ], 422);
                }
                $item->update(['ehs_requirements' => $row['ehs_requirements']]);
            }

            $lockedPrf->refresh()->load('items');
            $changes = $this->describePrfChanges($before, $this->prfSnapshot($lockedPrf));
            if ($changes !== []) {
                PrfActivity::create([
                    'prf_id' => $lockedPrf->id,
                    'actor_id' => $user->id,
                    'action' => 'safety_updated',
                    'changes' => $changes,
                ]);
                if ($lockedPrf->requested_by !== $user->id) {
                    Notification::notifyUser(
                        $lockedPrf->requested_by,
                        'prf_updated',
                        "PRF Safety Updated — {$lockedPrf->prf_number}",
                        "{$user->name} updated the safety requirements on your purchase request.",
                        ['prf_id' => $lockedPrf->id, 'path' => "/purchase-request/{$lockedPrf->id}"],
                        true
                    );
                }
            }

            return response()->json([
                'success' => true,
                'message' => 'Safety requirements updated',
                'data' => $lockedPrf->fresh(['requester', 'items', 'approvals.approver', 'activities.actor']),
            ]);
        });
    }

    public function destroy(Prf $prf): JsonResponse
    {
        $user = auth()->user();
        if (!$user->isAdmin()) {
            return response()->json(['success' => false, 'message' => 'Only Admin can delete an approved PRF'], 403);
        }

        return DB::transaction(function () use ($prf, $user) {
            $lockedPrf = Prf::query()->lockForUpdate()->findOrFail($prf->id);
            if ($lockedPrf->status !== 'approved') {
                return response()->json(['success' => false, 'message' => 'Only a fully approved PRF can be deleted'], 422);
            }
            if ($lockedPrf->purchaseOrders()->exists()) {
                return response()->json(['success' => false, 'message' => 'This PRF is linked to a PO and cannot be deleted'], 422);
            }

            $releasedNumber = $lockedPrf->prf_number;
            $lockedPrf->update([
                'deleted_prf_number' => $releasedNumber,
                'deleted_by' => $user->id,
                'prf_number' => "DELETED-{$lockedPrf->id}-{$releasedNumber}",
            ]);
            $lockedPrf->delete();
            $this->closePrfTrackingGap($releasedNumber, $lockedPrf->id);
            Notification::resolveFor('prf_id', $lockedPrf->id);

            return response()->json(['success' => true, 'message' => 'Purchase request deleted and tracking numbers reordered']);
        });
    }

    /** Roles that move an approved PRF on to Completed and then Closed. */
    private const COMPLETE_ROLES = ['admin', 'depot_manager', 'procurement'];

    // Completed / Closed follow the POs and IGIs by themselves (2026-12-27).
    // The manual buttons are back for now (2026-12-28), to finish the PRFs
    // from before that; PrfProgress never moves a manual mark backwards.
    public function complete(Prf $prf): JsonResponse
    {
        return $this->changeCompletion($prf, ['approved' => 'completed'], 'This PRF must be fully approved before it can be completed');
    }

    public function close(Prf $prf): JsonResponse
    {
        return $this->changeCompletion($prf, ['completed' => 'closed'], 'Only a completed PRF can be closed');
    }

    /** @param array<string,string> $moves current status => new status */
    private function changeCompletion(Prf $prf, array $moves, string $wrongStatus): JsonResponse
    {
        $user = auth()->user();
        abort_unless(in_array($user->role, self::COMPLETE_ROLES, true), 403, 'Only Procurement, the Depot Manager or an Admin can change this.');

        [$lockedPrf, $to, $forward] = DB::transaction(function () use ($prf, $user, $moves, $wrongStatus) {
            $lockedPrf = Prf::query()->lockForUpdate()->findOrFail($prf->id);
            $from = $lockedPrf->status;
            if (!isset($moves[$from])) {
                throw ValidationException::withMessages(['status' => $wrongStatus]);
            }
            $to = $moves[$from];
            $forward = (['approved' => 'completed', 'completed' => 'closed'][$from] ?? null) === $to;

            $fields = ['status' => $to];
            if ($to === 'completed' && $forward) {
                $fields += ['completed_at' => now(), 'completed_by' => $user->id];
            } elseif ($to === 'approved') {
                $fields += ['completed_at' => null, 'completed_by' => null];
            }
            if ($to === 'closed') {
                $fields += ['closed_at' => now(), 'closed_by' => $user->id];
            } elseif ($from === 'closed') {
                $fields += ['closed_at' => null, 'closed_by' => null, 'igi_confirmed_at' => null, 'igi_confirmed_by' => null];
            }
            $lockedPrf->update($fields);

            // No 'reason' here: that is how PrfProgress tells a manual mark.
            PrfActivity::create([
                'prf_id' => $lockedPrf->id,
                'actor_id' => $user->id,
                'action' => $forward ? $to : 'reopened',
                'changes' => ['fields' => ['status' => ['from' => $from, 'to' => $to]]],
            ]);

            return [$lockedPrf, $to, $forward];
        });

        if ($forward && $lockedPrf->requested_by !== $user->id) {
            Notification::notifyUser(
                $lockedPrf->requested_by,
                "prf_{$to}",
                'PRF ' . ucfirst($to) . " — {$lockedPrf->prf_number}",
                "{$user->name} marked your purchase request as {$to}.",
                ['prf_id' => $lockedPrf->id, 'path' => "/purchase-request/{$lockedPrf->id}"],
            );
        }

        return response()->json(['success' => true, 'data' => $lockedPrf->fresh()]);
    }

    public function setIgiConfirmation(Request $request, Prf $prf): JsonResponse
    {
        abort_unless(in_array(auth()->user()->role, ['admin', 'depot_manager', 'procurement', 'purchasing'], true), 403);
        $data = $request->validate(['confirmed' => 'required|boolean']);
        return DB::transaction(function () use ($prf, $data) {
            $locked = Prf::query()->lockForUpdate()->findOrFail($prf->id);
            abort_unless($locked->status === 'closed', 422, 'Only closed PRFs can be marked');
            $locked->update([
                'igi_confirmed_at' => $data['confirmed'] ? now() : null,
                'igi_confirmed_by' => $data['confirmed'] ? auth()->id() : null,
            ]);
            return response()->json(['success' => true, 'data' => $locked->only(['id', 'igi_confirmed_at', 'igi_confirmed_by'])]);
        });
    }

    // POST /procurement/prfs/{prf}/reopen — one step back, for a mistake:
    // Closed → Completed, Completed → Approved
    public function reopen(Prf $prf): JsonResponse
    {
        return $this->changeCompletion($prf, ['closed' => 'completed', 'completed' => 'approved'], 'Only a completed or closed PRF can be reopened');
    }

    public function cancel(Prf $prf): JsonResponse
    {
        return DB::transaction(function () use ($prf) {
            $lockedPrf = Prf::query()->lockForUpdate()->findOrFail($prf->id);
            if (!$this->requesterCanModify($lockedPrf)) {
                return response()->json([
                    'success' => false,
                    'message' => 'This purchase request can no longer be cancelled',
                ], 403);
            }

            $voidNumber = !$lockedPrf->prf_number ? null : (str_ends_with($lockedPrf->prf_number, '-VOID')
                ? $lockedPrf->prf_number
                : $lockedPrf->prf_number . '-VOID');
            $lockedPrf->update(['status' => 'cancelled', 'prf_number' => $voidNumber]);
            $this->closePrfTrackingGap($lockedPrf->prf_number, $lockedPrf->id);
            Notification::resolveFor('prf_id', $lockedPrf->id);

            return response()->json([
                'success' => true,
                'message' => 'Purchase request cancelled',
                'data' => $lockedPrf->fresh(['requester', 'items', 'approvals.approver']),
            ]);
        });
    }

    // ─────────────────────────────────────────────────────────────
    //  APPROVE
    // ─────────────────────────────────────────────────────────────
    public function approve(Request $request, Prf $prf): JsonResponse
    {
        $user = auth()->user();

        $v = Validator::make($request->all(), [
            'comment' => 'nullable|string|max:1000',
        ]);
        if ($v->fails()) {
            return response()->json(['success' => false, 'errors' => $v->errors()], 422);
        }

        return DB::transaction(function () use ($prf, $user, $request) {
            $lockedPrf = Prf::query()->lockForUpdate()->findOrFail($prf->id);
            $stage = self::PIPELINE[$lockedPrf->status] ?? null;

            if (!$stage) {
                return response()->json([
                    'success' => false,
                    'message' => 'This PRF is not awaiting approval',
                ], 422);
            }

            // The Depot Manager's approval is final at any stage: the approvers who
            // have not acted yet count as approved, with a note that says so (2026-12-31).
            $comment = $request->input('comment');
            $skipped = [];
            if ($lockedPrf->status !== 'pending_depot' && $this->canApproveEarly($user)) {
                $labels = [];
                while ($lockedPrf->status !== 'pending_depot') {
                    PrfApproval::create([
                        'prf_id'      => $lockedPrf->id,
                        'role'        => $stage['role'],
                        'action'      => 'approved',
                        'on_behalf'   => true,
                        'approver_id' => $user->id,
                        'acted_at'    => now(),
                    ]);
                    $labels[] = $stage['label'];
                    $skipped[] = $stage;
                    $lockedPrf->status = $stage['next'];
                    $stage = self::PIPELINE[$lockedPrf->status];
                }
                $comment = trim($comment . "\nThis request was approved by the Depot Manager before the approval of: "
                    . implode(', ', $labels) . '.');
            }

            if (!$this->userCanActInStage($user, $stage)) {
                return response()->json([
                    'success' => false,
                    'message' => "Only {$stage['label']} can approve at this stage",
                ], 403);
            }

            PrfApproval::create([
                'prf_id'      => $lockedPrf->id,
                'role'        => $stage['role'],
                'action'      => 'approved',
                'approver_id' => $user->id,
                'comment'     => $comment,
                'acted_at'    => now(),
            ]);

            $nextStatus = $stage['next'];
            if ($lockedPrf->status === 'pending_depot' && $lockedPrf->reapproval_return_status) {
                $nextStatus = $lockedPrf->reapproval_return_status;
            }
            $changes = ['status' => $nextStatus, 'reapproval_return_status' => null];
            if ($lockedPrf->status === 'pending_depot' && !$lockedPrf->prf_number) {
                $changes['prf_number'] = Prf::generateNumber($lockedPrf->date?->year ?? now()->year);
            }
            $lockedPrf->update($changes);

            // Clear this stage's "awaiting approval" alerts, then hand over.
            Notification::resolveFor('prf_id', $lockedPrf->id);
            $this->notifySkippedApprovers($lockedPrf, $skipped, $user);
            if (in_array($nextStatus, ['approved', 'completed', 'closed'], true)) {
                $this->notifyRequesterFinalApproved($lockedPrf, $user);
            } else {
                $this->notifyStageApprovers($lockedPrf, $nextStatus);
            }

            return response()->json([
                'success' => true,
                'message' => 'Approved',
                'data'    => $lockedPrf->fresh(['requester', 'items', 'approvals.approver']),
            ]);
        });
    }

    // ─────────────────────────────────────────────────────────────
    //  REJECT
    // ─────────────────────────────────────────────────────────────
    public function reject(Request $request, Prf $prf): JsonResponse
    {
        $user = auth()->user();

        $v = Validator::make($request->all(), [
            'comment' => 'required|string|max:1000',
        ]);
        if ($v->fails()) {
            return response()->json(['success' => false, 'errors' => $v->errors()], 422);
        }

        return DB::transaction(function () use ($prf, $user, $request) {
            $lockedPrf = Prf::query()->lockForUpdate()->findOrFail($prf->id);
            $stage = self::PIPELINE[$lockedPrf->status] ?? null;

            if (!$stage) {
                return response()->json([
                    'success' => false,
                    'message' => 'This PRF cannot be rejected at its current state',
                ], 422);
            }

            if (!$this->userCanActInStage($user, $stage)) {
                return response()->json([
                    'success' => false,
                    'message' => "Only {$stage['label']} can reject at this stage",
                ], 403);
            }

            PrfApproval::create([
                'prf_id'      => $lockedPrf->id,
                'role'        => $stage['role'],
                'action'      => 'rejected',
                'approver_id' => $user->id,
                'comment'     => $request->input('comment'),
                'acted_at'    => now(),
            ]);

            // Void the number so the next PRF can reuse it
            $originalNumber = $lockedPrf->prf_number;
            $voidNumber = !$originalNumber ? null : (str_ends_with($originalNumber, '-VOID') ? $originalNumber : $originalNumber . '-VOID');

            $lockedPrf->update(['status' => 'rejected', 'prf_number' => $voidNumber]);
            $this->closePrfTrackingGap($originalNumber, $lockedPrf->id);

            Notification::resolveFor('prf_id', $lockedPrf->id);
            if ($lockedPrf->requested_by) {
                Notification::notifyUser(
                    $lockedPrf->requested_by,
                    'prf_rejected',
                    "PRF Rejected — {$originalNumber}",
                    "Your PRF was rejected by {$user->name} ({$stage['label']}): {$request->input('comment')}",
                    ['prf_id' => $lockedPrf->id],
                    true
                );
            }

            return response()->json([
                'success' => true,
                'message' => 'Rejected',
                'data'    => $lockedPrf->fresh(['requester', 'items', 'approvals.approver']),
            ]);
        });
    }

    // ─────────────────────────────────────────────────────────────
    //  RESCHEDULE — not now: the approver suggests a later date and the
    //  requester submits the PRF again on the date they choose.
    // ─────────────────────────────────────────────────────────────
    public function reschedule(Request $request, Prf $prf): JsonResponse
    {
        $user = auth()->user();

        $v = Validator::make($request->all(), [
            'date'    => 'required|date|after:today',
            'comment' => 'nullable|string|max:1000',
        ], [
            'date.after' => 'The suggested date must be after today',
        ]);
        if ($v->fails()) {
            return response()->json(['success' => false, 'errors' => $v->errors()], 422);
        }

        return DB::transaction(function () use ($prf, $user, $request) {
            $lockedPrf = Prf::query()->lockForUpdate()->findOrFail($prf->id);
            $stage = self::PIPELINE[$lockedPrf->status] ?? null;

            if (!$stage) {
                return response()->json([
                    'success' => false,
                    'message' => 'This PRF cannot be rescheduled at its current state',
                ], 422);
            }

            if (!$this->userCanActInStage($user, $stage)) {
                return response()->json([
                    'success' => false,
                    'message' => "Only {$stage['label']} can reschedule at this stage",
                ], 403);
            }

            $date = date('Y-m-d', strtotime($request->input('date')));
            $reason = trim((string) $request->input('comment')) ?: null;

            PrfApproval::create([
                'prf_id'      => $lockedPrf->id,
                'role'        => $stage['role'],
                'action'      => 'rescheduled',
                'approver_id' => $user->id,
                'comment'     => 'Reschedule to ' . date('d M Y', strtotime($date)) . ($reason ? ": {$reason}" : ''),
                'acted_at'    => now(),
            ]);

            // Like a rejection, the number is released: the PRF submitted
            // again later takes a new number in its turn.
            $originalNumber = $lockedPrf->prf_number;
            $voidNumber = !$originalNumber ? null : (str_ends_with($originalNumber, '-VOID') ? $originalNumber : $originalNumber . '-VOID');

            $lockedPrf->update([
                'status'            => 'rescheduled',
                'prf_number'        => $voidNumber,
                'reschedule_date'   => $date,
                'reschedule_reason' => $reason,
                'rescheduled_by'    => $user->id,
                'rescheduled_at'    => now(),
            ]);
            $this->closePrfTrackingGap($originalNumber, $lockedPrf->id);

            Notification::resolveFor('prf_id', $lockedPrf->id);
            if ($lockedPrf->requested_by) {
                Notification::notifyUser(
                    $lockedPrf->requested_by,
                    'prf_rescheduled',
                    "PRF Rescheduled — {$originalNumber}",
                    "{$user->name} ({$stage['label']}) asked you to submit this PRF again on another date. Suggested date: "
                        . date('d M Y', strtotime($date)) . ($reason ? ". Reason: {$reason}" : ''),
                    ['prf_id' => $lockedPrf->id, 'path' => "/purchase-request/{$lockedPrf->id}"],
                    true
                );
            }

            return response()->json([
                'success' => true,
                'message' => 'Rescheduled',
                'data'    => $lockedPrf->fresh(['requester', 'items', 'approvals.approver']),
            ]);
        });
    }

    // ─────────────────────────────────────────────────────────────
    //  UPDATE TRACKING NO  (procurement / admin only)
    // ─────────────────────────────────────────────────────────────
    public function updateTrackingNo(Request $request, Prf $prf): JsonResponse
    {
        abort_unless(in_array($prf->status, ['approved', 'completed', 'closed'], true), 422, 'Tracking requires Depot approval');
        $user = auth()->user();
        if (!$this->canNumberRequests($user)) {
            return response()->json(['success' => false, 'message' => 'Only Procurement can edit the tracking number'], 403);
        }

        $v = Validator::make($request->all(), [
            'prf_number' => 'required|string|max:64',
        ]);
        if ($v->fails()) {
            return response()->json(['success' => false, 'errors' => $v->errors()], 422);
        }

        $year = (int) ($prf->date?->format('Y') ?: now()->year);
        $input = $this->normalizeTrackingNumber((string) $request->input('prf_number'), $year);

        if (Prf::where('prf_number', $input)->where('id', '!=', $prf->id)->exists()) {
            return response()->json(['success' => false, 'message' => 'This PRF number is already in use'], 422);
        }

        $prf->update(['prf_number' => $input]);

        return response()->json(['success' => true, 'message' => 'PRF number updated', 'data' => $prf->fresh(['requester', 'items', 'approvals.approver'])]);
    }

    private function canNumberRequests(User $user): bool
    {
        return $user->isAdmin() || in_array($user->role, ['depot_manager', 'procurement', 'purchasing'], true);
    }

    private function normalizeTrackingNumber(string $input, int $year): string
    {
        $input = trim($input);
        if (ctype_digit($input)) {
            $input = TrackingNumber::format('PRF', (int) $input, $year);
        } elseif (($parts = TrackingNumber::parse($input)) && $parts['type'] === 'PRF' && $parts['suffix'] === '') {
            $input = TrackingNumber::normalize($input);
        } else {
            throw \Illuminate\Validation\ValidationException::withMessages(['prf_number' => 'Enter a sequence number such as 123 or a full PRF number']);
        }

        return $input;
    }

    // ─────────────────────────────────────────────────────────────
    //  Internal helpers
    // ─────────────────────────────────────────────────────────────
    private function canApproveEarly(User $user): bool
    {
        return $user->role === 'depot_manager' && $user->hasPermission('prf.approve_depot');
    }

    private function userCanActInStage(User $user, array $stage): bool
    {
        if ($user->isAdmin()) return true;
        return !empty($stage['permission']) && $user->hasPermission($stage['permission']);
    }

    private function validateMaterialCategories($validator, Request $request): void
    {
        $validator->after(function ($validator) use ($request) {
            $categories = $request->input('material_category');
            if (!is_array($categories)) return;
            if (in_array('Others', $categories, true)) {
                $validator->errors()->add('material_category', 'Enter a custom category name instead of Others.');
            }
            $custom = array_filter($categories, fn ($category) => is_string($category)
                && !in_array($category, self::MATERIAL_CATEGORIES, true));
            if (count(array_filter($categories, fn ($category) => is_string($category) && trim($category) === '')) > 0) {
                $validator->errors()->add('material_category', 'Category names cannot be blank.');
            }
            if (count($custom) > 1 || count($categories) !== count(array_unique(array_filter($categories, 'is_string')))) {
                $validator->errors()->add('material_category', 'Select standard categories and at most one custom category, without duplicates.');
            }
        });
    }

    private function requesterCanModify(Prf $prf): bool
    {
        return $prf->requested_by === auth()->id()
            && $prf->status === 'pending_material'
            && !$prf->approvals()->exists();
    }

    private function userCanModify(User $user, Prf $prf): bool
    {
        if ($this->requesterCanModify($prf)) {
            return true;
        }

        // Procurement and the Depot Manager can edit at every stage (decision of 2026-12-28).
        if (in_array($user->role, ['procurement', 'purchasing', 'depot_manager'], true)) {
            return !in_array($prf->status, ['rejected', 'cancelled', 'rescheduled'], true);
        }

        if ($user->isAdmin()) {
            return in_array($prf->status, ['pending_material', 'pending_procurement', 'pending_ehs', 'pending_depot'], true);
        }

        return match ($prf->status) {
            'pending_material' => $user->hasPermission('prf.approve_material'),
            'pending_procurement' => $user->hasPermission('prf.approve_procurement'),
            'pending_depot' => $user->hasPermission('prf.approve_depot'),
            default => false,
        };
    }

    /**
     * The note images sent with a PRF. Older screens send a single
     * notes_image; notes_image keeps the first image for anything reading it.
     */
    private function notesImages(array $data): array
    {
        $images = array_key_exists('notes_images', $data)
            ? array_values(array_filter($data['notes_images'] ?? []))
            : array_values(array_filter([$data['notes_image'] ?? null]));

        return ['notes_images' => $images ?: null, 'notes_image' => $images[0] ?? null];
    }

    private function prfSnapshot(Prf $prf): array
    {
        $prf->loadMissing('items');

        return [
            'date' => optional($prf->date)->format('Y-m-d'),
            'delivery_location' => $prf->delivery_location,
            'delivery_contact' => $prf->delivery_contact,
            'requester_phone' => $prf->requester_phone,
            'requester_email' => $prf->requester_email,
            'material_category' => $prf->material_category ?? [],
            'notes' => $prf->notes,
            'items' => $prf->items->map(fn (PrfItem $item) => [
                'description' => $item->description,
                'quantity' => (float) $item->quantity,
                'unit' => $item->unit,
                'technical_specifications' => $item->technical_specifications,
                'ehs_requirements' => $item->ehs_requirements,
                'required_by_date' => optional($item->required_by_date)->format('Y-m-d'),
            ])->values()->all(),
        ];
    }

    private function describePrfChanges(array $before, array $after): array
    {
        $changes = [];
        foreach (['date', 'delivery_location', 'delivery_contact', 'requester_phone', 'requester_email', 'material_category', 'notes'] as $field) {
            if (($before[$field] ?? null) !== ($after[$field] ?? null)) {
                $changes['fields'][$field] = ['from' => $before[$field] ?? null, 'to' => $after[$field] ?? null];
            }
        }

        $beforeItems = collect($before['items'] ?? []);
        $afterItems = collect($after['items'] ?? []);
        $removed = $beforeItems->filter(fn ($item) => !$afterItems->contains(fn ($new) => $new['description'] === $item['description']))->values();
        $added = $afterItems->filter(fn ($item) => !$beforeItems->contains(fn ($old) => $old['description'] === $item['description']))->values();
        $quantityChanges = $afterItems->map(function ($item) use ($beforeItems) {
            $old = $beforeItems->firstWhere('description', $item['description']);
            if (!$old || (float) $old['quantity'] === (float) $item['quantity']) return null;
            return ['description' => $item['description'], 'from' => $old['quantity'], 'to' => $item['quantity']];
        })->filter()->values();
        $itemDetailChanges = $afterItems->map(function ($item) use ($beforeItems) {
            $old = $beforeItems->firstWhere('description', $item['description']);
            if (!$old) return null;
            $changed = collect(['unit', 'technical_specifications', 'ehs_requirements', 'required_by_date'])
                ->contains(fn ($field) => ($old[$field] ?? null) !== ($item[$field] ?? null));
            return $changed ? ['description' => $item['description']] : null;
        })->filter()->values();

        if ($removed->isNotEmpty()) $changes['removed_items'] = $removed->all();
        if ($added->isNotEmpty()) $changes['added_items'] = $added->all();
        if ($quantityChanges->isNotEmpty()) $changes['quantity_changes'] = $quantityChanges->all();
        if ($itemDetailChanges->isNotEmpty()) $changes['updated_items'] = $itemDetailChanges->all();

        return $changes;
    }

    private function closePrfTrackingGap(?string $released, int $excludedId): void
    {
        $parts = TrackingNumber::parse($released);
        if (!$parts) return;

        $year = $parts['year'];
        $releasedSequence = $parts['sequence'];
        $later = Prf::query()
            ->where('id', '!=', $excludedId)
            ->where('prf_number', 'like', "PRF-EG1-%-{$year}")
            ->lockForUpdate()
            ->get(['id', 'prf_number'])
            ->map(function (Prf $candidate) {
                $own = TrackingNumber::parse($candidate->prf_number);
                return $own ? ['id' => $candidate->id, 'sequence' => $own['sequence']] : null;
            })
            ->filter(fn ($candidate) => $candidate !== null && $candidate['sequence'] > $releasedSequence)
            ->sortBy('sequence')
            ->values();

        foreach ($later as $candidate) {
            DB::table('prfs')->where('id', $candidate['id'])->update(['prf_number' => "__PRF_SHIFT__{$candidate['id']}"]);
        }
        foreach ($later as $candidate) {
            DB::table('prfs')->where('id', $candidate['id'])->update([
                'prf_number' => TrackingNumber::format('PRF', $candidate['sequence'] - 1, $year),
            ]);
        }
    }

    /** Tell the approvers whose turn the Depot Manager's early approval covered. */
    private function notifySkippedApprovers(Prf $prf, array $stages, User $by): void
    {
        foreach ($stages as $stage) {
            User::where('is_active', true)->where('role', '!=', 'admin')->whereKeyNot($by->id)
                ->whereIn('role', DB::table('role_permissions')->where('permission_key', $stage['permission'])->select('role'))
                ->pluck('id')->each(fn ($id) => Notification::notifyUser(
                    $id,
                    'prf_approved_early',
                    "PRF approved before your review — {$prf->prf_number}",
                    "{$by->name} (Depot Manager) approved this PRF before the {$stage['label']} approval. "
                        . 'Your approval is recorded as "Approved by Depot Manager", without your signature. Please review the request.',
                    ['prf_id' => $prf->id, 'path' => "/purchase-request/{$prf->id}"],
                    true,
                    ['priority' => 'warn']
                ));
        }
    }

    private function notifyStageApprovers(Prf $prf, string $stageStatus): void
    {
        $stage = self::PIPELINE[$stageStatus] ?? null;
        if (!$stage) return;

        $permittedRoles = DB::table('role_permissions')
            ->where('permission_key', $stage['permission'])
            ->pluck('role');

        $approvers = User::query()
            ->where('is_active', true)
            ->where('role', '!=', 'admin')
            ->whereIn('role', $permittedRoles)
            ->get();

        if ($approvers->isEmpty()) {
            $approvers = User::where('role', 'admin')->where('is_active', true)->get();
        }

        $title = "New PRF — Awaiting your approval ({$stage['label']})";
        $body  = "{$prf->requester?->name} submitted PRF {$prf->prf_number}. Awaiting your approval.";

        foreach ($approvers as $approver) {
            Notification::notifyUser(
                $approver->id,
                'prf_pending',
                $title,
                $body,
                ['prf_id' => $prf->id],
                true
            );

            // Best-effort email — don't fail the request if mail isn't configured
            if ($approver->email) {
                try {
                    Mail::to($approver->email)->send(new PrfApprovalRequested($prf, $stage['label']));
                } catch (\Throwable $e) {
                    Log::warning("PRF mail to {$approver->email} failed: " . $e->getMessage());
                }
            }
        }
    }

    private function notifyDepotReapproval(Prf $prf, User $editor): void
    {
        $message = $prf->status === 'pending_depot'
            ? "{$editor->name} changed this PRF. Please review and approve it again."
            : "{$editor->name} changed this PRF. It will reach you after the current approval stages.";
        User::where('role', 'depot_manager')->where('is_active', true)->pluck('id')->each(
            fn ($id) => Notification::notifyUser(
                $id,
                'prf_pending',
                "PRF changed — {$prf->prf_number}",
                $message,
                ['prf_id' => $prf->id, 'path' => "/purchase-request/{$prf->id}"],
                true
            )
        );
    }

    private function notifyFutureStageApprovers(Prf $prf): void
    {
        foreach (['pending_procurement', 'pending_ehs', 'pending_depot'] as $stageStatus) {
            $stage = self::PIPELINE[$stageStatus];
            $permittedRoles = DB::table('role_permissions')
                ->where('permission_key', $stage['permission'])
                ->pluck('role');

            $observers = User::query()
                ->where('is_active', true)
                ->where('role', '!=', 'admin')
                ->where(function ($query) use ($stage, $permittedRoles) {
                    $query->where('role', $stage['role'])
                        ->orWhereIn('role', $permittedRoles);
                })
                ->get();

            foreach ($observers as $observer) {
                Notification::notifyUser(
                    $observer->id,
                    'prf_submitted',
                    "New PRF submitted — {$prf->prf_number}",
                    "A new PRF was submitted by {$prf->requester?->name}. It is currently waiting for Material Controller approval; your {$stage['label']} approval will become available when the previous stages are complete.",
                    ['prf_id' => $prf->id, 'path' => "/purchase-request/{$prf->id}"],
                    // Desktop pop-up for Procurement only; EHS and the depot see it in the bell
                    $stageStatus === 'pending_procurement'
                );
            }
        }
    }

    private function notifyRequesterFinalApproved(Prf $prf, User $by): void
    {
        if (!$prf->requested_by) return;
        Notification::notifyUser(
            $prf->requested_by,
            'prf_approved',
            "PRF Fully Approved — {$prf->prf_number}",
            "Your PRF was fully approved by {$by->name}. It is ready to print.",
            ['prf_id' => $prf->id],
            true
        );
    }
}
