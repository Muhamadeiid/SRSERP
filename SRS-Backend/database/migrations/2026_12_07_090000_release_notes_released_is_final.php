<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * "Released" is now the last step of a release note; the separate "Closed"
 * step is gone. Notes that were closed are shown as released. Only the status
 * label changes: every date, signature, item and activity entry stays.
 * The 'closed' enum value is kept so nothing breaks on rollback.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::table('release_notes')->where('status', 'closed')->update(['status' => 'released']);
    }

    public function down(): void
    {
        // Which notes were closed is not recorded separately, so they stay released.
    }
};
