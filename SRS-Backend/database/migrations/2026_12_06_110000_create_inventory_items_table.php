<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Items catalogue (SRS-INV-P01-F02 master lists). The Material Controller
 * keeps it up to date; engineers pick from it when they raise a Release Note
 * so the item code fills itself in. Spare parts and consumables are numbered
 * separately (both start at SRSE-001), so the code is unique per category.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('inventory_items', function (Blueprint $table) {
            $table->id();
            $table->string('category', 50);
            $table->string('item_code', 100);
            $table->string('description', 500);
            $table->string('site_code', 50)->nullable();
            $table->string('hrc_part_no', 255)->nullable();
            $table->string('supplier_part_no', 255)->nullable();
            $table->string('unit', 50)->nullable();
            $table->foreignId('created_by')->nullable()->constrained('users')->nullOnDelete();
            $table->foreignId('updated_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamps();

            $table->unique(['category', 'item_code']);
            $table->index('description');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('inventory_items');
    }
};
