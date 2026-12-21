<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    /**
     * When procurement edits an approved PRF, the depot manager's earlier
     * approval is recorded as "superseded" and the PRF goes back to them.
     * Nothing existing changes.
     */
    public function up(): void
    {
        if (DB::getDriverName() === 'mysql') {
            DB::statement("ALTER TABLE prf_approvals MODIFY COLUMN action ENUM('approved','rejected','rescheduled','superseded') NOT NULL");
        }
    }

    /** Left as is: narrowing the list would lose the superseded records. */
    public function down(): void
    {
    }
};
