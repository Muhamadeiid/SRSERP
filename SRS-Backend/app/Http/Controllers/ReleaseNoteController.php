<?php

namespace App\Http\Controllers;

use App\Models\Employee;
use App\Models\InventoryItem;
use App\Models\Notification;
use App\Models\User;
use App\Models\ReleaseNote;
use App\Models\ReleaseNoteBatch;
use App\Models\ReleaseNoteActivity;
use App\Models\ReleaseNoteItem;
use App\Models\ReleaseNoteReceiver;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\ValidationException;

/**
 * Release Note (SRS-INV-P01-F06).
 *
 *   1. REQUEST  The engineer raises the note: items (picked from the items
 *               list or typed), quantity, unit and the receiver of each item.
 *               Their name and e-signature go on the note straight away.
 *               Status: pending. They can edit it until it is approved.
 *   2. APPROVE  The Material Controller (or admin / depot manager) approves
 *               — their name and e-signature go in the Inventory
 *               Responsibility row — or rejects it. Status: approved.
 *   3. ISSUE    The store issues the parts and marks the note released.
 *               When the Material Controller is away the store may issue
 *               before the approval so work does not stop; the approval is
 *               then given afterwards on the released note.
 *   4. ADD      Once approved, more items can be added to the same note as an
 *               addition (batch) with its own approval and issue.
 *   5. CLOSE    When the train leaves, the visit is closed and locked.
 *
 * Every edit and step is written to release_note_activities so everyone
 * viewing the note sees who did what and when. The Word file can be
 * downloaded at any stage and shows the signatures given so far.
 */
class ReleaseNoteController extends Controller
{
    private const RELATIONS = [
        'creator:id,name,role,e_signature',
        'approver:id,name,e_signature',
        'releaser:id,name',
        'requestedBy:id,name,position,e_signature',
        'inventorySpecialist:id,name,position,e_signature',
        'items',
        'items.receiver:id,name,position',
        'batches.items',
        'batches.approver:id,name',
        'activities.user:id,name,role',
    ];

    /** The list: the same people without their signature images. */
    private static function listRelations(): array
    {
        return array_map(fn (string $relation) => str_replace(',e_signature', '', $relation), self::RELATIONS);
    }

    /**
     * Approves, signs, edits any note. Admin, depot manager, the Material
     * Controller role, and the Material Controller employee's user account.
     */
    private function canFulfil($user): bool
    {
        if (in_array(strtolower((string) $user->role), ['admin', 'depot_manager', 'material_controller'], true)) {
            return true;
        }

        $specialist = self::resolveInventorySpecialist();

        return $specialist && (int) $specialist->user_id === (int) $user->id;
    }

    /**
     * Prepares the note — edits items, marks it ready for approval. Store
     * staff (Material Controller's team) plus everyone who can fulfil.
     * Store staff can never approve or sign; that stays with canFulfil.
     */
    private function canPrepare($user): bool
    {
        return $this->canFulfil($user)
            || strtolower((string) $user->role) === 'store_staff';
    }

    /** Sees every note read-only. Store staff and everyone above. */
    private function canViewAll($user): bool
    {
        return $this->canPrepare($user);
    }

    public function index(Request $request): JsonResponse
    {
        $user  = auth()->user();
        $query = ReleaseNote::with(self::listRelations())->orderByDesc('id');

        // Overview for the store team; engineers only see the ones they raised.
        if ($request->boolean('mine')) {
            $query->where('created_by', $user->id);
        } elseif (!$this->canViewAll($user) && $user->isHmSupervisor()) {
            $query->whereIn('created_by', $user->visibleHmRequestUserIds());
        } elseif (!$this->canViewAll($user)) {
            $query->where('created_by', $user->id);
        }

        if ($request->filled('status')) {
            $query->where('status', $request->status);
        }
        if ($request->filled('kind')) {
            $query->where('kind', $request->kind);
        }
        if ($request->filled('search')) {
            $term = '%' . $request->search . '%';
            $query->where(function ($q) use ($term) {
                $q->where('prn_number', 'like', $term)
                  ->orWhere('trainset_asset_name', 'like', $term)
                  ->orWhere('work_order', 'like', $term)
                  ->orWhere('requested_by_name', 'like', $term);
            });
        }

        $perPage = min(200, max(1, (int) $request->input('per_page', 200)));
        $page = max(1, (int) $request->input('page', 1));
        $rows = $query->skip(($page - 1) * $perPage)->take($perPage + 1)->get();

        return response()->json([
            'success'     => true,
            'can_fulfil'  => $this->canFulfil($user),
            'can_prepare' => $this->canPrepare($user),
            'can_view'    => $this->canViewAll($user),
            'can_view_team' => $user->isHmSupervisor(),
            'can_manage_items' => InventoryItemController::canManage($user),
            'data'        => $rows->take($perPage)->values(),
            'has_more'    => $rows->count() > $perPage,
        ]);
    }

    public function show(ReleaseNote $releaseNote): JsonResponse
    {
        $user = auth()->user();

        if (!$this->canViewAll($user) && (int) $releaseNote->created_by !== (int) $user->id
            && !($user->isHmSupervisor() && in_array((int) $releaseNote->created_by, $user->visibleHmRequestUserIds(), true))) {
            return response()->json(['success' => false, 'message' => 'Forbidden'], 403);
        }

        $releaseNote->load(self::RELATIONS);

        return response()->json([
            'success'     => true,
            'can_fulfil'  => $this->canFulfil($user),
            'can_prepare' => $this->canPrepare($user),
            'can_view'    => $this->canViewAll($user),
            'data'        => $releaseNote,
        ]);
    }

