<?php

use App\Models\PurchaseOrder;
use App\Services\PrfProgress;
use Illuminate\Database\Migrations\Migration;

/**
 * A PO is Completed once the requester accepted everything on it (2026-12-31).
 * Applies the new rule to the POs already received; PRFs are not touched.
 */
return new class extends Migration
{
    public function up(): void
    {
        PurchaseOrder::where('status', 'received')->get()
            ->each(fn (PurchaseOrder $po) => PrfProgress::syncPurchaseOrder($po));
    }
};
