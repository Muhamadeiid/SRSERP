<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        if (DB::getDriverName() === 'mysql') {
            DB::statement("ALTER TABLE users MODIFY COLUMN role ENUM('admin','manager','staff','ccp','depot_manager','material_controller','procurement','ehs','ehs_manager','hr','store_staff','hm_supervisor') NOT NULL DEFAULT 'staff'");
        }

        DB::table('lookups')->updateOrInsert(
            ['type' => 'role', 'key' => 'hm_supervisor'],
            ['label_en' => 'HM Supervisor', 'label_ar' => 'مشرف الصيانة الثقيلة', 'color' => 'teal', 'sort' => 12, 'is_active' => true, 'updated_at' => now(), 'created_at' => now()]
        );
    }

    public function down(): void
    {
        DB::table('users')->where('role', 'hm_supervisor')->update(['role' => 'staff']);
        DB::table('lookups')->where(['type' => 'role', 'key' => 'hm_supervisor'])->delete();
        if (DB::getDriverName() === 'mysql') {
            DB::statement("ALTER TABLE users MODIFY COLUMN role ENUM('admin','manager','staff','ccp','depot_manager','material_controller','procurement','ehs','ehs_manager','hr','store_staff') NOT NULL DEFAULT 'staff'");
        }
    }
};