    /**
     * Stage 1. The requester supplies item lines only; every identity field is
     * taken from their account so the note cannot be raised in someone's name.
     */
    public function store(Request $request): JsonResponse
    {
        $v = Validator::make($request->all(), $this->requesterRules());

        if ($v->fails()) {
            return response()->json(['success' => false, 'errors' => $v->errors()], 422);
        }

        $this->validateReceivers($v->validated()['items'], $v->validated()['type'] ?? null);

        $user      = auth()->user();
        $requester = Employee::where('user_id', $user->id)->first(['id', 'name', 'position']);

        return DB::transaction(function () use ($v, $user, $requester) {
            $note = ReleaseNote::create([
                'prn_number'               => ReleaseNote::generateNumber(),
                'date'                     => now()->toDateString(),
                'requested_by_employee_id' => $requester?->id,
                'requested_by_name'        => $requester?->name ?? $user->name,
                'requested_by_title'       => $requester?->position,
                'requested_by_date'        => now()->toDateString(),
                'status'                   => 'pending',
                'created_by'               => $user->id,
            ] + $this->requesterAttributes($v->validated()));
            $note->refresh();   // column defaults (kind) in the response

            $no = 0;
            foreach ($v->validated()['items'] as $row) {
                ReleaseNoteItem::create([
                    'release_note_id' => $note->id,
                    'no'              => ++$no,
                    'item_name'       => $row['item_name'],
                    'unit'            => $row['unit'] ?? null,
                    'qty_requested'   => $row['qty_requested'] ?? null,
                    'serial_no'       => $row['serial_no'] ?? null,
                    'code'            => $this->catalogueCode($row),
                ] + $this->receiverAttributes($row));
            }

            $this->log($note, $user, 'created');
            $note->load(self::RELATIONS);

            DB::afterCommit(fn () => $this->notifyApprovers($note, $user));
            DB::afterCommit(fn () => $this->notifyStore($note, $user, 'new'));

            return response()->json([
                'success'     => true,
                'can_fulfil'  => $this->canFulfil($user),
                'can_prepare' => $this->canPrepare($user),
                'data'        => $note,
            ], 201);
        });
    }

    /**
     * Stage 2 and 3. The role decides which fields validate: fulfillers own
     * every field, store staff own the prep set, requesters only their own
     * pending draft. Whatever changes get written to release_note_activities
     * so the requester and everyone else viewing the note see who did what.
     */
    public function update(Request $request, ReleaseNote $releaseNote): JsonResponse
    {
        return DB::transaction(fn () => $this->updateLocked($request, ReleaseNote::whereKey($releaseNote->id)->lockForUpdate()->firstOrFail()));
    }

    private function updateLocked(Request $request, ReleaseNote $releaseNote): JsonResponse
    {
        $user     = auth()->user();
        $fulfils  = $this->canFulfil($user);
        $prepares = $this->canPrepare($user);
        $owns     = $releaseNote->created_by === $user->id;

        $canEdit = $fulfils
            || ($prepares && in_array($releaseNote->status, ['pending', 'approved'], true))
            || ($owns && $this->requesterCanEdit($releaseNote));

        // Once issued, only the approvers still edit (returned quantities);
        // a closed visit is locked for everyone.
        if ($releaseNote->status === 'closed') {
            $canEdit = false;
        }

        if (!$canEdit) {
            return response()->json(['success' => false, 'message' => 'Forbidden'], 403);
        }

        // Statuses move only through the approve / reject / issue actions.
        if ($request->filled('status') && $request->input('status') !== $releaseNote->status) {
            return response()->json(['success' => false, 'message' => 'Use the approve, reject or issue buttons to change the status.'], 403);
        }

        $v = Validator::make($request->all(), $this->rulesFor($fulfils, $prepares));
        if ($v->fails()) {
            return response()->json(['success' => false, 'errors' => $v->errors()], 422);
        }

        $data = $v->validated();
        if ($releaseNote->approved_at && array_key_exists('check_type', $data)
            && $data['check_type'] !== $releaseNote->check_type) {
            return response()->json(['success' => false, 'message' => 'Check type is locked after approval.'], 422);
        }
        if ($releaseNote->approved_at && array_key_exists('items', $data)) {
            // Approved lines cannot be changed or added to. Before the issue the
            // store may still drop a line that is not in stock, so what comes
            // back must be the approved lines in order, possibly fewer.
            $approvedRows = $releaseNote->items()->whereNull('release_note_batch_id')->orderBy('no')->get()->values();
            $submittedRows = collect($data['items'])->filter(fn ($row) => trim((string) ($row['item_name'] ?? '')) !== '')->values();
            $sameLine = fn ($row, $old) => trim($row['item_name']) === trim((string) $old->item_name)
                && (float) ($row['qty_requested'] ?? 0) === (float) ($old->qty_requested ?? 0)
                && ($row['unit'] ?? null) === $old->unit;
            $position = 0;
            $changed = $submittedRows->isEmpty()
                || ($releaseNote->status === 'released' && $submittedRows->count() !== $approvedRows->count());
            foreach ($submittedRows as $row) {
                while ($position < $approvedRows->count() && !$sameLine($row, $approvedRows[$position])) {
                    $position++;
                }
                if ($position++ >= $approvedRows->count()) {
                    $changed = true;
                    break;
                }
            }
            if ($changed) {
                return response()->json(['success' => false, 'message' => 'Approved item lines are locked. Submit new items as an addition batch.'], 422);
            }
        }
        if (array_key_exists('items', $data) || (array_key_exists('type', $data) && $data['type'] !== $releaseNote->type)) {
            $department = array_key_exists('type', $data) ? $data['type'] : $releaseNote->type;
            $this->validateReceivers($data['items'] ?? $releaseNote->items()->get()->toArray(), $department, $releaseNote);
        }

        return DB::transaction(function () use ($releaseNote, $data, $fulfils, $prepares, $user) {
            $before = $this->snapshot($releaseNote);

            if ($fulfils) {
                $releaseNote->update($this->fulfilAttributes($data));
            } elseif ($prepares) {
                $releaseNote->update($this->prepareAttributes($data));
            } else {
                $releaseNote->update($this->requesterAttributes($data));
            }

            if (array_key_exists('items', $data)) {
                $this->syncItems($releaseNote, $data['items'], $fulfils || $prepares);
            }

            $releaseNote->refresh();
            $after = $this->snapshot($releaseNote);

            $this->logDiff($releaseNote, $user, $before, $after);

            $releaseNote->load(self::RELATIONS);

            return response()->json([
                'success'     => true,
                'can_fulfil'  => $fulfils,
                'can_prepare' => $prepares,
                'data'        => $releaseNote,
            ]);
        });
    }

