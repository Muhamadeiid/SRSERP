<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * A completed PRF becomes "closed" once the goods have reached the store.
     * Nothing existing changes: completed PRFs stay completed.
     */
    public function up(): void
    {
        if (DB::getDriverName() === 'mysql') {
            DB::statement("ALTER TABLE prfs MODIFY COLUMN status ENUM(
                'draft','pending_material','pending_procurement','pending_ehs','pending_depot','approved','completed','closed','rejected','cancelled'
            ) NOT NULL DEFAULT 'pending_material'");
        }

        Schema::table('prfs', function (Blueprint $table) {
            if (! Schema::hasColumn('prfs', 'closed_at')) {
                $table->timestamp('closed_at')->nullable()->after('completed_by');
            }
            if (! Schema::hasColumn('prfs', 'closed_by')) {
                $table->foreignId('closed_by')->nullable()->after('closed_at')->constrained('users')->nullOnDelete();
            }
        });
    }

    public function down(): void
    {
        DB::table('prfs')->where('status', 'closed')->update(['status' => 'completed']);
        Schema::table('prfs', function (Blueprint $table) {
            $table->dropConstrainedForeignId('closed_by');
            $table->dropColumn('closed_at');
        });
        if (DB::getDriverName() === 'mysql') {
            DB::statement("ALTER TABLE prfs MODIFY COLUMN status ENUM(
                'draft','pending_material','pending_procurement','pending_ehs','pending_depot','approved','completed','rejected','cancelled'
            ) NOT NULL DEFAULT 'pending_material'");
        }
    }
};
