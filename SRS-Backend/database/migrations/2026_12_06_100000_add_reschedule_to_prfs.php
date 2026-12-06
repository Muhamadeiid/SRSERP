<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * An approver can send a PRF back as "rescheduled": not now, submit it
     * again later. They suggest a date; the requester submits a new PRF on
     * the date they choose, linked back to this one.
     * Nothing existing changes.
     */
    public function up(): void
    {
        if (DB::getDriverName() === 'mysql') {
            DB::statement("ALTER TABLE prfs MODIFY COLUMN status ENUM(
                'draft','pending_material','pending_procurement','pending_ehs','pending_depot','approved','completed','closed','rescheduled','rejected','cancelled'
            ) NOT NULL DEFAULT 'pending_material'");
            DB::statement("ALTER TABLE prf_approvals MODIFY COLUMN action ENUM('approved','rejected','rescheduled') NOT NULL");
        }

        Schema::table('prfs', function (Blueprint $table) {
            if (! Schema::hasColumn('prfs', 'reschedule_date')) {
                $table->date('reschedule_date')->nullable()->after('closed_by');
            }
            if (! Schema::hasColumn('prfs', 'reschedule_reason')) {
                $table->text('reschedule_reason')->nullable()->after('reschedule_date');
            }
            if (! Schema::hasColumn('prfs', 'rescheduled_by')) {
                $table->foreignId('rescheduled_by')->nullable()->after('reschedule_reason')->constrained('users')->nullOnDelete();
            }
            if (! Schema::hasColumn('prfs', 'rescheduled_at')) {
                $table->timestamp('rescheduled_at')->nullable()->after('rescheduled_by');
            }
            if (! Schema::hasColumn('prfs', 'rescheduled_from_id')) {
                $table->foreignId('rescheduled_from_id')->nullable()->after('rescheduled_at')->constrained('prfs')->nullOnDelete();
            }
        });
    }

    public function down(): void
    {
        DB::table('prfs')->where('status', 'rescheduled')->update(['status' => 'rejected']);
        DB::table('prf_approvals')->where('action', 'rescheduled')->update(['action' => 'rejected']);
        Schema::table('prfs', function (Blueprint $table) {
            $table->dropConstrainedForeignId('rescheduled_from_id');
            $table->dropConstrainedForeignId('rescheduled_by');
            $table->dropColumn(['reschedule_date', 'reschedule_reason', 'rescheduled_at']);
        });
        if (DB::getDriverName() === 'mysql') {
            DB::statement("ALTER TABLE prf_approvals MODIFY COLUMN action ENUM('approved','rejected') NOT NULL");
            DB::statement("ALTER TABLE prfs MODIFY COLUMN status ENUM(
                'draft','pending_material','pending_procurement','pending_ehs','pending_depot','approved','completed','closed','rejected','cancelled'
            ) NOT NULL DEFAULT 'pending_material'");
        }
    }
};
