<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::table('purchase_orders', function (Blueprint $table) {
            $table->foreignId('supplier_id')->nullable()->constrained('procurement_suppliers')->nullOnDelete();
            $table->text('vendor_address')->nullable();
            $table->string('vendor_contact', 255)->nullable();
            $table->string('vendor_phone_email', 255)->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('purchase_orders', function (Blueprint $table) {
            $table->dropConstrainedForeignId('supplier_id');
            $table->dropColumn(['vendor_address', 'vendor_contact', 'vendor_phone_email']);
        });
    }
};
