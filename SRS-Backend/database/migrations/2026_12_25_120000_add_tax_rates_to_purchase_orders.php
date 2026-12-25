<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * VAT rate (14% by default, 0 when switched off) and the Egyptian withholding
 * tax type (none / supplies 1% / services 3%) chosen on a PO. Existing POs keep
 * NULL here and are shown exactly as before from their stored amounts.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('purchase_orders', function (Blueprint $table) {
            if (!Schema::hasColumn('purchase_orders', 'vat_rate')) {
                $table->decimal('vat_rate', 5, 2)->nullable()->after('tax');
            }
            if (!Schema::hasColumn('purchase_orders', 'withholding_type')) {
                $table->string('withholding_type', 30)->nullable()->after('withholding_tax');
            }
            if (!Schema::hasColumn('purchase_orders', 'withholding_rate')) {
                $table->decimal('withholding_rate', 5, 2)->nullable()->after('withholding_type');
            }
        });
    }

    public function down(): void
    {
        Schema::table('purchase_orders', function (Blueprint $table) {
            foreach (['vat_rate', 'withholding_type', 'withholding_rate'] as $column) {
                if (Schema::hasColumn('purchase_orders', $column)) {
                    $table->dropColumn($column);
                }
            }
        });
    }
};
