<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** A PO gets its number at the last approval (2026-12-31); until then it has none. */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('purchase_orders', fn (Blueprint $table) => $table->string('po_number')->nullable()->change());
    }
};
