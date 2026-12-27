<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * A received PO becomes "completed" by itself once every item is received in
 * approved IGIs (decided 2026-12-27).
 */
return new class extends Migration
{
    public function up(): void
    {
        if (DB::getDriverName() === 'mysql') {
            DB::statement("ALTER TABLE purchase_orders MODIFY status ENUM('draft','issued','received','completed','cancelled') NOT NULL DEFAULT 'draft'");
        }
    }

    public function down(): void
    {
        if (DB::getDriverName() === 'mysql') {
            DB::table('purchase_orders')->where('status', 'completed')->update(['status' => 'received']);
            DB::statement("ALTER TABLE purchase_orders MODIFY status ENUM('draft','issued','received','cancelled') NOT NULL DEFAULT 'draft'");
        }
    }
};