    /**
     * POST /release-notes/{id}/action — one step of the cycle:
     *   approve  Material Controller signs (pending, or already issued)
     *   reject   Material Controller turns it down before it is issued
     *   release  the store issues the parts (pending or approved) — the last step
     *   reopen   rejected → pending
     */
    public function act(Request $request, ReleaseNote $releaseNote): JsonResponse
    {
        $data = $request->validate([
            'action' => 'required|in:approve,reject,release,reopen',
            'remark' => 'nullable|string|max:500',
        ]);
        $user = auth()->user();
        $fulfils = $this->canFulfil($user);
        $prepares = $this->canPrepare($user);

        return DB::transaction(function () use ($data, $releaseNote, $user, $fulfils, $prepares) {
            $note = ReleaseNote::whereKey($releaseNote->id)->lockForUpdate()->firstOrFail();
            $action = $data['action'];
            $remark = trim((string) ($data['remark'] ?? '')) ?: null;
            $from = $note->status;

            $allowed = match ($action) {
                'approve' => $fulfils && $note->approved_at === null && in_array($from, ['pending', 'released'], true),
                'reject'  => $fulfils && in_array($from, ['pending', 'approved'], true),
                'release' => $prepares && in_array($from, ['pending', 'approved'], true),
                'reopen'  => $fulfils && $from === 'rejected',
            };
            if (!$allowed) {
                return response()->json(['success' => false, 'message' => 'This step is not available for this note.'], 403);
            }
            if ($action === 'reject' && !$remark && !$note->store_remark) {
                return response()->json(['success' => false, 'message' => 'Write the reason before rejecting.'], 422);
            }

            if ($action === 'reject' && $note->batches()->where('status', 'released')->exists()) {
                return response()->json(['success' => false, 'message' => 'Items of an addition were already issued on this note, so it cannot be rejected.'], 422);
            }

            $changes = $remark ? ['store_remark' => $remark] : [];
            switch ($action) {
                case 'approve':
                    $specialist = $this->approvingEmployee($user);
                    $changes += [
                        'approved_at'                      => now(),
                        'approved_by'                      => $user->id,
                        'inventory_specialist_employee_id' => $specialist?->id,
                        'inventory_specialist_name'        => $specialist?->name ?? $user->name,
                        'inventory_specialist_title'       => $specialist?->position,
                        'inventory_specialist_date'        => now()->toDateString(),
                        'status'                           => $from === 'pending' ? 'approved' : $from,
                    ];
                    break;
                case 'reject':
                    $changes += ['status' => 'rejected', 'decided_at' => now()] + $this->clearedApproval();
                    // Additions wait with the note: they are decided again
                    // only after the note itself is approved again.
                    $note->batches()->where('status', 'approved')
                        ->update(['status' => 'pending', 'approved_by' => null, 'approved_at' => null]);
                    break;
                case 'release':
                    $changes += ['status' => 'released', 'released_at' => now(), 'released_by' => $user->id];
                    break;
                case 'reopen':
                    $changes += ['status' => 'pending'];
                    break;
            }
            $note->update($changes);

            $kind = ['approve' => 'approved', 'reject' => 'rejected', 'release' => 'released',
                     'reopen' => 'reopened'][$action];
            $this->log($note, $user, $kind, array_filter(['from' => $from, 'to' => $note->status, 'remark' => $remark]));

            DB::afterCommit(fn () => $this->notifyRequester($note, $user, $kind));
            if ($kind === 'approved' && $note->status === 'approved') {
                DB::afterCommit(fn () => $this->notifyStore($note, $user, 'approved'));
            }

            $note->load(self::RELATIONS);

            return response()->json([
                'success'     => true,
                'can_fulfil'  => $fulfils,
                'can_prepare' => $prepares,
                'data'        => $note,
            ]);
        });
    }

    public function destroy(ReleaseNote $releaseNote): JsonResponse
    {
        $user = auth()->user();
        if (!$this->canFulfil($user) && $releaseNote->created_by !== $user->id) {
            return response()->json(['success' => false, 'message' => 'Forbidden'], 403);
        }

        if ($releaseNote->status === 'closed') {
            return response()->json(['success' => false, 'message' => 'A closed release note cannot be deleted.'], 422);
        }

        $releaseNote->delete();

        return response()->json(['success' => true]);
    }

