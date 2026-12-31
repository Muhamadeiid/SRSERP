<?php

namespace App\Services;

use App\Models\IgiItem;
use App\Models\Notification;
use App\Models\Prf;
use App\Models\PrfActivity;
use App\Models\PurchaseOrder;

/**
 * The status of an approved PRF follows its POs and IGIs (decided 2026-12-27):
 *
 *  - Approved:  some PRF item has no PO yet (cancelled POs don't count).
 *  - Completed: every PRF item is on a PO.
 *  - Closed:    every item of those POs is received in approved IGIs.
 *
 * A received PO turns Completed once the requester accepted everything on it
 * and it has its IGI (2026-12-31); the IGI's own approvals can still be running.
 *
 * It moves both ways by itself: cancelling a PO or rejecting an IGI takes the
 * PRF back a step. A PRF that somebody marked Completed or Closed by hand can
 * still move forward, but never goes back by itself (2026-12-28).
 */
class PrfProgress
{
    private const STATUSES = ['approved', 'completed', 'closed'];

    /** Counts behind the status, for the PRF page. */
    public static function summary(Prf $prf): array
    {
        $itemIds = $prf->items()->pluck('id');
        $pos = $prf->purchaseOrders()->where('status', '!=', 'cancelled')->with('items:id,po_id,prf_item_id,qty')->get();
        $poItems = $pos->flatMap->items;

        // A PO line without a PRF item link (POs from before the link) covers the whole PRF.
        $wholePrf = $poItems->contains(fn ($item) => $item->prf_item_id === null);
        $covered = $wholePrf ? $itemIds->count() : $itemIds->intersect($poItems->pluck('prf_item_id'))->count();

        $received = $poItems->isEmpty() ? collect() : IgiItem::query()
            ->join('incoming_goods_inspections as g', 'g.id', '=', 'igi_items.igi_id')
            ->where('g.status', 'approved')
            ->whereIn('igi_items.po_item_id', $poItems->pluck('id'))
            ->groupBy('igi_items.po_item_id')
            ->selectRaw('igi_items.po_item_id, SUM(COALESCE(igi_items.qty_received, 0)) as qty')
            ->pluck('qty', 'po_item_id');

        $ordered = $receivedTotal = 0.0;
        $allReceived = $poItems->isNotEmpty();
        foreach ($pos as $po) {
            foreach ($po->items as $item) {
                $qty = (float) $item->qty;
                $got = (float) ($received[$item->id] ?? 0);
                $ordered += $qty;
                $receivedTotal += min($qty, $got);
                if ($got + 0.0001 < $qty) {
                    $allReceived = false;
                }
            }
        }

        return [
            'items' => $itemIds->count(),
            'items_with_po' => $covered,
            'pos' => $pos->count(),
            'ordered_qty' => round($ordered, 3),
            'received_qty' => round($receivedTotal, 3),
            'all_on_po' => $itemIds->isNotEmpty() && $covered >= $itemIds->count(),
            'all_received' => $allReceived,
        ];
    }

