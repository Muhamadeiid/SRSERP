<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Item-level quotations are on trial: only roles granted this permission
 * (Super Admin for now) use the new Add Quote; everyone else keeps the
 * older whole-PRF quotation. Grant it to Procurement from Settings →
 * Permission Matrix when the trial is over.
 */
return new class extends Migration
{
    public function up(): void
    {
        $now = now();
        DB::table('permissions')->updateOrInsert(
            ['key' => 'procurement.item_quotations'],
            ['label_en' => 'Item quotations (split a PRF into several quotations / POs)', 'group' => 'procurement', 'updated_at' => $now, 'created_at' => $now],
        );
        DB::table('role_permissions')->updateOrInsert(
            ['role' => 'admin', 'permission_key' => 'procurement.item_quotations'],
            ['updated_at' => $now, 'created_at' => $now],
        );
    }

    public function down(): void
    {
        DB::table('role_permissions')->where('permission_key', 'procurement.item_quotations')->delete();
        DB::table('permissions')->where('key', 'procurement.item_quotations')->delete();
    }
};