    public function addBatch(Request $request, ReleaseNote $releaseNote): JsonResponse
    {
        $user = auth()->user();
        if ((int) $releaseNote->created_by !== (int) $user->id && !$this->canFulfil($user)) {
            return response()->json(['success' => false, 'message' => 'Forbidden'], 403);
        }
        $data = $request->validate(['items' => 'required|array|min:1', 'type' => 'nullable|in:pm,cm,hm'] + array_intersect_key(
            $this->requesterRules(), array_flip([
                'items.*.item_name', 'items.*.unit', 'items.*.qty_requested', 'items.*.inventory_item_id',
                'items.*.receiver_employee_id', 'items.*.receiver_name', 'items.*.receiver_title', 'items.*.serial_no',
            ])
        ));

        return DB::transaction(function () use ($releaseNote, $data, $user) {
            $note = ReleaseNote::whereKey($releaseNote->id)->lockForUpdate()->firstOrFail();
            if (!in_array($note->status, ['approved', 'released'], true) || !$note->approved_at) {
                return response()->json(['success' => false, 'message' => 'Additional items require an approved, open release note.'], 422);
            }
            // A note raised without a department gets it from the first
            // addition, so a receiver can be chosen.
            if (!$note->type && !empty($data['type'])) {
                $note->update(['type' => $data['type']]);
                $this->log($note, $user, 'edited', ['field' => 'type', 'before' => null, 'after' => $data['type']]);
            }
            $this->validateReceivers($data['items'], $note->type, $note);
            $batch = ReleaseNoteBatch::create([
                'release_note_id' => $note->id,
                'batch_no' => ((int) $note->batches()->max('batch_no')) + 1,
                'status' => 'pending',
                'requested_by' => $user->id,
            ]);
            $nextNo = ((int) $note->items()->max('no')) + 1;
            foreach ($data['items'] as $row) {
                ReleaseNoteItem::create([
                    'release_note_id' => $note->id,
                    'release_note_batch_id' => $batch->id,
                    'no' => $nextNo++,
                    'item_name' => $row['item_name'],
                    'unit' => $row['unit'] ?? null,
                    'qty_requested' => $row['qty_requested'] ?? null,
                    'serial_no' => $row['serial_no'] ?? null,
                    'code' => $this->catalogueCode($row),
                ] + $this->receiverAttributes($row));
            }
            $this->log($note, $user, 'batch_submitted', ['batch_no' => $batch->batch_no, 'items' => count($data['items'])]);
            DB::afterCommit(fn () => $this->notifyBatchParties($note, $batch, $user, 'submitted'));
            return response()->json(['success' => true, 'data' => $note->fresh(self::RELATIONS)], 201);
        });
    }

    public function actOnBatch(Request $request, ReleaseNote $releaseNote, ReleaseNoteBatch $batch): JsonResponse
    {
        $data = $request->validate([
            'action' => 'required|in:approve,reject,release,return',
            'remark' => 'nullable|string|max:500',
            'items' => 'required_if:action,release,return|array',
            'items.*.id' => 'required_with:items|integer',
            'items.*.qty_released' => 'required_if:action,release|numeric|min:0',
            'items.*.qty_returned' => 'required_if:action,return|numeric|min:0',
        ]);
        $user = auth()->user();

        return DB::transaction(function () use ($releaseNote, $batch, $data, $user) {
            $note = ReleaseNote::whereKey($releaseNote->id)->lockForUpdate()->firstOrFail();
            $current = ReleaseNoteBatch::whereKey($batch->id)->lockForUpdate()->firstOrFail();
            if ($current->release_note_id !== $note->id || $note->status === 'closed') {
                return response()->json(['success' => false, 'message' => 'This batch is not open on this note.'], 422);
            }
            if (!in_array($note->status, ['approved', 'released'], true) || !$note->approved_at) {
                return response()->json(['success' => false, 'message' => 'The release note itself must be approved before its additions.'], 422);
            }
            $action = $data['action'];
            if ($action === 'approve' || $action === 'reject') {
                if (!$this->canFulfil($user) || $current->status !== 'pending') {
                    return response()->json(['success' => false, 'message' => 'Only the Material Controller can decide a pending batch.'], 403);
                }
                if ($action === 'reject' && !trim((string) ($data['remark'] ?? ''))) {
                    return response()->json(['success' => false, 'message' => 'A rejection reason is required.'], 422);
                }
                $current->update($action === 'approve'
                    ? ['status' => 'approved', 'approved_by' => $user->id, 'approved_at' => now()]
                    : ['status' => 'rejected', 'rejected_by' => $user->id, 'rejected_at' => now(), 'remark' => $data['remark']]);
            } else {
                if ($action === 'release' && (!$this->canPrepare($user) || $current->status !== 'approved')) {
                    return response()->json(['success' => false, 'message' => 'Only an approved batch can be issued by the store.'], 403);
                }
                if ($action === 'return' && (!$this->canFulfil($user) || $current->status !== 'released')) {
                    return response()->json(['success' => false, 'message' => 'Only the Material Controller can record returns on an issued batch.'], 403);
                }
                $items = $current->items()->get()->keyBy('id');
                if (count($data['items'] ?? []) !== $items->count()
                    || count(array_unique(array_column($data['items'] ?? [], 'id'))) !== $items->count()) {
                    throw ValidationException::withMessages(['items' => 'Provide a quantity for every item in this batch.']);
                }
                foreach ($data['items'] ?? [] as $row) {
                    $item = $items->get((int) $row['id']);
                    if (!$item) throw ValidationException::withMessages(['items' => 'An item does not belong to this batch.']);
                    if ($action === 'return') {
                        if ((float) $row['qty_returned'] > (float) $item->qty_released) {
                            throw ValidationException::withMessages(['items' => "Returned quantity of {$item->item_name} is more than what was issued."]);
                        }
                        if ((float) $row['qty_returned'] !== (float) $item->qty_returned) {
                            $this->log($note, $user, 'edited', ['field' => 'qty_returned', 'before' => $item->qty_returned, 'after' => $row['qty_returned']], $item->no);
                        }
                        $item->update(['qty_returned' => $row['qty_returned'], 'actual_qty' => (float) $item->qty_released - (float) $row['qty_returned']]);
                        continue;
                    }
                    $item->update(['qty_released' => $row['qty_released'], 'qty_returned' => 0, 'actual_qty' => $row['qty_released']]);
                }
                if ($action === 'release') {
                    $current->update(['status' => 'released', 'released_by' => $user->id, 'released_at' => now()]);
                }
            }
            if ($action !== 'return') {
                $this->log($note, $user, ['approve' => 'batch_approved', 'reject' => 'batch_rejected', 'release' => 'batch_released'][$action],
                    array_filter(['batch_no' => $current->batch_no, 'remark' => $action === 'reject' ? $data['remark'] : null]));
                Notification::resolveFor('release_note_batch_id', $current->id);
                DB::afterCommit(fn () => $this->notifyBatchParties($note, $current, $user, $action));
            }
            return response()->json(['success' => true, 'data' => $note->fresh(self::RELATIONS)]);
        });
    }

