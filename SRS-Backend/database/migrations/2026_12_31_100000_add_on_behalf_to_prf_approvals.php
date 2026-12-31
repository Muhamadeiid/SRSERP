<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** Marks a stage the Depot Manager approved before its own approver did. */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('prf_approvals', function (Blueprint $table) {
            $table->boolean('on_behalf')->default(false)->after('action');
        });
    }

    public function down(): void
    {
        Schema::table('prf_approvals', fn (Blueprint $table) => $table->dropColumn('on_behalf'));
    }
};
