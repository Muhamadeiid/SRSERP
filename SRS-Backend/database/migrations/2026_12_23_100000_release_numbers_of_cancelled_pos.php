<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/*
 * A cancelled PO now gives its number back to the next PO (decision of
 * 2026-12-23). POs cancelled before this change still hold their plain
 * number; mark them "<number>-VOID" so their numbers are released too.
 * Nothing is lost: the original number stays as the prefix.
 */
return new class extends Migration
{
    public function up(): void
    {
        $taken = DB::table('purchase_orders')->pluck('po_number')->flip();

        DB::table('purchase_orders')
            ->where('status', 'cancelled')
            ->where('po_number', 'not like', '%-VOID%')
            ->orderBy('id')
            ->get(['id', 'po_number'])
            ->each(function ($po) use (&$taken) {
                $void = "{$po->po_number}-VOID";
                if ($taken->has($void)) {
                    $void .= "-{$po->id}";
                }
                DB::table('purchase_orders')->where('id', $po->id)->update(['po_number' => $void]);
                $taken[$void] = true;
            });
    }

    public function down(): void
    {
        // Irreversible on purpose: a released number may already be reused.
    }
};