    public function closeVisit(ReleaseNote $releaseNote): JsonResponse
    {
        $user = auth()->user();
        if ((int) $releaseNote->created_by !== (int) $user->id && !$this->canFulfil($user)) {
            return response()->json(['success' => false, 'message' => 'Forbidden'], 403);
        }
        return DB::transaction(function () use ($releaseNote, $user) {
            $note = ReleaseNote::whereKey($releaseNote->id)->lockForUpdate()->firstOrFail();
            if ($note->status !== 'released' || !$note->approved_at
                || $note->batches()->whereIn('status', ['pending', 'approved'])->exists()) {
                return response()->json(['success' => false, 'message' => 'Issue or reject every batch before closing the visit.'], 422);
            }
            $note->update(['status' => 'closed']);
            $this->log($note, $user, 'closed');
            return response()->json(['success' => true, 'data' => $note->fresh(self::RELATIONS)]);
        });
    }

    private function notifyBatchParties(ReleaseNote $note, ReleaseNoteBatch $batch, User $actor, string $action): void
    {
        try {
            $done = ['submitted' => 'submitted', 'approve' => 'approved', 'reject' => 'rejected', 'release' => 'issued'][$action];
            $title = "Release Note {$note->prn_number} — addition {$batch->batch_no} {$done}";
            $body = "{$actor->name} {$done} addition {$batch->batch_no}"
                . ($action === 'reject' && $batch->remark ? ": {$batch->remark}" : '') . '.';
            if ($action === 'submitted') {
                $ids = User::where('role', 'material_controller')->where('is_active', true)->pluck('id');
                $specialist = self::resolveInventorySpecialist();
                if ($specialist?->user_id) $ids->push($specialist->user_id);
            } else {
                // The engineer hears about every decision, the store about what to issue.
                $ids = collect([$note->created_by, $batch->requested_by])->filter();
                if ($action === 'approve') {
                    $ids = $ids->merge(User::where('role', 'store_staff')->where('is_active', true)->pluck('id'));
                }
            }
            foreach ($ids->unique()->reject(fn ($id) => (int) $id === (int) $actor->id) as $id) {
                Notification::notifyUser((int) $id, "release_note_batch_{$action}", $title, $body,
                    ['release_note_id' => $note->id, 'release_note_batch_id' => $batch->id, 'path' => '/release-notes'], true);
            }
        } catch (\Throwable $e) {
            report($e);
        }
    }

    /**
     * GET /api/release-notes/inventory-specialist
     * The "Inventory Responsibility" signatory is the Material Controller.
     */
    public function inventorySpecialist(): JsonResponse
    {
        return response()->json(['success' => true, 'data' => self::resolveInventorySpecialist()]);
    }

    public static function resolveInventorySpecialist(): ?Employee
    {
        $columns = ['id', 'name', 'position', 'e_signature', 'user_id'];

        $configuredId = config('srs.inventory_specialist_employee_id');
        if ($configuredId) {
            $employee = Employee::find($configuredId, $columns);
            if ($employee) {
                return $employee;
            }
        }

        // The Material Controller is the store owner. Their name and
        // e-signature are stamped on the note when they release it.
        return Employee::active()
            ->whereRaw('LOWER(position) LIKE ?', ['%material controller%'])
            ->orderBy('id')
            ->first($columns);
    }

    // ── Validation ───────────────────────────────────────────────────────────

    private function rulesFor(bool $fulfils, bool $prepares): array
    {
        if ($fulfils) {
            return $this->fulfilRules();
        }
        if ($prepares) {
            return $this->prepareRules();
        }
        return $this->requesterRules();
    }

    /** The requester edits their own note until it is approved or issued. */
    private function requesterCanEdit(ReleaseNote $note): bool
    {
        return $note->status === 'pending' && $note->approved_at === null;
    }

