<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        if (DB::getDriverName() === 'mysql') {
            DB::statement("ALTER TABLE release_notes MODIFY COLUMN type ENUM('pm','cm','hm') NULL");
        }
    }

    public function down(): void
    {
        DB::table('release_notes')->where('type', 'hm')->update(['type' => null]);
        if (DB::getDriverName() === 'mysql') {
            DB::statement("ALTER TABLE release_notes MODIFY COLUMN type ENUM('pm','cm') NULL");
        }
    }
};
