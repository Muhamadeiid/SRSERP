<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * An approved PRF becomes "completed" once its purchase order is done.
     * Nothing existing changes: approved PRFs stay approved.
     */
    public function up(): void
    {
        if (DB::getDriverName() === 'mysql') {
            DB::statement("ALTER TABLE prfs MODIFY COLUMN status ENUM(
                'draft','pending_material','pending_procurement','pending_ehs','pending_depot','approved','completed','rejected','cancelled'
            ) NOT NULL DEFAULT 'pending_material'");
        }

        Schema::table('prfs', function (Blueprint $table) {
            if (! Schema::hasColumn('prfs', 'completed_at')) {
                $table->timestamp('completed_at')->nullable()->after('status');
            }
            if (! Schema::hasColumn('prfs', 'completed_by')) {
                $table->foreignId('completed_by')->nullable()->after('completed_at')->constrained('users')->nullOnDelete();
            }
        });
    }

    public function down(): void
    {
        DB::table('prfs')->where('status', 'completed')->update(['status' => 'approved']);
        Schema::table('prfs', function (Blueprint $table) {
            $table->dropConstrainedForeignId('completed_by');
            $table->dropColumn('completed_at');
        });
        if (DB::getDriverName() === 'mysql') {
            DB::statement("ALTER TABLE prfs MODIFY COLUMN status ENUM(
                'draft','pending_material','pending_procurement','pending_ehs','pending_depot','approved','rejected','cancelled'
            ) NOT NULL DEFAULT 'pending_material'");
        }
    }
};