    /** The requester's items plus the job details, which are all optional. */
    private function requesterRules(): array
    {
        return [
            'items'                 => 'required|array|min:1',
            'items.*.item_name'     => 'required|string|max:500',
            'items.*.unit'          => 'nullable|string|max:50',
            'items.*.qty_requested' => 'nullable|numeric|min:0',
            'items.*.inventory_item_id' => 'nullable|integer|exists:inventory_items,id',
            'items.*.code'          => 'nullable|string|max:100',
            'items.*.receiver_employee_id' => 'nullable|exists:employees,id',
            'items.*.receiver_name' => 'nullable|string|max:255',
            'items.*.receiver_title' => 'nullable|string|max:255',
            'items.*.serial_no'     => 'nullable|string|max:255',
            'kind'                  => 'nullable|in:new,rotable',
            'rotable_release'       => 'nullable|in:return,final',
            'trainset_asset_name'   => 'nullable|string|max:255',
            'check_type'           => 'nullable|in:A,B,G',
            'work_order'            => 'nullable|string|max:255',
            'type'                  => 'nullable|in:pm,cm,hm',
            'plan_status'           => 'nullable|in:plan,over_plan',
            'over_plan_reason'      => 'nullable|string|max:500',
        ];
    }

    private function requesterAttributes(array $data): array
    {
        $attributes = [];
        foreach (['kind', 'trainset_asset_name', 'check_type', 'work_order', 'type', 'plan_status', 'over_plan_reason', 'rotable_release'] as $key) {
            if (array_key_exists($key, $data)) {
                $attributes[$key] = $data[$key];
            }
        }
        if (array_key_exists('plan_status', $attributes) && $attributes['plan_status'] !== 'over_plan') {
            $attributes['over_plan_reason'] = null;
        }
        if (array_key_exists('kind', $attributes) && $attributes['kind'] === null) {
            $attributes['kind'] = 'new';
        }

        return $attributes;
    }

    private function fulfilRules(): array
    {
        return $this->itemRules() + [
            'date'                      => 'nullable|date',
            'type'                      => 'nullable|in:pm,cm,hm',
            'plan_status'               => 'nullable|in:plan,over_plan',
            'over_plan_reason'          => 'nullable|string|max:500',
            'rotable_release'           => 'nullable|in:return,final',
            'trainset_asset_name'       => 'nullable|string|max:255',
            'check_type'                => 'nullable|in:A,B,G',
            'work_order'                => 'nullable|string|max:255',
            'inventory_specialist_date' => 'nullable|date',
            'store_remark'              => 'nullable|string|max:500',
        ];
    }

    /** Store staff prep: item edits + header details, no signatory fields. */
    private function prepareRules(): array
    {
        return $this->itemRules() + [
            'date'                => 'nullable|date',
            'trainset_asset_name' => 'nullable|string|max:255',
            'check_type'          => 'nullable|in:A,B,G',
            'work_order'          => 'nullable|string|max:255',
            'type'                => 'nullable|in:pm,cm,hm',
            'plan_status'         => 'nullable|in:plan,over_plan',
            'over_plan_reason'    => 'nullable|string|max:500',
            'rotable_release'     => 'nullable|in:return,final',
            'store_remark'        => 'nullable|string|max:500',
        ];
    }

    private function itemRules(): array
    {
        return [
            'items'                        => 'nullable|array',
            'items.*.item_name'            => 'nullable|string|max:500',
            'items.*.unit'                 => 'nullable|string|max:50',
            'items.*.qty_requested'        => 'nullable|numeric|min:0',
            'items.*.code'                 => 'nullable|string|max:100',
            'items.*.qty_released'         => 'nullable|numeric|min:0',
            'items.*.serial_no'            => 'nullable|string|max:255',
            'items.*.qty_returned'         => 'nullable|numeric|min:0',
            'items.*.actual_qty'           => 'nullable|numeric|min:0',
            'items.*.check_type'           => 'nullable|string|max:100',
            'items.*.receiver_employee_id' => 'nullable|exists:employees,id',
            'items.*.receiver_name'        => 'nullable|string|max:255',
            'items.*.receiver_title'       => 'nullable|string|max:255',
        ];
    }

    // ── Header attribute builders ────────────────────────────────────────────

    private function fulfilAttributes(array $data): array
    {
        $attributes = [];
        foreach (['date', 'type', 'plan_status', 'over_plan_reason', 'rotable_release', 'trainset_asset_name', 'check_type',
                  'work_order', 'inventory_specialist_date', 'store_remark'] as $key) {
            if (array_key_exists($key, $data)) {
                $attributes[$key] = $data[$key];
            }
        }

        return $attributes;
    }

    private function prepareAttributes(array $data): array
    {
        $attributes = [];
        foreach (['date', 'trainset_asset_name', 'check_type', 'work_order', 'type',
                  'plan_status', 'over_plan_reason', 'rotable_release', 'store_remark'] as $key) {
            if (array_key_exists($key, $data)) {
                $attributes[$key] = $data[$key];
            }
        }
        return $attributes;
    }

    // ── Items ────────────────────────────────────────────────────────────────

