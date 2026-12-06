<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * New Release Note cycle:
 *   engineer raises it (signs) → Material Controller approves (signs)
 *   → store issues the parts (released).
 * The store may issue before the approval when the Material Controller is
 * away; the approval is then given afterwards. Approval and issue are
 * therefore tracked separately, each with its own who and when.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::statement(
            "ALTER TABLE release_notes MODIFY COLUMN status
                ENUM('pending','ready_for_approval','approved','released','rejected','closed')
                NOT NULL DEFAULT 'pending'"
        );

        Schema::table('release_notes', function (Blueprint $table) {
            $table->timestamp('approved_at')->nullable()->after('decided_at');
            $table->foreignId('approved_by')->nullable()->after('approved_at')->constrained('users')->nullOnDelete();
            $table->timestamp('released_at')->nullable()->after('approved_by');
            $table->foreignId('released_by')->nullable()->after('released_at')->constrained('users')->nullOnDelete();
        });

        // Under the old cycle "released" was the Material Controller's sign-off
        // and the issue at once: keep both on the notes already released.
        DB::table('release_notes')->whereIn('status', ['released', 'closed'])->update([
            'approved_at' => DB::raw('COALESCE(decided_at, updated_at)'),
            'released_at' => DB::raw('COALESCE(decided_at, updated_at)'),
        ]);
        // "Ready for approval" no longer exists: those notes wait for the approval.
        DB::table('release_notes')->where('status', 'ready_for_approval')->update(['status' => 'pending']);
    }

    public function down(): void
    {
        DB::table('release_notes')->where('status', 'approved')->update(['status' => 'pending']);

        Schema::table('release_notes', function (Blueprint $table) {
            $table->dropConstrainedForeignId('released_by');
            $table->dropColumn('released_at');
            $table->dropConstrainedForeignId('approved_by');
            $table->dropColumn('approved_at');
        });

        DB::statement(
            "ALTER TABLE release_notes MODIFY COLUMN status
                ENUM('pending','ready_for_approval','released','rejected','closed')
                NOT NULL DEFAULT 'pending'"
        );
    }
};
