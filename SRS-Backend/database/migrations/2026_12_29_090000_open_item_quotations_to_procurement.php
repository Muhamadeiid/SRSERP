<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/** The item quotation trial is over: Procurement and the Depot Manager use it too (decision of 2026-12-29). */
return new class extends Migration
{
    private const ROLES = ['procurement', 'depot_manager'];

    public function up(): void
    {
        foreach (self::ROLES as $role) {
            DB::table('role_permissions')->updateOrInsert(
                ['role' => $role, 'permission_key' => 'procurement.item_quotations'],
                ['updated_at' => now(), 'created_at' => now()],
            );
        }
    }

    public function down(): void
    {
        DB::table('role_permissions')
            ->where('permission_key', 'procurement.item_quotations')
            ->whereIn('role', self::ROLES)
            ->delete();
    }
};