    /**
     * Replaces the item lines; blank rows from the paper grid are dropped.
     * A requester editing their own pending note only owns the name, unit
     * and requested qty, so anything the store keeper already entered is
     * carried across by row number.
     */
    private function syncItems(ReleaseNote $note, array $rows, bool $storeSide): void
    {
        $existing = $note->items()->whereNull('release_note_batch_id')->get()->keyBy('no');
        $note->items()->whereNull('release_note_batch_id')->delete();

        $no = 0;
        foreach ($rows as $row) {
            if (($row['item_name'] ?? '') === '') {
                continue;
            }

            $previous = $existing->get(++$no);
            $attributes = [
                'release_note_id' => $note->id,
                'no'              => $no,
                'item_name'       => $row['item_name'],
                'unit'            => $row['unit'] ?? null,
                'qty_requested'   => $row['qty_requested'] ?? null,
            ];

            if (!$storeSide) {
                // The code comes from the items list when the requester picked
                // from it; a name typed by hand has no code, unless it is the
                // same line the store already coded.
                $code = $this->catalogueCode($row);
                if ($code === null && $previous && $previous->item_name === $row['item_name']) {
                    $code = $previous->code;
                }
                $attributes['code'] = $code;
            }

            if (!$storeSide) {
                $attributes += $this->receiverAttributes($row, $previous);
                $attributes['serial_no'] = array_key_exists('serial_no', $row) ? $row['serial_no'] : $previous?->serial_no;
            }

            if (!$storeSide && $previous) {
                $attributes += $previous->only([
                    'qty_released', 'qty_returned', 'actual_qty', 'check_type',
                ]);
            }

            if ($storeSide) {
                $attributes += [
                    'code'                 => $row['code'] ?? null,
                    'qty_released'         => $row['qty_released'] ?? null,
                    'serial_no'            => $row['serial_no'] ?? null,
                    'qty_returned'         => $row['qty_returned'] ?? null,
                    'actual_qty'           => $row['actual_qty'] ?? null,
                    'check_type'           => $row['check_type'] ?? $previous?->check_type,
                    'receiver_employee_id' => $row['receiver_employee_id'] ?? null,
                    'receiver_name'        => $row['receiver_name'] ?? null,
                    'receiver_title'       => $row['receiver_title'] ?? null,
                ];
            }

            ReleaseNoteItem::create($attributes);
        }

        // Additions keep following the original lines on the form.
        foreach ($note->items()->whereNotNull('release_note_batch_id')->orderBy('no')->orderBy('id')->get() as $item) {
            if ((int) $item->no !== ++$no) {
                $item->update(['no' => $no]);
            }
        }
    }

    /**
     * Receiver of a line as the requester chose it: an employee from the
     * list (name and title snapshotted) or a name typed by hand. Lines that
     * do not mention the receiver keep the one they had.
     */
    private function receiverAttributes(array $row, $previous = null): array
    {
        if (!empty($row['receiver_employee_id'])) {
            $employee = Employee::find($row['receiver_employee_id'], ['id', 'name', 'position']);

            return [
                'receiver_employee_id' => $employee?->id,
                'receiver_name'        => $employee?->name,
                'receiver_title'       => $employee?->position,
            ];
        }
        if (array_key_exists('receiver_name', $row) || array_key_exists('receiver_employee_id', $row)) {
            return [
                'receiver_employee_id' => null,
                'receiver_name'        => $row['receiver_name'] ?? null,
                'receiver_title'       => $row['receiver_title'] ?? null,
            ];
        }

        return $previous ? $previous->only(['receiver_employee_id', 'receiver_name', 'receiver_title']) : [];
    }

    private function validateReceivers(array $rows, ?string $department, ?ReleaseNote $note = null): void
    {
        $allowed = $department
            ? ReleaseNoteReceiver::where('department', $department)->get()
            : collect();
        $previous = $note && $note->type === $department ? $note->items()->get() : collect();

        foreach ($rows as $index => $row) {
            $employeeId = (int) ($row['receiver_employee_id'] ?? 0);
            $name = trim((string) ($row['receiver_name'] ?? ''));
            if (!$employeeId && $name === '') {
                continue;
            }

            // Someone already on this note stays valid even if they have since
            // left the department list.
            if ($previous->contains(fn ($old) => (int) $old->receiver_employee_id === $employeeId
                && trim((string) $old->receiver_name) === $name)) {
                continue;
            }

            $listed = $allowed->contains(fn ($receiver) => $employeeId
                ? (int) $receiver->employee_id === $employeeId
                : !$receiver->employee_id && $receiver->name === $name);
            if (!$listed) {
                throw ValidationException::withMessages([
                    "items.$index.receiver_name" => 'Select a receiver from the chosen department list.',
                ]);
            }
        }
    }

    private function clearedApproval(): array
    {
        return [
            'approved_at' => null, 'approved_by' => null,
            'inventory_specialist_employee_id' => null, 'inventory_specialist_name' => null,
            'inventory_specialist_title' => null, 'inventory_specialist_date' => null,
        ];
    }

    /**
     * Whose name and e-signature go in the Inventory Responsibility row:
     * the approver's own employee record when they are a Material
     * Controller, otherwise the designated Material Controller.
     */
    private function approvingEmployee($user): ?Employee
    {
        $own = Employee::where('user_id', $user->id)->first(['id', 'name', 'position', 'e_signature', 'user_id']);
        if ($own && (strtolower((string) $user->role) === 'material_controller'
            || str_contains(strtolower((string) $own->position), 'material controller'))) {
            return $own;
        }

        return $own ?? self::resolveInventorySpecialist();
    }

    // ── Notifications (never allowed to break the request itself) ───────────

    private function notifyApprovers(ReleaseNote $note, $actor): void
    {
        try {
            $ids = User::where('role', 'material_controller')->where('is_active', true)->pluck('id');
            $specialist = self::resolveInventorySpecialist();
            if ($specialist?->user_id) {
                $ids->push($specialist->user_id);
            }
            foreach ($ids->unique()->reject(fn ($id) => (int) $id === (int) $actor->id) as $id) {
                Notification::notifyUser(
                    (int) $id,
                    'release_note_pending',
                    "Release Note to approve — {$note->prn_number}",
                    "{$actor->name} raised a release note with " . $note->items()->count() . ' item(s).',
                    ['release_note_id' => $note->id, 'path' => '/release-notes'],
                    true
                );
            }
        } catch (\Throwable $e) {
            report($e);
        }
    }