    /** Work out the status from POs and IGIs and save it if it changed. */
    public static function sync(?Prf $prf, ?int $actorId = null, string $reason = ''): ?string
    {
        if (! $prf) {
            return null;
        }
        $prf = Prf::query()->lockForUpdate()->find($prf->id);
        if (! $prf || ! in_array($prf->status, self::STATUSES, true)) {
            return $prf?->status;
        }

        $s = self::summary($prf);
        $prf->purchaseOrders()->whereIn('status', ['received', 'completed'])->get()
            ->each(fn ($po) => self::syncPurchaseOrder($po));
        $to = self::target($prf, $s);
        $from = $prf->status;
        if ($to === $from) {
            return $from;
        }

        $rank = array_flip(self::STATUSES);
        $forward = $rank[$to] > $rank[$from];
        $fields = ['status' => $to];
        if ($rank[$to] >= 1 && $rank[$from] < 1) {
            $fields += ['completed_at' => now(), 'completed_by' => $actorId];
        } elseif ($to === 'approved') {
            $fields += ['completed_at' => null, 'completed_by' => null];
        }
        if ($to === 'closed') {
            // Closed means every item came in through an approved IGI.
            $fields += ['closed_at' => now(), 'closed_by' => $actorId, 'igi_confirmed_at' => now(), 'igi_confirmed_by' => $actorId];
        } elseif ($from === 'closed') {
            $fields += ['closed_at' => null, 'closed_by' => null, 'igi_confirmed_at' => null, 'igi_confirmed_by' => null];
        }
        $prf->update($fields);

        PrfActivity::create([
            'prf_id' => $prf->id,
            'actor_id' => $actorId,
            'action' => $forward ? $to : 'reopened',
            'changes' => ['fields' => ['status' => ['from' => $from, 'to' => $to]], 'reason' => $reason ?: self::reason($to)],
        ]);

        if ($forward && $prf->requested_by && $prf->requested_by !== $actorId) {
            Notification::notifyUser(
                $prf->requested_by,
                "prf_{$to}",
                'PRF ' . ucfirst($to) . " — {$prf->prf_number}",
                $to === 'closed'
                    ? 'All items of your purchase request were received and passed inspection (IGI).'
                    : 'All items of your purchase request are now on a purchase order.',
                ['prf_id' => $prf->id, 'path' => "/purchase-request/{$prf->id}"],
            );
        }

        return $to;
    }

    /** The status the POs and IGIs call for; a PRF that never had a PO keeps its own. */
    public static function target(Prf $prf, array $summary): string
    {
        if (! $prf->purchaseOrders()->exists()) {
            return $prf->status;
        }

        $to = ! $summary['all_on_po'] ? 'approved' : ($summary['all_received'] ? 'closed' : 'completed');
        $rank = array_flip(self::STATUSES);

        return ($rank[$to] < ($rank[$prf->status] ?? 0) && self::markedByHand($prf)) ? $prf->status : $to;
    }

    /** Automatic moves always record a reason; a mark made with the buttons has none. */
    private static function markedByHand(Prf $prf): bool
    {
        $last = PrfActivity::where('prf_id', $prf->id)->whereIn('action', ['completed', 'closed', 'reopened'])->latest('id')->first();

        return $last !== null && empty($last->changes['reason']);
    }

    /**
     * A received PO turns Completed once the requester accepted all its
     * quantities, and goes back to Received if an IGI is rejected later.
     * Accepted: the IGI came from a delivery the requester accepted, or the
     * requester approved it (IGIs made before the delivery batches).
     */
    public static function syncPurchaseOrder(PurchaseOrder $po): void
    {
        $fromDelivery = collect($po->delivery_batches ?? [])->pluck('igi_id')->filter()->all();
        $accepted = IgiItem::query()
            ->join('incoming_goods_inspections as g', 'g.id', '=', 'igi_items.igi_id')
            ->where('g.po_id', $po->id)
            ->where('g.status', '!=', 'rejected')
            ->where(fn ($q) => $q->whereNotIn('g.approval_status', ['draft', 'pending_requester', 'rejected'])
                ->orWhereIn('g.id', $fromDelivery))
            ->groupBy('igi_items.po_item_id')
            ->selectRaw('igi_items.po_item_id, SUM(COALESCE(igi_items.qty_received, 0)) as qty')
            ->pluck('qty', 'po_item_id');

        $items = $po->items()->get(['id', 'qty']);
        $done = $items->isNotEmpty()
            && $items->every(fn ($item) => (float) ($accepted[$item->id] ?? 0) + 0.0001 >= (float) $item->qty);

        PurchaseOrder::whereKey($po->id)
            ->where('status', $done ? 'received' : 'completed')
            ->update(['status' => $done ? 'completed' : 'received']);
    }

    private static function reason(string $to): string
    {
        return [
            'approved' => 'Some items have no purchase order',
            'completed' => 'Every item is on a purchase order',
            'closed' => 'Every item was received in an approved IGI',
        ][$to];
    }
}
