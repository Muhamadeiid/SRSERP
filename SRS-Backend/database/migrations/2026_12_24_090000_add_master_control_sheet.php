<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

// SRS-PRC-P01-F09 Master List PR PO Control Sheet:
// - prfs.department: defaults to the requester's department, editable later;
// - procurement_master_legacy_rows: the Excel rows from before the system,
//   imported once and kept read-only (input columns only, keyed by column letter).
return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasColumn('prfs', 'department')) {
            Schema::table('prfs', function (Blueprint $table) {
                $table->string('department', 64)->nullable()->after('material_category');
            });
        }

        if (! Schema::hasTable('procurement_master_legacy_rows')) {
            Schema::create('procurement_master_legacy_rows', function (Blueprint $table) {
                $table->id();
                $table->unsignedInteger('row_no');
                $table->json('data');
                $table->timestamps();
                $table->index('row_no');
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('procurement_master_legacy_rows');
        if (Schema::hasColumn('prfs', 'department')) {
            Schema::table('prfs', fn (Blueprint $table) => $table->dropColumn('department'));
        }
    }
};