    /**
     * The store team hears about a new note (they may issue before approval)
     * and again once the Material Controller approves it.
     */
    private function notifyStore(ReleaseNote $note, $actor, string $kind): void
    {
        try {
            [$type, $title, $body] = $kind === 'approved'
                ? ['release_note_to_issue', "Release Note approved — ready to issue — {$note->prn_number}",
                   "{$actor->name} approved the release note. The parts can be issued."]
                : ['release_note_new', "New Release Note — {$note->prn_number}",
                   "{$actor->name} raised a release note with " . $note->items()->count() . ' item(s).'];
            $ids = User::where('role', 'store_staff')->where('is_active', true)->pluck('id');
            foreach ($ids->reject(fn ($id) => (int) $id === (int) $actor->id) as $id) {
                Notification::notifyUser(
                    (int) $id, $type, $title, $body,
                    ['release_note_id' => $note->id, 'path' => '/release-notes'],
                    true
                );
            }
        } catch (\Throwable $e) {
            report($e);
        }
    }

    private function notifyRequester(ReleaseNote $note, $actor, string $kind): void
    {
        if (!in_array($kind, ['approved', 'rejected', 'released'], true) || (int) $note->created_by === (int) $actor->id) {
            return;
        }
        try {
            $text = [
                'approved' => 'approved your release note',
                'rejected' => 'rejected your release note' . ($note->store_remark ? ": {$note->store_remark}" : ''),
                'released' => 'issued the parts on your release note',
            ][$kind];
            Notification::notifyUser(
                (int) $note->created_by,
                "release_note_{$kind}",
                'Release Note ' . ucfirst($kind) . " — {$note->prn_number}",
                "{$actor->name} {$text}.",
                ['release_note_id' => $note->id, 'path' => '/release-notes'],
                true
            );
        } catch (\Throwable $e) {
            report($e);
        }
    }

    /** Item code of the catalogue entry the requester picked, if any. */
    private function catalogueCode(array $row): ?string
    {
        if (!empty($row['inventory_item_id'])) {
            return InventoryItem::whereKey($row['inventory_item_id'])->value('item_code');
        }
        if (!empty($row['code']) && !empty($row['item_name'])) {
            return InventoryItem::where('item_code', $row['code'])
                ->where('description', $row['item_name'])->value('item_code');
        }
        return null;
    }

    // ── Activity log ─────────────────────────────────────────────────────────

    /** Fields worth logging when they change on the header. */
    private const HEADER_FIELDS = [
        'date', 'type', 'plan_status', 'over_plan_reason', 'rotable_release', 'trainset_asset_name', 'check_type',
        'work_order', 'store_remark',
    ];

    /** Fields worth logging when they change on an item row. */
    private const ITEM_FIELDS = [
        'item_name', 'unit', 'qty_requested', 'code',
        'qty_released', 'serial_no', 'qty_returned', 'actual_qty',
        'check_type', 'receiver_name', 'receiver_title',
    ];

    private function snapshot(ReleaseNote $note): array
    {
        $header = [];
        foreach (self::HEADER_FIELDS as $field) {
            $header[$field] = $note->getAttribute($field);
        }

        $items = [];
        foreach ($note->items()->whereNull('release_note_batch_id')->orderBy('no')->get() as $item) {
            $row = [];
            foreach (self::ITEM_FIELDS as $field) {
                $row[$field] = $item->getAttribute($field);
            }
            $items[$item->no] = $row;
        }

        return ['header' => $header, 'items' => $items];
    }

    private function log(ReleaseNote $note, $user, string $kind, ?array $details = null, ?int $itemNo = null): void
    {
        ReleaseNoteActivity::create([
            'release_note_id' => $note->id,
            'user_id'         => $user->id,
            'kind'            => $kind,
            'item_no'         => $itemNo,
            'details'         => $details,
        ]);
    }

    private function logDiff(ReleaseNote $note, $user, array $before, array $after): void
    {
        // Header edits.
        foreach (self::HEADER_FIELDS as $field) {
            $b = $before['header'][$field] ?? null;
            $a = $after['header'][$field] ?? null;
            if ($this->normalise($b) !== $this->normalise($a)) {
                $this->log($note, $user, 'edited', [
                    'field'  => $field,
                    'before' => $b,
                    'after'  => $a,
                ]);
            }
        }

        // Item edits, additions, removals — keyed by row number.
        $beforeItems = $before['items'] ?? [];
        $afterItems  = $after['items']  ?? [];
        $rows        = array_unique(array_merge(array_keys($beforeItems), array_keys($afterItems)));
        sort($rows);

        foreach ($rows as $no) {
            $b = $beforeItems[$no] ?? null;
            $a = $afterItems[$no] ?? null;

            if ($b === null && $a !== null) {
                $this->log($note, $user, 'item_added', ['item' => $a], $no);
                continue;
            }
            if ($a === null && $b !== null) {
                $this->log($note, $user, 'item_removed', ['item' => $b], $no);
                continue;
            }
            foreach (self::ITEM_FIELDS as $field) {
                $bv = $b[$field] ?? null;
                $av = $a[$field] ?? null;
                if ($this->normalise($bv) !== $this->normalise($av)) {
                    $this->log($note, $user, 'edited', [
                        'field'  => $field,
                        'before' => $bv,
                        'after'  => $av,
                    ], $no);
                }
            }
        }
    }

    /** Coerce for equality — numeric strings compare to floats, blank ≡ null. */
    private function normalise($value)
    {
        if ($value === null || $value === '') {
            return null;
        }
        if (is_numeric($value)) {
            return (float) $value;
        }
        return (string) $value;
    }
}
