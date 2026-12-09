<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Item-level quotations: a quotation now covers chosen PRF items with a
 * price each, so one PRF can be split across several quotations (and POs).
 * Existing whole-PRF quotations stay as they are (they simply have no items).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('procurement_quotations', function (Blueprint $table) {
            if (!Schema::hasColumn('procurement_quotations', 'supplier_address')) {
                $table->text('supplier_address')->nullable()->after('supplier_id');
            }
            if (!Schema::hasColumn('procurement_quotations', 'supplier_phone')) {
                $table->string('supplier_phone', 100)->nullable()->after('supplier_address');
            }
            if (!Schema::hasColumn('procurement_quotations', 'delivery_time')) {
                $table->string('delivery_time', 255)->nullable()->after('lead_time_days');
            }
        });

        if (!Schema::hasTable('procurement_quotation_items')) {
            Schema::create('procurement_quotation_items', function (Blueprint $table) {
                $table->id();
                $table->foreignId('quotation_id')->constrained('procurement_quotations')->cascadeOnDelete();
                $table->foreignId('prf_item_id')->constrained('prf_items')->cascadeOnDelete();
                $table->string('description', 500);
                $table->decimal('qty', 12, 3)->default(0);
                $table->string('unit', 50)->nullable();
                $table->decimal('unit_price', 15, 2)->default(0);
                $table->decimal('total', 15, 2)->default(0);
                $table->timestamps();

                // A PRF item can belong to one quotation only.
                $table->unique('prf_item_id');
                $table->index('quotation_id');
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('procurement_quotation_items');
        Schema::table('procurement_quotations', function (Blueprint $table) {
            $table->dropColumn(['supplier_address', 'supplier_phone', 'delivery_time']);
        });
    }
};
