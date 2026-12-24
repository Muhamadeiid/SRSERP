<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // Typical lead time from the Vendor Master List (SRS-PRC-P01-F03), e.g. "Week", "21 Days".
        if (! Schema::hasColumn('procurement_suppliers', 'lead_time')) {
            Schema::table('procurement_suppliers', function (Blueprint $table) {
                $table->string('lead_time', 100)->nullable()->after('specialties');
            });
        }
    }

    public function down(): void
    {
        if (Schema::hasColumn('procurement_suppliers', 'lead_time')) {
            Schema::table('procurement_suppliers', function (Blueprint $table) {
                $table->dropColumn('lead_time');
            });
        }
    }
};
