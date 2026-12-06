<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Rotable Release Note (SRS-INV-P01-F19). Same cycle as the parts release
 * note, its own paper form: a "Return or final Release" choice in place of
 * Plan / Over plan, and the serial number (SN) of every unit issued.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('release_notes', function (Blueprint $table) {
            // new = parts (F06), rotable = rotable units (F19)
            $table->string('kind', 20)->default('new')->after('prn_number');
            $table->string('rotable_release', 20)->nullable()->after('over_plan_reason');
            $table->index('kind');
        });

        Schema::table('release_note_items', function (Blueprint $table) {
            $table->string('serial_no', 255)->nullable()->after('qty_released');
        });
    }

    public function down(): void
    {
        Schema::table('release_note_items', function (Blueprint $table) {
            $table->dropColumn('serial_no');
        });

        Schema::table('release_notes', function (Blueprint $table) {
            $table->dropIndex(['kind']);
            $table->dropColumn(['kind', 'rotable_release']);
        });
    }
};
