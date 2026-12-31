<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** The quotation keeps the vendor's contact person and e-mail next to the address and phone. */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('procurement_quotations', function (Blueprint $table) {
            $table->string('supplier_contact')->nullable()->after('supplier_phone');
            $table->string('supplier_email')->nullable()->after('supplier_contact');
        });
    }

    public function down(): void
    {
        Schema::table('procurement_quotations', fn (Blueprint $table) => $table->dropColumn(['supplier_contact', 'supplier_email']));
    }
};
